import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { CAMERA_CONFIG } from '../config/gameConstants';
import type { PhysicsManager } from '../core/PhysicsManager';

/**
 * Third-person-only follow camera driven by isolated touch/mouse look deltas,
 * with 2X optical scope aiming zoom, recoil kick, and Havok raycast wall collision avoidance.
 */
export class CameraRig {
  public readonly camera: FreeCamera;
  private readonly physicsManager: PhysicsManager;

  private yaw = 0;
  private pitch = 0.24;
  private targetDistance: number = CAMERA_CONFIG.DEFAULT_DISTANCE;
  private currentDistance: number = CAMERA_CONFIG.DEFAULT_DISTANCE;
  private currentShoulderOffset: number = CAMERA_CONFIG.SHOULDER_RIGHT_OFFSET;
  private isAiming = false;

  private readonly smoothedTarget = new Vector3(0, 1.5, 0);
  private readonly shoulderTarget = new Vector3();
  private readonly desiredCameraPos = new Vector3();
  private initializedTarget = false;

  constructor(scene: Scene, physicsManager: PhysicsManager) {
    this.physicsManager = physicsManager;

    this.camera = new FreeCamera('thirdPersonCamera', new Vector3(0, 2.5, -5), scene);
    this.camera.minZ = 0.2;
    this.camera.maxZ = 190;
    this.camera.fov = CAMERA_CONFIG.DEFAULT_FOV;
    // Camera inputs are managed exclusively by InputManager + TouchControlsUI to avoid touch conflicts
    this.camera.inputs.clear();
  }

  public getYaw(): number {
    return this.yaw;
  }

  public setAiming(aiming: boolean): void {
    this.isAiming = aiming;
  }

  public addRecoil(pitchDeltaRad: number, yawDeltaRad: number): void {
    this.yaw += yawDeltaRad;
    this.pitch = Math.max(
      CAMERA_CONFIG.MIN_PITCH_RAD,
      Math.min(CAMERA_CONFIG.MAX_PITCH_RAD, this.pitch + pitchDeltaRad),
    );
  }

  public update(
    dt: number,
    anchorPosition: Vector3,
    lookDeltaX: number,
    lookDeltaY: number,
    zoomDelta: number,
  ): void {
    // Finer thumb sensitivity while zoomed into the 2X pistol scope
    const sensScale = this.isAiming ? 0.45 : 1.0;
    this.yaw += lookDeltaX * CAMERA_CONFIG.LOOK_SENSITIVITY * sensScale;
    this.pitch = Math.max(
      CAMERA_CONFIG.MIN_PITCH_RAD,
      Math.min(
        CAMERA_CONFIG.MAX_PITCH_RAD,
        this.pitch + lookDeltaY * CAMERA_CONFIG.LOOK_SENSITIVITY * sensScale,
      ),
    );

    if (!this.isAiming) {
      this.targetDistance = Math.max(
        CAMERA_CONFIG.MIN_DISTANCE,
        Math.min(CAMERA_CONFIG.MAX_DISTANCE, this.targetDistance + zoomDelta),
      );
    }

    if (!this.initializedTarget) {
      this.smoothedTarget.copyFrom(anchorPosition);
      this.initializedTarget = true;
    } else {
      const followBlend = 1 - Math.exp(-CAMERA_CONFIG.FOLLOW_SMOOTHNESS * dt);
      Vector3.LerpToRef(this.smoothedTarget, anchorPosition, followBlend, this.smoothedTarget);
    }

    const aimBlend = 1 - Math.exp(-14 * dt);
    const goalShoulder = this.isAiming
      ? CAMERA_CONFIG.AIM_SHOULDER_RIGHT_OFFSET
      : CAMERA_CONFIG.SHOULDER_RIGHT_OFFSET;
    this.currentShoulderOffset += (goalShoulder - this.currentShoulderOffset) * aimBlend;

    const goalFov = this.isAiming ? CAMERA_CONFIG.AIM_FOV : CAMERA_CONFIG.DEFAULT_FOV;
    this.camera.fov += (goalFov - this.camera.fov) * aimBlend;

    const sinYaw = Math.sin(this.yaw);
    const cosYaw = Math.cos(this.yaw);
    const cosPitch = Math.cos(this.pitch);
    const sinPitch = Math.sin(this.pitch);

    this.shoulderTarget.set(
      this.smoothedTarget.x + cosYaw * this.currentShoulderOffset,
      this.smoothedTarget.y,
      this.smoothedTarget.z - sinYaw * this.currentShoulderOffset,
    );

    const desiredDist = this.isAiming ? CAMERA_CONFIG.AIM_DISTANCE : this.targetDistance;
    const backX = -sinYaw * cosPitch;
    const backY = sinPitch;
    const backZ = -cosYaw * cosPitch;

    this.desiredCameraPos.set(
      this.shoulderTarget.x + backX * desiredDist,
      this.shoulderTarget.y + backY * desiredDist,
      this.shoulderTarget.z + backZ * desiredDist,
    );

    // Prevent camera clipping through the house, obstacles, or ground
    let allowedDistance = desiredDist;
    const hit = this.physicsManager.raycast(this.shoulderTarget, this.desiredCameraPos);
    if (hit && hit.hasHit) {
      const hitDist = Vector3.Distance(this.shoulderTarget, hit.hitPointWorld);
      allowedDistance = Math.max(0.75, hitDist - CAMERA_CONFIG.COLLISION_BUFFER);
    }

    const distBlend = allowedDistance < this.currentDistance ? 24 : 10;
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
