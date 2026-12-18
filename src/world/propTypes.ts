export type WorldPropId =
  | 'Vehicle_Pickup'
  | 'Vehicle_Pickup_Armored'
  | 'Vehicle_Sports'
  | 'Vehicle_Sports_Armored'
  | 'Vehicle_Truck'
  | 'Vehicle_Truck_Armored'
  | 'Container_Red'
  | 'Container_Green'
  | 'TrafficBarrier_1'
  | 'TrafficBarrier_2'
  | 'PlasticBarrier'
  | 'TrafficCone_1'
  | 'TrafficCone_2'
  | 'StreetLights'
  | 'TrafficLight_1'
  | 'TrafficLight_2'
  | 'WaterTower'
  | 'Barrel'
  | 'Pallet'
  | 'Pallet_Broken'
  | 'TrashBag_1'
  | 'TrashBag_2'
  | 'Wheels_Stack'
  | 'FireHydrant'
  | 'Couch'
  | 'Blood_1'
  | 'Blood_2'
  | 'Blood_3';

export interface BoxExtent {
  width: number;
  height: number;
  depth: number;
}

export interface WorldPropDefinition {
  id: WorldPropId;
  fileName: string;
  /** Default real-world footprint used for deterministic clearance checks & fallback colliders. */
  defaultBounds: BoxExtent;
  /** Optional slim collider override (e.g., pole base so overhanging light arms don't block walking). */
  colliderOverride?: BoxExtent;
  /** Flat ground decals sit at y = 0.03 with no physics collider or shadow casting. */
  isDecal?: boolean;
  /** Eligible for dynamic nearest-prop moon shadows & flashlight shadows. */
  castsShadow: boolean;
  /** Optional warm flickering lamp bulb height (reuses NightAtmosphereSystem's pooled lamp lights). */
  lampBulbHeight?: number;
}

export interface PropPlacement {
  id: WorldPropId;
  x: number;
  y: number;
  z: number;
  yawRad: number;
  scale: number;
  /** Extra clearing radius around this prop so trees never grow inside it. */
  treeClearRadius: number;
  /** True for flickering streetlamp fixtures registered in the pooled lamp system. */
  registerLampLight?: boolean;
  /** True for dynamic driveable vehicles (wrecks leave this false and stay static). */
  driveable?: boolean;
}

export const WORLD_PROP_DIR = 'assets/models/world';

