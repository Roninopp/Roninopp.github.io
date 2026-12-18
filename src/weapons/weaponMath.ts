import type { WeaponId } from './weaponTypes';

export interface MeleeArcInput {
  attackerX: number;
  attackerZ: number;
  forwardX: number;
  forwardZ: number;
  targetX: number;
  targetZ: number;
  maxRange: number;
  minCosHalfAngle: number;
  targetRadius?: number;
}

/**
 * Pure XZ melee cone hit check used by the Survival Knife.
 */
export function isTargetInMeleeArc(input: MeleeArcInput): { hit: boolean; distance: number } {
  const dx = input.targetX - input.attackerX;
  const dz = input.targetZ - input.attackerZ;
  const dist = Math.hypot(dx, dz);
  const radius = Math.max(0, input.targetRadius ?? 0);
  const effectiveDist = Math.max(0, dist - radius);

  if (effectiveDist > input.maxRange) {
    return { hit: false, distance: dist };
  }

  // Point-blank overlap always connects
  if (dist <= radius + 0.25) {
    return { hit: true, distance: dist };
  }

  const fLen = Math.hypot(input.forwardX, input.forwardZ);
  if (fLen <= 0.0001) {
    return { hit: false, distance: dist };
  }

  const dot = (dx / dist) * (input.forwardX / fLen) + (dz / dist) * (input.forwardZ / fLen);
  return { hit: dot >= input.minCosHalfAngle, distance: dist };
}

/**
 * Computes how many rounds move from reserve into the active magazine on reload completion.
 * When infiniteReserve is true (DEV_TEST_WEAPONS mode), the magazine refills while reserve stays unchanged.
 */
export function calculateReloadTransfer(
  ammoInMag: number,
  magazineSize: number,
  reserveAmmo: number,
  infiniteReserve = false,
): { nextMag: number; nextReserve: number; transferred: number } {
  const safeMag = Math.max(0, Math.min(magazineSize, Math.floor(ammoInMag)));
  const safeReserve = Math.max(0, Math.floor(reserveAmmo));
  const needed = Math.max(0, magazineSize - safeMag);

  if (infiniteReserve) {
    return {
      nextMag: safeMag + needed,
      nextReserve: safeReserve,
      transferred: needed,
    };
  }

  const transferred = Math.min(needed, safeReserve);

  return {
    nextMag: safeMag + transferred,
    nextReserve: safeReserve - transferred,
    transferred,
  };
}

/**
 * Cycles to the next unlocked weapon in order (wrapping around to the first slot).
 */
export function getNextUnlockedWeapon(
  current: WeaponId,
  unlocked: readonly WeaponId[],
): WeaponId {
  if (unlocked.length <= 1) {
    return current;
  }
  const idx = unlocked.indexOf(current);
  if (idx === -1) {
    return unlocked[0];
  }
  return unlocked[(idx + 1) % unlocked.length];
}

/**
 * Computes effective angular spread (radians) factoring aiming, movement, and recoil bloom.
 */
export function computeEffectiveSpreadRad(
  baseSpreadRad: number,
  aimSpreadRad: number,
  isAiming: boolean,
  moveSpeed: number,
  bloomLevel: number,
): number {
  const stanceBase = isAiming ? aimSpreadRad : baseSpreadRad;
  const speedRatio = Math.min(1, Math.max(0, moveSpeed) / 6.9);
  const movePenalty = stanceBase * (isAiming ? 0.35 : 0.75) * speedRatio;
  const bloomPenalty = stanceBase * 1.15 * Math.max(0, Math.min(1, bloomLevel));
  return stanceBase + movePenalty + bloomPenalty;
}
