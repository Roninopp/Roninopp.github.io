import { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import type { GraphicsPreset } from '../config/graphicsPresets';
import { isPointInsideHorizontalBounds, type HorizontalBounds } from './zoneLightingMath';
import { evaluateDoubleFlashLightning, wrapWorldCoordinate } from './weatherMath';

interface RainDrop {
  worldX: number;
  worldZ: number;
  y: number;
  speed: number;
  lengthScale: number;
  widthScale: number;
  halfExtent: number;
}

interface GroundSplash {
  x: number;
  z: number;
  age: number;
  duration: number;
  maxScale: number;
  active: boolean;
}

const INNER_RAIN_HALF_EXTENT = 8.5;
const OUTER_RAIN_HALF_EXTENT = 19.0;
const RAIN_HEIGHT = 12.5;
const WIND_DRIFT_X = 0.65;
const WIND_DRIFT_Z = -0.35;

/**
 * World-space wrapped rain streak field (denser near the player) + single-draw-call
 * ground splash ripples with house roof exclusion, plus quick double-flash lightning.
 */
export class WeatherSystem {
  private readonly scene: Scene;
  private readonly roofExclusionBounds: HorizontalBounds;
  private rainMesh: Mesh | null = null;
  private splashMesh: Mesh | null = null;
  private rainDrops: RainDrop[] = [];
  private splashes: GroundSplash[] = [];
  private rainMatrixBuffer: Float32Array = new Float32Array(0);
  private splashMatrixBuffer: Float32Array = new Float32Array(0);
  private splashCursor = 0;

  private userLightningEnabled = true;
  private lightningCooldown = 16;
  private lightningActive = false;
  private lightningElapsed = 0;

  private readonly scratchScale = new Vector3(1, 1, 1);
  private readonly scratchPos = new Vector3();
  private readonly scratchMatrix = new Matrix();
  private readonly rainTiltQuat = Quaternion.RotationYawPitchRoll(0, 0.055, -0.07);
  private readonly flatSplashQuat = Quaternion.RotationYawPitchRoll(0, Math.PI * 0.5, 0);

  constructor(scene: Scene, roofExclusionBounds: HorizontalBounds) {
    this.scene = scene;
    this.roofExclusionBounds = roofExclusionBounds;
  }

  public build(preset: GraphicsPreset): void {
    const rainMat = new StandardMaterial('rainStreakMat', this.scene);
    rainMat.disableLighting = true;
    rainMat.emissiveColor = new Color3(0.72, 0.82, 0.95);
    rainMat.alpha = 0.34;
    rainMat.disableDepthWrite = true;
    rainMat.freeze();

    // Thinner, shorter base raindrop streak scaled randomly per drop for natural variety
    const dropMesh = MeshBuilder.CreateBox(
      'rainStreakThinInst',
      { width: 0.007, height: 0.36, depth: 0.007 },
      this.scene,
    );
    dropMesh.material = rainMat;
    dropMesh.isPickable = false;
    dropMesh.alwaysSelectAsActiveMesh = true;
    this.rainMesh = dropMesh;

    this.createSplashMesh();
    this.applyGraphicsPreset(preset);
  }

  public applyGraphicsPreset(preset: GraphicsPreset): void {
    const count = preset.rainStreakCount;
    const innerCount = Math.round(count * 0.6);

    this.rainDrops = [];
    for (let i = 0; i < count; i++) {
      const isInner = i < innerCount;
      const halfExtent = isInner ? INNER_RAIN_HALF_EXTENT : OUTER_RAIN_HALF_EXTENT;
      this.rainDrops.push({
        worldX: (Math.random() * 2 - 1) * halfExtent,
        worldZ: (Math.random() * 2 - 1) * halfExtent,
        y: Math.random() * RAIN_HEIGHT,
        speed: isInner ? 14.0 + Math.random() * 5.0 : 12.5 + Math.random() * 4.5,
        lengthScale: 0.65 + Math.random() * 0.8,
        widthScale: 0.75 + Math.random() * 0.45,
        halfExtent,
      });
    }

    this.rainMatrixBuffer = new Float32Array(count * 16);
    if (this.rainMesh) {
      this.rainMesh.thinInstanceSetBuffer('matrix', this.rainMatrixBuffer, 16, false);
    }

    const splashCount = Math.max(40, Math.min(96, Math.round(count * 0.28)));
    this.splashes = [];
    for (let i = 0; i < splashCount; i++) {
      this.splashes.push({
        x: 0,
        z: 0,
        age: 1,
        duration: 0.22,
        maxScale: 0.16,
        active: false,
      });
    }
    this.splashCursor = 0;
    this.splashMatrixBuffer = new Float32Array(splashCount * 16);
    if (this.splashMesh) {
      this.splashMesh.thinInstanceSetBuffer('matrix', this.splashMatrixBuffer, 16, false);
    }
  }

  public setLightningEnabled(enabled: boolean): void {
    this.userLightningEnabled = enabled;
    if (!enabled) {
      this.lightningActive = false;
      this.lightningElapsed = 0;
    }
  }

  public update(dt: number, focusPos: Vector3): number {
    this.updateRainField(dt, focusPos);
    this.updateGroundSplashes(dt);
    return this.updateLightning(dt);
  }

  private createSplashMesh(): void {
    const splashTex = new DynamicTexture('rainSplashRingTex', { width: 64, height: 64 }, this.scene, false);
    const ctx = splashTex.getContext();
    ctx.clearRect(0, 0, 64, 64);

    // Soft concentric splash ripple ring + tiny center impact dot
    ctx.strokeStyle = 'rgba(205, 224, 248, 0.75)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(32, 32, 22, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(220, 236, 255, 0.55)';
    ctx.beginPath();
    ctx.arc(32, 32, 5, 0, Math.PI * 2);
    ctx.fill();

    splashTex.hasAlpha = true;
    splashTex.update(false);

    const splashMat = new StandardMaterial('rainSplashMat', this.scene);
    splashMat.disableLighting = true;
    splashMat.emissiveTexture = splashTex;
    splashMat.opacityTexture = splashTex;
    splashMat.alpha = 0.45;
    splashMat.disableDepthWrite = true;
    splashMat.backFaceCulling = false;
    splashMat.freeze();

    const mesh = MeshBuilder.CreatePlane('rainSplashThinInst', { size: 1.0 }, this.scene);
    mesh.material = splashMat;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    this.splashMesh = mesh;
  }

  private updateRainField(dt: number, focusPos: Vector3): void {
    if (!this.rainMesh || this.rainDrops.length === 0) return;

    for (let i = 0; i < this.rainDrops.length; i++) {
      const drop = this.rainDrops[i];
      drop.worldX += WIND_DRIFT_X * dt;
      drop.worldZ += WIND_DRIFT_Z * dt;
      drop.y -= drop.speed * dt;

      const wx = wrapWorldCoordinate(drop.worldX, focusPos.x, drop.halfExtent);
      const wz = wrapWorldCoordinate(drop.worldZ, focusPos.z, drop.halfExtent);
      drop.worldX = wx;
      drop.worldZ = wz;

      const underRoof = isPointInsideHorizontalBounds(wx, wz, this.roofExclusionBounds, 0.15);

      if (drop.y <= 0.12) {
        // Trigger a subtle ground splash ripple where drops strike outside the roof
        if (!underRoof && drop.halfExtent === INNER_RAIN_HALF_EXTENT && Math.random() < 0.65) {
          this.spawnSplash(wx, wz);
        }
        drop.y = RAIN_HEIGHT + Math.random() * 2.4;
      }

      if (underRoof) {
        this.scratchScale.set(0, 0, 0);
        this.scratchPos.set(wx, -10, wz);
      } else {
        this.scratchScale.set(drop.widthScale, drop.lengthScale, drop.widthScale);
        this.scratchPos.set(wx, drop.y, wz);
      }

      Matrix.ComposeToRef(
        this.scratchScale,
        this.rainTiltQuat,
        this.scratchPos,
        this.scratchMatrix,
      );
      this.scratchMatrix.copyToArray(this.rainMatrixBuffer, i * 16);
    }

    this.rainMesh.thinInstanceBufferUpdated('matrix');
  }

  private spawnSplash(x: number, z: number): void {
    if (this.splashes.length === 0) return;
    const splash = this.splashes[this.splashCursor];
    this.splashCursor = (this.splashCursor + 1) % this.splashes.length;

    splash.x = x;
    splash.z = z;
    splash.age = 0;
    splash.duration = 0.16 + Math.random() * 0.12;
    splash.maxScale = 0.14 + Math.random() * 0.12;
    splash.active = true;
  }

  private updateGroundSplashes(dt: number): void {
    if (!this.splashMesh || this.splashes.length === 0) return;

    for (let i = 0; i < this.splashes.length; i++) {
      const s = this.splashes[i];
      if (!s.active) {
        this.scratchScale.set(0, 0, 0);
        this.scratchPos.set(0, -10, 0);
      } else {
        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          this.scratchScale.set(0, 0, 0);
          this.scratchPos.set(0, -10, 0);
        } else {
          const progress = s.age / s.duration;
          // Quick expansion peak followed by shrink-out so ripples disappear softly
          const envelope = progress < 0.72 ? progress / 0.72 : (1 - progress) / 0.28;
          const size = Math.max(0.02, s.maxScale * (0.25 + 0.75 * envelope));
          this.scratchScale.set(size, size, size);
          this.scratchPos.set(s.x, 0.042, s.z);
        }
      }

      Matrix.ComposeToRef(
        this.scratchScale,
        this.flatSplashQuat,
        this.scratchPos,
        this.scratchMatrix,
      );
      this.scratchMatrix.copyToArray(this.splashMatrixBuffer, i * 16);
    }

    this.splashMesh.thinInstanceBufferUpdated('matrix');
  }

  private updateLightning(dt: number): number {
    if (!this.userLightningEnabled) return 0;

    if (this.lightningActive) {
      this.lightningElapsed += dt;
      const sample = evaluateDoubleFlashLightning(this.lightningElapsed);
      if (sample.finished) {
        this.lightningActive = false;
        this.lightningElapsed = 0;
        // Generous cooldown (18-32s) ensures atmospheric storm flashes with zero rapid strobing
        this.lightningCooldown = 18 + Math.random() * 14;
        return 0;
      }
      return sample.intensity;
    }

    this.lightningCooldown -= dt;
    if (this.lightningCooldown <= 0) {
      this.lightningActive = true;
      this.lightningElapsed = 0;
    }

    return 0;
  }

  public dispose(): void {
    this.rainMesh?.dispose();
    this.rainMesh = null;
    this.splashMesh?.dispose();
    this.splashMesh = null;
    this.rainDrops = [];
    this.splashes = [];
  }
}
