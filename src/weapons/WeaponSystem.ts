import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PhysicsMotionType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import { CAMERA_CONFIG, COMBAT_CONFIG } from '../config/gameConstants';
import type { PhysicsManager } from '../core/PhysicsManager';
import type { PlayerVitals } from '../player/PlayerVitals';
import type { InteractPromptPayload } from '../types/events';
import type { CombatTargetRegistry } from './CombatTargetRegistry';
import {
  calculateReloadTransfer,
  computeEffectiveSpreadRad,
  getNextUnlockedWeapon,
  isTargetInMeleeArc,
} from './weaponMath';
import type {
  CombatHitEvent,
  WeaponAmmoState,
  WeaponDefinition,
  WeaponGripMode,
  WeaponHudSnapshot,
  WeaponId,
} from './weaponTypes';
import { WeaponVisuals, type TwoHandGripNodes } from './WeaponVisuals';

export const STUDY_PISTOL_PICKUP_ID = 'pickup_study_pistol';

const WEAPON_SLOT_ORDER: readonly WeaponId[] = ['knife', 'pistol', 'm416'];

const WEAPON_DEFS: Record<WeaponId, WeaponDefinition> = {
  knife: {
    id: 'knife',
    displayName: 'SURVIVAL KNIFE',
    shortLabel: 'KNIFE',
    isMelee: true,
    isFullAuto: false,
    gripMode: 'melee',
    hasScopeOverlay: false,
    aimZoomFovRad: CAMERA_CONFIG.DEFAULT_FOV,
    aimCameraDistance: CAMERA_CONFIG.DEFAULT_DISTANCE,
    damage: COMBAT_CONFIG.KNIFE_DAMAGE,
    rangeMeters: COMBAT_CONFIG.KNIFE_RANGE_METERS,
    cooldownSeconds: COMBAT_CONFIG.KNIFE_COOLDOWN_SEC,
    magazineSize: 0,
    reloadSeconds: 0,
    staminaCost: COMBAT_CONFIG.KNIFE_STAMINA_COST,
    baseSpreadRad: 0,
    aimSpreadRad: 0,
    bloomPerShot: 0,
    aimBloomPerShot: 0,
    recoilPitchRad: 0,
    recoilYawRad: 0,
    physicsImpulse: 6.5,
  },
  pistol: {
    id: 'pistol',
    displayName: '9MM PISTOL',
    shortLabel: 'PISTOL',
    isMelee: false,
    isFullAuto: false,
    gripMode: 'oneHand',
    hasScopeOverlay: true,
    aimZoomFovRad: CAMERA_CONFIG.AIM_FOV,
    aimCameraDistance: CAMERA_CONFIG.AIM_DISTANCE,
    damage: COMBAT_CONFIG.PISTOL_DAMAGE,
    rangeMeters: COMBAT_CONFIG.PISTOL_RANGE_METERS,
    cooldownSeconds: COMBAT_CONFIG.PISTOL_COOLDOWN_SEC,
    magazineSize: COMBAT_CONFIG.PISTOL_MAG_SIZE,
    reloadSeconds: COMBAT_CONFIG.PISTOL_RELOAD_SEC,
    staminaCost: 0,
    baseSpreadRad: COMBAT_CONFIG.PISTOL_HIP_SPREAD_RAD,
    aimSpreadRad: COMBAT_CONFIG.PISTOL_AIM_SPREAD_RAD,
    bloomPerShot: COMBAT_CONFIG.PISTOL_BLOOM_PER_SHOT,
    aimBloomPerShot: COMBAT_CONFIG.PISTOL_AIM_BLOOM_PER_SHOT,
    recoilPitchRad: COMBAT_CONFIG.PISTOL_RECOIL_PITCH_RAD,
    recoilYawRad: COMBAT_CONFIG.PISTOL_RECOIL_YAW_RAD,
    physicsImpulse: 16.0,
  },
  m416: {
    id: 'm416',
    displayName: 'M416 RIFLE',
    shortLabel: 'M416',
    isMelee: false,
    isFullAuto: true,
    gripMode: 'twoHand',
    hasScopeOverlay: false,
    aimZoomFovRad: COMBAT_CONFIG.M416_AIM_FOV,
    aimCameraDistance: COMBAT_CONFIG.M416_AIM_DISTANCE,
    damage: COMBAT_CONFIG.M416_DAMAGE,
    rangeMeters: COMBAT_CONFIG.M416_RANGE_METERS,
    cooldownSeconds: COMBAT_CONFIG.M416_COOLDOWN_SEC,
    magazineSize: COMBAT_CONFIG.M416_MAG_SIZE,
    reloadSeconds: COMBAT_CONFIG.M416_RELOAD_SEC,
    staminaCost: 0,
    baseSpreadRad: COMBAT_CONFIG.M416_HIP_SPREAD_RAD,
    aimSpreadRad: COMBAT_CONFIG.M416_AIM_SPREAD_RAD,
    bloomPerShot: COMBAT_CONFIG.M416_BLOOM_PER_SHOT,
    aimBloomPerShot: COMBAT_CONFIG.M416_AIM_BLOOM_PER_SHOT,
    recoilPitchRad: COMBAT_CONFIG.M416_RECOIL_PITCH_RAD,
    recoilYawRad: COMBAT_CONFIG.M416_RECOIL_YAW_RAD,
    physicsImpulse: 18.0,
  },
};

