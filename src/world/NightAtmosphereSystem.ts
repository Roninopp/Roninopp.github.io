import { Scene } from '@babylonjs/core/scene';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Material } from '@babylonjs/core/Materials/material';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration';
import { Constants } from '@babylonjs/core/Engines/constants';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Observer } from '@babylonjs/core/Misc/observable';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { NIGHT_ATMOSPHERE_CONFIG } from '../config/gameConstants';
import { computeMoonlightDirection, type GraphicsPreset } from '../config/graphicsPresets';
import { selectNearestLamps } from './weatherMath';

interface LampFixture {
  id: string;
  x: number;
  y: number;
  z: number;
  baseIntensity: number;
  range: number;
  phaseOffset: number;
}

const LAMP_LIGHT_POOL_SIZE = 2;
const EXTERIOR_FOG_COLOR = new Color3(0.085, 0.118, 0.172);
const INTERIOR_FOG_COLOR = new Color3(0.02, 0.026, 0.036);
const LIGHTNING_FOG_COLOR = new Color3(0.32, 0.42, 0.58);

export class NightAtmosphereSystem {
  private readonly scene: Scene;
  private skyDome: Mesh | null = null;
  private skyMat: StandardMaterial | null = null;
  private skyTexture: DynamicTexture | null = null;
  private moonMesh: Mesh | null = null;
  private moonHalo: Mesh | null = null;
  private ambientSky!: HemisphericLight;
  private moonLight!: DirectionalLight;
  private playerRimLight: DirectionalLight | null = null;
  private shadowGenerator: ShadowGenerator | null = null;
  private readonly shadowCasters: AbstractMesh[] = [];

  // Reusable PointLight pool keeps world materials strictly within their 5-light budget
  private readonly lampLightPool: PointLight[] = [];
  private readonly lampFixtures: LampFixture[] = [];
  private lampPoleMat: PBRMaterial | null = null;
  private lampBulbMat: StandardMaterial | null = null;

  private pendingRefreezeMaterials: Material[] = [];
  private pendingRefreezeObserver: Observer<Scene> | null = null;

  private exteriorFogDensity = 0.022;
  private interiorBlend = 0;
  private lightningFlash = 0;
  private elapsedSeconds = 0;
  private readonly scratchFogColor = new Color3();

  constructor(scene: Scene) {
    this.scene = scene;
  }

  public build(preset: GraphicsPreset): void {
    this.exteriorFogDensity = preset.fogDensity;
    this.configureToneMappingAndFog(preset);
    this.createNightSkyDome(preset.skyTextureWidth);
    this.createFullMoonAndHalo();
    this.createMoonAndAmbientLighting(preset);
    this.createLampLightPool();
    this.createGameplayAccentLanterns();
  }

  public applyGraphicsPreset(preset: GraphicsPreset): void {
    this.exteriorFogDensity = preset.fogDensity;
    this.rebuildShadowGenerator(preset);
    this.syncLightingAndFog();
  }

  public addShadowCaster(mesh: AbstractMesh): void {
    if (!this.shadowCasters.includes(mesh)) {
      this.shadowCasters.push(mesh);
    }
    this.shadowGenerator?.addShadowCaster(mesh, false);
  }

  public removeShadowCaster(mesh: AbstractMesh): void {
    const idx = this.shadowCasters.indexOf(mesh);
    if (idx !== -1) this.shadowCasters.splice(idx, 1);
    this.shadowGenerator?.removeShadowCaster(mesh, false);
  }

  /**
   * Configures a cool lunar rim light restricted strictly to the player character meshes
   * so world geometry pays zero additional fragment lighting cost.
   */
  public setPlayerRimTargets(meshes: AbstractMesh[]): void {
    if (meshes.length === 0) {
      if (this.playerRimLight) {
        this.playerRimLight.setEnabled(false);
      }
      return;
    }

    if (!this.playerRimLight) {
      const rimDir = new Vector3(-0.35, -0.28, -0.9).normalize();
      this.playerRimLight = new DirectionalLight('playerRimLight', rimDir, this.scene);
      this.playerRimLight.diffuse = new Color3(0.72, 0.85, 1.0);
      this.playerRimLight.specular = new Color3(0.82, 0.92, 1.0);
      this.playerRimLight.intensity = 0.85;
    }

    this.playerRimLight.includedOnlyMeshes = [...meshes];
    this.playerRimLight.setEnabled(true);
  }

