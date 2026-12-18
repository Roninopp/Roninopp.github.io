import type { WeaponId } from '../weapons/weaponTypes';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface ArmCombatPoseInput {
  weaponId: WeaponId;
  isAiming: boolean;
  isReloading: boolean;
  /** 0 = idle, (0..1] = active slash swing progress */
  slashProgress: number;
  /** 0..1 pistol recoil kick */
  recoilKick: number;
  /** Camera pitch in radians (positive looks down in CameraRig) */
  aimPitchRad: number;
}

export interface ArmCombatTargetsLocal {
  /** Desired upper-arm direction in character-local space (+X right, +Y up, +Z forward) */
  upperDir: Vec3Like;
  /** Desired forearm direction in character-local space */
  foreDir: Vec3Like;
  /** Desired weapon forward direction in character-local space */
  weaponForward: Vec3Like;
  /** Desired weapon up direction in character-local space */
  weaponUp: Vec3Like;
  /** Blend weight [0..1] applied over the underlying skeletal animation */
  blendWeight: number;
}

function normalizeVec3(v: Vec3Like): Vec3Like {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len <= 0.00001 || !Number.isFinite(len)) {
    return { x: 0, y: 0, z: 1 };
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/**
 * Computes the shortest-arc unit quaternion rotating unit vector `from` onto unit vector `to`
 * in Babylon.js's left-handed convention.
 */
export function quaternionFromUnitVectors(from: Vec3Like, to: Vec3Like): QuatLike {
  const f = normalizeVec3(from);
  const t = normalizeVec3(to);
  const dot = f.x * t.x + f.y * t.y + f.z * t.z;

  if (dot >= 0.99999) {
    return { x: 0, y: 0, z: 0, w: 1 };
  }

  if (dot <= -0.99999) {
    // 180-degree flip: choose an orthogonal axis safely
    const ortho = Math.abs(f.x) < 0.8 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    const ax = f.y * ortho.z - f.z * ortho.y;
    const ay = f.z * ortho.x - f.x * ortho.z;
    const az = f.x * ortho.y - f.y * ortho.x;
    const aLen = Math.hypot(ax, ay, az) || 1;
    return { x: ax / aLen, y: ay / aLen, z: az / aLen, w: 0 };
  }

  const cx = f.y * t.z - f.z * t.y;
  const cy = f.z * t.x - f.x * t.z;
  const cz = f.x * t.y - f.y * t.x;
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
 * Computes true optical zoom FOV for a given magnification factor (e.g., 2.0x scope).
 */
export function computeScopeFov(baseFovRad: number, zoomMultiplier: number): number {
  const safeZoom = Math.max(1, Number.isFinite(zoomMultiplier) ? zoomMultiplier : 1);
  return 2 * Math.atan(Math.tan(baseFovRad * 0.5) / safeZoom);
}

/**
 * Computes desired right-arm upper/forearm directions and hand-held weapon orientation
 * in character-local space (+X right, +Y up, +Z forward).
 */
export function computeArmCombatTargets(input: ArmCombatPoseInput): ArmCombatTargetsLocal {
  const clampedPitch = Math.max(-0.5, Math.min(0.6, input.aimPitchRad));
  // Positive CameraRig pitch looks slightly down; invert to get upward/downward aim elevation
  const elevY = Math.sin(-clampedPitch);
  const recoilLift = Math.max(0, Math.min(1, input.recoilKick)) * 0.28;

  if (input.weaponId === 'knife') {
    const p = Math.max(0, Math.min(1, input.slashProgress));
    if (p > 0.001) {
      // Phase 1 (0..0.24): wind up arm out to upper-right; Phase 2 (0.24..0.72): fast slash across chest to lower-left; Phase 3 (0.72..1): recover
      let swingX: number;
      let swingY: number;
      let swingZ: number;
      if (p < 0.24) {
        const t = p / 0.24;
        swingX = 0.22 + 0.58 * t;
        swingY = -0.18 + 0.46 * t;
        swingZ = 0.72 - 0.16 * t;
      } else if (p < 0.72) {
        const t = (p - 0.24) / 0.48;
        const smooth = t * t * (3 - 2 * t);
        swingX = 0.8 - 1.55 * smooth;
        swingY = 0.28 - 0.52 * smooth;
        swingZ = 0.56 + 0.44 * Math.sin(smooth * Math.PI);
      } else {
        const t = (p - 0.72) / 0.28;
        swingX = -0.75 + 0.92 * t;
        swingY = -0.24 + 0.04 * t;
        swingZ = 0.56 + 0.2 * t;
      }

      const upperDir = normalizeVec3({
        x: swingX * 0.65 + 0.12,
        y: swingY * 0.75 - 0.14,
        z: Math.max(0.35, swingZ * 0.85),
      });
      const foreDir = normalizeVec3({
        x: swingX,
        y: swingY,
        z: swingZ,
      });
      // Blade leads cleanly along the slash arc
      const weaponForward = normalizeVec3({
        x: swingX * 1.15 - 0.18,
        y: swingY * 0.6,
        z: Math.max(0.25, swingZ),
      });
      return {
        upperDir,
        foreDir,
        weaponForward,
        weaponUp: { x: 0, y: 1, z: 0 },
        blendWeight: 1.0,
      };
    }

    // Combat knife ready stance: elbow bent, blade held forward-right in hand
    return {
      upperDir: normalizeVec3({ x: 0.16, y: -0.74, z: 0.48 }),
      foreDir: normalizeVec3({ x: -0.06, y: -0.14, z: 0.98 }),
      weaponForward: normalizeVec3({ x: -0.12, y: 0.06, z: 0.98 }),
      weaponUp: { x: 0, y: 1, z: 0 },
      blendWeight: 0.9,
    };
  }

  // Pistol reload: bring right hand down & inward toward chest/belt magazine
  if (input.isReloading) {
    return {
      upperDir: normalizeVec3({ x: 0.05, y: -0.78, z: 0.44 }),
      foreDir: normalizeVec3({ x: -0.58, y: -0.26, z: 0.65 }),
      weaponForward: normalizeVec3({ x: -0.32, y: -0.55, z: 0.72 }),
      weaponUp: { x: 0, y: 1, z: 0 },
      blendWeight: 0.96,
    };
  }

  // Pistol raised firing / 2X aiming pose: straight arm pointed downrange with recoil kick
  if (input.isAiming || input.recoilKick > 0.05) {
    const aimY = Math.max(-0.45, Math.min(0.65, elevY + recoilLift));
    return {
      upperDir: normalizeVec3({ x: -0.06, y: aimY - 0.08, z: 0.98 }),
      foreDir: normalizeVec3({ x: -0.12, y: aimY + 0.04, z: 0.99 }),
      weaponForward: normalizeVec3({ x: 0, y: aimY + recoilLift * 0.45, z: 1.0 }),
      weaponUp: { x: 0, y: 1, z: 0 },
      blendWeight: 1.0,
    };
  }

  // Pistol tactical ready pose (clearly holding & pointing the gun forward in right hand)
  return {
    upperDir: normalizeVec3({ x: 0.08, y: -0.42, z: 0.88 }),
    foreDir: normalizeVec3({ x: -0.08, y: 0.04 + elevY * 0.45, z: 0.99 }),
    weaponForward: normalizeVec3({ x: -0.02, y: 0.02 + elevY * 0.45, z: 1.0 }),
    weaponUp: { x: 0, y: 1, z: 0 },
    blendWeight: 0.94,
  };
}