export interface WeaponFrameContext {
  dt: number;
  playerFeetPos: Vector3;
  playerMoveSpeed: number;
  cameraPosition: Vector3;
  cameraForward: Vector3;
  cameraRight: Vector3;
  cameraUp: Vector3;
  cameraYaw: number;
  wantsAim: boolean;
  attackRequested: boolean;
  attackHeld: boolean;
  reloadRequested: boolean;
  swapRequested: boolean;
  selectSlot: 1 | 2 | 3 | null;
  vitals: PlayerVitals;
}

export interface WeaponStepResult {
  hud: WeaponHudSnapshot;
  isAiming: boolean;
  hasScopeOverlay: boolean;
  aimZoomFovRad: number;
  aimCameraDistance: number;
  gripMode: WeaponGripMode;
  forceFaceCamera: boolean;
  slashProgress: number;
  recoilKick: number;
  recoilPitchRad: number;
  recoilYawRad: number;
  hitEvent: CombatHitEvent | null;
}

export class WeaponSystem {
  private readonly physicsManager: PhysicsManager;
  private readonly targetRegistry: CombatTargetRegistry;
  private readonly visuals: WeaponVisuals;

  private activeWeapon: WeaponId = 'knife';
  private readonly unlockedWeapons: WeaponId[];
  private readonly ammo: Record<WeaponId, WeaponAmmoState>;

  private cooldownTimer = 0;
  private reloadTimer = 0;
  private isReloading = false;
  private isAiming = false;
  private bloomLevel = 0;
  private faceCameraTimer = 0;

  private readonly scratchTargetCenter = new Vector3();
  private readonly scratchHitPoint = new Vector3();
  private readonly scratchRayStart = new Vector3();
  private readonly scratchRayEnd = new Vector3();
  private readonly scratchShotDir = new Vector3();
  private readonly scratchImpulse = new Vector3();

  constructor(
    scene: Scene,
    physicsManager: PhysicsManager,
    targetRegistry: CombatTargetRegistry,
    weaponAttachSocket: TransformNode,
  ) {
    this.physicsManager = physicsManager;
    this.targetRegistry = targetRegistry;
    this.visuals = new WeaponVisuals(scene, weaponAttachSocket);

    const testMode = COMBAT_CONFIG.DEV_TEST_WEAPONS;
    this.unlockedWeapons = testMode ? ['knife', 'pistol', 'm416'] : ['knife'];
    this.ammo = {
      knife: { mag: 0, reserve: 0 },
      pistol: {
        mag: COMBAT_CONFIG.PISTOL_MAG_SIZE,
        reserve: testMode ? COMBAT_CONFIG.DEV_TEST_RESERVE_AMMO : COMBAT_CONFIG.PISTOL_START_RESERVE,
      },
      m416: {
        mag: COMBAT_CONFIG.M416_MAG_SIZE,
        reserve: testMode ? COMBAT_CONFIG.DEV_TEST_RESERVE_AMMO : COMBAT_CONFIG.M416_START_RESERVE,
      },
    };
  }

  public getTwoHandGripNodes(): TwoHandGripNodes {
    return this.visuals.getTwoHandGripNodes();
  }

  public isWeaponUnlocked(id: WeaponId): boolean {
    return this.unlockedWeapons.includes(id);
  }

