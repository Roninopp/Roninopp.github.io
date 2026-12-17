import { PLAYER_CONFIG } from '../config/gameConstants';

export interface Vec2 {
  x: number;
  y: number;
}

export interface HorizontalVector {
  x: number;
  z: number;
}

/**
 * Applies a smooth radial deadzone to a 2D analog stick input and clamps magnitude to [0, 1].
 */
export function applyRadialDeadzone(rawX: number, rawY: number, deadzone = 0.14): Vec2 {
  const mag = Math.hypot(rawX, rawY);
  if (mag <= deadzone || !Number.isFinite(mag)) {
    return { x: 0, y: 0 };
  }

  const clampedMag = Math.min(1, mag);
  const rescaled = (clampedMag - deadzone) / (1 - deadzone);
  const nx = rawX / mag;
  const ny = rawY / mag;
  return {
    x: nx * rescaled,
    y: ny * rescaled,
  };
}

export interface SpeedSelectionInput {
  moveMagnitude: number;
  isCrouching: boolean;
  wantsSprint: boolean;
  canSprint: boolean;
  forceWalk: boolean;
}

export function selectMovementSpeed(input: SpeedSelectionInput): {
  speed: number;
  isSprinting: boolean;
  isWalking: boolean;
} {
  if (input.moveMagnitude <= 0.01) {
    return { speed: 0, isSprinting: false, isWalking: false };
  }

  if (input.isCrouching) {
    return {
      speed: PLAYER_CONFIG.CROUCH_SPEED * Math.min(1, input.moveMagnitude),
      isSprinting: false,
      isWalking: true,
    };
  }

  if (input.wantsSprint && input.canSprint && input.moveMagnitude >= 0.5) {
    return {
      speed: PLAYER_CONFIG.SPRINT_SPEED,
      isSprinting: true,
      isWalking: false,
    };
  }

  // Inner half of mobile joystick or Alt key triggers deliberate walking speed
  if (input.forceWalk || input.moveMagnitude < 0.6) {
    const walkScale = input.forceWalk ? 1 : Math.min(1, input.moveMagnitude / 0.6);
    return {
      speed: PLAYER_CONFIG.WALK_SPEED * walkScale,
      isSprinting: false,
      isWalking: true,
    };
  }

  return {
    speed: PLAYER_CONFIG.RUN_SPEED * Math.min(1, input.moveMagnitude),
    isSprinting: false,
    isWalking: false,
  };
}

/**
 * Converts local input (x = right [-1..1], y = forward [-1..1]) into world XZ
 * direction aligned to camera yaw (where yaw = 0 faces +Z).
 */
export function computeCameraRelativeDirection(
  inputRight: number,
  inputForward: number,
  cameraYaw: number,
): HorizontalVector {
  const sinYaw = Math.sin(cameraYaw);
  const cosYaw = Math.cos(cameraYaw);

  // Camera forward on XZ plane is (sin(yaw), cos(yaw)); camera right is (cos(yaw), -sin(yaw))
  const worldX = inputForward * sinYaw + inputRight * cosYaw;
  const worldZ = inputForward * cosYaw - inputRight * sinYaw;
  const len = Math.hypot(worldX, worldZ);

  if (len <= 0.0001) {
    return { x: 0, z: 0 };
  }
  return { x: worldX / len, z: worldZ / len };
}
