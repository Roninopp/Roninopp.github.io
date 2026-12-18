import { describe, expect, it } from 'vitest';
import {
  computeMaxActiveZombies,
  computeZombieLodTier,
  computeZombieSteerDirection,
  evaluateZombieDamage,
  pickSpawnRingPoint,
} from '../zombies/zombieAiMath';
import { isPointInsideHorizontalBounds } from '../world/zoneLightingMath';

describe('zombieAiMath', () => {
  const houseBounds = { minX: 8.1, maxX: 17.9, minZ: 8.1, maxZ: 19.9 };

  it('assigns 3-tier LOD accurately by distance', () => {
    expect(computeZombieLodTier(8)).toBe(0);
    expect(computeZombieLodTier(24)).toBe(0);
    expect(computeZombieLodTier(32)).toBe(1);
    expect(computeZombieLodTier(48)).toBe(1);
    expect(computeZombieLodTier(60)).toBe(2);
  });

  it('applies 1.75x headshot bonus only above head height threshold', () => {
    const bodyShot = evaluateZombieDamage(35, 1.0, 0);
    expect(bodyShot.isHeadshot).toBe(false);
    expect(bodyShot.finalDamage).toBe(35);

    const headShot = evaluateZombieDamage(35, 1.5, 0);
    expect(headShot.isHeadshot).toBe(true);
    expect(headShot.finalDamage).toBe(61);
  });

  it('funnels exterior zombies to the West porch and holds when front door is closed', () => {
    // Zombie on West porch while player is inside with door closed -> holds at door
    const closedDoor = computeZombieSteerDirection({
      zombieX: 6.5,
      zombieZ: 13.5,
      playerX: 12.0,
      playerZ: 13.5,
      houseBounds,
      frontDoorOpen: false,
    });
    expect(closedDoor.holdAtDoor).toBe(true);

    // Same position with door open -> pushes straight east (+X) into the corridor
    const openDoor = computeZombieSteerDirection({
      zombieX: 6.5,
      zombieZ: 13.5,
      playerX: 12.0,
      playerZ: 13.5,
      houseBounds,
      frontDoorOpen: true,
    });
    expect(openDoor.holdAtDoor).toBe(false);
    expect(openDoor.dirX).toBeGreaterThan(0.9);
  });

  it('spawns zombies inside the ring, inside world bounds, and outside the house', () => {
    let seed = 42;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 15; i++) {
      const pt = pickSpawnRingPoint({
        playerX: 0,
        playerZ: 0,
        minRadius: 21,
        maxRadius: 36,
        worldHalfSize: 75,
        houseBounds,
        randomFn: rand,
      });
      expect(pt).not.toBeNull();
      if (pt) {
        const dist = Math.hypot(pt.x, pt.z);
        expect(dist).toBeGreaterThanOrEqual(20.9);
        expect(dist).toBeLessThanOrEqual(36.1);
        expect(isPointInsideHorizontalBounds(pt.x, pt.z, houseBounds, 2.9)).toBe(false);
      }
    }
  });

  it('scales active zombies smoothly with kills up to the mobile hard cap', () => {
    expect(computeMaxActiveZombies(0, 10)).toBe(5);
    expect(computeMaxActiveZombies(8, 10)).toBe(7);
    expect(computeMaxActiveZombies(50, 10)).toBe(10);
  });
});