export const WORLD_PROP_CATALOG: Record<WorldPropId, WorldPropDefinition> = {
  Vehicle_Pickup: {
    id: 'Vehicle_Pickup',
    fileName: 'Vehicle_Pickup.gltf',
    defaultBounds: { width: 2.35, height: 1.9, depth: 5.2 },
    castsShadow: true,
  },
  Vehicle_Pickup_Armored: {
    id: 'Vehicle_Pickup_Armored',
    fileName: 'Vehicle_Pickup_Armored.gltf',
    defaultBounds: { width: 2.45, height: 2.0, depth: 5.3 },
    castsShadow: true,
  },
  Vehicle_Sports: {
    id: 'Vehicle_Sports',
    fileName: 'Vehicle_Sports.gltf',
    defaultBounds: { width: 2.25, height: 1.45, depth: 4.9 },
    castsShadow: true,
  },
  Vehicle_Sports_Armored: {
    id: 'Vehicle_Sports_Armored',
    fileName: 'Vehicle_Sports_Armored.gltf',
    defaultBounds: { width: 2.35, height: 1.55, depth: 5.0 },
    castsShadow: true,
  },
  Vehicle_Truck: {
    id: 'Vehicle_Truck',
    fileName: 'Vehicle_Truck.gltf',
    defaultBounds: { width: 2.5, height: 2.6, depth: 5.5 },
    castsShadow: true,
  },
  Vehicle_Truck_Armored: {
    id: 'Vehicle_Truck_Armored',
    fileName: 'Vehicle_Truck_Armored.gltf',
    defaultBounds: { width: 2.55, height: 2.7, depth: 5.6 },
    castsShadow: true,
  },
  Container_Red: {
    id: 'Container_Red',
    fileName: 'Container_Red.gltf',
    defaultBounds: { width: 5.7, height: 2.6, depth: 2.6 },
    castsShadow: true,
  },
  Container_Green: {
    id: 'Container_Green',
    fileName: 'Container_Green.gltf',
    defaultBounds: { width: 5.7, height: 2.6, depth: 2.6 },
    castsShadow: true,
  },
  TrafficBarrier_1: {
    id: 'TrafficBarrier_1',
    fileName: 'TrafficBarrier_1.gltf',
    defaultBounds: { width: 2.1, height: 1.05, depth: 0.65 },
    castsShadow: true,
  },
  TrafficBarrier_2: {
    id: 'TrafficBarrier_2',
    fileName: 'TrafficBarrier_2.gltf',
    defaultBounds: { width: 2.1, height: 1.05, depth: 0.65 },
    castsShadow: true,
  },
  PlasticBarrier: {
    id: 'PlasticBarrier',
    fileName: 'PlasticBarrier.gltf',
    defaultBounds: { width: 1.9, height: 1.0, depth: 0.6 },
    castsShadow: true,
  },
  TrafficCone_1: {
    id: 'TrafficCone_1',
    fileName: 'TrafficCone_1.gltf',
    defaultBounds: { width: 0.45, height: 0.72, depth: 0.45 },
    castsShadow: false,
  },
  TrafficCone_2: {
    id: 'TrafficCone_2',
    fileName: 'TrafficCone_2.gltf',
    defaultBounds: { width: 0.48, height: 0.78, depth: 0.48 },
    castsShadow: false,
  },
  StreetLights: {
    id: 'StreetLights',
    fileName: 'StreetLights.gltf',
    defaultBounds: { width: 1.4, height: 6.6, depth: 1.4 },
    colliderOverride: { width: 0.42, height: 6.4, depth: 0.42 },
    castsShadow: true,
    lampBulbHeight: 6.05,
  },
  TrafficLight_1: {
    id: 'TrafficLight_1',
    fileName: 'TrafficLight_1.gltf',
    defaultBounds: { width: 1.2, height: 5.2, depth: 1.2 },
    colliderOverride: { width: 0.42, height: 5.0, depth: 0.42 },
    castsShadow: true,
  },
  TrafficLight_2: {
    id: 'TrafficLight_2',
    fileName: 'TrafficLight_2.gltf',
    defaultBounds: { width: 1.6, height: 5.4, depth: 1.2 },
    colliderOverride: { width: 0.42, height: 5.2, depth: 0.42 },
    castsShadow: true,
  },
  WaterTower: {
    id: 'WaterTower',
    fileName: 'WaterTower.gltf',
    defaultBounds: { width: 4.2, height: 9.4, depth: 4.2 },
    colliderOverride: { width: 3.6, height: 9.4, depth: 3.6 },
    castsShadow: true,
  },
  Barrel: {
    id: 'Barrel',
    fileName: 'Barrel.gltf',
    defaultBounds: { width: 0.72, height: 1.05, depth: 0.72 },
    castsShadow: true,
  },
  Pallet: {
    id: 'Pallet',
    fileName: 'Pallet.gltf',
    defaultBounds: { width: 1.35, height: 0.2, depth: 1.15 },
    castsShadow: false,
  },
  Pallet_Broken: {
    id: 'Pallet_Broken',
    fileName: 'Pallet_Broken.gltf',
    defaultBounds: { width: 1.35, height: 0.22, depth: 1.15 },
    castsShadow: false,
  },
  TrashBag_1: {
    id: 'TrashBag_1',
    fileName: 'TrashBag_1.gltf',
    defaultBounds: { width: 0.72, height: 0.7, depth: 0.72 },
    castsShadow: false,
  },
  TrashBag_2: {
    id: 'TrashBag_2',
    fileName: 'TrashBag_2.gltf',
    defaultBounds: { width: 0.85, height: 0.74, depth: 0.82 },
    castsShadow: false,
  },
  Wheels_Stack: {
    id: 'Wheels_Stack',
    fileName: 'Wheels_Stack.gltf',
    defaultBounds: { width: 0.95, height: 1.05, depth: 0.95 },
    castsShadow: true,
  },
  FireHydrant: {
    id: 'FireHydrant',
    fileName: 'FireHydrant.gltf',
    defaultBounds: { width: 0.5, height: 0.95, depth: 0.5 },
    castsShadow: false,
  },
  Couch: {
    id: 'Couch',
    fileName: 'Couch.gltf',
    defaultBounds: { width: 2.1, height: 0.95, depth: 0.95 },
    castsShadow: true,
  },
  Blood_1: {
    id: 'Blood_1',
    fileName: 'Blood_1.gltf',
    defaultBounds: { width: 1.4, height: 0.02, depth: 1.4 },
    isDecal: true,
    castsShadow: false,
  },
  Blood_2: {
    id: 'Blood_2',
    fileName: 'Blood_2.gltf',
    defaultBounds: { width: 1.5, height: 0.02, depth: 1.5 },
    isDecal: true,
    castsShadow: false,
  },
  Blood_3: {
    id: 'Blood_3',
    fileName: 'Blood_3.gltf',
    defaultBounds: { width: 1.6, height: 0.02, depth: 1.6 },
    isDecal: true,
    castsShadow: false,
  },
};
