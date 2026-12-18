import { isPointInsideHorizontalBounds, type HorizontalBounds } from '../world/zoneLightingMath';
import type { ZombieLodTier } from './zombieTypes';

export interface Vec2 {
  x: number;
  z: number;
}

export const ZOMBIE_LOD_DISTANCES = {
  TIER_0_MAX_METERS: 24,
  TIER_1_MAX_METERS: 48,
} as const;

export const HEADSHOT_MULTIPLIER = 1.75;

/**
 * Classifies a zombie into 3 mobile performance LOD tiers based on distance to the player:
 * Tier 0 (<= 24m): Full 60Hz animation & combat
 * Tier 1 (<= 48m): Throttled AI brain (~6Hz), still active & snipeable with 2X scope
 * Tier 2 (> 48m): Dormant / eligible for spawn-ring recycling
 */
export function computeZombieLodTier(distanceMeters: number): ZombieLodTier {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= ZOMBIE_LOD_DISTANCES.TIER_0_MAX_METERS) {
    return 0;
  }
  if (distanceMeters <= ZOMBIE_LOD_DISTANCES.TIER_1_MAX_METERS) {
    return 1;
  }
  return 2;
}

/**
 * Computes effective damage and headshot flag based on vertical impact height.
 */
export function evaluateZombieDamage(
  baseDamage: number,
  hitY: number,
  feetY: number,
  headThresholdOffset = 1.36,
): { finalDamage: number; isHeadshot: boolean } {
  const safeDamage = Math.max(0, Number.isFinite(baseDamage) ? baseDamage : 0);
  const isHeadshot = hitY >= feetY + headThresholdOffset;
  const finalDamage = isHeadshot ? Math.round(safeDamage * HEADSHOT_MULTIPLIER) : Math.round(safeDamage);
  return { finalDamage, isHeadshot };
}

/**
 * Scales active zombie count gently with kills while respecting the mobile FPS ceiling.
 */
export function computeMaxActiveZombies(kills: number, hardCap = 10): number {
  const safeKills = Math.max(0, Math.floor(kills));
  return Math.min(hardCap, 5 + Math.floor(safeKills / 4));
}

/**
 * Computes a normalized horizontal steering direction toward the player while routing
 * cleanly around the abandoned house exterior walls and funneling through the West porch door.
 */
export function computeZombieSteerDirection(params: {
  zombieX: number;
  zombieZ: number;
  playerX: number;
  playerZ: number;
  houseBounds: HorizontalBounds;
  frontDoorOpen: boolean;
}): { dirX: number; dirZ: number; holdAtDoor: boolean } {
  const { zombieX, zombieZ, playerX, playerZ, houseBounds, frontDoorOpen } = params;

  const playerInside = isPointInsideHorizontalBounds(playerX, playerZ, houseBounds, 0.05);
  const zombieInside = isPointInsideHorizontalBounds(zombieX, zombieZ, houseBounds, 0.05);

  // Porch & doorway waypoints aligned with AbandonedHouseBuilder West door (x = 8.0, z = 13.5)
  const porchX = houseBounds.minX - 1.7;
  const doorZ = 13.5;
  const insideDoorX = houseBounds.minX + 1.3;

  let targetX = playerX;
  let targetZ = playerZ;

  if (playerInside && !zombieInside) {
    const distToPorch = Math.hypot(porchX - zombieX, doorZ - zombieZ);
    if (!frontDoorOpen && distToPorch < 1.35) {
      // Door is shut: gather menacingly on the porch facing the doorway
      return normalizeSteer(houseBounds.minX - zombieX, doorZ - zombieZ, true);
    }

    if (zombieX > houseBounds.minX - 0.6) {
      // Zombie is behind/beside the house: route around North or South wall to reach West porch
      const goNorth = zombieZ >= (houseBounds.minZ + houseBounds.maxZ) * 0.5;
      targetX = houseBounds.minX - 1.9;
      targetZ = goNorth ? houseBounds.maxZ + 1.6 : houseBounds.minZ - 1.6;
    } else if (distToPorch > 1.35 || !frontDoorOpen) {
      targetX = porchX;
      targetZ = doorZ;
    } else {
      targetX = insideDoorX;
      targetZ = doorZ;
    }
  } else if (!playerInside && zombieInside) {
    // Exit through the open front doorway to pursue the player outside
    if (!frontDoorOpen) {
      return normalizeSteer(houseBounds.minX - zombieX, doorZ - zombieZ, true);
    }
    const distToExit = Math.hypot(insideDoorX - zombieX, doorZ - zombieZ);
    targetX = distToExit > 1.2 ? insideDoorX : porchX;
    targetZ = doorZ;
  } else if (!playerInside && !zombieInside) {
    // Both outside: if next step would walk into the house wall, deflect around the outer corner
    const directDx = playerX - zombieX;
    const directDz = playerZ - zombieZ;
    const directDist = Math.hypot(directDx, directDz);
    if (directDist > 0.1) {
      const probeX = zombieX + (directDx / directDist) * 1.4;
      const probeZ = zombieZ + (directDz / directDist) * 1.4;
      if (isPointInsideHorizontalBounds(probeX, probeZ, houseBounds, 0.55)) {
        const midX = (houseBounds.minX + houseBounds.maxX) * 0.5;
        const midZ = (houseBounds.minZ + houseBounds.maxZ) * 0.5;
        const offsetX = zombieX < midX ? houseBounds.minX - 2.0 : houseBounds.maxX + 2.0;
        const offsetZ = zombieZ < midZ ? houseBounds.minZ - 2.0 : houseBounds.maxZ + 2.0;
        targetX = Math.abs(zombieX - midX) > Math.abs(zombieZ - midZ) ? offsetX : playerX;
        targetZ = Math.abs(zombieX - midX) > Math.abs(zombieZ - midZ) ? playerZ : offsetZ;
      }
    }
  }

  return normalizeSteer(targetX - zombieX, targetZ - zombieZ, false);
}

/**
 * Picks a valid world XZ spawn coordinate in a foggy ring around the player,
 * guaranteed to stay inside world boundaries and outside the abandoned house footprint.
 */
export function pickSpawnRingPoint(params: {
  playerX: number;
  playerZ: number;
  minRadius: number;
  maxRadius: number;
  worldHalfSize: number;
  houseBounds: HorizontalBounds;
  randomFn?: () => number;
}): Vec2 | null {
  const rand = params.randomFn ?? Math.random;
  const limit = params.worldHalfSize - 5;

  for (let attempt = 0; attempt < 24; attempt++) {
    const angle = rand() * Math.PI * 2;
    const dist = params.minRadius + rand() * (params.maxRadius - params.minRadius);
    const x = params.playerX + Math.cos(angle) * dist;
    const z = params.playerZ + Math.sin(angle) * dist;

    if (Math.abs(x) > limit || Math.abs(z) > limit) continue;
    if (isPointInsideHorizontalBounds(x, z, params.houseBounds, 3.0)) continue;

    return { x, z };
  }

  return null;
}

function normalizeSteer(
  dx: number,
  dz: number,
  holdAtDoor: boolean,
): { dirX: number; dirZ: number; holdAtDoor: boolean } {
  const len = Math.hypot(dx, dz);
  if (len <= 0.0001) {
    return { dirX: 0, dirZ: 1, holdAtDoor };
  }
  return { dirX: dx / len, dirZ: dz / len, holdAtDoor };
}
