import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import { PhysicsShapeBox, PhysicsShapeContainer } from '@babylonjs/core/Physics/v2/physicsShape';
import { PhysicsMotionType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Scene } from '@babylonjs/core/scene';
import { WORLD_CONFIG } from '../config/gameConstants';
import {
  computeArcadeVehicleStep,
  createArcadeStepResult,
  type ExitCandidateInput,
} from './vehiclePhysicsMath';
import type {
  DriveableVehicleSpawn,
  DynamicVehicleVisual,
  VehicleControlInput,
  VehicleGear,
  VehicleHudSnapshot,
  VehicleSpec,
} from './vehicleTypes';

const LOCAL_FORWARD = new Vector3(0, 0, 1);
const LOCAL_RIGHT = new Vector3(1, 0, 0);
const LOCAL_UP = new Vector3(0, 1, 0);

/**
 * Single dynamic Havok driveable vehicle with box collider, low center of mass,
 * angular damping, arcade physics stepping, 3-second self-righting, and zero per-frame allocations.
 */
export class DriveableVehicle {
  public readonly id: string;
  public readonly spec: VehicleSpec;
  public readonly visual: DynamicVehicleVisual;
  public readonly body: PhysicsBody;

  private readonly spawnX: number;
  private readonly spawnY: number;
  private readonly spawnZ: number;
  private readonly spawnYaw: number;

  private readonly shapeContainer: PhysicsShapeContainer;
  private readonly boxShape: PhysicsShapeBox;

  private isOccupied = false;
  private headlightsOn = true;
  private upsideDownSeconds = 0;
  private forwardSpeed = 0;
  private currentGear: VehicleGear = 'P';
  private handbrakeActive = false;
  private needsPhysicsSync = false;

  // Scratch objects eliminate all per-frame heap allocations
  private readonly scratchLinVel = new Vector3();
  private readonly scratchAngVel = new Vector3();
  private readonly scratchForward = new Vector3();
  private readonly scratchRight = new Vector3();
  private readonly scratchUp = new Vector3();
  private readonly scratchForce = new Vector3();
  private readonly scratchComWorld = new Vector3();
  private readonly scratchStepOut = createArcadeStepResult();
  private readonly scratchParkedControls: VehicleControlInput = {
    throttle: 0,
    brakeReverse: 0,
    steer: 0,
    handbrake: true,
  };

  constructor(
    spawn: DriveableVehicleSpawn,
    spec: VehicleSpec,
    visual: DynamicVehicleVisual,
    scene: Scene,
  ) {
    this.id = spawn.id;
    this.spec = spec;
    this.visual = visual;
    this.spawnX = spawn.x;
    this.spawnY = Math.max(0.05, spawn.y);
    this.spawnZ = spawn.z;
    this.spawnYaw = spawn.yawRad;

    this.visual.root.position.set(this.spawnX, this.spawnY, this.spawnZ);
    this.visual.root.rotationQuaternion = Quaternion.RotationYawPitchRoll(this.spawnYaw, 0, 0);
    this.visual.root.computeWorldMatrix(true);

    // Box collider sized directly from loaded glTF bounds; low sliding friction lets arcade math own grip
    const sx = Math.max(1.2, visual.bounds.width * spawn.scale);
    const sy = Math.max(0.9, visual.bounds.height * spawn.scale);
    const sz = Math.max(2.5, visual.bounds.depth * spawn.scale);

    this.boxShape = new PhysicsShapeBox(
      Vector3.Zero(),
      Quaternion.Identity(),
      new Vector3(sx, sy, sz),
      scene,
    );
    this.boxShape.material = { friction: 0.02, restitution: 0.05 };

    this.shapeContainer = new PhysicsShapeContainer(scene);
    this.shapeContainer.addChild(
      this.boxShape,
      new Vector3(
        visual.boundsCenterLocal.x * spawn.scale,
        sy * 0.5,
        visual.boundsCenterLocal.z * spawn.scale,
      ),
      Quaternion.Identity(),
    );

    this.body = new PhysicsBody(this.visual.root, PhysicsMotionType.DYNAMIC, false, scene);
    this.body.shape = this.shapeContainer;
    this.body.setMassProperties({
      mass: spec.mass,
      centerOfMass: new Vector3(0, spec.centerOfMassY, 0),
    });
    this.body.setLinearDamping(0.08);
    this.body.setAngularDamping(3.8);
  }

