import { describe, expect, it } from 'vitest';
import {
  computeHardwareScalingLevel,
  computeMoonlightDirection,
  GRAPHICS_PRESETS,
} from '../config/graphicsPresets';

describe('computeHardwareScalingLevel', () => {
  it('clamps high AMOLED devicePixelRatio on Vivo T4 5G Medium preset', () => {
    const level = computeHardwareScalingLevel(3.0, GRAPHICS_PRESETS.medium, 1.0);
    expect(level).toBeCloseTo(0.7843, 3);
  });

  it('increases hardwareScalingLevel (lower internal res) when adaptive multiplier drops', () => {
    const normal = computeHardwareScalingLevel(2.5, GRAPHICS_PRESETS.medium, 1.0);
    const reduced = computeHardwareScalingLevel(2.5, GRAPHICS_PRESETS.medium, 0.75);
    expect(reduced).toBeGreaterThan(normal);
  });

  it('computes a normalized downward moonlight vector aligned with the moon azimuth', () => {
    const dir = computeMoonlightDirection(0.26, 0.34, 0.9);
    expect(dir.y).toBeLessThan(-0.5);
    expect(dir.x).toBeLessThan(0);
    expect(dir.z).toBeLessThan(0);
    expect(Math.hypot(dir.x, dir.y, dir.z)).toBeCloseTo(1.0, 5);
  });
});
