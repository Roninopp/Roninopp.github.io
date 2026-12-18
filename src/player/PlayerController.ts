import {
  CharacterSupportedState,
  PhysicsCharacterController,
} from '@babylonjs/core/Physics/v2/characterController';
import { PhysicsShapeCapsule } from '@babylonjs/core/Physics/v2/physicsShape';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { PLAYER_CONFIG, WORLD_CONFIG } from '../config/gameConstants';
import type { PhysicsManager } from '../core/PhysicsManager';
import type { PlayerLocomotionState } from '../types/events';
import type { CharacterAvatar } from './CharacterAvatar';
import type { PlayerInputState } from './InputManager';
import { computeCameraRelativeDirection, selectMovementSpeed } from './playerMovementMath';
import { PlayerVitals } from './PlayerVitals';

const DOWN_VECTOR = new Vector3(0, -1, 0);
const ZERO_VECTOR = Vector3.Zero();
const PARKED_CAPSULE_POS = new Vector3(0, -40, 0);

export class PlayerController {
  public readonly vitals = new PlayerVitals();

  private readonly controller: PhysicsCharacterController;
  private readonly standingShape: PhysicsShapeCapsule;
  private readonly crouchShape: PhysicsShapeCapsule;
  private readonly avatar: CharacterAvatar;
  private readonly physicsManager: PhysicsManager;

  private readonly currentVelocity = new Vector3();
  private readonly desiredVelocity = new Vector3();
  private readonly feetPosition = new Vector3();
  private readonly visualFeetPosition = new Vector3();
  private readonly spawnCenter: Vector3;

  private isGrounded = true;
  private isCrouching = false;
  private inVehicle = false;
  private verticalVelocity = 0;
  private lastHorizontalSpeed = 0;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private peakFallSpeed = 0;
  private currentState: PlayerLocomotionState = 'idle';

  constructor(
    scene: Scene,
    physicsManager: PhysicsManager,
    avatar: CharacterAvatar,
    spawnFeetPosition: Vector3 = new Vector3(-2.4, 0.05, -2.0),
  ) {
    this.physicsManager = physicsManager;
    this.avatar = avatar;

    const halfStanding = PLAYER_CONFIG.STANDING_HEIGHT * 0.5;
    const radius = PLAYER_CONFIG.CAPSULE_RADIUS;

    this.spawnCenter = new Vector3(
      spawnFeetPosition.x,
      spawnFeetPosition.y + halfStanding,
      spawnFeetPosition.z,
    );

    this.controller = new PhysicsCharacterController(
      this.spawnCenter.clone(),
      {
        capsuleHeight: PLAYER_CONFIG.STANDING_HEIGHT,
        capsuleRadius: radius,
      },
      scene,
    );

    const bottomSegmentY = -(halfStanding - radius);
    const standingTopSegmentY = halfStanding - radius;
    const crouchTopSegmentY = bottomSegmentY + Math.max(0.1, PLAYER_CONFIG.CROUCH_HEIGHT - radius * 2);

    this.standingShape = new PhysicsShapeCapsule(
      new Vector3(0, bottomSegmentY, 0),
      new Vector3(0, standingTopSegmentY, 0),
      radius,
      scene,
    );

    this.crouchShape = new PhysicsShapeCapsule(
      new Vector3(0, bottomSegmentY, 0),
      new Vector3(0, crouchTopSegmentY, 0),
      radius,
      scene,
    );

    this.controller.shape = this.standingShape;
    this.syncFeetPosition();
    this.syncVisualPosition();
  }

  /**
   * Disables foot locomotion and parks the Havok character capsule safely out of collision
   * range while the player is driving a vehicle.
   */
  public enterVehicle(carPosition: Vector3): void {
    this.inVehicle = true;
    this.isCrouching = false;
    this.controller.shape = this.standingShape;
    this.controller.setPosition(PARKED_CAPSULE_POS.clone());
    this.controller.setVelocity(ZERO_VECTOR);
    this.currentVelocity.set(0, 0, 0);
    this.verticalVelocity = 0;
    this.lastHorizontalSpeed = 0;
    this.peakFallSpeed = 0;
    this.currentState = 'idle';
    this.feetPosition.copyFrom(carPosition);
  }

  /**
   * Keeps logical player coordinates aligned with the driven car (for weather, zones & zombies)
   * without moving the parked Havok capsule into the vehicle body.
   */
  public syncVehiclePosition(carPosition: Vector3): void {
    if (!this.inVehicle) return;
    this.feetPosition.copyFrom(carPosition);
  }

