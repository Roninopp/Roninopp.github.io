import { WORLD_PROP_CATALOG, type PropPlacement, type WorldPropId } from './propTypes';

export interface CircleExclusion {
  x: number;
  z: number;
  radius: number;
}

export interface RotatedBox2D {
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  yawRad: number;
}

export interface ShadowCandidate {
  id: string;
  x: number;
  z: number;
}

export const WORLD_LAYOUT_SEED = 20261218;
export const DECAL_GROUND_Y = 0.03;

/**
 * Deterministic LCG PRNG so the world prop layout is identical on every run.
 */
export function createSeededRandom(seed: number): () => number {
  let state = Math.abs(Math.floor(seed)) % 2147483647;
  if (state <= 0) state = 1;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

/**
 * Computes conservative world-axis-aligned half-extents for a box rotated by yawRad around Y.
 */
export function computeRotatedAabbHalfExtents(
  width: number,
  depth: number,
  yawRad: number,
): { halfX: number; halfZ: number } {
  const c = Math.abs(Math.cos(yawRad));
  const s = Math.abs(Math.sin(yawRad));
  const hw = width * 0.5;
  const hd = depth * 0.5;
  return {
    halfX: hw * c + hd * s,
    halfZ: hw * s + hd * c,
  };
}

/**
 * Computes the widest unobstructed horizontal X-gap across the road [-roadHalfWidth, +roadHalfWidth]
 * at a given world Z coordinate, accounting for all rotated prop colliders intersecting that slice.
 */
export function computeClearRoadGapAtZ(
  z: number,
  roadHalfWidth: number,
  colliders: readonly RotatedBox2D[],
): number {
  const blocked: Array<[number, number]> = [];

  for (const box of colliders) {
    const ext = computeRotatedAabbHalfExtents(box.halfW * 2, box.halfD * 2, box.yawRad);
    if (z < box.z - ext.halfZ || z > box.z + ext.halfZ) continue;

    const minX = Math.max(-roadHalfWidth, box.x - ext.halfX);
    const maxX = Math.min(roadHalfWidth, box.x + ext.halfX);
    if (maxX > minX) {
      blocked.push([minX, maxX]);
    }
  }

  if (blocked.length === 0) {
    return roadHalfWidth * 2;
  }

  blocked.sort((a, b) => a[0] - b[0]);

  let cursor = -roadHalfWidth;
  let widestGap = 0;
  for (const [start, end] of blocked) {
    if (start > cursor) {
      widestGap = Math.max(widestGap, start - cursor);
    }
    cursor = Math.max(cursor, end);
  }
  if (roadHalfWidth > cursor) {
    widestGap = Math.max(widestGap, roadHalfWidth - cursor);
  }
  return widestGap;
}

/**
 * Selects up to `maxCount` nearest shadow-casting props within `maxDistanceMeters` of (focusX, focusZ).
 */
export function selectNearestShadowProps<T extends ShadowCandidate>(
  props: readonly T[],
  focusX: number,
  focusZ: number,
  maxDistanceMeters: number,
  maxCount: number,
): T[] {
  if (maxCount <= 0 || props.length === 0) return [];
  const maxDistSq = maxDistanceMeters * maxDistanceMeters;

  const eligible: Array<{ item: T; distSq: number }> = [];
  for (const item of props) {
    const dx = item.x - focusX;
    const dz = item.z - focusZ;
    const distSq = dx * dx + dz * dz;
    if (distSq <= maxDistSq) {
      eligible.push({ item, distSq });
    }
  }

  eligible.sort((a, b) => a.distSq - b.distSq);
  return eligible.slice(0, maxCount).map((entry) => entry.item);
}

/**
 * Generates the deterministic Deadfall roadblock, driveable vehicle & landmark layout:
 * - Preserves player spawn at (-2.4, -2), abandoned house footprint, and a >= 4.0m gap along the road.
 * - Marks 2 driveable cars (Vehicle_Sports near spawn, Vehicle_Pickup at the roadside junkyard);
 *   all wrecked vehicles remain static props.
 * - Includes 4 roadblock clusters, shipping containers beside the road, 3 flickering street lamps,
 *   blood decals on asphalt, roadside trash/barrels/pallets, and the distant Water Tower landmark.
 */
export function generateDeterministicWorldLayout(seed = WORLD_LAYOUT_SEED): {
  placements: PropPlacement[];
  treeExclusions: CircleExclusion[];
} {
  const rand = createSeededRandom(seed);
  const jitter = (amount: number): number => (rand() * 2 - 1) * amount;
  const placements: PropPlacement[] = [];

  const addProp = (
    id: WorldPropId,
    x: number,
    z: number,
    yawRad: number,
    options?: {
      scale?: number;
      treeClearRadius?: number;
      registerLampLight?: boolean;
      driveable?: boolean;
    },
  ): void => {
    const def = WORLD_PROP_CATALOG[id];
    const scale = options?.scale ?? 1.0;
    const y = def.isDecal ? DECAL_GROUND_Y : 0;
    const defaultClear = def.isDecal
      ? 0
      : Math.max(def.defaultBounds.width, def.defaultBounds.depth) * 0.55 * scale + 1.4;

    placements.push({
      id,
      x,
      y,
      z,
      yawRad,
      scale,
      treeClearRadius: options?.treeClearRadius ?? defaultClear,
      registerLampLight: options?.registerLampLight ?? false,
      driveable: options?.driveable ?? false,
    });
  };

  // --- DRIVEABLE VEHICLES (Dynamic Havok bodies; wrecks below remain static) ---
  // 1. Driveable Sports Car parked on the east lane near player spawn (-2.4, -2.0), facing north
  addProp('Vehicle_Sports', 2.65, -5.6, 0, { driveable: true, treeClearRadius: 4.5 });
  // 2. Driveable Pickup Truck parked in the west-side junkyard clearing beside tires, pallets & barrels
  addProp('Vehicle_Pickup', -9.6, 11.8, 0.15, { driveable: true, treeClearRadius: 5.5 });

  // --- CLUSTER 1: South Evacuation Roadblock (z ~ -18 to -11, East side blocked -> West lane > 4.4m open) ---
  addProp('Vehicle_Sports', 3.05, -14.8, 0.24 + jitter(0.03));
  addProp('TrafficBarrier_1', 2.45, -11.3, 0.14 + jitter(0.04));
  addProp('PlasticBarrier', 4.35, -12.4, -0.35 + jitter(0.05));
  addProp('TrafficCone_1', 1.25, -11.0, jitter(0.5));
  addProp('TrafficCone_2', 1.45, -18.0, jitter(0.5));
  addProp('StreetLights', 4.9, -16.8, -Math.PI * 0.5, { registerLampLight: true });
  addProp('Container_Red', -9.4, -15.6, 0.12 + jitter(0.04), { treeClearRadius: 5.0 });
  addProp('Barrel', -6.2, -13.2, jitter(Math.PI));
  addProp('Barrel', -5.4, -12.6, jitter(Math.PI));
  addProp('Pallet_Broken', -6.8, -17.6, 0.4 + jitter(0.1));
  addProp('TrashBag_1', -5.3, -14.8, jitter(Math.PI));
  addProp('Blood_1', -0.2, -13.6, jitter(Math.PI));

  // --- CLUSTER 2: House Approach & Roadside Junkyard (z ~ 4 to 10, clear of spawn (-2.4,-2) & house) ---
  addProp('Vehicle_Pickup', 3.1, 4.9, -0.22 + jitter(0.03));
  addProp('TrafficCone_1', 1.35, 1.9, jitter(0.5));
  addProp('TrafficCone_2', 1.55, 8.1, jitter(0.5));
  addProp('FireHydrant', -4.55, 4.8, Math.PI * 0.5);
  addProp('TrashBag_2', -5.6, 3.6, jitter(Math.PI));
  addProp('Barrel', -6.4, 2.4, jitter(Math.PI));
  addProp('Pallet', -7.2, 4.9, 0.28 + jitter(0.08));
  addProp('Wheels_Stack', -6.8, 7.2, jitter(Math.PI));
  addProp('Blood_2', 0.4, 6.2, jitter(Math.PI));
  // Abandoned weathered couch just north of the house yard (outside house footprint z <= 21)
  addProp('Couch', 6.4, 22.4, 2.35 + jitter(0.08));

  // --- CLUSTER 3: North Quarantine Checkpoint (z ~ 23 to 31, West side blocked -> East lane > 4.4m open) ---
  addProp('Vehicle_Pickup_Armored', -3.0, 26.2, 0.25 + jitter(0.03));
  addProp('Vehicle_Truck', 8.2, 29.2, -0.46 + jitter(0.04), { treeClearRadius: 4.8 });
  addProp('TrafficBarrier_2', -2.4, 22.6, -0.15 + jitter(0.04));
  addProp('PlasticBarrier', -4.4, 23.4, 0.32 + jitter(0.05));
  addProp('TrafficCone_2', -1.25, 22.2, jitter(0.5));
  addProp('TrafficCone_1', -1.35, 29.6, jitter(0.5));
  addProp('TrafficLight_1', 4.8, 23.4, -Math.PI * 0.5);
  addProp('StreetLights', -4.9, 27.6, Math.PI * 0.5, { registerLampLight: true });
  addProp('Container_Green', -9.6, 25.0, -0.14 + jitter(0.04), { treeClearRadius: 5.0 });
  addProp('Barrel', -6.3, 28.4, jitter(Math.PI));
  addProp('Pallet', -6.8, 22.2, -0.3 + jitter(0.08));
  addProp('TrashBag_1', 5.4, 26.2, jitter(Math.PI));
  addProp('Wheels_Stack', 5.8, 24.4, jitter(Math.PI));
  addProp('Blood_3', -0.2, 25.4, jitter(Math.PI));
  addProp('Blood_1', 1.4, 28.1, jitter(Math.PI));

  // --- CLUSTER 4: Far North Convoy Wreckage (z ~ 41 to 49, East side blocked -> West lane > 4.4m open) ---
  addProp('Vehicle_Truck_Armored', 3.15, 44.6, -0.2 + jitter(0.03));
  addProp('Vehicle_Sports_Armored', -7.2, 47.2, 0.58 + jitter(0.05), { treeClearRadius: 4.4 });
  addProp('TrafficBarrier_1', 2.4, 40.9, 0.12 + jitter(0.04));
  addProp('TrafficCone_1', 1.35, 40.6, jitter(0.5));
  addProp('TrafficLight_2', -4.8, 42.4, Math.PI * 0.5);
  addProp('StreetLights', 4.95, 46.6, -Math.PI * 0.5, { registerLampLight: true });
  addProp('Container_Red', 9.6, 43.4, 1.42 + jitter(0.04), { treeClearRadius: 5.0 });
  addProp('Barrel', 6.4, 41.2, jitter(Math.PI));
  addProp('Pallet_Broken', 6.5, 46.2, 0.5 + jitter(0.1));
  addProp('TrashBag_2', -5.4, 44.8, jitter(Math.PI));
  addProp('Blood_2', 0.1, 45.0, jitter(Math.PI));

  // --- DISTANT HORIZON LANDMARK: Water Tower off to the West beyond the forest edge ---
  addProp('WaterTower', -26.5, 25.5, 0.38, { treeClearRadius: 7.2 });

  const treeExclusions: CircleExclusion[] = [];
  for (const p of placements) {
    if (p.treeClearRadius > 0) {
      treeExclusions.push({ x: p.x, z: p.z, radius: p.treeClearRadius });
    }
  }

  return { placements, treeExclusions };
}
