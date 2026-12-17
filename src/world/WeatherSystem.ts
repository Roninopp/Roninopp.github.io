import { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import type { GraphicsPreset } from '../config/graphicsPresets';
import { isPointInsideHorizontalBounds, type HorizontalBounds } from './zoneLightingMath';

interface RainDrop {
  offsetX: number;
  offsetZ: number;
  y: number;
  speed: number;
}

const RAIN_RADIUS = 16;
const RAIN_HEIGHT = 12;

/**
 * Single-draw-call GPU-friendly rain streak field around the player with roof exclusion
 * and subtle distant thunderstorm lightning flashes.
 */
export class WeatherSystem {
  private readonly scene: Scene;
  private readonly roofExclusionBounds: HorizontalBounds;
  private rainMesh: Mesh | null = null;
  private rainDrops: RainDrop[] = [];
  private matrixBuffer: Float32Array = new Float32Array(0);
  private lightningEnabled = true;

  private readonly scratchScale = new Vector3(1, 1, 1);
  private readonly scratchPos = new Vector3();
  private readonly scratchMatrix = new Matrix();
  private readonly rainTiltQuat = Quaternion.RotationYawPitchRoll(0, 0.08, -0.05);

  private lightningTimer = 14;
  private lightningIntensity = 0;

  constructor(scene: Scene, roofExclusionBounds: HorizontalBounds) {
    this.scene = scene;
    this.roofExclusionBounds = roofExclusionBounds;
  }

  public build(preset: GraphicsPreset): void {
    const rainMat = new StandardMaterial('rainStreakMat', this.scene);
    rainMat.disableLighting = true;
    rainMat.emissiveColor = new Color3(0.68, 0.78, 0.92);
    rainMat.alpha = 0.28;
    rainMat.disableDepthWrite = true;
    rainMat.freeze();

    const dropMesh = MeshBuilder.CreateBox(
      'rainStreakThinInst',
      { width: 0.016, height: 0.72, depth: 0.016 },
      this.scene,
    );
    dropMesh.material = rainMat;
    dropMesh.isPickable = false;
    dropMesh.alwaysSelectAsActiveMesh = true;
    this.rainMesh = dropMesh;

    this.applyGraphicsPreset(preset);
  }

  public applyGraphicsPreset(preset: GraphicsPreset): void {
    this.lightningEnabled = preset.lightningEnabled;
    if (!this.lightningEnabled) {
      this.lightningIntensity = 0;
    }

    const count = preset.rainStreakCount;
    this.rainDrops = [];
    for (let i = 0; i < count; i++) {
      this.rainDrops.push({
        offsetX: (Math.random() * 2 - 1) * RAIN_RADIUS,
        offsetZ: (Math.random() * 2 - 1) * RAIN_RADIUS,
        y: Math.random() * RAIN_HEIGHT,
        speed: 13.5 + Math.random() * 4.5,
      });
    }

    this.matrixBuffer = new Float32Array(count * 16);
    if (this.rainMesh) {
      this.rainMesh.thinInstanceSetBuffer('matrix', this.matrixBuffer, 16, false);
    }
  }

  public update(dt: number, focusPos: Vector3): number {
    this.updateRainField(dt, focusPos);
    return this.updateLightning(dt);
  }

  private updateRainField(dt: number, focusPos: Vector3): void {
    if (!this.rainMesh || this.rainDrops.length === 0) return;

    for (let i = 0; i < this.rainDrops.length; i++) {
      const drop = this.rainDrops[i];
      drop.y -= drop.speed * dt;
      if (drop.y < 0.25) {
        drop.y = RAIN_HEIGHT + Math.random() * 2.0;
        drop.offsetX = (Math.random() * 2 - 1) * RAIN_RADIUS;
        drop.offsetZ = (Math.random() * 2 - 1) * RAIN_RADIUS;
      }

      const wx = focusPos.x + drop.offsetX;
      const wz = focusPos.z + drop.offsetZ;

      // Never let rain streaks fall inside the abandoned house roof footprint
      if (isPointInsideHorizontalBounds(wx, wz, this.roofExclusionBounds, 0.15)) {
        this.scratchScale.set(0, 0, 0);
        this.scratchPos.set(wx, -10, wz);
      } else {
        this.scratchScale.set(1, 1, 1);
        this.scratchPos.set(wx, focusPos.y + drop.y, wz);
      }

      Matrix.ComposeToRef(
        this.scratchScale,
        this.rainTiltQuat,
        this.scratchPos,
        this.scratchMatrix,
      );
      this.scratchMatrix.copyToArray(this.matrixBuffer, i * 16);
    }

    this.rainMesh.thinInstanceBufferUpdated('matrix');
  }

  private updateLightning(dt: number): number {
    if (!this.lightningEnabled) return 0;

    if (this.lightningIntensity > 0) {
      this.lightningIntensity = Math.max(0, this.lightningIntensity - dt * 4.8);
    }

    this.lightningTimer -= dt;
    if (this.lightningTimer <= 0) {
      this.lightningIntensity = 0.55 + Math.random() * 0.45;
      this.lightningTimer = 14 + Math.random() * 16;
    }

    return this.lightningIntensity;
  }

  public dispose(): void {
    this.rainMesh?.dispose();
    this.rainMesh = null;
    this.rainDrops = [];
  }
}
