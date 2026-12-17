import { describe, expect, it } from 'vitest';
import { computeHardwareScalingLevel, GRAPHICS_PRESETS } from '../config/graphicsPresets';

describe('computeHardwareScalingLevel', () => {
  it('clamps high AMOLED devicePixelRatio on Vivo T4 5G Medium preset', () => {
    // dpr=3 clamped to 1.5 * 0.85 = 1.275 -> level = 1 / 1.275 = 0.7843
    const level = computeHardwareScalingLevel(3.0, GRAPHICS_PRESETS.medium, 1.0);
    expect(level).toBeCloseTo(0.7843, 3);
  });

  it('increases hardwareScalingLevel (lower internal res) when adaptive multiplier drops', () => {
    const normal = computeHardwareScalingLevel(2.5, GRAPHICS_PRESETS.medium, 1.0);
    const reduced = computeHardwareScalingLevel(2.5, GRAPHICS_PRESETS.medium, 0.75);
    expect(reduced).toBeGreaterThan(normal);
  });
});
