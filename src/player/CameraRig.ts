import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { CAMERA_CONFIG } from '../config/gameConstants';
import type { PhysicsManager } from '../core/PhysicsManager';

/**
 * Third-person-only follow camera driven by isolated touch/mouse look deltas
 * with Havok physics raycast collision avoidance.
 */
export class CameraRig {
  public readonly camera: FreeCamera;
  private readonly physicsManager: PhysicsManager;

  private yaw = 0;
  private pitch = 0.24;
  private targetDistance: number = CAMERA_CONFIG.DEFAULT_DISTANCE;
  private currentDistance: number = CAMERA_CONFIG.DEFAULT_DISTANCE;

  private readonly smoothedTarget = new Vector3(0, 1.5, 0);
  private readonly shoulderTarget = new Vector3();
  private readonly desiredCameraPos = new Vector3();
  private initializedTarget = false;

  constructor(scene: Scene, physicsManager: PhysicsManager) {
    this.physicsManager = physicsManager;

    this.camera = new FreeCamera('thirdPersonCamera', new Vector3(0, 2.5, -5), scene);
    this.camera.minZ = 0.2;
    this.camera.maxZ = 190;
    this.camera.fov = 0.88;
    // Camera inputs are managed exclusively by InputManager + TouchControlsUI to avoid touch conflicts
    this.camera.inputs.clear();
  }

  public getYaw(): number {
    return this.yaw;
  }

  public update(
    dt: number,
    anchorPosition: Vector3,
    lookDeltaX: number,
    lookDeltaY: number,
    zoomDelta: number,
  ): void {
    this.yaw += lookDeltaX * CAMERA_CONFIG.LOOK_SENSITIVITY;
    this.pitch = Math.max(
      CAMERA_CONFIG.MIN_PITCH_RAD,
      Math.min(CAMERA_CONFIG.MAX_PITCH_RAD, this.pitch + lookDeltaY * CAMERA_CONFIG.LOOK_SENSITIVITY),
    );
    this.targetDistance = Math.max(
      CAMERA_CONFIG.MIN_DISTANCE,
      Math.min(CAMERA_CONFIG.MAX_DISTANCE, this.targetDistance + zoomDelta),
    );

    if (!this.initializedTarget) {
      this.smoothedTarget.copyFrom(anchorPosition);
      this.initializedTarget = true;
    } else {
      const followBlend = 1 - Math.exp(-CAMERA_CONFIG.FOLLOW_SMOOTHNESS * dt);
      Vector3.LerpToRef(this.smoothedTarget, anchorPosition, followBlend, this.smoothedTarget);
    }

    const sinYaw = Math.sin(this.yaw);
    const cosYaw = Math.cos(this.yaw);
    const cosPitch = Math.cos(this.pitch);
    const sinPitch = Math.sin(this.pitch);

    // Subtle over-the-right-shoulder framing for third-person horror readability
    this.shoulderTarget.set(
      this.smoothedTarget.x + cosYaw * CAMERA_CONFIG.SHOULDER_RIGHT_OFFSET,
      this.smoothedTarget.y,
      this.smoothedTarget.z - sinYaw * CAMERA_CONFIG.SHOULDER_RIGHT_OFFSET,
    );

    const backX = -sinYaw * cosPitch;
    const backY = sinPitch;
    const backZ = -cosYaw * cosPitch;

    this.desiredCameraPos.set(
      this.shoulderTarget.x + backX * this.targetDistance,
      this.shoulderTarget.y + backY * this.targetDistance,
      this.shoulderTarget.z + backZ * this.targetDistance,
    );

    // Prevent camera clipping through the house, obstacles, or ground
    let allowedDistance = this.targetDistance;
    const hit = this.physicsManager.raycast(this.shoulderTarget, this.desiredCameraPos);
    if (hit && hit.hasHit) {
      const hitDist = Vector3.Distance(this.shoulderTarget, hit.hitPointWorld);
      allowedDistance = Math.max(0.75, hitDist - CAMERA_CONFIG.COLLISION_BUFFER);
    }

    const distBlend = allowedDistance < this.currentDistance ? 24 : 8;
    this.currentDistance += (allowedDistance - this.currentDistance) * (1 - Math.exp(-distBlend * dt));

    const camY = Math.max(0.32, this.shoulderTarget.y + backY * this.currentDistance);
    this.camera.position.set(
      this.shoulderTarget.x + backX * this.currentDistance,
      camY,
      this.shoulderTarget.z + backZ * this.currentDistance,
    );
    this.camera.setTarget(this.shoulderTarget);
  }

  public dispose(): void {
    this.camera.dispose();
  }
}
