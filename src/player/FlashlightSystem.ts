import { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { SpotLight } from '@babylonjs/core/Lights/spotLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { FLASHLIGHT_CONFIG } from '../config/gameConstants';
import type { GraphicsPreset } from '../config/graphicsPresets';

/**
 * Horror flashlight SpotLight mounted near the survivor's shoulder and smoothly aligned
 * with camera aim. Toggles via intensity & shadow refreshRate to prevent mobile shader stutters.
 */
export class FlashlightSystem {
  private readonly scene: Scene;
  private readonly spotLight: SpotLight;
  private shadowGenerator: ShadowGenerator | null = null;
  private readonly shadowCasters: AbstractMesh[] = [];

  private enabled = true;
  private readonly smoothedDir = new Vector3(0, -0.08, 1);
  private readonly scratchRight = new Vector3();

  constructor(scene: Scene, initialPreset: GraphicsPreset) {
    this.scene = scene;
    this.spotLight = new SpotLight(
      'playerFlashlight',
      new Vector3(0, 1.4, 0),
      new Vector3(0, -0.08, 1),
      FLASHLIGHT_CONFIG.CONE_ANGLE_RAD,
      FLASHLIGHT_CONFIG.EXPONENT,
      scene,
    );
    this.spotLight.diffuse = new Color3(1.0, 0.96, 0.86);
    this.spotLight.specular = new Color3(0.95, 0.92, 0.84);
    this.spotLight.range = FLASHLIGHT_CONFIG.RANGE_METERS;
    this.spotLight.innerAngle = FLASHLIGHT_CONFIG.INNER_ANGLE_RAD;
    this.spotLight.shadowMinZ = 0.45;
    this.spotLight.shadowMaxZ = FLASHLIGHT_CONFIG.RANGE_METERS;
    this.spotLight.intensity = FLASHLIGHT_CONFIG.INTENSITY;

    this.applyGraphicsPreset(initialPreset);
  }

  public registerShadowCasters(meshes: AbstractMesh[]): void {
    for (const mesh of meshes) {
      if (!this.shadowCasters.includes(mesh)) {
        this.shadowCasters.push(mesh);
        this.shadowGenerator?.addShadowCaster(mesh, false);
      }
    }
  }

  public applyGraphicsPreset(preset: GraphicsPreset): void {
    if (this.shadowGenerator) {
      this.shadowGenerator.dispose();
      this.shadowGenerator = null;
    }

    if (!preset.flashlightShadows) return;

    this.shadowGenerator = new ShadowGenerator(preset.flashlightShadowSize, this.spotLight);
    this.shadowGenerator.bias = 0.0005;
    this.shadowGenerator.normalBias = 0.012;
    this.shadowGenerator.setDarkness(0.12);
    if (preset.softShadows) {
      this.shadowGenerator.usePercentageCloserFiltering = true;
      this.shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_LOW;
    }

    for (const caster of this.shadowCasters) {
      this.shadowGenerator.addShadowCaster(caster, false);
    }
    this.syncShadowRefreshRate();
  }

  public toggle(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  public setEnabled(on: boolean): void {
    this.enabled = on;
    this.spotLight.intensity = on ? FLASHLIGHT_CONFIG.INTENSITY : 0;
    this.syncShadowRefreshRate();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public update(dt: number, playerFeetPos: Vector3, isCrouching: boolean, aimDirection: Vector3): void {
    if (!this.enabled) return;

    const blend = 1 - Math.exp(-FLASHLIGHT_CONFIG.AIM_SMOOTHNESS * dt);
    Vector3.LerpToRef(this.smoothedDir, aimDirection, blend, this.smoothedDir);
    if (this.smoothedDir.lengthSquared() > 0.0001) {
      this.smoothedDir.normalize();
    }

    // Offset slightly to the right shoulder & slightly forward so beam never self-shadows on player
    Vector3.CrossToRef(Vector3.UpReadOnly, this.smoothedDir, this.scratchRight);
    if (this.scratchRight.lengthSquared() > 0.0001) {
      this.scratchRight.normalize();
    }

    const mountHeight = isCrouching ? 0.98 : 1.42;
    this.spotLight.position.set(
      playerFeetPos.x + this.scratchRight.x * 0.24 + this.smoothedDir.x * 0.42,
      playerFeetPos.y + mountHeight,
      playerFeetPos.z + this.scratchRight.z * 0.24 + this.smoothedDir.z * 0.42,
    );
    this.spotLight.direction.copyFrom(this.smoothedDir);
  }

  private syncShadowRefreshRate(): void {
    const map = this.shadowGenerator?.getShadowMap();
    if (map) {
      // 1 = every frame when ON, 0 = paused (zero GPU cost) when OFF
      map.refreshRate = this.enabled ? 1 : 0;
    }
  }

  public dispose(): void {
    this.shadowGenerator?.dispose();
    this.shadowGenerator = null;
    this.spotLight.dispose();
    this.shadowCasters.length = 0;
  }
}
