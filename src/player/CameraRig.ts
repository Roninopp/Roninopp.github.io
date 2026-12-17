import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';

export class CameraRig {
  public readonly camera: ArcRotateCamera;

  constructor(scene: Scene, canvas: HTMLCanvasElement) {
    // Third-person over-the-shoulder vantage centered on the Phase 1 spawn point
    this.camera = new ArcRotateCamera(
      'thirdPersonCamera',
      -Math.PI / 2.4,
      Math.PI / 2.8,
      9.5,
      new Vector3(0, 1.5, 0),
      scene,
    );

    this.camera.minZ = 0.2;
    this.camera.maxZ = 190;
    this.camera.fov = 0.85;

    // Prevent camera from dipping below ground or zooming inside the player proxy
    this.camera.lowerBetaLimit = 0.35;
    this.camera.upperBetaLimit = Math.PI / 2 - 0.08;
    this.camera.lowerRadiusLimit = 3.5;
    this.camera.upperRadiusLimit = 22;

    // Touch-friendly sensitivity tuned for mobile screens (Vivo T4 5G)
    this.camera.angularSensibilityX = 1100;
    this.camera.angularSensibilityY = 1100;
    this.camera.pinchPrecision = 38;
    this.camera.wheelPrecision = 20;
    this.camera.inertia = 0.82;

    this.camera.attachControl(canvas, true);
  }

  public dispose(): void {
    this.camera.dispose();
  }
}
