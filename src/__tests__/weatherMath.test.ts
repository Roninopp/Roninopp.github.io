import { describe, expect, it } from 'vitest';
import {
  evaluateDoubleFlashLightning,
  selectNearestLamps,
  wrapWorldCoordinate,
} from '../world/weatherMath';

describe('weatherMath', () => {
  it('keeps world-space raindrop coordinates stationary as the player moves inside bounds and wraps cleanly', () => {
    // Drop at world x = 3 stays at 3 while player shifts from 0 to 1 (halfExtent = 8)
    expect(wrapWorldCoordinate(3, 0, 8)).toBeCloseTo(3, 5);
    expect(wrapWorldCoordinate(3, 1, 8)).toBeCloseTo(3, 5);

    // Once player moves to x = 12 (range [4, 20)), drop at 3 wraps forward by exact span (16) to 19
    expect(wrapWorldCoordinate(3, 12, 8)).toBeCloseTo(19, 5);

    // Negative wrap across boundary
    expect(wrapWorldCoordinate(10, 0, 8)).toBeCloseTo(-6, 5);
  });

  it('produces a quick double flash with two distinct peaks and clean finish', () => {
    const peak1 = evaluateDoubleFlashLightning(0.04);
    const trough = evaluateDoubleFlashLightning(0.18);
    const peak2 = evaluateDoubleFlashLightning(0.27);
    const end = evaluateDoubleFlashLightning(0.55);

    expect(peak1.intensity).toBeGreaterThan(0.9);
    expect(peak1.finished).toBe(false);
    expect(trough.intensity).toBeLessThan(0.15);
    expect(peak2.intensity).toBeGreaterThan(0.7);
    expect(peak2.finished).toBe(false);
    expect(end.intensity).toBe(0);
    expect(end.finished).toBe(true);
  });

  it('selects only the nearest lamps fitting within the point-light pool', () => {
    const lamps = [
      { id: 'far', x: 40, z: 40 },
      { id: 'nearA', x: 2, z: 1 },
      { id: 'mid', x: 14, z: 10 },
      { id: 'nearB', x: -3, z: 2 },
    ];

    const selected = selectNearestLamps(lamps, 0, 0, 2);
    expect(selected.map((l) => l.id)).toEqual(['nearA', 'nearB']);
  });
});
