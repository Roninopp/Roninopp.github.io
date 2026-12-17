export interface HorizontalBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function isPointInsideHorizontalBounds(
  x: number,
  z: number,
  bounds: HorizontalBounds,
  margin = 0,
): boolean {
  return (
    x >= bounds.minX - margin &&
    x <= bounds.maxX + margin &&
    z >= bounds.minZ - margin &&
    z <= bounds.maxZ + margin
  );
}

/**
 * Smoothly moves a [0..1] lighting transition factor toward target (0 = exterior, 1 = interior).
 */
export function stepTransitionFactor(
  current: number,
  target: number,
  dt: number,
  speedPerSecond = 2.4,
): number {
  const safeDt = Math.max(0, Number.isFinite(dt) ? dt : 0);
  const clampedCurrent = Math.max(0, Math.min(1, current));
  const clampedTarget = Math.max(0, Math.min(1, target));
  const maxStep = speedPerSecond * safeDt;
  const delta = clampedTarget - clampedCurrent;

  if (Math.abs(delta) <= maxStep) {
    return clampedTarget;
  }
  return clampedCurrent + Math.sign(delta) * maxStep;
}

/**
 * Steps a swinging door angle smoothly toward its open or closed target.
 */
export function stepDoorAngle(
  currentAngle: number,
  targetAngle: number,
  dt: number,
  radiansPerSecond = 3.2,
): number {
  const safeDt = Math.max(0, Number.isFinite(dt) ? dt : 0);
  const maxStep = radiansPerSecond * safeDt;
  const delta = targetAngle - currentAngle;
  if (Math.abs(delta) <= maxStep) {
    return targetAngle;
  }
  return currentAngle + Math.sign(delta) * maxStep;
}

export interface DoorWorldTransform {
  centerX: number;
  centerZ: number;
  yawRad: number;
}

/**
 * Computes unparented world center and yaw for a box door mesh (local length along +X)
 * pivoting around (hingeX, hingeZ) in Babylon.js left-handed Y-up space.
 */
export function computeDoorWorldTransform(
  hingeX: number,
  hingeZ: number,
  baseYawRad: number,
  swingAngleRad: number,
  halfWidth: number,
): DoorWorldTransform {
  const yawRad = baseYawRad + swingAngleRad;
  return {
    centerX: hingeX + Math.cos(yawRad) * halfWidth,
    centerZ: hingeZ - Math.sin(yawRad) * halfWidth,
    yawRad,
  };
}