  public getNearestPickupPrompt(playerFeetPos: Vector3): InteractPromptPayload | null {
    if (COMBAT_CONFIG.DEV_TEST_WEAPONS || this.isWeaponUnlocked('pistol')) return null;

    const dx = COMBAT_CONFIG.STUDY_PISTOL_POS_X - playerFeetPos.x;
    const dz = COMBAT_CONFIG.STUDY_PISTOL_POS_Z - playerFeetPos.z;
    const maxDist = COMBAT_CONFIG.PICKUP_INTERACT_RANGE;
    if (dx * dx + dz * dz <= maxDist * maxDist) {
      return {
        id: STUDY_PISTOL_PICKUP_ID,
        label: 'PICK UP 9MM PISTOL',
      };
    }
    return null;
  }

  public tryCollectPickup(id: string): { collected: boolean; toastMessage: string | null } {
    if (id !== STUDY_PISTOL_PICKUP_ID || this.isWeaponUnlocked('pistol')) {
      return { collected: false, toastMessage: null };
    }

    this.unlockWeapon('pistol');
    this.ammo.pistol.mag = COMBAT_CONFIG.PISTOL_MAG_SIZE;
    this.ammo.pistol.reserve = COMBAT_CONFIG.DEV_TEST_WEAPONS
      ? COMBAT_CONFIG.DEV_TEST_RESERVE_AMMO
      : COMBAT_CONFIG.PISTOL_START_RESERVE;
    this.visuals.removeStudyPistolPickup();
    this.equipWeapon('pistol');

    const total = this.ammo.pistol.mag + this.ammo.pistol.reserve;
    return {
      collected: true,
      toastMessage: `COLLECTED: 9MM PISTOL 2X (${total} ROUNDS)`,
    };
  }

  public addReserveAmmo(rounds: number): void {
    if (rounds <= 0) return;

    // In DEV_TEST_WEAPONS mode, reserve stays fixed at 500 across all firearms
    if (COMBAT_CONFIG.DEV_TEST_WEAPONS) {
      this.ammo.pistol.reserve = COMBAT_CONFIG.DEV_TEST_RESERVE_AMMO;
      this.ammo.m416.reserve = COMBAT_CONFIG.DEV_TEST_RESERVE_AMMO;
      return;
    }

    const targetId: WeaponId | null = !WEAPON_DEFS[this.activeWeapon].isMelee
      ? this.activeWeapon
      : this.isWeaponUnlocked('pistol')
        ? 'pistol'
        : this.isWeaponUnlocked('m416')
          ? 'm416'
          : null;

    if (!targetId) return;
    const state = this.ammo[targetId];
    state.reserve = Math.min(COMBAT_CONFIG.MAX_RESERVE_AMMO, state.reserve + Math.floor(rounds));
  }

  public resetForRespawn(): void {
    this.isReloading = false;
    this.reloadTimer = 0;
    this.isAiming = false;
    this.cooldownTimer = 0;
    this.bloomLevel = 0;

    if (COMBAT_CONFIG.DEV_TEST_WEAPONS) {
      this.ammo.pistol.mag = COMBAT_CONFIG.PISTOL_MAG_SIZE;
      this.ammo.pistol.reserve = COMBAT_CONFIG.DEV_TEST_RESERVE_AMMO;
      this.ammo.m416.mag = COMBAT_CONFIG.M416_MAG_SIZE;
      this.ammo.m416.reserve = COMBAT_CONFIG.DEV_TEST_RESERVE_AMMO;
      return;
    }

    if (this.isWeaponUnlocked('pistol')) {
      this.ammo.pistol.mag = COMBAT_CONFIG.PISTOL_MAG_SIZE;
      this.ammo.pistol.reserve = Math.max(
        this.ammo.pistol.reserve,
        COMBAT_CONFIG.PISTOL_START_RESERVE,
      );
    }
    if (this.isWeaponUnlocked('m416')) {
      this.ammo.m416.mag = COMBAT_CONFIG.M416_MAG_SIZE;
      this.ammo.m416.reserve = Math.max(this.ammo.m416.reserve, COMBAT_CONFIG.M416_START_RESERVE);
    }
  }

  public equipWeapon(id: WeaponId): boolean {
    if (!this.isWeaponUnlocked(id)) return false;
    if (this.activeWeapon === id) return true;

    this.activeWeapon = id;
    this.isReloading = false;
    this.reloadTimer = 0;
    this.cooldownTimer = 0.16;
    this.bloomLevel = 0;
    this.visuals.setEquippedWeapon(id);
    return true;
  }

