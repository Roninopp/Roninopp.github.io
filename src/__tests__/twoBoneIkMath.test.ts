import { describe, expect, it } from 'vitest';
import {
  computeRifleBodyPoseLocal,
  solveTwoBoneIk,
  stepArmBlendWeight,
} from '../player/twoBoneIkMath';

describe('twoBoneIkMath', () => {
  it('places the elbow at exact bone lengths and bends toward the pole hint', () => {
    const shoulder = { x: 0.2, y: 1.4, z: 0 };
    const target = { x: 0.14, y: 1.26, z: 0.36 };
    const upperLength = 0.29;
    const lowerLength = 0.27;

    const sol = solveTwoBoneIk({
      shoulder,
      target,
      poleDir: { x: 0.6, y: -1, z: -0.2 },
      upperLength,
      lowerLength,
    });

    expect(sol.reached).toBe(true);

    const actualUpper = Math.hypot(
      sol.elbow.x - shoulder.x,
      sol.elbow.y - shoulder.y,
      sol.elbow.z - shoulder.z,
    );
    const actualLower = Math.hypot(
      target.x - sol.elbow.x,
      target.y - sol.elbow.y,
      target.z - sol.elbow.z,
    );

    expect(actualUpper).toBeCloseTo(upperLength, 4);
    expect(actualLower).toBeCloseTo(lowerLength, 4);
    // Pole points down (-Y) and outward (+X), so elbow should sit below shoulder and to the right
    expect(sol.elbow.y).toBeLessThan(shoulder.y);
    expect(sol.elbow.x).toBeGreaterThan(target.x);
  });

  it('clamps cleanly without NaN when the target is beyond maximum arm reach', () => {
    const sol = solveTwoBoneIk({
      shoulder: { x: -0.2, y: 1.4, z: 0 },
      target: { x: 0.5, y: 1.4, z: 2.0 },
      poleDir: { x: -0.6, y: -1, z: -0.2 },
      upperLength: 0.28,
      lowerLength: 0.26,
    });

    expect(sol.reached).toBe(false);
    expect(Number.isFinite(sol.elbow.x)).toBe(true);
    expect(Number.isFinite(sol.upperDir.z)).toBe(true);
    expect(Math.hypot(sol.upperDir.x, sol.upperDir.y, sol.upperDir.z)).toBeCloseTo(1, 5);
    expect(Math.hypot(sol.foreDir.x, sol.foreDir.y, sol.foreDir.z)).toBeCloseTo(1, 5);
  });

  it('raises the rifle on aim, tilts with camera pitch, and kicks backward on recoil', () => {
    const hip = computeRifleBodyPoseLocal({
      isAiming: false,
      isReloading: false,
      recoilKick: 0,
      aimPitchRad: 0,
      postureScaleY: 1,
    });
    const aimed = computeRifleBodyPoseLocal({
      isAiming: true,
      isReloading: false,
      recoilKick: 0,
      aimPitchRad: -0.25,
      postureScaleY: 1,
    });
    const recoiled = computeRifleBodyPoseLocal({
      isAiming: true,
      isReloading: false,
      recoilKick: 1,
      aimPitchRad: 0,
      postureScaleY: 1,
    });

    expect(aimed.gripPosition.y).toBeGreaterThan(hip.gripPosition.y);
    expect(aimed.forward.y).toBeGreaterThan(0.2);
    expect(recoiled.gripPosition.z).toBeLessThan(hip.gripPosition.z);
    expect(recoiled.forward.y).toBeGreaterThan(0.05);
  });

  it('blends arm weights smoothly over ~0.12s without snapping', () => {
    const half = stepArmBlendWeight(0, 1, 0.06, 0.12);
    expect(half).toBeCloseTo(0.5, 4);
    expect(stepArmBlendWeight(half, 1, 0.06, 0.12)).toBeCloseTo(1, 4);
    expect(stepArmBlendWeight(1, 0, 0.06, 0.12)).toBeCloseTo(0.5, 4);
  });
});
