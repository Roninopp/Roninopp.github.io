import { describe, expect, it } from 'vitest';
import {
  computeArmCombatTargets,
  computeScopeFov,
  quaternionFromUnitVectors,
} from '../player/armPoseMath';

describe('armPoseMath', () => {
  it('computes identity and 90-degree shortest-arc unit quaternions accurately', () => {
    const id = quaternionFromUnitVectors({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 1 });
    expect(id.w).toBeCloseTo(1, 5);
    expect(id.x).toBeCloseTo(0, 5);

    // Rotating +Y to +Z in left-handed space rotates +90 deg around +X
    const qX = quaternionFromUnitVectors({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 });
    expect(qX.x).toBeCloseTo(Math.SQRT1_2, 4);
    expect(qX.w).toBeCloseTo(Math.SQRT1_2, 4);

    // 180-degree opposite vectors stay unit length without NaN
    const flip = quaternionFromUnitVectors({ x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 });
    expect(Math.hypot(flip.x, flip.y, flip.z, flip.w)).toBeCloseTo(1, 4);
  });

  it('sweeps the right forearm from right to left across a knife slash', () => {
    const windup = computeArmCombatTargets({
      weaponId: 'knife',
      isAiming: false,
      isReloading: false,
      slashProgress: 0.22,
      recoilKick: 0,
      aimPitchRad: 0,
    });
    const followThrough = computeArmCombatTargets({
      weaponId: 'knife',
      isAiming: false,
      isReloading: false,
      slashProgress: 0.68,
      recoilKick: 0,
      aimPitchRad: 0,
    });

    expect(windup.foreDir.x).toBeGreaterThan(0.3);
    expect(followThrough.foreDir.x).toBeLessThan(-0.3);
  });

  it('raises the pistol arm forward on aim and lifts on recoil', () => {
    const aim = computeArmCombatTargets({
      weaponId: 'pistol',
      isAiming: true,
      isReloading: false,
      slashProgress: 0,
      recoilKick: 0,
      aimPitchRad: 0,
    });
    const recoiled = computeArmCombatTargets({
      weaponId: 'pistol',
      isAiming: true,
      isReloading: false,
      slashProgress: 0,
      recoilKick: 1.0,
      aimPitchRad: 0,
    });

    expect(aim.foreDir.z).toBeGreaterThan(0.9);
    expect(recoiled.weaponForward.y).toBeGreaterThan(aim.weaponForward.y);
  });

  it('computes true 2X optical scope FOV from base FOV', () => {
    const fov2x = computeScopeFov(0.88, 2.0);
    expect(Math.tan(fov2x * 0.5)).toBeCloseTo(Math.tan(0.88 * 0.5) / 2, 5);
    expect(fov2x).toBeGreaterThan(0.4);
    expect(fov2x).toBeLessThan(0.5);
  });
});
