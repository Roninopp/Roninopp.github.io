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
      this.cloudDome.rotation.y += dt * 0.008;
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
      const cFlash = this.lightningFlash;
      this.cloudMat.emissiveColor.set(0.75 + 0.35 * cFlash, 0.84 + 0.32 * cFlash, 0.96 + 0.25 * cFlash);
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

  private updatePooled