  /**
   * Restores the character controller beside the vehicle door at zero velocity.
   */
  public exitVehicleAt(exitFeetPosition: Vector3): void {
    this.inVehicle = false;
    this.isCrouching = false;
    this.controller.shape = this.standingShape;
    const halfStanding = PLAYER_CONFIG.STANDING_HEIGHT * 0.5;
    this.controller.setPosition(
      new Vector3(exitFeetPosition.x, exitFeetPosition.y + halfStanding, exitFeetPosition.z),
    );
    this.controller.setVelocity(ZERO_VECTOR);
    this.currentVelocity.set(0, 0, 0);
    this.verticalVelocity = 0;
    this.lastHorizontalSpeed = 0;
    this.peakFallSpeed = 0;
    this.isGrounded = true;
    this.currentState = 'idle';
    this.syncFeetPosition();
    this.syncVisualPosition();
  }

  public isInVehicle(): boolean {
    return this.inVehicle;
  }

  public update(
    dt: number,
    input: PlayerInputState,
    cameraYaw: number,
    faceCameraForward = false,
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.0001), WORLD_CONFIG.MAX_DELTA_SECONDS);

    if (this.inVehicle || this.vitals.isDead()) {
      this.currentVelocity.set(0, 0, 0);
      this.lastHorizontalSpeed = 0;
      return;
    }

    const support = this.controller.checkSupport(safeDt, DOWN_VECTOR);
    const wasGrounded = this.isGrounded;
    this.isGrounded = support.supportedState === CharacterSupportedState.SUPPORTED;

    if (this.isGrounded) {
      this.coyoteTimer = PLAYER_CONFIG.COYOTE_TIME_SECONDS;
      if (!wasGrounded && this.peakFallSpeed > PLAYER_CONFIG.FALL_DAMAGE_MIN_SPEED) {
        const excess = this.peakFallSpeed - PLAYER_CONFIG.FALL_DAMAGE_MIN_SPEED;
        this.vitals.takeDamage(Math.round(excess * PLAYER_CONFIG.FALL_DAMAGE_MULTIPLIER));
      }
      this.peakFallSpeed = 0;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - safeDt);
      if (this.verticalVelocity < 0) {
        this.peakFallSpeed = Math.max(this.peakFallSpeed, Math.abs(this.verticalVelocity));
      }
    }

    if (input.jumpRequested) {
      this.jumpBufferTimer = PLAYER_CONFIG.JUMP_BUFFER_SECONDS;
    } else {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - safeDt);
    }

    this.updateCrouchState(input.isCrouching);

    const { speed, isSprinting, isWalking } = selectMovementSpeed({
      moveMagnitude: input.moveMagnitude,
      isCrouching: this.isCrouching,
      wantsSprint: input.wantsSprint && !input.wantsAim,
      canSprint: this.vitals.canSprint(),
      forceWalk: input.forceWalk || input.wantsAim,
    });

    const moveDir = computeCameraRelativeDirection(input.moveX, input.moveY, cameraYaw);
    const targetVx = moveDir.x * speed;
    const targetVz = moveDir.z * speed;

    const accel = this.isGrounded
      ? PLAYER_CONFIG.GROUND_ACCELERATION
      : PLAYER_CONFIG.AIR_ACCELERATION;
    const blend = 1 - Math.exp(-accel * safeDt);
    this.currentVelocity.x += (targetVx - this.currentVelocity.x) * blend;
    this.currentVelocity.z += (targetVz - this.currentVelocity.z) * blend;

    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      const canStandIfNeeded = !this.isCrouching || this.hasStandingClearance();
      if (canStandIfNeeded && this.vitals.consumeJumpStamina()) {
        if (this.isCrouching) {
          this.isCrouching = false;
          this.controller.shape = this.standingShape;
        }
        this.verticalVelocity = PLAYER_CONFIG.JUMP_SPEED;
        this.isGrounded = false;
        this.coyoteTimer = 0;
        this.jumpBufferTimer = 0;
      }
    }

    if (this.isGrounded && this.verticalVelocity <= 0) {
      this.verticalVelocity = -0.6;
    } else {
      this.verticalVelocity = Math.max(
        -24,
        this.verticalVelocity + PLAYER_CONFIG.GRAVITY_Y * safeDt,
      );
    }

    this.desiredVelocity.set(this.currentVelocity.x, this.verticalVelocity, this.currentVelocity.z);
    this.controller.setVelocity(this.desiredVelocity);
    this.controller.integrate(safeDt, support, ZERO_VECTOR);

    const postVel = this.controller.getVelocity();
    if (this.verticalVelocity > 0 && postVel.y < this.verticalVelocity - 1.0) {
      this.verticalVelocity = Math.max(0, postVel.y);
    }

    this.clampWithinWorldBounds();
    this.syncFeetPosition();

    const horizSpeed = Math.hypot(this.currentVelocity.x, this.currentVelocity.z);
    this.lastHorizontalSpeed = horizSpeed;
    const isMoving = horizSpeed > 0.2;
    this.vitals.update(safeDt, isSprinting && this.isGrounded, isMoving);

    if (faceCameraForward) {
      this.avatar.setFacingYaw(cameraYaw, safeDt);
    } else if (input.moveMagnitude > 0.08) {
      const facingYaw = Math.atan2(moveDir.x, moveDir.z);
      this.avatar.setFacingYaw(facingYaw, safeDt);
    }

    this.currentState = this.resolveLocomotionState(horizSpeed, isSprinting, isWalking);
    this.syncVisualPosition();
    this.avatar.updateAnimation(safeDt, this.currentState, horizSpeed);
  }

  public getCameraAnchorPosition(out: Vector3): Vector3 {
    const eyeHeight = this.isCrouching
      ? PLAYER_CONFIG.CAMERA_CROUCH_HEIGHT
      : PLAYER_CONFIG.CAMERA_STAND_HEIGHT;
    out.set(this.feetPosition.x, this.feetPosition.y + eyeHeight, this.feetPosition.z);
    return out;
  }

  public getFeetPosition(): Vector3 {
    return this.feetPosition;
  }

  public getHorizontalSpeed(): number {
    return this.lastHorizontalSpeed;
  }

  public getLocomotionState(): PlayerLocomotionState {
    return this.currentState;
  }

  public getIsCrouching(): boolean {
    return this.isCrouching;
  }

  public respawn(): void {
    this.inVehicle = false;
    this.vitals.respawn();
    this.isCrouching = false;
    this.controller.shape = this.standingShape;
    this.controller.setPosition(this.spawnCenter.clone());
    this.controller.setVelocity(ZERO_VECTOR);
    this.currentVelocity.set(0, 0, 0);
    this.verticalVelocity = 0;
    this.lastHorizontalSpeed = 0;
    this.peakFallSpeed = 0;
    this.syncFeetPosition();
    this.syncVisualPosition();
  }

  private updateCrouchState(wantsCrouch: boolean): void {
    if (wantsCrouch && !this.isCrouching) {
      this.isCrouching = true;
      this.controller.shape = this.crouchShape;
    } else if (!wantsCrouch && this.isCrouching && this.hasStandingClearance()) {
      this.isCrouching = false;
      this.controller.shape = this.standingShape;
    }
  }

  private hasStandingClearance(): boolean {
    const start = new Vector3(
      this.feetPosition.x,
      this.feetPosition.y + PLAYER_CONFIG.CROUCH_HEIGHT - 0.1,
      this.feetPosition.z,
    );
    const end = new Vector3(
      this.feetPosition.x,
      this.feetPosition.y + PLAYER_CONFIG.STANDING_HEIGHT + 0.08,
      this.feetPosition.z,
    );
    const hit = this.physicsManager.raycast(start, end);
    return !(hit && hit.hasHit);
  }

  private clampWithinWorldBounds(): void {
    const pos = this.controller.getPosition();
    const limit = WORLD_CONFIG.HALF_SIZE_METERS - 2.0;
    const clampedX = Math.max(-limit, Math.min(limit, pos.x));
    const clampedZ = Math.max(-limit, Math.min(limit, pos.z));
    const clampedY = pos.y < -10 ? this.spawnCenter.y : pos.y;

    if (clampedX !== pos.x || clampedZ !== pos.z || clampedY !== pos.y) {
      this.controller.setPosition(new Vector3(clampedX, clampedY, clampedZ));
    }
  }

  private syncFeetPosition(): void {
    const center = this.controller.getPosition();
    this.feetPosition.set(center.x, center.y - PLAYER_CONFIG.STANDING_HEIGHT * 0.5, center.z);
  }

  /**
   * Compensates for PhysicsCharacterController.keepDistance (default 0.05m) on the visual model
   * only so boots rest flush on the ground without changing Havok capsule contact behavior.
   */
  private syncVisualPosition(): void {
    this.visualFeetPosition.set(
      this.feetPosition.x,
      this.feetPosition.y - this.controller.keepDistance,
      this.feetPosition.z,
    );
    this.avatar.setFeetPosition(this.visualFeetPosition);
  }

  private resolveLocomotionState(
    horizSpeed: number,
    isSprinting: boolean,
    isWalking: boolean,
  ): PlayerLocomotionState {
    if (!this.isGrounded) {
      return this.verticalVelocity > 0.5 ? 'jump' : 'fall';
    }
    if (this.isCrouching) {
      return horizSpeed > 0.2 ? 'crouchWalk' : 'crouchIdle';
    }
    if (horizSpeed <= 0.2) {
      return 'idle';
    }
    if (isSprinting) {
      return 'sprint';
    }
    return isWalking ? 'walk' : 'run';
  }

  public dispose(): void {
    this.controller.dispose();
    this.standingShape.dispose();
    this.crouchShape.dispose();
  }
}
