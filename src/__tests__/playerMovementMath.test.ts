import { describe, expect, it } from 'vitest';
import {
  applyRadialDeadzone,
  computeCameraRelativeDirection,
  selectMovementSpeed,
} from '../player/playerMovementMath';
import { PLAYER_CONFIG } from '../config/gameConstants';

describe('playerMovementMath', () => {
  it('zeros small stick drift inside radial deadzone and normalizes outer input', () => {
    expect(applyRadialDeadzone(0.05, -0.05, 0.14)).toEqual({ x: 0, y: 0 });
    const full = applyRadialDeadzone(1, 0, 0.14);
    expect(full.x).toBeCloseTo(1, 3);
    expect(full.y).toBeCloseTo(0, 3);
  });

  it('selects walk, run, sprint, and crouch speeds accurately', () => {
    const walk = selectMovementSpeed({
      moveMagnitude: 0.4,
      isCrouching: false,
      wantsSprint: false,
      canSprint: true,
      forceWalk: false,
    });
    expect(walk.isWalking).toBe(true);
    expect(walk.isSprinting).toBe(false);

    const sprint = selectMovementSpeed({
      moveMagnitude: 1.0,
      isCrouching: false,
      wantsSprint: true,
      canSprint: true,
      forceWalk: false,
    });
    expect(sprint.isSprinting).toBe(true);
    expect(sprint.speed).toBe(PLAYER_CONFIG.SPRINT_SPEED);

    const crouch = selectMovementSpeed({
      moveMagnitude: 1.0,
      isCrouching: true,
      wantsSprint: true,
      canSprint: true,
      forceWalk: false,
    });
    expect(crouch.isSprinting).toBe(false);
    expect(crouch.speed).toBe(PLAYER_CONFIG.CROUCH_SPEED);
  });

  it('rotates movement direction relative to camera yaw', () => {
    // Camera facing +Z (yaw=0), pressing forward (y=1) moves along +Z
    const forward = computeCameraRelativeDirection(0, 1, 0);
    expect(forward.x).toBeCloseTo(0, 5);
    expect(forward.z).toBeCloseTo(1, 5);

    // Camera turned 90 deg right (yaw=PI/2), pressing forward moves along +X
    const turned = computeCameraRelativeDirection(0, 1, Math.PI / 2);
    expect(turned.x).toBeCloseTo(1, 5);
    expect(turned.z).toBeCloseTo(0, 5);
  });
});
