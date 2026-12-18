import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import { PhysicsShapeCapsule } from '@babylonjs/core/Physics/v2/physicsShape';
import { PhysicsMotionType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { Scene } from '@babylonjs/core/scene';
import type { DamageableTarget } from '../weapons/weaponTypes';
import { evaluateZombieDamage } from './zombieAiMath';
import type { ZombieMeshLibrary, ZombieRigInstance } from './ZombieMeshLibrary';
import {
  ZOMBIE_ARCHETYPES,
  type ZombieArchetype,
  type ZombieArchetypeStats,
  type ZombieBehaviorState,
  type ZombieLodTier,
} from './zombieTypes';

const CAPSULE_CENTER_Y = 0.88;
const CORPSE_DESPAWN_SECONDS = 5.5;

/**
 * Single pooled zombie actor implementing DamageableTarget so existing Phase 4 knife & pistol
 * combat hits zombies directly via Havok raycasts and melee arcs.
 */
export class ZombieEntity implements DamageableTarget {
  public readonly id: string;
  public readonly body: PhysicsBody;

  private readonly library: ZombieMeshLibrary;
  private readonly rig: ZombieRigInstance;
  private readonly colliderNode: TransformNode;
  private readonly colliderShape: PhysicsShapeCapsule;
  private readonly headTiltSign: number;
  private stats: ZombieArchetypeStats;

  private state: ZombieBehaviorState = 'dormant';
  private lodTier: ZombieLodTier = 2;
  private health = 0;
  private x = 0;
  private y = 0;
  private z = 0;
  private yaw = 0;

  private animPhase = Math.random() * Math.PI * 2;
  private attackCooldownTimer = 0;
  private attackWindupTimer = 0;
  private attackDelivered = false;
  private staggerTimer = 0;
  private corpseTimer = 0;
  private fallProgress = 0;

  constructor(id: string, archetype: ZombieArchetype, library: ZombieMeshLibrary, scene: Scene) {
    this.id = id;
    this.library = library;
    this.stats = ZOMBIE_ARCHETYPES[archetype];
    this.headTiltSign = Math.random() < 0.5 ? -1 : 1;

    this.rig = library.createRigInstance(
      id,
      this.stats.scaleX,
      this.stats.scaleY,
      this.stats.scaleZ,
    );

    // Animated Havok capsule stays parked underground when dormant/dead for zero GC churn
    this.colliderNode = new TransformNode(`${id}_collider`, scene);
    this.colliderNode.position.set(0, -30, 0);
    this.colliderNode.rotationQuaternion = Quaternion.Identity();

    this.colliderShape = new PhysicsShapeCapsule(
      new Vector3(0, -0.52, 0),
      new Vector3(0, 0.52, 0),
      0.38,
      scene,
    );
    this.colliderShape.material = { friction: 0.4, restitution: 0.05 };

    this.body = new PhysicsBody(this.colliderNode, PhysicsMotionType.ANIMATED, false, scene);
    this.body.shape = this.colliderShape;
    this.body.disablePreStep = false;

    this.setDormant();
  }

  public spawn(x: number, z: number, archetype: ZombieArchetype): void {
    this.stats = ZOMBIE_ARCHETYPES[archetype];
    this.rig.root.scaling.set(this.stats.scaleX, this.stats.scaleY, this.stats.scaleZ);

    this.x = x;
    this.y = 0;
    this.z = z;
    this.yaw = Math.random() * Math.PI * 2;
    this.health = this.stats.maxHealth;
    this.state = 'chase';
    this.lodTier = 1;
    this.attackCooldownTimer = 0.4;
    this.attackWindupTimer = 0;
    this.attackDelivered = false;
    this.staggerTimer = 0;
    this.corpseTimer = 0;
    this.fallProgress = 0;

    this.rig.root.rotation.set(0, this.yaw, 0);
    this.rig.root.setEnabled(true);
    this.syncTransforms();
  }

  public setDormant(): void {
    this.state = 'dormant';
    this.lodTier = 2;
    this.health = 0;
    this.rig.root.setEnabled(false);
    this.colliderNode.position.set(0, -30, 0);
  }

  public isDormant(): boolean {
    return this.state === 'dormant';
  }

  public isAlive(): boolean {
    return this.state !== 'dormant' && this.state !== 'dead';
  }

  public getState(): ZombieBehaviorState {
    return this.state;
  }

  public getLodTier(): ZombieLodTier {
    return this.lodTier;
  }

  public setLodTier(tier: ZombieLodTier): void {
    this.lodTier = tier;
  }

  public getPositionXZ(): { x: number; z: number } {
    return { x: this.x, z: this.z };
  }

  public getWorldCenter(out: Vector3): Vector3 {
    out.set(this.x, this.y + 1.05, this.z);
    return out;
  }

  public applyDamage(
    amount: number,
    hitPoint: Vector3,
    impulseDirection: Vector3,
  ): { damaged: boolean; killed: boolean } {
    if (!this.isAlive() || amount <= 0) {
      return { damaged: false, killed: false };
    }

    const { finalDamage, isHeadshot } = evaluateZombieDamage(amount, hitPoint.y, this.y);
    this.health = Math.max(0, this.health - finalDamage);
    this.library.triggerBloodBurst(hitPoint, isHeadshot);

    // Brief knockback shove away from hit direction
    const push = isHeadshot ? 0.34 : 0.22;
    this.x += impulseDirection.x * push;
    this.z += impulseDirection.z * push;

    if (this.health <= 0) {
      this.state = 'dead';
      this.corpseTimer = CORPSE_DESPAWN_SECONDS;
      this.fallProgress = 0;
      this.colliderNode.position.set(0, -30, 0);
      return { damaged: true, killed: true };
    }

    this.state = 'stagger';
    this.staggerTimer = isHeadshot ? 0.34 : 0.2;
    this.attackWindupTimer = 0;
    return { damaged: true, killed: false };
  }

  /**
   * Advances movement, attack swing, stagger, and corpse collapse.
   * Returns damage dealt to the player on this frame (0 if no bite landed).
   */
  public step(params: {
    dt: number;
    steerX: number;
    steerZ: number;
    sepX: number;
    sepZ: number;
    distToPlayer: number;
    holdAtDoor: boolean;
    insideHouseFloor: boolean;
  }): number {
    const { dt, steerX, steerZ, sepX, sepZ, distToPlayer, holdAtDoor, insideHouseFloor } = params;

    if (this.state === 'dormant') return 0;

    if (this.state === 'dead') {
      this.fallProgress = Math.min(1, this.fallProgress + dt * 3.6);
      this.rig.root.rotation.x = -Math.PI * 0.48 * this.fallProgress;
      this.rig.root.position.set(this.x, this.y + 0.14 * this.fallProgress, this.z);
      this.corpseTimer -= dt;
      if (this.corpseTimer <= 0) {
        this.setDormant();
      }
      return 0;
    }

    this.y = insideHouseFloor ? 0.16 : 0;
    this.attackCooldownTimer = Math.max(0, this.attackCooldownTimer - dt);

    let dealtDamage = 0;

    if (this.state === 'stagger') {
      this.staggerTimer -= dt;
      if (this.staggerTimer <= 0) {
        this.state = 'chase';
      }
    } else if (this.state === 'attack') {
      this.attackWindupTimer -= dt;
      if (!this.attackDelivered && this.attackWindupTimer <= 0.22) {
        this.attackDelivered = true;
        if (distToPlayer <= this.stats.attackRangeMeters + 0.45 && !holdAtDoor) {
          dealtDamage = this.stats.attackDamage;
        }
      }
      if (this.attackWindupTimer <= 0) {
        this.state = 'chase';
        this.attackCooldownTimer = this.stats.attackCooldownSeconds;
      }
    } else if (
      distToPlayer <= this.stats.attackRangeMeters &&
      this.attackCooldownTimer <= 0 &&
      !holdAtDoor
    ) {
      this.state = 'attack';
      this.attackWindupTimer = 0.48;
      this.attackDelivered = false;
    } else if (!holdAtDoor) {
      // Combine steering toward target with soft neighbor separation
      const moveX = steerX + sepX * 0.75;
      const moveZ = steerZ + sepZ * 0.75;
      const mag = Math.hypot(moveX, moveZ);
      if (mag > 0.001) {
        const speed = this.stats.moveSpeed;
        this.x += (moveX / mag) * speed * dt;
        this.z += (moveZ / mag) * speed * dt;
      }
    }

    // Smooth yaw turn toward steering vector
    const targetYaw = Math.atan2(steerX, steerZ);
    let deltaYaw = targetYaw - this.yaw;
    while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
    while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
    this.yaw += deltaYaw * (1 - Math.exp(-8 * dt));

    this.syncTransforms();

    // Full horror shambling animation at LOD 0; lightweight bob at LOD 1
    if (this.lodTier === 0) {
      this.updateFullAnimation(dt, !holdAtDoor);
    } else {
      this.updateMidLodAnimation(dt);
    }

    return dealtDamage;
  }

  private syncTransforms(): void {
    this.rig.root.position.set(this.x, this.y, this.z);
    this.rig.root.rotation.set(0, this.yaw, 0);
    this.colliderNode.position.set(this.x, this.y + CAPSULE_CENTER_Y, this.z);
  }

  private updateFullAnimation(dt: number, isMoving: boolean): void {
    const isRunner = this.stats.archetype === 'runner';
    const speedFactor = isRunner ? 8.4 : 4.4;
    this.animPhase += dt * (isMoving ? speedFactor : 2.2);

    if (this.state === 'stagger') {
      this.rig.torso.rotation.x = -0.32;
      this.rig.torso.rotation.z = this.headTiltSign * 0.08;
      this.rig.head.rotation.x = -0.18;
      this.rig.head.rotation.z = this.headTiltSign * 0.24;
      this.rig.leftArm.rotation.x = -0.6;
      this.rig.rightArm.rotation.x = -0.6;
      return;
    }

    if (this.state === 'attack') {
      const lunge = Math.sin((1 - this.attackWindupTimer / 0.48) * Math.PI);
      this.rig.torso.rotation.x = (isRunner ? 0.4 : 0.28) + lunge * 0.26;
      this.rig.torso.rotation.z = 0;
      this.rig.leftArm.rotation.x = -1.65 - lunge * 0.45;
      this.rig.rightArm.rotation.x = -1.65 - lunge * 0.45;
      this.rig.head.rotation.x = -0.15;
      this.rig.head.rotation.z = this.headTiltSign * 0.16;
      return;
    }

    if (isRunner) {
      // Aggressive forward lean & driving stride for Runners
      const s = Math.sin(this.animPhase);
      const c = Math.cos(this.animPhase);
      const stride = isMoving ? 0.72 : 0.05;

      this.rig.pelvis.position.y = 0.82 + Math.abs(c) * 0.06;
      this.rig.torso.rotation.x = isMoving ? 0.44 + Math.abs(c) * 0.06 : 0.34;
      this.rig.torso.rotation.z = s * 0.06;
      this.rig.head.rotation.x = -0.24;
      this.rig.head.rotation.z = this.headTiltSign * 0.15 + s * 0.06;

      this.rig.leftArm.rotation.x = -1.46 + s * 0.28;
      this.rig.rightArm.rotation.x = -1.54 - s * 0.28;
      this.rig.leftLeg.rotation.x = s * stride;
      this.rig.rightLeg.rotation.x = -s * stride;
      return;
    }

    // Uneven step timing for Shamblers: quick heavy lunge followed by a dragging step
    const warpedPhase = this.animPhase + 0.44 * Math.sin(this.animPhase);
    const lurchS = Math.sin(warpedPhase);
    const lurchC = Math.cos(warpedPhase);

    this.rig.pelvis.position.y = 0.82 + (isMoving ? Math.max(0, lurchC) * 0.065 : Math.abs(lurchC) * 0.015);
    this.rig.torso.rotation.x = 0.18 + (isMoving ? Math.max(0, lurchS) * 0.1 : 0);
    this.rig.torso.rotation.z = lurchS * 0.12 + this.headTiltSign * 0.05;
    this.rig.head.rotation.x = 0.08 + Math.max(0, -lurchC) * 0.08;
    this.rig.head.rotation.z = this.headTiltSign * 0.26 - lurchS * 0.09;

    // Outstretched zombie grasping arms with eerie uneven sway
    this.rig.leftArm.rotation.x = -1.26 + lurchS * 0.22;
    this.rig.rightArm.rotation.x = -1.4 - lurchS * 0.16;
    if (isMoving) {
      this.rig.leftLeg.rotation.x = lurchS * 0.46;
      this.rig.rightLeg.rotation.x = -lurchS * 0.32 - 0.08;
    } else {
      this.rig.leftLeg.rotation.x = 0.03;
      this.rig.rightLeg.rotation.x = -0.03;
    }
  }

  private updateMidLodAnimation(dt: number): void {
    const isRunner = this.stats.archetype === 'runner';
    this.animPhase += dt * (isRunner ? 7.2 : 4.2);
    const phase = isRunner ? this.animPhase : this.animPhase + 0.38 * Math.sin(this.animPhase);
    const s = Math.sin(phase);

    this.rig.torso.rotation.x = isRunner ? 0.42 : 0.2;
    this.rig.torso.rotation.z = isRunner ? 0 : s * 0.09;
    this.rig.head.rotation.x = isRunner ? -0.2 : 0.06;
    this.rig.head.rotation.z = this.headTiltSign * (isRunner ? 0.14 : 0.24);
    this.rig.leftArm.rotation.x = -1.35;
    this.rig.rightArm.rotation.x = -1.35;
    this.rig.leftLeg.rotation.x = s * (isRunner ? 0.6 : 0.4);
    this.rig.rightLeg.rotation.x = -s * (isRunner ? 0.6 : 0.32);
  }

  public dispose(): void {
    this.body.dispose();
    this.colliderShape.dispose();
    this.colliderNode.dispose();
    this.rig.root.dispose(false, true);
  }
}