  public update(ctx: WeaponFrameContext): WeaponStepResult {
    const dt = ctx.dt;

    if (ctx.selectSlot === 1) {
      this.equipWeapon('knife');
    } else if (ctx.selectSlot === 2) {
      this.equipWeapon('pistol');
    } else if (ctx.selectSlot === 3) {
      this.equipWeapon('m416');
    } else if (ctx.swapRequested && this.unlockedWeapons.length > 1) {
      const next = getNextUnlockedWeapon(this.activeWeapon, this.unlockedWeapons);
      this.equipWeapon(next);
    }

    const def = WEAPON_DEFS[this.activeWeapon];
    const activeAmmo = this.ammo[this.activeWeapon];
    const wantsFire = def.isFullAuto ? ctx.attackRequested || ctx.attackHeld : ctx.attackRequested;

    this.cooldownTimer = Math.max(0, this.cooldownTimer - dt);
    this.faceCameraTimer = Math.max(0, this.faceCameraTimer - dt);

    // Full-auto bloom decays slowly while firing continuously and recovers quickly once trigger is released
    const bloomDecayRate = def.isFullAuto && wantsFire && activeAmmo.mag > 0 ? 0.45 : 2.3;
    this.bloomLevel = Math.max(0, this.bloomLevel - dt * bloomDecayRate);

    if (this.isReloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        const res = calculateReloadTransfer(
          activeAmmo.mag,
          def.magazineSize,
          activeAmmo.reserve,
          COMBAT_CONFIG.DEV_TEST_WEAPONS,
        );
        activeAmmo.mag = res.nextMag;
        activeAmmo.reserve = res.nextReserve;
        this.isReloading = false;
        this.reloadTimer = 0;
      }
    } else if (
      ctx.reloadRequested &&
      !def.isMelee &&
      activeAmmo.mag < def.magazineSize &&
      (COMBAT_CONFIG.DEV_TEST_WEAPONS || activeAmmo.reserve > 0)
    ) {
      this.startReload(def, activeAmmo);
    }

    this.isAiming = !def.isMelee && !this.isReloading && ctx.wantsAim;

    let recoilPitchRad = 0;
    let recoilYawRad = 0;
    let hitEvent: CombatHitEvent | null = null;

    if (wantsFire && this.cooldownTimer <= 0 && !this.isReloading) {
      if (def.isMelee) {
        hitEvent = this.performKnifeSlash(ctx, def);
      } else if (activeAmmo.mag > 0) {
        const fireRes = this.performFirearmShot(ctx, def, activeAmmo);
        hitEvent = fireRes.hitEvent;
        recoilPitchRad = fireRes.recoilPitchRad;
        recoilYawRad = fireRes.recoilYawRad;
      } else if (COMBAT_CONFIG.DEV_TEST_WEAPONS || activeAmmo.reserve > 0) {
        this.startReload(def, activeAmmo);
      }
    }

    this.visuals.update(dt, this.isAiming, this.isReloading);

    const spreadRad = def.isMelee
      ? 0
      : computeEffectiveSpreadRad(
          def.baseSpreadRad,
          def.aimSpreadRad,
          this.isAiming,
          ctx.playerMoveSpeed,
          this.bloomLevel,
        );
    const spreadNormalized = def.isMelee ? 0 : Math.min(1, spreadRad / 0.09);

