import { describe, expect, it } from 'vitest';
import {
  computeCombatArmTargets,
  quaternionFromUnitVectors,
  solveTwoBoneElbowWorld,
} from '../player/armIkMath';

function rotateVecByQuat(
  v: { x: number; y: number; z: number },
  q: { x: number; y: number; z: number; w: number },
): { x: number; y: number; z: number } {
  // Babylon row-vector rotation matching Matrix.FromQuaternionToRef
  const { x, y, z, w } = q;
  const m00 = 1 - 2 * y * y - 2 * z * z;
  const m01 = 2 * x * y + 2 * z * w;
  const m02 = 2 * x * z - 2 * y * w;
  const m10 = 2 * x * y - 2 * z * w;
  const m11 = 1 - 2 * x * x - 2 * z * z;
  const m12 = 2 * y * z + 2 * x * w;
  const m20 = 2 * x * z + 2 * y * w;
  const m21 = 2 * y * z - 2 * x * w;
  const m22 = 1 - 2 * x * x - 2 * y * y;

  return {
    x: v.x * m00 + v.y * m10 + v.z * m20,
    y: v.x * m01 + v.y * m11 + v.z * m21,
    z: v.x * m02 + v.y * m12 + v.z * m22,
  };
}

describe('armIkMath', () => {
  it('solves 2-bone elbow position preserving upper and lower arm bone lengths', () => {
    const shoulder = { x: 0.2, y: 1.4, z: 0 };
    const target = { x: 0.2, y: 1.35, z: 0.42 };
    const poleHint = { x: 0.5, y: 1.1, z: 0.05 };
    const upperLen = 0.28;
    const lowerLen = 0.26;

    const { elbow, clampedTarget } = solveTwoBoneElbowWorld(
      shoulder,
      target,
      poleHint,
      upperLen,
      lowerLen,
    );

    const dUpper = Math.hypot(
      elbow.x - shoulder.x,
      elbow.y - shoulder.y,
      elbow.z - shoulder.z,
    );
    const dLower = Math.hypot(
      clampedTarget.x - elbow.x,
      clampedTarget.y - elbow.y,
      clampedTarget.z - elbow.z,
    );

    expect(dUpper).toBeCloseTo(upperLen, 4);
    expect(dLower).toBeCloseTo(lowerLen, 4);
  });

  it('rotates unit vectors accurately including orthogonal and 180-degree opposite cases', () => {
    const qOrtho = quaternionFromUnitVectors({ x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 0 });
    const rotOrtho = rotateVecByQuat({ x: 0, y: 0, z: 1 }, qOrtho);
    expect(rotOrtho.x).toBeCloseTo(1, 5);
    expect(rotOrtho.y).toBeCloseTo(0, 5);
    expect(rotOrtho.z).toBeCloseTo(0, 5);

    const qOpp = quaternionFromUnitVectors({ x: 0, y: -1, z: 0 }, { x: 0, y: 1, z: 0 });
    const rotOpp = rotateVecByQuat({ x: 0, y: -1, z: 0 }, qOpp);
    expect(rotOpp.x).toBeCloseTo(0, 5);
    expect(rotOpp.y).toBeCloseTo(1, 5);
    expect(rotOpp.z).toBeCloseTo(0, 5);
  });

  it('sweeps the right arm across the body during a knife slash and raises both hands for pistol aim', () => {
    const windup = computeCombatArmTargets({
      weaponId: 'knife',
      isAiming: false,
      isReloading: false,
      reloadProgress: 0,
      slashProgress: 0.22,
      recoilKick: 0,
      aimPitchRad: 0,
    });
    const follow = computeCombatArmTargets({
      weaponId: 'knife',
      isAiming: false,
      isReloading: false,
      reloadProgress: 0,
      slashProgress: 0.6,
      recoilKick: 0,
      aimPitchRad: 0,
    });
    expect(windup.rightHand.x).toBeGreaterThan(0.2);
    expect(follow.rightHand.x).toBeLessThan(-0.2);

    const aimPose = computeCombatArmTargets({
      weaponId: 'pistol',
      isAiming: true,
      isReloading: false,
      reloadProgress: 0,
      slashProgress: 0,
      recoilKick: 0,
      aimPitchRad: 0.25,
    });
    expect(aimPose.useLeftHandSupport).toBe(true);
    expect(aimPose.rightHand.y).toBeGreaterThan(0);
    expect(aimPose.rightHand.z).toBeGreaterThan(0.4);
  });
});
