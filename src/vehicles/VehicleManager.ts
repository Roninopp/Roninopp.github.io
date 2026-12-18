import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Scene } from '@babylonjs/core/scene';
import { WORLD_CONFIG } from '../config/gameConstants';
import type { PhysicsManager } from '../core/PhysicsManager';
import type { InteractPromptPayload } from '../types/events';
import type { PropLibrary } from '../world/PropLibrary';
import { DriveableVehicle } from './DriveableVehicle';
import { computeVehicleExitCandidates } from './vehiclePhysicsMath';
import {
  MAX_DRIVEABLE_VEHICLES,
  VEHICLE_INTERACT_RANGE_METERS,
  VEHICLE_SPECS,
  type DriveableVehicleSpawn,
  type VehicleControlInput,
  type VehicleHudSnapshot,
} from './vehicleTypes';

export const DRIVE_PROMPT_PREFIX = 'drive_vehicle:';

const IDLE_HUD_SNAPSHOT: VehicleHudSnapshot = {
  isDriving: false,
  vehicleName: '',
  speedMps: 0,
  speedKmh: 0,
  gear: 'P',
  handbrake: false,
  headlightsOn: false,
};

/**
 * Manages up to MAX_DRIVEABLE_VEHICLES (3) dynamic Havok cars, 3m "DRIVE" interact prompts,
 * raycast-checked driver-door exits, and per-frame physics stepping.
 */
export class VehicleManager {
  private readonly scene: Scene;
  private readonly vehicles: DriveableVehicle[] = [];
  private activeVehicle: DriveableVehicle | null = null;

  private readonly scratchPos = new Vector3();
  private readonly scratchRayStart = new Vector3();
  private readonly scratchRayEnd = new Vector3();

  constructor(scene: Scene) {
    this.scene = scene;
  }

  public spawnVehicles(
    spawns: readonly DriveableVehicleSpawn[],
    propLibrary: PropLibrary,
  ): AbstractMesh[] {
    const shadowCasters: AbstractMesh[] = [];
    const cappedCount = Math.min(spawns.length, MAX_DRIVEABLE_VEHICLES);

    for (let i = 0; i < cappedCount; i++) {
      const spawn = spawns[i];
      const spec = VEHICLE_SPECS[spawn.propId];
      const visual = propLibrary.instantiateDynamicVehicle(spawn.propId, spawn.id, spawn.scale);
      if (!visual) continue;

      const vehicle = new DriveableVehicle(spawn, spec, visual, this.scene);
      this.vehicles.push(vehicle);
      shadowCasters.push(...vehicle.getShadowCasters());
    }

    return shadowCasters;
  }

  public getActiveVehicle(): DriveableVehicle | null {
    return this.activeVehicle;
  }

  public isDriving(): boolean {
    return this.activeVehicle !== null;
  }

  public getNearestDrivePrompt(playerFeetPos: Vector3): InteractPromptPayload | null {
    if (this.activeVehicle) return null;

    const maxRangeSq = VEHICLE_INTERACT_RANGE_METERS * VEHICLE_INTERACT_RANGE_METERS;
    let best: DriveableVehicle | null = null;
    let bestDistSq = maxRangeSq;

    for (const v of this.vehicles) {
      v.getPositionRef(this.scratchPos);
      const dx = this.scratchPos.x - playerFeetPos.x;
      const dz = this.scratchPos.z - playerFeetPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        best = v;
      }
    }

    if (!best) return null;
    return {
      id: `${DRIVE_PROMPT_PREFIX}${best.id}`,
      label: 'DRIVE',
    };
  }

  public tryEnterByPromptId(promptId: string): DriveableVehicle | null {
    if (this.activeVehicle || !promptId.startsWith(DRIVE_PROMPT_PREFIX)) return null;
    const vehicleId = promptId.slice(DRIVE_PROMPT_PREFIX.length);
    const vehicle = this.vehicles.find((v) => v.id === vehicleId);
    if (!vehicle) return null;

    vehicle.setOccupied(true);
    this.activeVehicle = vehicle;
    return vehicle;
  }

  /**
   * Exits the active vehicle, placing the player at the first raycast-clear spot
   * beside the driver door (falling back to passenger, rear, front, or roof).
   */
  public exitActiveVehicle(physicsManager: PhysicsManager, outExitPos: Vector3): boolean {
    const vehicle = this.activeVehicle;
    if (!vehicle) return false;

    const candidates = computeVehicleExitCandidates(vehicle.getExitCandidateInput());
    vehicle.getPositionRef(this.scratchPos);
    const worldLimit = WORLD_CONFIG.HALF_SIZE_METERS - 2.5;

    let chosen = candidates[candidates.length - 1];
    for (let i = 0; i < candidates.length - 1; i++) {
      const c = candidates[i];
      if (Math.abs(c.x) > worldLimit || Math.abs(c.z) > worldLimit) continue;

      // 1. Horizontal clearance check from car side out to candidate chest height
      this.scratchRayStart.set(this.scratchPos.x, this.scratchPos.y + 0.95, this.scratchPos.z);
      this.scratchRayEnd.set(c.x, c.y + 0.95, c.z);
      const sideHit = physicsManager.raycast(this.scratchRayStart, this.scratchRayEnd);
      if (sideHit && sideHit.hasHit && sideHit.body !== vehicle.body) {
        continue;
      }

      // 2. Vertical headroom check at candidate spot to make sure no prop/wall occupies it
      this.scratchRayStart.set(c.x, c.y + 1.85, c.z);
      this.scratchRayEnd.set(c.x, c.y + 0.2, c.z);
      const downHit = physicsManager.raycast(this.scratchRayStart, this.scratchRayEnd);
      if (downHit && downHit.hasHit && downHit.body !== vehicle.body) {
        continue;
      }

      chosen = c;
      break;
    }

    vehicle.setOccupied(false);
    this.activeVehicle = null;
    outExitPos.set(chosen.x, chosen.y, chosen.z);
    return true;
  }

  public parkActiveVehicleOnDeath(): void {
    if (!this.activeVehicle) return;
    this.activeVehicle.setOccupied(false);
    this.activeVehicle = null;
  }

  public resetAllVehicles(): void {
    this.activeVehicle = null;
    for (const v of this.vehicles) {
      v.resetToSpawn();
    }
  }

  public toggleActiveHeadlights(): boolean {
    if (!this.activeVehicle) return false;
    return this.activeVehicle.toggleHeadlights();
  }

  public getHudSnapshot(): VehicleHudSnapshot {
    if (!this.activeVehicle) return IDLE_HUD_SNAPSHOT;
    return this.activeVehicle.getHudSnapshot();
  }

  public getActiveDynamicCount(): number {
    return this.vehicles.length;
  }

  public update(dt: number, activeControls: VehicleControlInput | null): void {
    for (const v of this.vehicles) {
      v.step(dt, v === this.activeVehicle ? activeControls : null);
    }
  }

  public dispose(): void {
    this.activeVehicle = null;
    for (const v of this.vehicles) {
      v.dispose();
    }
    this.vehicles.length = 0;
  }
}