  /**
   * Registers a physical lamp fixture whose light is served dynamically from the fixed
   * 2-PointLight pool based on proximity to the player.
   */
  public addLampFixture(
    id: string,
    basePos: Vector3,
    height: number,
    intensity: number,
    range: number,
    phaseOffset: number,
    withPole: boolean,
  ): void {
    if (withPole && this.lampPoleMat) {
      const pole = MeshBuilder.CreateCylinder(
        `${id}_pole`,
        { diameter: 0.12, height, tessellation: 8 },
        this.scene,
      );
      pole.position = new Vector3(basePos.x, basePos.y + height * 0.5, basePos.z);
      pole.material = this.lampPoleMat;
      pole.freezeWorldMatrix();
      this.addShadowCaster(pole);
    }

    if (this.lampBulbMat) {
      const lanternBulb = MeshBuilder.CreateSphere(
        `${id}_bulb`,
        { diameter: 0.24, segments: 8 },
        this.scene,
      );
      lanternBulb.position = new Vector3(basePos.x, basePos.y + height, basePos.z);
      lanternBulb.material = this.lampBulbMat;
      lanternBulb.freezeWorldMatrix();
    }

    this.lampFixtures.push({
      id,
      x: basePos.x,
      y: basePos.y + height - 0.12,
      z: basePos.z,
      baseIntensity: intensity,
      range,
      phaseOffset,
    });
  }

  /**
   * Unfreezes frozen scene materials for one frame whenever lights or shadow generators change.
   */
  public refreshFrozenMaterials(): void {
    for (const mat of this.scene.materials) {
      if (mat.isFrozen) {
        if (!this.pendingRefreezeMaterials.includes(mat)) {
          this.pendingRefreezeMaterials.push(mat);
        }
        mat.unfreeze();
      }
      mat.markAsDirty(Material.LightDirtyFlag);
    }

    if (this.pendingRefreezeMaterials.length > 0) {
      if (this.pendingRefreezeObserver) {
        this.scene.onAfterRenderObservable.remove(this.pendingRefreezeObserver);
        this.pendingRefreezeObserver = null;
      }

      this.pendingRefreezeObserver = this.scene.onAfterRenderObservable.addOnce(() => {
        for (const mat of this.pendingRefreezeMaterials) {
          if (this.scene.materials.includes(mat) && !mat.isFrozen) {
            mat.freeze();
          }
        }
        this.pendingRefreezeMaterials = [];
        this.pendingRefreezeObserver = null;
      });
    }
  }

  public update(
    dt: number,
    interiorBlend: number,
    lightningFlash: number,
    focusPos: Vector3,
  ): void {
    this.elapsedSeconds += dt;
    this.interiorBlend = Math.max(0, Math.min(1, interiorBlend));
    this.lightningFlash = Math.max(0, Math.min(1, lightningFlash));

    this.syncLightingAndFog();
    this.updatePooledLampLights(focusPos);
  }

