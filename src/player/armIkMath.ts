import type { WeaponId } from '../weapons/weaponTypes';

export interface SimpleVec3 {
  x: number;
  y: number;
  z: number;
}

export interface SimpleQuat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface AvatarCombatPose {
  weaponId: WeaponId;
  isAiming: boolean;
  isReloading: boolean;
  reloadProgress: number;
  /** 0 when not slashing; progresses smoothly across (0..1] during a knife swing. */
  slashProgress: number;
  /** 0..1 visual recoil kick from pistol firing. */
  recoilKick: number;
  /** Camera elevation angle in radians (+up, -down). */
  aimPitchRad: number;
}

export interface CombatArmTargets {
  /** Desired right-hand offset from right shoulder in character-local space (+right, +up, +forward). */
  rightHand: SimpleVec3;
  /** Elbow pole hint offset from right shoulder in character-local space. */
  rightElbowHint: SimpleVec3;
  /** Whether the left hand should come up to support the pistol grip/reload. */
  useLeftHandSupport: boolean;
  /** Desired left-hand offset from right shoulder in character-local space. */
  leftHand: SimpleVec3;
  /** Left elbow pole hint offset from left shoulder in character-local space. */
  leftElbowHint: SimpleVec3;
}

/**
 * Analytical 2-bone world-space IK solver returning the elbow world position
 * and clamped hand target so arm bones never hyper-extend or produce NaNs.
 */
export function solveTwoBoneElbowWorld(
  shoulder: SimpleVec3,
  target: SimpleVec3,
  poleHint: SimpleVec3,
  upperLen: number,
  lowerLen: number,
): { elbow: SimpleVec3; clampedTarget: SimpleVec3 } {
  const safeUpper = Math.max(0.05, upperLen);
  const safeLower = Math.max(0.05, lowerLen);

  const tx = target.x - shoulder.x;
  const ty = target.y - shoulder.y;
  const tz = target.z - shoulder.z;
  const rawDist = Math.hypot(tx, ty, tz);

  const dirX = rawDist > 0.0001 ? tx / rawDist : 0;
  const dirY = rawDist > 0.0001 ? ty / rawDist : -1;
  const dirZ = rawDist > 0.0001 ? tz / rawDist : 0;

  const minDist = Math.abs(safeUpper - safeLower) + 0.01;
  const maxDist = safeUpper + safeLower - 0.004;
  const d = Math.max(minDist, Math.min(maxDist, rawDist));

  const cosAngle = clamp(
    (safeUpper * safeUpper + d * d - safeLower * safeLower) / (2 * safeUpper * d),
    -1,
    1,
  );
  const sinAngle = Math.sqrt(Math.max(0, 1 - cosAngle * cosAngle));

  // Project pole hint onto plane perpendicular to shoulder->target direction
  const hx = poleHint.x - shoulder.x;
  const hy = poleHint.y - shoulder.y;
  const hz = poleHint.z - shoulder.z;
  const hDot = hx * dirX + hy * dirY + hz * dirZ;
  let px = hx - hDot * dirX;
  let py = hy - hDot * dirY;
  let pz = hz - hDot * dirZ;
  let pLen = Math.hypot(px, py, pz);

  if (pLen < 0.0001) {
    // Fallback perpendicular axis if pole hint is collinear with target ray
    const altX = Math.abs(dirY) < 0.9 ? 0 : 1;
    const altY = Math.abs(dirY) < 0.9 ? -1 : 0;
    const altZ = 0;
    px = dirY * altZ - dirZ * altY;
    py = dirZ * altX - dirX * altZ;
    pz = dirX * altY - dirY * altX;
    pLen = Math.hypot(px, py, pz) || 1;
  }

  px /= pLen;
  py /= pLen;
  pz /= pLen;

  const along = safeUpper * cosAngle;
  const out = safeUpper * sinAngle;

  return {
    elbow: {
      x: shoulder.x + dirX * along + px * out,
      y: shoulder.y + dirY * along + py * out,
      z: shoulder.z + dirZ * along + pz * out,
    },
    clampedTarget: {
      x: shoulder.x + dirX * d,
      y: shoulder.y + dirY * d,
      z: shoulder.z + dirZ * d,
    },
  };
}

/**
 * Computes the shortest-arc quaternion rotating unit vector `from` onto unit vector `to`,
 * safely handling parallel and 180-degree opposite vectors.
 */
export function quaternionFromUnitVectors(from: SimpleVec3, to: SimpleVec3): SimpleQuat {
  const fLen = Math.hypot(from.x, from.y, from.z) || 1;
  const tLen = Math.hypot(to.x, to.y, to.z) || 1;
  const fx = from.x / fLen;
  const fy = from.y / fLen;
  const fz = from.z / fLen;
  const tx = to.x / tLen;
  const ty = to.y / tLen;
  const tz = to.z / tLen;

  const dot = clamp(fx * tx + fy * ty + fz * tz, -1, 1);

  if (dot > 0.99999) {
    return { x: 0, y: 0, z: 0, w: 1 };
  }

  if (dot < -0.99999) {
    // Pick an arbitrary orthogonal axis for a 180-degree rotation
    let ax = Math.abs(fx) < 0.8 ? 0 : -fy;
    let ay = Math.abs(fx) < 0.8 ? -fz : fx;
    let az = Math.abs(fx) < 0.8 ? fy : 0;
    const aLen = Math.hypot(ax, ay, az) || 1;
    ax /= aLen;
    ay /= aLen;
    az /= aLen;
    return { x: ax, y: ay, z: az, w: 0 };
  }

  const cx = fy * tz - fz * ty;
  const cy = fz * tx - fx * tz;
  const cz = fx * ty - fy * tx;
  const w = 1 + dot;
  const qLen = Math.hypot(cx, cy, cz, w) || 1;

  return {
    x: cx / qLen,
    y: cy / qLen,
    z: cz / qLen,
    w: w / qLen,
  };
}

