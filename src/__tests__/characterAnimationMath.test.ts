import { describe, expect, it } from 'vitest';
import {
  computeAnimationSpeedRatio,
  computePostureOffsets,
  matchLocomotionClips,
} from '../player/characterAnimationMath';

describe('characterAnimationMath', () => {
  it('maps Soldier.glb clips cleanly while excluding TPose', () => {
    const soldierClips = [{ name: 'Idle' }, { name: 'Run' }, { name: 'TPose' }, { name: 'Walk' }];
    const result = matchLocomotionClips(soldierClips);

    expect(result.stateMap.idle?.name).toBe('Idle');
    expect(result.stateMap.walk?.name).toBe('Walk');
    expect(result.stateMap.run?.name).toBe('Run');
    expect(result.stateMap.sprint?.name).toBe('Run');
    expect(result.hasNativeCrouch).toBe(false);
    expect(result.hasNativeJump).toBe(false);

    for (const clip of Object.values(result.stateMap)) {
      expect(clip?.name).not.toBe('TPose');
    }
  });

  it('detects native crouch and jump clips on full CC0 rigs (e.g., Quaternius UAL)', () => {
    const ualClips = [
      { name: 'Idle_Loop' },
      { name: 'Walk_Loop' },
      { name: 'Jog_Fwd_Loop' },
      { name: 'Sprint_Loop' },
      { name: 'Crouch_Idle_Loop' },
      { name: 'Crouch_Fwd_Loop' },
      { name: 'Jump_Start' },
      { name: 'Jump_Loop' },
    ];
    const result = matchLocomotionClips(ualClips);

    expect(result.stateMap.idle?.name).toBe('Idle_Loop');
    expect(result.stateMap.walk?.name).toBe('Walk_Loop');
    expect(result.stateMap.run?.name).toBe('Jog_Fwd_Loop');
    expect(result.stateMap.sprint?.name).toBe('Sprint_Loop');
    expect(result.hasNativeCrouch).toBe(true);
    expect(result.hasNativeJump).toBe(true);
  });

  it('scales walk/run/sprint speed ratios with velocity and slows airborne fallback', () => {
    const slowWalk = computeAnimationSpeedRatio('walk', 1.4, false);
    const fastWalk = computeAnimationSpeedRatio('walk', 2.2, false);
    expect(fastWalk).toBeGreaterThan(slowWalk);

    const sprint = computeAnimationSpeedRatio('sprint', 6.9, false);
    expect(sprint).toBeGreaterThanOrEqual(1.3);

    expect(computeAnimationSpeedRatio('jump', 4.0, false)).toBeLessThan(0.3);
    expect(computeAnimationSpeedRatio('jump', 4.0, true)).toBe(1.0);
  });

  it('lowers crouch posture via feet-anchored scaleY without sinking yOffset below ground', () => {
    const fallbackCrouch = computePostureOffsets('crouchWalk', false, false);
    expect(fallbackCrouch.yOffset).toBe(0);
    expect(fallbackCrouch.scaleY).toBeLessThan(0.85);
    expect(fallbackCrouch.scaleY).toBeGreaterThan(0.6);

    const nativeCrouch = computePostureOffsets('crouchWalk', true, true);
    expect(nativeCrouch.yOffset).toBe(0);
    expect(nativeCrouch.scaleY).toBe(1.0);
  });
});

