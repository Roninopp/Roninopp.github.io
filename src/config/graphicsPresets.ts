import { describe, expect, it } from 'vitest';
import { CAMERA_CONFIG } from '../config/gameConstants';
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

  it('uses brighter readable medium fog density (0.0135) and 2X pistol scope FOV', () => {
    expect(GRAPHICS_PRESETS.medium.fogDensity).toBe(0.0135);
    expect(CAMERA_CONFIG.DEFAULT_DISTANCE).toBe(3.8);
    expect(CAMERA_CONFIG.AIM_FOV).toBeLessThan(CAMERA_CONFIG.DEFAULT_FOV * 0.6);
  });
});
