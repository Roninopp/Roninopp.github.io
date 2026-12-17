import { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { PhysicsAggregate } from '@babylonjs/core/Physics/v2/physicsAggregate';
import { PhysicsShapeType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import type { DamageableTarget } from './weaponTypes';

const WORLD_MAX_LIGHTS = 5;

class PracticeSteelTarget implements DamageableTarget {
  public readonly id: string;
  public readonly body: PhysicsBody;
  public readonly meshes: AbstractMesh[] = [];

  private readonly pivot: TransformNode;
  private readonly plateMesh: Mesh;
  private readonly aggregate: PhysicsAggregate;
  private readonly maxHealth = 60;
  private health = 60;
  private alive = true;
  private tiltAngle = 0;
  private hitFlashTimer = 0;
  private resetTimer = 0;
  private readonly plateMat: PBRMaterial;

  constructor(id: string, x: number, z: number, yawRad: number, scene: Scene) {
    this.id = id;

    this.pivot = new TransformNode(`${id}_pivot`, scene);
    this.pivot.position.set(x, 0, z);
    this.pivot.rotation.y = yawRad;

    const standMat = new PBRMaterial(`${id}_standMat`, scene);
    standMat.albedoColor = new Color3(0.24, 0.21, 0.19);
    standMat.roughness = 0.88;
    standMat.metallic = 0.35;
    standMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;

    this.plateMat = new PBRMaterial(`${id}_plateMat`, scene);
    this.plateMat.albedoColor = new Color3(0.56, 0.25, 0.2);
    this.plateMat.emissiveColor = new Color3(0, 0, 0);
    this.plateMat.roughness = 0.65;
    this.plateMat.metallic = 0.45;
    this.plateMat.maxSimultaneousLights = WORLD_MAX_LIGHTS;

    const base = MeshBuilder.CreateBox(
      `${id}_base`,
      { width: 0.72, height: 0.14, depth: 0.46 },
      scene,
    );
    base.parent = this.pivot;
    base.position.y = 0.07;
    base.material = standMat;
    base.receiveShadows = true;

    const post = MeshBuilder.CreateCylinder(
      `${id}_post`,
      { diameter: 0.08, height: 1.05, tessellation: 8 },
      scene,
    );
    post.parent = this.pivot;
    post.position.y = 0.56;
    post.material = standMat;

    // Shootable / slashable silhouette steel plate with static Havok collider
    const plate = MeshBuilder.CreateBox(
      `${id}_plate`,
      { width: 0.58, height: 0.82, depth: 0.08 },
      scene,
    );
    plate.parent = this.pivot;
    plate.position.y = 1.25;
    plate.material = this.plateMat;
    plate.receiveShadows = true;
    this.plateMesh = plate;

    this.aggregate = new PhysicsAggregate(
      plate,
      PhysicsShapeType.BOX,
      { mass: 0, friction: 0.7, restitution: 0.1 },
      scene,
    );
    this.body = this.aggregate.body;
    this.meshes.push(base, post, plate);
  }

  public getWorldCenter(out: Vector3): Vector3 {
    this.plateMesh.computeWorldMatrix(true);
    out.copyFrom(this.plateMesh.getAbsolutePosition());
    return out;
  }

  public isAlive(): boolean {
    return this.alive;
  }

  public applyDamage(
    amount: number,
    _hitPoint: Vector3,
    _impulseDirection: Vector3,
  ): { damaged: boolean; killed: boolean } {
    if (!this.alive || amount <= 0) {
      return { damaged: false, killed: false };
    }

    this.health = Math.max(0, this.health - amount);
    this.hitFlashTimer = 0.14;
    this.plateMat.emissiveColor.set(0.65, 0.25, 0.08);
    // Subtle recoil rock on non-fatal hits
    this.tiltAngle = Math.min(0.35, this.tiltAngle + 0.18);

    if (this.health <= 0) {
      this.alive = false;
      this.resetTimer = 8.0;
      return { damaged: true, killed: true };
    }

    return { damaged: true, killed: false };
  }

  public update(dt: number): void {
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
      if (this.hitFlashTimer <= 0) {
        this.plateMat.emissiveColor.set(0, 0, 0);
      }
    }

    if (!this.alive) {
      this.resetTimer -= dt;
      if (this.resetTimer <= 0) {
        this.alive = true;
        this.health = this.maxHealth;
      }
    }

    const targetTilt = this.alive ? 0 : Math.PI * 0.48;
    const blend = 1 - Math.exp(-10 * dt);
    this.tiltAngle += (targetTilt - this.tiltAngle) * blend;
    this.pivot.rotation.x = this.tiltAngle;
  }

  public dispose(): void {
    this.aggregate.dispose();
    this.pivot.dispose(false, true);
    this.plateMat.dispose();
  }
}

/**
 * Central damageable target registry for Phase 4 practice targets and Phase 5 zombies.
 */
export class CombatTargetRegistry {
  private readonly targets = new Set<DamageableTarget>();
  private readonly bodyIndex = new Map<PhysicsBody, DamageableTarget>();
  private readonly practiceTargets: PracticeSteelTarget[] = [];

  public register(target: DamageableTarget): void {
    this.targets.add(target);
    if (target.body) {
      this.bodyIndex.set(target.body, target);
    }
  }

  public unregister(target: DamageableTarget): void {
    this.targets.delete(target);
    if (target.body) {
      this.bodyIndex.delete(target.body);
    }
  }

  public findByBody(body: PhysicsBody | null | undefined): DamageableTarget | null {
    if (!body) return null;
    return this.bodyIndex.get(body) ?? null;
  }

  public getAllTargets(): ReadonlySet<DamageableTarget> {
    return this.targets;
  }

  /**
   * Spawns 3 lightweight weathered steel targets near the road and house yard for Phase 4 testing.
   */
  public spawnPhase4PracticeTargets(scene: Scene): AbstractMesh[] {
    const placements: Array<[string, number, number, number]> = [
      ['practiceTarget_roadW', -3.3, 9.8, 0.18],
      ['practiceTarget_yard', 4.4, 9.4, -0.45],
      ['practiceTarget_north', 2.4, 17.5, -0.15],
    ];

    const shadowCasters: AbstractMesh[] = [];
    for (const [id, x, z, yaw] of placements) {
      const target = new PracticeSteelTarget(id, x, z, yaw, scene);
      this.practiceTargets.push(target);
      this.register(target);
      shadowCasters.push(...target.meshes);
    }
    return shadowCasters;
  }

  public update(dt: number): void {
    for (const target of this.practiceTargets) {
      target.update(dt);
    }
  }

  public dispose(): void {
    for (const target of this.practiceTargets) {
      this.unregister(target);
      target.dispose();
    }
    this.practiceTargets.length = 0;
    this.targets.clear();
    this.bodyIndex.clear();
  }
}
