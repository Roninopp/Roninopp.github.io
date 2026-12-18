import type { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';

export type WeaponId = 'knife' | 'pistol' | 'm416';

export type WeaponGripMode = 'melee' | 'oneHand' | 'twoHand';

export interface WeaponAmmoState {
  mag: number;
  reserve: number;
}

export interface WeaponDefinition {
  id: WeaponId;
  displayName: string;
  shortLabel: string;
  isMelee: boolean;
  isFullAuto: boolean;
  gripMode: WeaponGripMode;
  hasScopeOverlay: boolean;
  aimZoomFovRad: number;
  aimCameraDistance: number;
  damage: number;
  rangeMeters: number;
  cooldownSeconds: number;
  magazineSize: number;
  reloadSeconds: number;
  staminaCost: number;
  baseSpreadRad: number;
  aimSpreadRad: number;
  bloomPerShot: number;
  aimBloomPerShot: number;
  recoilPitchRad: number;
  recoilYawRad: number;
  physicsImpulse: number;
}

export interface WeaponHudSnapshot {
  activeWeapon: WeaponId;
  weaponName: string;
  unlockedWeapons: WeaponId[];
  nextWeaponLabel: string | null;
  /** Retained for backward compatibility; mirrors unlockedWeapons.includes('pistol'). */
  hasPistol: boolean;
  isMelee: boolean;
  hasScopeOverlay: boolean;
  ammoInMag: number;
  magazineSize: number;
  reserveAmmo: number;
  isReloading: boolean;
  reloadProgress: number;
  isAiming: boolean;
  spreadNormalized: number;
}

export interface CombatHitEvent {
  targetId: string | null;
  damage: number;
  killed: boolean;
}

/**
 * Shared contract for Phase 4 practice targets and Phase 5 zombies.
 */
export interface DamageableTarget {
  readonly id: string;
  readonly body: PhysicsBody | null;
  getWorldCenter(out: Vector3): Vector3;
  isAlive(): boolean;
  applyDamage(amount: number, hitPoint: Vector3, impulseDirection: Vector3): {
    damaged: boolean;
    killed: boolean;
  };
}