  public getShadowCasters(): AbstractMesh[] {
    return this.visual.instances;
  }

  public getPositionRef(out: Vector3): Vector3 {
    out.copyFrom(this.visual.root.position);
    return out;
  }

  public getForwardRef(out: Vector3): Vector3 {
    const q = this.visual.root.rotationQuaternion;
    if (q) {
      LOCAL_FORWARD.rotateByQuaternionToRef(q, out);
    } else {
      out.set(0, 0, 1);
    }
    return out;
  }

  public getYaw(): number {
    this.getForwardRef(this.scratchForward);
    return Math.atan2(this.scratchForward.x, this.scratchForward.z);
  }

  public getSpeedMps(): number {
    return this.forwardSpeed;
  }

  public isDriven(): boolean {
    return this.isOccupied;
  }

  public setOccupied(occupied: boolean): void {
    this.isOccupied = occupied;
    if (!occupied) {
      this.handbrakeActive = true;
      this.currentGear = 'P';
    }
  }

  public toggleHeadlights(): boolean {
    this.headlightsOn = !this.headlightsOn;
    return this.headlightsOn;
  }

  public areHeadlightsOn(): boolean {
    return this.headlightsOn;
  }

  public getExitCandidateInput(): ExitCandidateInput {
    this.refreshAxes();
    const pos = this.visual.root.position;
    return {
      carX: pos.x,
      carY: pos.y,
      carZ: pos.z,
      rightX: this.scratchRight.x,
      rightZ: this.scratchRight.z,
      forwardX: this.scratchForward.x,
      forwardZ: this.scratchForward.z,
      halfWidth: this.visual.bounds.width * 0.5,
      halfDepth: this.visual.bounds.depth * 0.5,
      height: this.visual.bounds.height,
    };
  }

  public getHudSnapshot(): VehicleHudSnapshot {
    const absMps = Math.abs(this.forwardSpeed);
    return {
      isDriving: this.isOccupied,
      vehicleName: this.spec.displayName,
      speedMps: absMps,
      speedKmh: Math.round(absMps * 3.6),
      gear: this.currentGear,
      handbrake: this.handbrakeActive,
      headlightsOn: this.headlightsOn,
    };
  }

  public resetToSpawn(): void {
    this.isOccupied = false;
    this.upsideDownSeconds = 0;
    this.forwardSpeed = 0;
    this.currentGear = 'P';
    this.handbrakeActive = true;
    this.teleportTransform(this.spawnX, this.spawnY, this.spawnZ, this.spawnYaw);
  }