/**
 * Computes character-local arm IK targets for Survival Knife (ready + wide arm slash)
 * and 9mm Pistol (ready, 2X scoped aim, recoil kick, and reload motion).
 */
export function computeCombatArmTargets(pose: AvatarCombatPose): CombatArmTargets {
  const pitch = clamp(pose.aimPitchRad, -0.65, 0.7);
  const pitchLift = Math.sin(pitch) * 0.44;
  const pitchReach = Math.cos(pitch);

  if (pose.weaponId === 'knife') {
    const p = clamp(pose.slashProgress, 0, 1);
    if (p > 0) {
      // 3-stage melee arc: wind-up right -> whip across chest -> recover to combat ready
      let rx: number;
      let ry: number;
      let rz: number;

      if (p < 0.22) {
        const t = p / 0.22;
        rx = lerp(0.08, 0.34, t);
        ry = lerp(-0.24, -0.02, t);
        rz = lerp(0.32, 0.22, t);
      } else if (p < 0.62) {
        const t = (p - 0.22) / 0.4;
        const arcOut = Math.sin(t * Math.PI);
        rx = lerp(0.34, -0.32, t);
        ry = lerp(-0.02, -0.22, t);
        rz = lerp(0.22, 0.34, t) + arcOut * 0.18;
      } else {
        const t = (p - 0.62) / 0.38;
        rx = lerp(-0.32, 0.08, t);
        ry = lerp(-0.22, -0.24, t);
        rz = lerp(0.34, 0.32, t);
      }

      return {
        rightHand: { x: rx, y: ry, z: rz },
        rightElbowHint: { x: 0.36, y: -0.2, z: 0.04 },
        useLeftHandSupport: false,
        leftHand: { x: -0.28, y: -0.24, z: 0.2 },
        leftElbowHint: { x: -0.3, y: -0.24, z: -0.08 },
      };
    }

    // Combat-ready knife hold in right hand
    return {
      rightHand: { x: 0.08, y: -0.24, z: 0.32 },
      rightElbowHint: { x: 0.34, y: -0.26, z: -0.06 },
      useLeftHandSupport: false,
      leftHand: { x: -0.28, y: -0.26, z: 0.16 },
      leftElbowHint: { x: -0.3, y: -0.26, z: -0.1 },
    };
  }

  // 9mm Pistol — Reload posture (right hand tilts close to chest, left hand inserts magazine)
  if (pose.isReloading) {
    const r = clamp(pose.reloadProgress, 0, 1);
    const magDip = Math.sin(r * Math.PI);
    return {
      rightHand: { x: -0.08, y: -0.18, z: 0.32 },
      rightElbowHint: { x: 0.28, y: -0.32, z: 0.06 },
      useLeftHandSupport: true,
      leftHand: {
        x: -0.12,
        y: -0.22 - (1 - magDip) * 0.18,
        z: 0.28 + magDip * 0.04,
      },
      leftElbowHint: { x: -0.28, y: -0.32, z: 0.08 },
    };
  }

  // 9mm Pistol — 2X Scoped Aim vs Hip-Ready 2-handed grip
  const recoilBack = clamp(pose.recoilKick, 0, 1) * 0.055;
  const recoilLift = clamp(pose.recoilKick, 0, 1) * 0.045;

  if (pose.isAiming) {
    const forwardReach = 0.5 * pitchReach - recoilBack;
    return {
      rightHand: {
        x: -0.05,
        y: -0.02 + pitchLift + recoilLift,
        z: forwardReach,
      },
      rightElbowHint: { x: 0.24, y: -0.24, z: 0.16 },
      useLeftHandSupport: true,
      leftHand: {
        x: -0.08,
        y: -0.05 + pitchLift + recoilLift,
        z: forwardReach - 0.03,
      },
      leftElbowHint: { x: -0.26, y: -0.26, z: 0.14 },
    };
  }

  const hipForward = 0.44 * pitchReach - recoilBack;
  return {
    rightHand: {
      x: 0.01,
      y: -0.11 + pitchLift * 0.7 + recoilLift,
      z: hipForward,
    },
    rightElbowHint: { x: 0.28, y: -0.28, z: 0.08 },
    useLeftHandSupport: true,
    leftHand: {
      x: -0.04,
      y: -0.14 + pitchLift * 0.7 + recoilLift,
      z: hipForward - 0.04,
    },
    leftElbowHint: { x: -0.28, y: -0.3, z: 0.08 },
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