  private syncLightingAndFog(): void {
    const b = this.interiorBlend;
    const flashBoost = this.lightningFlash * (1 - b * 0.65);

    // Smooth exterior moonlight -> readable dark house interior transition (ambient 0.30 indoors)
    if (this.ambientSky) {
      this.ambientSky.intensity = 0.72 * (1 - b) + 0.3 * b + flashBoost * 0.65;
    }
    if (this.moonLight) {
      this.moonLight.intensity = 2.15 * (1 - b) + 0.24 * b + flashBoost * 1.55;
    }
    if (this.playerRimLight) {
      this.playerRimLight.intensity = 0.85 * (1 - b * 0.65) + flashBoost * 0.35;
    }

    // Illuminate the starry sky dome during lightning flashes (emissiveColor adds onto emissiveTexture)
    if (this.skyMat) {
      const skyFlash = this.lightningFlash;
      this.skyMat.emissiveColor.set(0.32 * skyFlash, 0.42 * skyFlash, 0.62 * skyFlash);
    }

    Color3.LerpToRef(EXTERIOR_FOG_COLOR, INTERIOR_FOG_COLOR, b, this.scratchFogColor);
    Color3.LerpToRef(
      this.scratchFogColor,
      LIGHTNING_FOG_COLOR,
      flashBoost * 0.42,
      this.scene.fogColor,
    );
    this.scene.fogDensity = this.exteriorFogDensity * (1 - b) + 0.042 * b;
  }

  private updatePooledLampLights(focusPos: Vector3): void {
    const activeFixtures = selectNearestLamps(
      this.lampFixtures,
      focusPos.x,
      focusPos.z,
      this.lampLightPool.length,
    );

    for (let i = 0; i < this.lampLightPool.length; i++) {
      const light = this.lampLightPool[i];
      const fixture = activeFixtures[i];
      if (!fixture) {
        light.intensity = 0;
        continue;
      }

      light.position.set(fixture.x, fixture.y, fixture.z);
      light.range = fixture.range;

      const wave =
        Math.sin(this.elapsedSeconds * 4.7 + fixture.phaseOffset) * 0.05 +
        Math.sin(this.elapsedSeconds * 11.3 + fixture.phaseOffset * 2.1) * 0.03;
      light.intensity = fixture.baseIntensity * (1 + wave);
    }
  }

  private configureToneMappingAndFog(preset: GraphicsPreset): void {
    this.scene.clearColor = new Color4(
      EXTERIOR_FOG_COLOR.r,
      EXTERIOR_FOG_COLOR.g,
      EXTERIOR_FOG_COLOR.b,
      1.0,
    );
    this.scene.ambientColor = new Color3(0.11, 0.145, 0.2);

    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogColor = EXTERIOR_FOG_COLOR.clone();
    this.scene.fogDensity = preset.fogDensity;

    const img = this.scene.imageProcessingConfiguration;
    img.toneMappingEnabled = true;
    img.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    img.exposure = NIGHT_ATMOSPHERE_CONFIG.MOBILE_EXPOSURE;
    img.contrast = NIGHT_ATMOSPHERE_CONFIG.MOBILE_CONTRAST;
    img.vignetteEnabled = true;
    img.vignetteWeight = NIGHT_ATMOSPHERE_CONFIG.VIGNETTE_WEIGHT;
    img.vignetteStretch = 0.25;
    img.vignetteColor = new Color4(0.015, 0.025, 0.045, 1);
  }

  private createNightSkyDome(textureWidth: number): void {
    const textureHeight = Math.round(textureWidth / 2);
    const skyTex = new DynamicTexture(
      'starryNightSkyTex',
      { width: textureWidth, height: textureHeight },
      this.scene,
      false,
    );
    this.skyTexture = skyTex;

    const ctx = skyTex.getContext();

    const grad = ctx.createLinearGradient(0, 0, 0, textureHeight);
    grad.addColorStop(0.0, '#040813');
    grad.addColorStop(0.28, '#091326');
    grad.addColorStop(0.46, '#14233b');
    grad.addColorStop(0.53, '#1d3048');
    grad.addColorStop(0.62, '#101a29');
    grad.addColorStop(1.0, '#070b12');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, textureWidth, textureHeight);