    return {
      hud: this.buildHudSnapshot(def, activeAmmo, spreadNormalized),
      isAiming: this.isAiming,
      hasScopeOverlay: def.hasScopeOverlay,
      aimZoomFovRad: def.aimZoomFovRad,
      aimCameraDistance: def.aimCameraDistance,
      gripMode: def.gripMode,
      // Rifles always face camera forward (strafe style) so the barrel points where the player aims
      forceFaceCamera: def.gripMode === 'twoHand' || this.isAiming || this.faceCameraTimer > 0,
      slashProgress: this.visuals.getSlashProgress(),
      recoilKick: this.visuals.getRecoilKick(),
      recoilPitchRad,
      recoilYawRad,
      hitEvent,
    };
  }

  public getHudSnapshot(): WeaponHudSnapshot {
    const def = WEAPON_DEFS[this.activeWeapon];
    return this.buildHudSnapshot(def, this.ammo[this.activeWeapon], 0);
  }

  private unlockWeapon(id: WeaponId): void {
    if (this.unlockedWeapons.includes(id)) return;
    this.unlockedWeapons.push(id);
    this.unlockedWeapons.sort(
      (a, b) => WEAPON_SLOT_ORDER.indexOf(a) - WEAPON_SLOT_ORDER.indexOf(b),
    );
  }

  private startReload(def: WeaponDefinition, activeAmmo: WeaponAmmoState): void {
    const hasReserve = COMBAT_CONFIG.DEV_TEST_WEAPONS || activeAmmo.reserve > 0;
    if (this.isReloading || !hasReserve || activeAmmo.mag >= def.magazineSize) return;
    this.isReloading = true;
    this.reloadTimer = def.reloadSeconds;
  }

  private performKnifeSlash(ctx: WeaponFrameContext, def: WeaponDefinition): CombatHitEvent | null {
    this.cooldownTimer = def.cooldownSeconds;
    this.faceCameraTimer = 0.42;
    ctx.vitals.drainStamina(def.staminaCost);
    this.visuals.triggerKnifeSlash();

    const forwardX = Math.sin(ctx.cameraYaw);
    const forwardZ = Math.cos(ctx.cameraYaw);

    let closestTargetHit: CombatHitEvent | null = null;
    let bestDist = Number.POSITIVE_INFINITY;

    for (const target of this.targetRegistry.getAllTargets()) {
      if (!target.isAlive()) continue;
      const center = target.getWorldCenter(this.scratchTargetCenter);
      if (Math.abs(center.y - (ctx.playerFeetPos.y + 1.0)) > 1.45) continue;

      const check = isTargetInMeleeArc({
        attackerX: ctx.playerFeetPos.x,
        attackerZ: ctx.playerFeetPos.z,
        forwardX,
        forwardZ,
        targetX: center.x,
        targetZ: center.z,
        maxRange: def.rangeMeters,
        minCosHalfAngle: Math.cos(COMBAT_CONFIG.KNIFE_ARC_HALF_ANGLE_RAD),
        targetRadius: 0.42,
      });

      if (check.hit && check.distance < bestDist) {
        bestDist = check.distance;
        this.scratchImpulse.set(forwardX, 0.15, forwardZ).normalize();
        const res = target.applyDamage(def.damage, center, this.scratchImpulse);
        if (res.damaged) {
          this.scratchHitPoint.copyFrom(center);
          closestTargetHit = { targetId: target.id, damage: def.damage, killed: res.killed };
        }
      }
    }

    if (closestTargetHit) {
      this.visuals.triggerMeleeSpark(this.scratchHitPoint);
      return closestTargetHit;
    }

    this.scratchRayStart.set(ctx.playerFeetPos.x, ctx.playerFeetPos.y + 1.15, ctx.playerFeetPos.z);
    this.scratchRayEnd.set(
      this.scratchRayStart.x + forwardX * def.rangeMeters,
      this.scratchRayStart.y - 0.12,
      this.scratchRayStart.z + forwardZ * def.rangeMeters,
    );

    const hit = this.physicsManager.raycast(this.scratchRayStart, this.scratchRayEnd);
    if (hit && hit.hasHit) {
      this.visuals.triggerMeleeSpark(hit.hitPointWorld);
      if (hit.body && hit.body.getMotionType() === PhysicsMotionType.DYNAMIC) {
        this.scratchImpulse.set(forwardX, 0.28, forwardZ).normalize().scaleInPlace(def.physicsImpulse);
        hit.body.applyImpulse(this.scratchImpulse, hit.hitPointWorld);
      }
    }

    return null;
  }

  private performFirearmShot(
    ctx: WeaponFrameContext,
    def: WeaponDefinition,
    activeAmmo: WeaponAmmoState,
  ): { hitEvent: CombatHitEvent | null; recoilPitchRad: number; recoilYawRad: number } {
    activeAmmo.mag = Math.max(0, activeAmmo.mag - 1);
    this.cooldownTimer = def.cooldownSeconds;
    this.faceCameraTimer = 0.55;

    const spreadRad = computeEffectiveSpreadRad(
      def.baseSpreadRad,
      def.aimSpreadRad,
      this.isAiming,
      ctx.playerMoveSpeed,
      this.bloomLevel,
    );
    const bloomGain = this.isAiming ? def.aimBloomPerShot : def.bloomPerShot;
    this.bloomLevel = Math.min(1, this.bloomLevel + bloomGain);

    const randYaw = (Math.random() * 2 - 1) * spreadRad;
    const randPitch = (Math.random() * 2 - 1) * spreadRad;
    this.scratchShotDir
      .copyFrom(ctx.cameraForward)
      .addInPlaceFromFloats(
        ctx.cameraRight.x * randYaw + ctx.cameraUp.x * randPitch,
        ctx.cameraRight.y * randYaw + ctx.cameraUp.y * randPitch,
        ctx.cameraRight.z * randYaw + ctx.cameraUp.z * randPitch,
      )
      .normalize();

    const camToPlayer = Math.hypot(
      ctx.playerFeetPos.x - ctx.cameraPosition.x,
      ctx.playerFeetPos.z - ctx.cameraPosition.z,
    );
    const startOffset = Math.max(0.5, camToPlayer * 0.72);
    this.scratchRayStart
      .copyFrom(ctx.cameraPosition)
      .addInPlaceFromFloats(
        this.scratchShotDir.x * startOffset,
        this.scratchShotDir.y * startOffset,
        this.scratchShotDir.z * startOffset,
      );
    this.scratchRayEnd
      .copyFrom(this.scratchRayStart)
      .addInPlaceFromFloats(
        this.scratchShotDir.x * def.rangeMeters,
        this.scratchShotDir.y * def.rangeMeters,
        this.scratchShotDir.z * def.rangeMeters,
      );

    const hit = this.physicsManager.raycast(this.scratchRayStart, this.scratchRayEnd);
    let hitEvent: CombatHitEvent | null = null;
    const kickStrength = def.isFullAuto ? 0.68 : 1.0;

    if (hit && hit.hasHit) {
      this.visuals.triggerFirearmShot(hit.hitPointWorld, true, kickStrength);

      const target = this.targetRegistry.findByBody(hit.body);
      if (target && target.isAlive()) {
        const res = target.applyDamage(def.damage, hit.hitPointWorld, this.scratchShotDir);
        if (res.damaged) {
          hitEvent = { targetId: target.id, damage: def.damage, killed: res.killed };
        }
      } else if (hit.body && hit.body.getMotionType() === PhysicsMotionType.DYNAMIC) {
        this.scratchImpulse.copyFrom(this.scratchShotDir).scaleInPlace(def.physicsImpulse);
        this.scratchImpulse.y += 1.6;
        hit.body.applyImpulse(this.scratchImpulse, hit.hitPointWorld);
      }
    } else {
      this.visuals.triggerFirearmShot(this.scratchRayEnd, false, kickStrength);
    }

    if (activeAmmo.mag === 0 && (COMBAT_CONFIG.DEV_TEST_WEAPONS || activeAmmo.reserve > 0)) {
      this.startReload(def, activeAmmo);
    }

    const aimRecoilScale = this.isAiming ? 0.62 : 1.0;
    const recoilPitchRad = -def.recoilPitchRad * aimRecoilScale;
    const recoilYawRad = (Math.random() * 2 - 1) * def.recoilYawRad * aimRecoilScale;

    return { hitEvent, recoilPitchRad, recoilYawRad };
  }

  private buildHudSnapshot(
    def: WeaponDefinition,
    activeAmmo: WeaponAmmoState,
    spreadNormalized: number,
  ): WeaponHudSnapshot {
    const reloadProgress =
      this.isReloading && def.reloadSeconds > 0
        ? Math.max(0, Math.min(1, 1 - this.reloadTimer / def.reloadSeconds))
        : 0;

    const nextId = getNextUnlockedWeapon(this.activeWeapon, this.unlockedWeapons);
    const nextWeaponLabel = this.unlockedWeapons.length > 1 ? WEAPON_DEFS[nextId].shortLabel : null;

    return {
      activeWeapon: this.activeWeapon,
      weaponName: def.displayName,
      unlockedWeapons: [...this.unlockedWeapons],
      nextWeaponLabel,
      hasPistol: this.isWeaponUnlocked('pistol'),
      isMelee: def.isMelee,
      hasScopeOverlay: def.hasScopeOverlay,
      ammoInMag: def.isMelee ? 0 : activeAmmo.mag,
      magazineSize: def.magazineSize,
      reserveAmmo: def.isMelee ? 0 : activeAmmo.reserve,
      isReloading: this.isReloading,
      reloadProgress,
      isAiming: this.isAiming,
      spreadNormalized,
    };
  }

  public dispose(): void {
    this.visuals.dispose();
  }
}