  public step(dt: number, controls: VehicleControlInput | null): void {
    // Re-disable preStep one frame after any teleport / self-right sync
    if (this.needsPhysicsSync) {
      this.body.disablePreStep = true;
      this.needsPhysicsSync = false;
    }

    this.refreshAxes();
    this.body.getLinearVelocityToRef(this.scratchLinVel);
    this.body.getAngularVelocityToRef(this.scratchAngVel);

    const fwdSpeed = Vector3.Dot(this.scratchLinVel, this.scratchForward);
    const latSpeed = Vector3.Dot(this.scratchLinVel, this.scratchRight);
    this.forwardSpeed = fwdSpeed;

    const activeControls = this.isOccupied && controls ? controls : this.scratchParkedControls;
    this.handbrakeActive = !this.isOccupied || activeControls.handbrake;

    const res = computeArcadeVehicleStep(
      {
        dt,
        spec: this.spec,
        controls: activeControls,
        forwardSpeed: fwdSpeed,
        lateralSpeed: latSpeed,
        yawRate: this.scratchAngVel.y,
        upY: this.scratchUp.y,
        upsideDownSeconds: this.upsideDownSeconds,
        isParked: !this.isOccupied,
      },
      this.scratchStepOut,
    );

    this.upsideDownSeconds = res.nextUpsideDownSeconds;
    this.currentGear = res.gear;

    if (res.shouldSelfRight) {
      const pos = this.visual.root.position;
      const yaw = Math.atan2(this.scratchForward.x, this.scratchForward.z);
      this.teleportTransform(pos.x, Math.max(0.55, pos.y + 0.55), pos.z, yaw);
      return;
    }

    // Apply combined longitudinal + lateral arcade forces at center of mass to prevent tip-overs
    const pos = this.visual.root.position;
    this.scratchComWorld.set(pos.x, pos.y + this.spec.centerOfMassY, pos.z);
    this.scratchForce.set(
      this.scratchForward.x * res.longitudinalForce + this.scratchRight.x * res.lateralForce,
      this.scratchForward.y * res.longitudinalForce + this.scratchRight.y * res.lateralForce,
      this.scratchForward.z * res.longitudinalForce + this.scratchRight.z * res.lateralForce,
    );
    this.body.applyForce(this.scratchForce, this.scratchComWorld);

    // Apply smooth speed-scaled steering yaw rate while damping unwanted pitch/roll wobble
    if (this.scratchUp.y > 0.45) {
      const yawBlend = 1 - Math.exp(-10 * dt);
      const nextYawRate = this.isOccupied
        ? this.scratchAngVel.y + (res.targetYawRate - this.scratchAngVel.y) * yawBlend
        : this.scratchAngVel.y * Math.exp(-10 * dt);
      this.scratchAngVel.set(
        this.scratchAngVel.x * 0.88,
        nextYawRate,
        this.scratchAngVel.z * 0.88,
      );
      this.body.setAngularVelocity(this.scratchAngVel);
    }

    // Keep vehicle inside the 150m x 150m world bounds
    this.clampWithinWorldBounds();
  }

  private refreshAxes(): void {
    const q = this.visual.root.rotationQuaternion;
    if (q) {
      LOCAL_FORWARD.rotateByQuaternionToRef(q, this.scratchForward);
      LOCAL_RIGHT.rotateByQuaternionToRef(q, this.scratchRight);
      LOCAL_UP.rotateByQuaternionToRef(q, this.scratchUp);
    } else {
      this.scratchForward.set(0, 0, 1);
      this.scratchRight.set(1, 0, 0);
      this.scratchUp.set(0, 1, 0);
    }
  }

  private teleportTransform(x: number, y: number, z: number, yawRad: number): void {
    this.body.disablePreStep = false;
    this.visual.root.position.set(x, y, z);
    if (!this.visual.root.rotationQuaternion) {
      this.visual.root.rotationQuaternion = Quaternion.RotationYawPitchRoll(yawRad, 0, 0);
    } else {
      Quaternion.RotationYawPitchRollToRef(yawRad, 0, 0, this.visual.root.rotationQuaternion);
    }
    this.scratchLinVel.set(0, 0, 0);
    this.scratchAngVel.set(0, 0, 0);
    this.body.setLinearVelocity(this.scratchLinVel);
    this.body.setAngularVelocity(this.scratchAngVel);
    this.needsPhysicsSync = true;
  }

  private clampWithinWorldBounds(): void {
    const pos = this.visual.root.position;
    const limit = WORLD_CONFIG.HALF_SIZE_METERS - 3.5;
    let clamped = false;
    let nx = pos.x;
    let nz = pos.z;

    if (nx > limit) {
      nx = limit;
      clamped = true;
    } else if (nx < -limit) {
      nx = -limit;
      clamped = true;
    }
    if (nz > limit) {
      nz = limit;
      clamped = true;
    } else if (nz < -limit) {
      nz = -limit;
      clamped = true;
    }

    if (clamped || pos.y < -5) {
      const yaw = Math.atan2(this.scratchForward.x, this.scratchForward.z);
      this.teleportTransform(nx, Math.max(0.15, pos.y), nz, yaw);
    }
  }

  public dispose(): void {
    this.body.dispose();
    this.shapeContainer.dispose();
    this.boxShape.dispose();
    this.visual.root.dispose(false, true);
  }
}
