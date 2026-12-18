import type { Vec3Like } from './armPoseMath';

export interface TwoBoneIkInput {
  shoulder: Vec3Like;
  target: Vec3Like;
  /** Hint direction (world or local space matching shoulder/target) indicating where the elbow bends. */
  poleDir: Vec3Like;
  upperLength: number;
  lowerLength: number;
}

export interface TwoBoneIkSolution {
  elbow: Vec3Like;
  upperDir: Vec3Like;
  foreDir: Vec3Like;
  reached: boolean;
}

export interface RiflePoseInput {
  isAiming: boolean;
  isReloading: boolean;
  /** 0..1 rifle recoil kick. */
  recoilKick: number;
  /** Camera pitch in radians (positive looks down in CameraRig). */
  aimPitchRad: number;
  /** Character posture vertical scale (e.g., 1.0 standing, 0.74 crouched). */
  postureScaleY: number;
}

export interface RiflePoseLocal {
  /** Grip origin in character-local space (+X right, +Y up, +Z forward). */
  gripPosition: Vec3Like;
  /** Barrel forward unit vector in character-local space. */
  forward: Vec3Like;
  /** Rifle up unit vector in character-local space. */
  up: Vec3Like;
}

function normalize3(v: Vec3Like, fallback: Vec3Like): Vec3Like {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len <= 0.00001 || !Number.isFinite(len)) {
    return { x: fallback.x, y: fallback.y, z: fallback.z };
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function cross3(a: Vec3Like, b: Vec3Like): Vec3Like {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

/**
 * Analytic 2-bone IK solver (shoulder -> elbow -> hand) using the law of cosines
 * and an elbow pole hint so arms bend naturally downward and outward.
 */
export function solveTwoBoneIk(input: TwoBoneIkInput): TwoBoneIkSolution {
  const upperLen = Math.max(0.05, Number.isFinite(input.upperLength) ? input.upperLength : 0.28);
  const lowerLen = Math.max(0.05, Number.isFinite(input.lowerLength) ? input.lowerLength : 0.26);

  const dx = input.target.x - input.shoulder.x;
  const dy = input.target.y - input.shoulder.y;
  const dz = input.target.z - input.shoulder.z;
  const rawDist = Math.hypot(dx, dy, dz);

  const dir = normalize3({ x: dx, y: dy, z: dz }, { x: 0, y: 0, z: 1 });

  const minReach = Math.abs(upperLen - lowerLen) + 0.008;
  const maxReach = upperLen + lowerLen - 0.005;
  const clampedDist = Math.max(minReach, Math.min(maxReach, rawDist));

  // Law of cosines for the angle at the shoulder between upper arm and shoulder->target line
  const cosAlphaRaw =
    (upperLen * upperLen + clampedDist * clampedDist - lowerLen * lowerLen) /
    (2 * upperLen * clampedDist);
  const cosAlpha = Math.max(-1, Math.min(1, cosAlphaRaw));
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  // Project elbow pole hint onto the plane perpendicular to shoulder->target
  const pole = normalize3(input.poleDir, { x: 0, y: -1, z: 0 });
  const poleDot = pole.x * dir.x + pole.y * dir.y + pole.z * dir.z;
  const proj = {
    x: pole.x - dir.x * poleDot,
    y: pole.y - dir.y * poleDot,
    z: pole.z - dir.z * poleDot,
  };

  let bendDir: Vec3Like;
  if (Math.hypot(proj.x, proj.y, proj.z) > 0.0005) {
    bendDir = normalize3(proj, { x: 0, y: -1, z: 0 });
  } else {
    const orthoSeed = Math.abs(dir.y) < 0.85 ? { x: 0, y: -1, z: 0 } : { x: 1, y: 0, z: 0 };
    bendDir = normalize3(cross3(dir, orthoSeed), { x: 0, y: -1, z: 0 });
  }

  const along = upperLen * cosAlpha;
  const perp = upperLen * sinAlpha;

  const elbow: Vec3Like = {
    x: input.shoulder.x + dir.x * along + bendDir.x * perp,
    y: input.shoulder.y + dir.y * along + bendDir.y * perp,
    z: input.shoulder.z + dir.z * along + bendDir.z * perp,
  };

  const clampedTarget: Vec3Like = {
    x: input.shoulder.x + dir.x * clampedDist,
    y: input.shoulder.y + dir.y * clampedDist,
    z: input.shoulder.z + dir.z * clampedDist,
  };

  const upperDir = normalize3(
    {
      x: elbow.x - input.shoulder.x,
      y: elbow.y - input.shoulder.y,
      z: elbow.z - input.shoulder.z,
    },
    dir,
  );
  const foreDir = normalize3(
    {
      x: clampedTarget.x - elbow.x,
      y: clampedTarget.y - elbow.y,
      z: clampedTarget.z - elbow.z,
    },
    dir,
  );

  return {
    elbow,
    upperDir,
    foreDir,
    reached: rawDist <= upperLen + lowerLen,
  };
}

/**
 * Computes the rifle's grip origin and aiming orientation in character-local space
 * (+X right, +Y up, +Z forward) so the stock rests near the right shoulder, the barrel
 * tracks camera pitch, aiming raises the rifle to eye/shoulder level, and recoil kicks it back.
 */
export function computeRifleBodyPoseLocal(input: RiflePoseInput): RiflePoseLocal {
  const safeScaleY = Math.max(0.5, Math.min(1.2, input.postureScaleY || 1));
  const clampedPitch = Math.max(-0.55, Math.min(0.6, input.aimPitchRad));
  const recoil = Math.max(0, Math.min(1, input.recoilKick));

  // CameraRig positive pitch looks downward -> negate so looking up tilts barrel upward (+Y)
  let pitchUp = -clampedPitch + recoil * 0.085;
  let yawIn = 0;

  let baseX = 0.13;
  let baseY = 1.25;
  let baseZ = 0.21;

  if (input.isReloading) {
    // Dip rifle slightly across chest while swapping magazines
    baseX = 0.08;
    baseY = 1.14;
    baseZ = 0.24;
    pitchUp = -0.28;
    yawIn = -0.35;
  } else if (input.isAiming) {
    // Raise stock into right shoulder pocket for steady shouldered ADS posture
    baseX = 0.15;
    baseY = 1.34;
    baseZ = 0.2;
  }

  const cosP = Math.cos(pitchUp);
  const sinP = Math.sin(pitchUp);
  const sinY = Math.sin(yawIn);
  const cosY = Math.cos(yawIn);

  const forward = normalize3(
    {
      x: sinY * cosP,
      y: sinP,
      z: cosY * cosP,
    },
    { x: 0, y: 0, z: 1 },
  );

  // Recoil kicks the entire rifle straight backward along -forward
  const recoilBack = recoil * 0.052;
  const gripPosition: Vec3Like = {
    x: baseX - forward.x * recoilBack,
    y: baseY * safeScaleY - forward.y * recoilBack,
    z: baseZ - forward.z * recoilBack,
  };

  return {
    gripPosition,
    forward,
    up: { x: 0, y: 1, z: 0 },
  };
}

/**
 * Moves an arm blend weight smoothly toward target over `blendSeconds` (~0.12s)
 * so weapon switches never snap arm bones abruptly.
 */
export function stepArmBlendWeight(
  current: number,
  target: number,
  dt: number,
  blendSeconds = 0.12,
): number {
  const safeCurrent = Math.max(0, Math.min(1, Number.isFinite(current) ? current : 0));
  const safeTarget = Math.max(0, Math.min(1, Number.isFinite(target) ? target : 0));
  const safeDt = Math.max(0, Number.isFinite(dt) ? dt : 0);
  const maxStep = blendSeconds > 0.001 ? safeDt / blendSeconds : 1;
  const delta = safeTarget - safeCurrent;

  if (Math.abs(delta) <= maxStep) {
    return safeTarget;
  }
  return safeCurrent + Math.sign(delta) * maxStep;
}
