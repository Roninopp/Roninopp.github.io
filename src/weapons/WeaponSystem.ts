import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PhysicsMotionType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import { COMBAT_CONFIG } from '../config/gameConstants';
import type { PhysicsManager } from '../core/PhysicsManager';
import type { PlayerVitals } from '../player/PlayerVitals';
import type { InteractPromptPayload } from '../types/events';
import type { CombatTargetRegistry } from './CombatTargetRegistry';
import {
  calculateReloadTransfer,
  computeEffectiveSpreadRad,
  isTargetInMeleeArc,
} from './weaponMath';
import type { CombatHitEvent, WeaponDefinition, WeaponHudSnapshot, WeaponId } from './weaponTypes';
import { WeaponVisuals } from './WeaponVisuals';

export const STUDY_PISTOL_PICKUP_ID = 'pickup_study_pistol';

const WEAPON_DEFS: Record<WeaponId, WeaponDefinition> = {
  knife: {
    id: 'knife',
    displayName: 'SURVIVAL KNIFE',
    isMelee: true,
    damage: COMBAT_CONFIG.KNIFE_DAMAGE,
    rangeMeters: COMBAT_CONFIG.KNIFE_RANGE_METERS,
    cooldownSeconds: COMBAT_CONFIG.KNIFE_COOLDOWN_SEC,
    magazineSize: 0,
    reloadSeconds: 0,
    staminaCost: COMBAT_CONFIG.KNIFE_STAMINA_COST,
    baseSpreadRad: 0,
    aimSpreadRad: 0,
    recoilPitchRad: 0,
    recoilYawRad: 0,
    physicsImpulse: 6.5,
  },
  pistol: {
    id: 'pistol',
    displayName: '9MM PISTOL',
    isMelee: false,
    damage: COMBAT_CONFIG.PISTOL_DAMAGE,
    rangeMeters: COMBAT_CONFIG.PISTOL_RANGE_METERS,
    cooldownSeconds: COMBAT_CONFIG.PISTOL_COOLDOWN_SEC,
    magazineSize: COMBAT_CONFIG.PISTOL_MAG_SIZE,
    reloadSeconds: COMBAT_CONFIG.PISTOL_RELOAD_SEC,
    staminaCost: 0,
    baseSpreadRad: COMBAT_CONFIG.PISTOL_HIP_SPREAD_RAD,
    aimSpreadRad: COMBAT_CONFIG.PISTOL_AIM_SPREAD_RAD,
    recoilPitchRad: COMBAT_CONFIG.PISTOL_RECOIL_PITCH_RAD,
    recoilYawRad: COMBAT_CONFIG.PISTOL_RECOIL_YAW_RAD,
    physicsImpulse: 16.0,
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
  reloadRequested: boolean;
  swapRequested: boolean;
  selectSlot: 1 | 2 | null;
  vitals: PlayerVitals;
}

export interface WeaponStepResult {
  hud: WeaponHudSnapshot;
  isAiming: boolean;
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
  private hasPistol = false;
  private pistolMag: number = COMBAT_CONFIG.PISTOL_MAG_SIZE;
  private pistolReserve: number = COMBAT_CONFIG.PISTOL_START_RESERVE;

  private cooldownTimer = 0;
  private reloadTimer = 0;
  private isReloading = false;
  private isAiming = false;
  private bloomLevel = 0;
  private faceCameraTimer = 0;

  private readonly scratchTargetCenter = new Vector3();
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
  }

  public getNearestPickupPrompt(playerFeetPos: Vector3): InteractPromptPayload | null {
    if (this.hasPistol) return null;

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
    if (id !== STUDY_PISTOL_PICKUP_ID || this.hasPistol) {
      return { collected: false, toastMessage: null };
    }

    this.hasPistol = true;
    this.pistolMag = COMBAT_CONFIG.PISTOL_MAG_SIZE;
    this.pistolReserve = COMBAT_CONFIG.PISTOL_START_RESERVE;
    this.visuals.removeStudyPistolPickup();
    this.equipWeapon('pistol');

    const total = this.pistolMag + this.pistolReserve;
    return {
      collected: true,
      toastMessage: `COLLECTED: 9MM PISTOL 2X (${total} ROUNDS)`,
    };
  }

  public addReserveAmmo(rounds: number): void {
    if (!this.hasPistol || rounds <= 0) return;
    this.pistolReserve = Math.min(96, this.pistolReserve + Math.floor(rounds));
  }

  public resetForRespawn(): void {
    this.isReloading = false;
    this.reloadTimer = 0;
    this.isAiming = false;
    this.cooldownTimer = 0;
    this.bloomLevel = 0;
    if (this.hasPistol) {
      this.pistolMag = COMBAT_CONFIG.PISTOL_MAG_SIZE;
      this.pistolReserve = Math.max(this.pistolReserve, COMBAT_CONFIG.PISTOL_START_RESERVE);
    }
  }

  public equipWeapon(id: WeaponId): boolean {
    if (id === 'pistol' && !this.hasPistol) return false;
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
    } else if (ctx.selectSlot === 2 && this.hasPistol) {
      this.equipWeapon('pistol');
    } else if (ctx.swapRequested && this.hasPistol) {
      this.equipWeapon(this.activeWeapon === 'knife' ? 'pistol' : 'knife');
    }

    const def = WEAPON_DEFS[this.activeWeapon];
    this.cooldownTimer = Math.max(0, this.cooldownTimer - dt);
    this.faceCameraTimer = Math.max(0, this.faceCameraTimer - dt);
    this.bloomLevel = Math.max(0, this.bloomLevel - dt * 2.4);

    if (this.isReloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        const res = calculateReloadTransfer(this.pistolMag, def.magazineSize, this.pistolReserve);
        this.pistolMag = res.nextMag;
        this.pistolReserve = res.nextReserve;
        this.isReloading = false;
        this.reloadTimer = 0;
      }
    } else if (
      ctx.reloadRequested &&
      !def.isMelee &&
      this.pistolMag < def.magazineSize &&
      this.pistolReserve > 0
    ) {
      this.startReload(def);
    }

    this.isAiming = !def.isMelee && !this.isReloading && ctx.wantsAim;

    let recoilPitchRad = 0;
    let recoilYawRad = 0;
    let hitEvent: CombatHitEvent | null = null;

    if (ctx.attackRequested && this.cooldownTimer <= 0 && !this.isReloading) {
      if (def.isMelee) {
        hitEvent = this.performKnifeSlash(ctx, def);
      } else if (this.pistolMag > 0) {
        const fireRes = this.performPistolShot(ctx, def);
        hitEvent = fireRes.hitEvent;
        recoilPitchRad = fireRes.recoilPitchRad;
        recoilYawRad = fireRes.recoilYawRad;
      } else if (this.pistolReserve > 0) {
        this.startReload(def);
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
      hud: this.buildHudSnapshot(def, spreadNormalized),
      isAiming: this.isAiming,
      forceFaceCamera: this.isAiming || this.faceCameraTimer > 0,
      slashProgress: this.visuals.getSlashProgress(),
      recoilKick: this.visuals.getRecoilKick(),
      recoilPitchRad,
      recoilYawRad,
      hitEvent,
    };
  }

  public getHudSnapshot(): WeaponHudSnapshot {
    return this.buildHudSnapshot(WEAPON_DEFS[this.activeWeapon], 0);
  }

  private startReload(def: WeaponDefinition): void {
    if (this.isReloading || this.pistolReserve <= 0 || this.pistolMag >= def.magazineSize) return;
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
    const hitPointOut = new Vector3();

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
          hitPointOut.copyFrom(center);
          closestTargetHit = { targetId: target.id, damage: def.damage, killed: res.killed };
        }
      }
    }

    if (closestTargetHit) {
      this.visuals.triggerMeleeSpark(hitPointOut);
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

  private performPistolShot(
    ctx: WeaponFrameContext,
    def: WeaponDefinition,
  ): { hitEvent: CombatHitEvent | null; recoilPitchRad: number; recoilYawRad: number } {
    this.pistolMag = Math.max(0, this.pistolMag - 1);
    this.cooldownTimer = def.cooldownSeconds;
    this.faceCameraTimer = 0.55;

    const spreadRad = computeEffectiveSpreadRad(
      def.baseSpreadRad,
      def.aimSpreadRad,
      this.isAiming,
      ctx.playerMoveSpeed,
      this.bloomLevel,
    );
    this.bloomLevel = Math.min(1, this.bloomLevel + (this.isAiming ? 0.2 : 0.45));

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

    if (hit && hit.hasHit) {
      this.visuals.triggerPistolFire(hit.hitPointWorld, true);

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
      this.visuals.triggerPistolFire(this.scratchRayEnd, false);
    }

    if (this.pistolMag === 0 && this.pistolReserve > 0) {
      this.startReload(def);
    }

    const aimRecoilScale = this.isAiming ? 0.55 : 1.0;
    const recoilPitchRad = -def.recoilPitchRad * aimRecoilScale;
    const recoilYawRad = (Math.random() * 2 - 1) * def.recoilYawRad * aimRecoilScale;

    return { hitEvent, recoilPitchRad, recoilYawRad };
  }

  private buildHudSnapshot(def: WeaponDefinition, spreadNormalized: number): WeaponHudSnapshot {
    const reloadProgress =
      this.isReloading && def.reloadSeconds > 0
        ? Math.max(0, Math.min(1, 1 - this.reloadTimer / def.reloadSeconds))
        : 0;

    return {
      activeWeapon: this.activeWeapon,
      weaponName: def.displayName,
      hasPistol: this.hasPistol,
      isMelee: def.isMelee,
      ammoInMag: def.isMelee ? 0 : this.pistolMag,
      magazineSize: def.magazineSize,
      reserveAmmo: def.isMelee ? 0 : this.pistolReserve,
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
