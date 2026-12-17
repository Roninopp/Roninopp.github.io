import { describe, expect, it } from 'vitest';
import {
  computeDoorWorldTransform,
  isPointInsideHorizontalBounds,
  stepDoorAngle,
  stepTransitionFactor,
} from '../world/zoneLightingMath';

describe('zoneLightingMath', () => {
  const houseBounds = { minX: 8, maxX: 18, minZ: 8, maxZ: 20 };

  it('accurately detects exterior vs interior coordinates', () => {
    expect(isPointInsideHorizontalBounds(12, 13.5, houseBounds)).toBe(true);
    expect(isPointInsideHorizontalBounds(7.2, 13.5, houseBounds)).toBe(false);
    expect(isPointInsideHorizontalBounds(7.9, 13.5, houseBounds, 0.2)).toBe(true);
  });

  it('smoothly steps transition factor and clamps within [0, 1]', () => {
    const mid = stepTransitionFactor(0, 1, 0.25, 2.0);
    expect(mid).toBeCloseTo(0.5, 5);
    expect(stepTransitionFactor(0.9, 1, 0.5, 2.0)).toBe(1);
    expect(stepTransitionFactor(0.1, 0, 0.5, 2.0)).toBe(0);
  });

  it('computes unparented door world center cleanly when closed and open', () => {
    // West wall door hinged at (8, 12.82), baseYaw = -PI/2 (extends along +Z), halfWidth = 0.68
    const closed = computeDoorWorldTransform(8, 12.82, -Math.PI / 2, 0, 0.68);
    expect(closed.centerX).toBeCloseTo(8, 4);
    expect(closed.centerZ).toBeCloseTo(13.5, 4);

    // Swung inward +90 deg (+PI/2) -> extends along +X inside the corridor
    const open = computeDoorWorldTransform(8, 12.82, -Math.PI / 2, Math.PI / 2, 0.68);
    expect(open.centerX).toBeCloseTo(8.68, 4);
    expect(open.centerZ).toBeCloseTo(12.82, 4);

    const stepped = stepDoorAngle(0, 1.6, 0.25, 3.2);
    expect(stepped).toBeCloseTo(0.8, 5);
  });
});
