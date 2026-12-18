import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { BoxExtent, WorldPropId } from '../world/propTypes';

export type DriveableVehiclePropId = 'Vehicle_Sports' | 'Vehicle_Pickup';

export type VehicleGear = 'P' | 'D' | 'R';

export interface VehicleSpec {
  propId: DriveableVehiclePropId;
  displayName: string;
  mass: number;
  maxForwardSpeed: number;
  maxReverseSpeed: number;
  engineAccel: number;
  brakeDecel: number;
  reverseAccel: number;
  lateralGrip: number;
  handbrakeLateralGrip: number;
  handbrakeDecel: number;
  airDrag: number;
  rollingDrag: number;
  steerTurnRate: number;
  centerOfMassY: number;
}

export interface VehicleControlInput {
  /** 0..1 forward accelerator pedal. */
  throttle: number;
  /** 0..1 brake / reverse pedal. */
  brakeReverse: number;
  /** -1 (left) to +1 (right) steering input. */
  steer: number;
  handbrake: boolean;
}

export interface VehicleHudSnapshot {
  isDriving: boolean;
  vehicleName: string;
  speedMps: number;
  speedKmh: number;
  gear: VehicleGear;
  handbrake: boolean;
  headlightsOn: boolean;
}

export interface DriveableVehicleSpawn {
  id: string;
  propId: DriveableVehiclePropId;
  x: number;
  y: number;
  z: number;
  yawRad: number;
  scale: number;
}

/**
 * Dynamic glTF vehicle visual hierarchy created via PropLibrary.instantiateDynamicVehicle().
 * Uses createInstance() sharing the single night-calibrated Atlas material (zero clones).
 */
export interface DynamicVehicleVisual {
  root: TransformNode;
  /** Child node holding body/wheel meshes so Checkpoint 2 can apply visual-only pitch/roll. */
  bodyVisualNode: TransformNode;
  instances: InstancedMesh[];
  frontWheelL: InstancedMesh[];
  frontWheelR: InstancedMesh[];
  backWheels: InstancedMesh[];
  bounds: BoxExtent;
  boundsCenterLocal: Vector3;
}

export const MAX_DRIVEABLE_VEHICLES = 3;
export const VEHICLE_INTERACT_RANGE_METERS = 3.0;
export const VEHICLE_SELF_RIGHT_SECONDS = 3.0;

export const VEHICLE_SPECS: Record<DriveableVehiclePropId, VehicleSpec> = {
  Vehicle_Sports: {
    propId: 'Vehicle_Sports',
    displayName: 'SPORTS CAR',
    mass: 1180,
    maxForwardSpeed: 22,
    maxReverseSpeed: 8.5,
    engineAccel: 14.5,
    brakeDecel: 24.0,
    reverseAccel: 9.5,
    lateralGrip: 9.5,
    handbrakeLateralGrip: 2.8,
    handbrakeDecel: 18.0,
    airDrag: 0.014,
    rollingDrag: 0.65,
    steerTurnRate: 2.35,
    centerOfMassY: 0.24,
  },
  Vehicle_Pickup: {
    propId: 'Vehicle_Pickup',
    displayName: 'PICKUP TRUCK',
    mass: 1350,
    maxForwardSpeed: 18,
    maxReverseSpeed: 7.5,
    engineAccel: 11.5,
    brakeDecel: 20.0,
    reverseAccel: 8.5,
    lateralGrip: 8.5,
    handbrakeLateralGrip: 2.6,
    handbrakeDecel: 16.0,
    airDrag: 0.018,
    rollingDrag: 0.72,
    steerTurnRate: 2.05,
    centerOfMassY: 0.26,
  },
};

export function isDriveableVehiclePropId(id: WorldPropId): id is DriveableVehiclePropId {
  return id === 'Vehicle_Sports' || id === 'Vehicle_Pickup';
}
