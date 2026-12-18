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
const EXTERIOR_FOG_COLOR = new Color3(0.14, 0.19, 0.27);
const INTERIOR_FOG_COLOR = new Color3(0.032, 0.04, 0.055);
const LIGHTNING_FOG_COLOR = new Color3(0.42, 0.54, 0.72);

export class NightAtmosphereSystem {
  private readonly scene: Scene;
  private skyDome: Mesh | null = null;
  private skyMat: StandardMaterial | null = null;
  private skyTexture: DynamicTexture | null = null;
  private cloudDome: Mesh | null = null;
  private cloudMat: StandardMaterial | null = null;
  private cloudTexture: DynamicTexture | null = null;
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

  private exteriorFogDensity = 0.0135;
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
    this.createDriftingCloudDome();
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
      this.playerRimLight.diffuse = new Color3(0.76, 0.88, 1.0);
      this.playerRimLight.specular = new Color3(0.84, 0.94, 1.0);
      this.playerRimLight.intensity = 0.9;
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

    // Gently drift moonlit clouds across the starry sky dome
    if (this.cloudDome) {
      this.cloudDome.rotation.y += dt * 0.01;
    }

    this.syncLightingAndFog();
    this.updatePooledLampLights(focusPos);
  }

  private syncLightingAndFog(): void {
    const b = this.interiorBlend;
    const flashBoost = this.lightningFlash * (1 - b * 0.65);

    // Readable moonlit exterior (1.15 ambient / 2.85 moon) transitioning to moody interior (0.36 ambient)
    if (this.ambientSky) {
      this.ambientSky.intensity = 1.15 * (1 - b) + 0.36 * b + flashBoost * 0.7;
    }
    if (this.moonLight) {
      this.moonLight.intensity = 2.85 * (1 - b) + 0.32 * b + flashBoost * 1.65;
    }
    if (this.playerRimLight) {
      this.playerRimLight.intensity = 0.9 * (1 - b * 0.6) + flashBoost * 0.35;
    }

    if (this.skyMat) {
      const skyFlash = this.lightningFlash;
      this.skyMat.emissiveColor.set(0.32 * skyFlash, 0.44 * skyFlash, 0.65 * skyFlash);
    }
    if (this.cloudMat) {
      // StandardMaterial adds emissiveColor onto emissiveTexture; keep 0 at rest and boost on lightning
      const cFlash = this.lightningFlash;
      this.cloudMat.emissiveColor.set(0.35 * cFlash, 0.45 * cFlash, 0.62 * cFlash);
    }

    Color3.LerpToRef(EXTERIOR_FOG_COLOR, INTERIOR_FOG_COLOR, b, this.scratchFogColor);
    Color3.LerpToRef(
      this.scratchFogColor,
      LIGHTNING_FOG_COLOR,
      flashBoost * 0.42,
      this.scene.fogColor,
    );
    this.scene.fogDensity = this.exteriorFogDensity * (1 - b) + 0.036 * b;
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
    this.scene.ambientColor = new Color3(0.18, 0.23, 0.31);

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
    img.vignetteColor = new Color4(0.02, 0.03, 0.055, 1);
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

    // Rich midnight-blue gradient fading to a softly lit moonlit horizon
    const grad = ctx.createLinearGradient(0, 0, 0, textureHeight);
    grad.addColorStop(0.0, '#071124');
    grad.addColorStop(0.26, '#0f1f3d');
    grad.addColorStop(0.45, '#1c3356');
    grad.addColorStop(0.52, '#274266');
    grad.addColorStop(0.62, '#162438');
    grad.addColorStop(1.0, '#0a101a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, textureWidth, textureHeight);

    let seed = 90210;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Subtle Milky Way nebula glow ribbon across upper sky
    for (let i = 0; i < 36; i++) {
      const t = i / 36;
      const cx = t * textureWidth;
      const cy = (0.14 + Math.sin(t * Math.PI * 2) * 0.09 + (rand() - 0.5) * 0.05) * textureHeight;
      const rx = (0.05 + rand() * 0.07) * textureWidth;
      const ry = (0.02 + rand() * 0.035) * textureHeight;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(rx, ry);
      const mwGrad = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1);
      mwGrad.addColorStop(0, 'rgba(155, 192, 245, 0.065)');
      mwGrad.addColorStop(1, 'rgba(155, 192, 245, 0)');
      ctx.fillStyle = mwGrad;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Crisp multi-magnitude stars + bright star halos clearly visible on mobile AMOLED
    const starCount = textureWidth >= 2048 ? 1700 : 1150;
    for (let i = 0; i < starCount; i++) {
      const x = rand() * textureWidth;
      const yNorm = Math.pow(rand(), 0.78) * 0.47;
      const y = yNorm * textureHeight;

      const horizonFade = Math.max(0.25, 1 - yNorm / 0.49);
      const isHeroStar = rand() > 0.93;
      const brightness = (isHeroStar ? 0.95 : 0.45 + rand() * 0.5) * horizonFade;
      const radius = isHeroStar ? 2.1 : rand() > 0.65 ? 1.35 : 0.85;

      const tint = rand();
      const rgb =
        tint > 0.75
          ? '195, 224, 255'
          : tint < 0.16
            ? '255, 236, 204'
            : '242, 248, 255';

      if (isHeroStar) {
        const glow = ctx.createRadialGradient(x, y, 0.5, x, y, radius * 3.2);
        glow.addColorStop(0, `rgba(${rgb}, ${(brightness * 0.65).toFixed(3)})`);
        glow.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, y, radius * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = `rgba(${rgb}, ${brightness.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    skyTex.update(false);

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

  /**
   * Single-draw-call translucent cloud layer that gently drifts across the starry night sky.
   */
  private createDriftingCloudDome(): void {
    const w = 1024;
    const h = 512;
    const cloudTex = new DynamicTexture('nightCloudsTex', { width: w, height: h }, this.scene, false);
    this.cloudTexture = cloudTex;
    const ctx = cloudTex.getContext();
    ctx.clearRect(0, 0, w, h);

    let seed = 64123;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Paint layered silver-blue moonlit cloud banks in the upper hemisphere
    for (let i = 0; i < 42; i++) {
      const baseX = rand() * w;
      const baseY = (0.1 + rand() * 0.34) * h;
      const puffCount = 4 + Math.floor(rand() * 5);

      for (let p = 0; p < puffCount; p++) {
        const px = baseX + (rand() - 0.5) * 140;
        const py = baseY + (rand() - 0.5) * 26;
        const rx = 44 + rand() * 78;
        const ry = 14 + rand() * 24;
        const alpha = 0.14 + rand() * 0.16;

        // Draw wrapped horizontally so there is no visible seam on the sphere
        for (const wrapOffset of [-w, 0, w]) {
          const cx = px + wrapOffset;
          if (cx + rx < 0 || cx - rx > w) continue;
          ctx.save();
          ctx.translate(cx, py);
          ctx.scale(rx, ry);
          const grad = ctx.createRadialGradient(0, -0.2, 0.08, 0, 0, 1);
          grad.addColorStop(0.0, `rgba(182, 206, 238, ${alpha.toFixed(3)})`);
          grad.addColorStop(0.55, `rgba(116, 146, 186, ${(alpha * 0.72).toFixed(3)})`);
          grad.addColorStop(1.0, 'rgba(72, 96, 134, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(0, 0, 1, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    cloudTex.hasAlpha = true;
    cloudTex.update(false);

    const cloudMat = new StandardMaterial('nightCloudsMat', this.scene);
    cloudMat.disableLighting = true;
    cloudMat.emissiveTexture = cloudTex;
    cloudMat.opacityTexture = cloudTex;
    cloudMat.emissiveColor = new Color3(0, 0, 0);
    cloudMat.alpha = 0.72;
    cloudMat.disableDepthWrite = true;
    cloudMat.backFaceCulling = false;
    cloudMat.fogEnabled = false;
    this.cloudMat = cloudMat;

    const cloudDome = MeshBuilder.CreateSphere(
      'nightCloudDome',
      { diameter: 270, segments: 20, sideOrientation: Mesh.BACKSIDE },
      this.scene,
    );
    cloudDome.material = cloudMat;
    cloudDome.infiniteDistance = true;
    cloudDome.isPickable = false;
    cloudDome.applyFog = false;
    cloudDome.renderingGroupId = 0;
    this.cloudDome = cloudDome;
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
    baseGrad.addColorStop(0.0, '#ffffff');
    baseGrad.addColorStop(0.68, '#eaf2fc');
    baseGrad.addColorStop(0.92, '#c4d2e6');
    baseGrad.addColorStop(0.97, 'rgba(186, 206, 232, 0.72)');
    baseGrad.addColorStop(1.0, 'rgba(186, 206, 232, 0)');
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
    hGrad.addColorStop(0.0, 'rgba(220, 236, 255, 0.65)');
    hGrad.addColorStop(0.32, 'rgba(150, 188, 240, 0.32)');
    hGrad.addColorStop(0.68, 'rgba(98, 138, 204, 0.1)');
    hGrad.addColorStop(1.0, 'rgba(98, 138, 204, 0)');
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
      { size: NIGHT_ATMOSPHERE_CONFIG.MOON_DIAMETER * 3.2 },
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
    this.ambientSky.intensity = 1.15;
    this.ambientSky.diffuse = new Color3(0.56, 0.7, 0.92);
    this.ambientSky.groundColor = new Color3(0.3, 0.36, 0.46);

    const lightDirObj = computeMoonlightDirection(
      NIGHT_ATMOSPHERE_CONFIG.MOON_SKY_DIR_X,
      NIGHT_ATMOSPHERE_CONFIG.MOON_SKY_DIR_Y,
      NIGHT_ATMOSPHERE_CONFIG.MOON_SKY_DIR_Z,
    );
    const lightDir = new Vector3(lightDirObj.x, lightDirObj.y, lightDirObj.z);

    this.moonLight = new DirectionalLight('moonDirectionalLight', lightDir, this.scene);
    this.moonLight.position = lightDir.scale(-46);
    this.moonLight.intensity = 2.85;
    this.moonLight.diffuse = new Color3(0.84, 0.91, 1.0);
    this.moonLight.specular = new Color3(0.72, 0.84, 0.98);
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
      this.shadowGenerator.bias = 0.00035;
      this.shadowGenerator.normalBias = 0.008;
      this.shadowGenerator.setDarkness(0.24);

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
      pointLight.diffuse = new Color3(1.0, 0.72, 0.38);
      pointLight.specular = new Color3(0.88, 0.62, 0.34);
      pointLight.intensity = 0;
      pointLight.range = 20;
      this.lampLightPool.push(pointLight);
    }
  }

  private createGameplayAccentLanterns(): void {
    const poleMat = new PBRMaterial('rustedLampPoleMat', this.scene);
    poleMat.albedoColor = new Color3(0.26, 0.24, 0.23);
    poleMat.roughness = 0.85;
    poleMat.metallic = 0.45;
    poleMat.maxSimultaneousLights = 5;
    poleMat.freeze();
    this.lampPoleMat = poleMat;

    const bulbMat = new StandardMaterial('warmLanternBulbMat', this.scene);
    bulbMat.disableLighting = true;
    bulbMat.emissiveColor = new Color3(1.0, 0.76, 0.4);
    bulbMat.freeze();
    this.lampBulbMat = bulbMat;

    this.addLampFixture('roadsideLamp', new Vector3(-4.6, 0, 2.2), 3.7, 3.8, 22, 0.4, true);
    this.addLampFixture('housePorchLantern', new Vector3(7.45, 0, 12.25), 2.75, 3.4, 17, 2.1, false);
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
    this.cloudDome?.dispose();
    this.cloudMat?.dispose();
    this.cloudTexture?.dispose();
    this.skyDome?.dispose();
    this.skyMat?.dispose();
    this.skyTexture?.dispose();
    this.moonMesh?.dispose();
    this.moonHalo?.dispose();
  }
}