    let seed = 90210;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 24; i++) {
      const cx = rand() * textureWidth;
      const cy = (0.12 + rand() * 0.34) * textureHeight;
      const rx = (0.08 + rand() * 0.16) * textureWidth;
      const ry = (0.02 + rand() * 0.05) * textureHeight;
      const alpha = 0.03 + rand() * 0.045;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(rx, ry);
      const cloudGrad = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1);
      cloudGrad.addColorStop(0, `rgba(135, 168, 215, ${alpha.toFixed(3)})`);
      cloudGrad.addColorStop(1, 'rgba(135, 168, 215, 0)');
      ctx.fillStyle = cloudGrad;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const starCount = textureWidth >= 2048 ? 1400 : 900;
    for (let i = 0; i < starCount; i++) {
      const x = rand() * textureWidth;
      const yNorm = Math.pow(rand(), 0.72) * 0.47;
      const y = yNorm * textureHeight;

      const horizonFade = Math.max(0.12, 1 - yNorm / 0.48);
      const brightness = (0.35 + Math.pow(rand(), 2.2) * 0.65) * horizonFade;
      const radius = rand() > 0.94 ? 1.55 : rand() > 0.7 ? 1.05 : 0.7;

      const tint = rand();
      const rgb =
        tint > 0.78
          ? '195, 220, 255'
          : tint < 0.16
            ? '255, 232, 200'
            : '235, 242, 255';

      ctx.fillStyle = `rgba(${rgb}, ${brightness.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    skyTex.update(false);

    // Kept unfrozen (1 unlit mesh) so lightning flashes can illuminate skyMat.emissiveColor smoothly
    const skyMat = new StandardMaterial('starryNightSkyMat', this.scene);
    skyMat.disableLighting = true;
    skyMat.emissiveTexture = skyTex;
    skyMat.emissiveColor = new Color3(0, 0, 0);
    skyMat.backFaceCulling = false;
    skyMat.fogEnabled = false;
    this.skyMat = skyMat;

    const dome = MeshBuilder.CreateSphere(
      'nightSkyDome',
      { diameter: 340, segments: 24, sideOrientation: Mesh.BACKSIDE },
      this.scene,
    );
    dome.material = skyMat;
    dome.infiniteDistance = true;
    dome.isPickable = false;
    dome.applyFog = false;
    dome.renderingGroupId = 0;
    this.skyDome = dome;
  }

  private createFullMoonAndHalo(): void {
    const moonDir = new Vector3(
      NIGHT_ATMOSPHERE_CONFIG.MOON_SKY_DIR_X,
      NIGHT_ATMOSPHERE_CONFIG.MOON_SKY_DIR_Y,
      NIGHT_ATMOSPHERE_CONFIG.MOON_SKY_DIR_Z,
    ).normalize();
    const moonDist = NIGHT_ATMOSPHERE_CONFIG.MOON_DISTANCE;
    const moonPos = moonDir.scale(moonDist);

    const moonTex = new DynamicTexture('fullMoonTex', { width: 512, height: 512 }, this.scene, false);
    const ctx = moonTex.getContext();
    const cx = 256;
    const cy = 256;
    const r = 244;

    ctx.clearRect(0, 0, 512, 512);

    const baseGrad = ctx.createRadialGradient(cx - 32, cy - 28, 30, cx, cy, r);
    baseGrad.addColorStop(0.0, '#fbfdff');
    baseGrad.addColorStop(0.68, '#e4ecf7');
    baseGrad.addColorStop(0.92, '#bac8dc');
    baseGrad.addColorStop(0.97, 'rgba(180, 198, 224, 0.7)');
    baseGrad.addColorStop(1.0, 'rgba(180, 198, 224, 0)');
    ctx.fillStyle = baseGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 6, 0, Math.PI * 2);
    ctx.clip();

    const maria: Array<[number, number, number, number, number]> = [
      [195, 190, 78, 62, 0.24],
      [285, 175, 65, 52, 0.22],
      [325, 240, 58, 64, 0.2],
      [220, 275, 70, 48, 0.18],
      [165, 260, 48, 42, 0.17],
      [275, 315, 54, 44, 0.15],
      [245, 220, 42, 34, 0.16],
    ];
    for (const [mx, my, rx, ry, alpha] of maria) {
      ctx.save();
      ctx.translate(mx, my);
      ctx.scale(rx, ry);
      const mGrad = ctx.createRadialGradient(0, 0, 0.1, 0, 0, 1);
      mGrad.addColorStop(0, `rgba(92, 108, 132, ${alpha})`);
      mGrad.addColorStop(1, 'rgba(92, 108, 132, 0)');
      ctx.fillStyle = mGrad;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    let seed = 4242;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 48; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * (r - 24);
      const x = cx + Math.cos(ang) * dist;
      const y = cy + Math.sin(ang) * dist;
      const cr = 4 + rand() * 14;
      ctx.fillStyle = `rgba(110, 124, 145, ${(0.07 + rand() * 0.12).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, cr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    moonTex.hasAlpha = true;
    moonTex.update(false);

    const moonMat = new StandardMaterial('fullMoonMat', this.scene);
    moonMat.disableLighting = true;
    moonMat.emissiveTexture = moonTex;
    moonMat.opacityTexture = moonTex;
    moonMat.emissiveColor = new Color3(1.0, 1.0, 1.0);
    moonMat.fogEnabled = false;
    moonMat.backFaceCulling = false;
    moonMat.freeze();

    const moonDisc = MeshBuilder.CreatePlane(
      'fullMoonDisc',
      { size: NIGHT_ATMOSPHERE_CONFIG.MOON_DIAMETER },
      this.scene,
    );
    moonDisc.position.copyFrom(moonPos);
    moonDisc.billboardMode = Mesh.BILLBOARDMODE_ALL;
    moonDisc.infiniteDistance = true;
    moonDisc.isPickable = false;
    moonDisc.applyFog = false;
    moonDisc.material = moonMat;
    this.moonMesh = moonDisc;

    const haloTex = new DynamicTexture('moonHaloTex', { width: 256, height: 256 }, this.scene, false);
    const hCtx = haloTex.getContext();
    const hGrad = hCtx.createRadialGradient(128, 128, 12, 128, 128, 126);
    hGrad.addColorStop(0.0, 'rgba(215, 232, 255, 0.58)');
    hGrad.addColorStop(0.32, 'rgba(145, 182, 235, 0.28)');
    hGrad.addColorStop(0.68, 'rgba(92, 130, 195, 0.08)');
    hGrad.addColorStop(1.0, 'rgba(92, 130, 195, 0)');
    hCtx.fillStyle = hGrad;
    hCtx.fillRect(0, 0, 256, 256);
    haloTex.hasAlpha = true;
    haloTex.update(false);

    const haloMat = new StandardMaterial('moonHaloMat', this.scene);
    haloMat.disableLighting = true;
    haloMat.emissiveTexture = haloTex;
    haloMat.opacityTexture = haloTex;
    haloMat.alphaMode = Constants.ALPHA_ADD;
    haloMat.disableDepthWrite = true;
    haloMat.fogEnabled = false;
    haloMat.backFaceCulling = false;
    haloMat.freeze();

    const halo = MeshBuilder.CreatePlane(
      'fullMoonHalo',
      { size: NIGHT_ATMOSPHERE_CONFIG.MOON_DIAMETER * 3.1 },
      this.scene,
    );
    halo.position.copyFrom(moonDir.scale(moonDist + 2));
    halo.billboardMode = Mesh.BILLBOARDMODE_ALL;
    halo.infiniteDistance = true;
    halo.isPickable = false;
    halo.applyFog = false;
    halo.material = haloMat;
    this.moonHalo = halo;
  }

  private createMoonAndAmbientLighting(preset: GraphicsPreset): void {
    this.ambientSky = new HemisphericLight('nightSkyLight', new Vector3(0, 1, 0), this.scene);
    this.ambientSky.intensity = 0.72;
    this.ambientSky.diffuse = new Color3(0.46, 0.6, 0.82);
    this.ambientSky.groundColor = new Color3(0.18, 0.22, 0.29);

    const lightDirObj = computeMoonlightDirection(
      NIGHT_ATMOSPHERE_CONFIG.MOON_SKY_DIR_X,
      NIGHT_ATMOSPHERE_CONFIG.MOON_SKY_DIR_Y,
      NIGHT_ATMOSPHERE_CONFIG.MOON_SKY_DIR_Z,
    );
    const lightDir = new Vector3(lightDirObj.x, lightDirObj.y, lightDirObj.z);

    this.moonLight = new DirectionalLight('moonDirectionalLight', lightDir, this.scene);
    this.moonLight.position = lightDir.scale(-46);
    this.moonLight.intensity = 2.15;
    this.moonLight.diffuse = new Color3(0.76, 0.86, 1.0);
    this.moonLight.specular = new Color3(0.65, 0.78, 0.96);
    // Tightened depth range improves shadow precision on mobile 1024px shadow maps
    this.moonLight.shadowMinZ = 8;
    this.moonLight.shadowMaxZ = 95;

    this.rebuildShadowGenerator(preset);
  }

  private rebuildShadowGenerator(preset: GraphicsPreset): void {
    if (this.shadowGenerator) {
      this.shadowGenerator.dispose();
      this.shadowGenerator = null;
    }

    if (preset.shadowsEnabled) {
      this.shadowGenerator = new ShadowGenerator(preset.shadowMapSize, this.moonLight);
      // Tuned tightly to prevent foot-shadow detachment (peter-panning) without shadow acne
      this.shadowGenerator.bias = 0.00035;
      this.shadowGenerator.normalBias = 0.008;
      this.shadowGenerator.setDarkness(0.32);

      if (preset.softShadows) {
        this.shadowGenerator.usePercentageCloserFiltering = true;
        this.shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_LOW;
      }

      for (const caster of this.shadowCasters) {
        this.shadowGenerator.addShadowCaster(caster, false);
      }
    }

    this.refreshFrozenMaterials();
  }

  private createLampLightPool(): void {
    for (let i = 0; i < LAMP_LIGHT_POOL_SIZE; i++) {
      const pointLight = new PointLight(`pooledLampLight_${i}`, new Vector3(0, -100, 0), this.scene);
      pointLight.diffuse = new Color3(1.0, 0.68, 0.34);
      pointLight.specular = new Color3(0.85, 0.58, 0.3);
      pointLight.intensity = 0;
      pointLight.range = 18;
      this.lampLightPool.push(pointLight);
    }
  }

  private createGameplayAccentLanterns(): void {
    const poleMat = new PBRMaterial('rustedLampPoleMat', this.scene);
    poleMat.albedoColor = new Color3(0.22, 0.2, 0.19);
    poleMat.roughness = 0.85;
    poleMat.metallic = 0.45;
    poleMat.maxSimultaneousLights = 5;
    poleMat.freeze();
    this.lampPoleMat = poleMat;

    const bulbMat = new StandardMaterial('warmLanternBulbMat', this.scene);
    bulbMat.disableLighting = true;
    bulbMat.emissiveColor = new Color3(1.0, 0.72, 0.36);
    bulbMat.freeze();
    this.lampBulbMat = bulbMat;

    // 1. Roadside abandoned streetlamp illuminating the road & vehicles
    this.addLampFixture('roadsideLamp', new Vector3(-4.6, 0, 2.2), 3.7, 3.2, 20, 0.4, true);

    // 2. Hanging porch lantern right above the abandoned house front door
    this.addLampFixture('housePorchLantern', new Vector3(7.45, 0, 12.25), 2.75, 2.9, 15, 2.1, false);
  }

  public dispose(): void {
    if (this.pendingRefreezeObserver) {
      this.scene.onAfterRenderObservable.remove(this.pendingRefreezeObserver);
      this.pendingRefreezeObserver = null;
    }
    this.pendingRefreezeMaterials = [];
    this.playerRimLight?.dispose();
    this.playerRimLight = null;
    for (const light of this.lampLightPool) {
      light.dispose();
    }
    this.lampLightPool.length = 0;
    this.lampFixtures.length = 0;
    this.shadowGenerator?.dispose();
    this.skyDome?.dispose();
    this.skyMat?.dispose();
    this.skyTexture?.dispose();
    this.moonMesh?.dispose();
    this.moonHalo?.dispose();
  }
}
