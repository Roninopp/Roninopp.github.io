import { describe, expect, it } from 'vitest';
import {
  calculateReloadTransfer,
  computeEffectiveSpreadRad,
  getNextUnlockedWeapon,
  isTargetInMeleeArc,
} from '../weapons/weaponMath';

describe('weaponMath', () => {
  it('detects targets inside the forward melee cone and rejects targets behind or out of range', () => {
    const frontHit = isTargetInMeleeArc({
      attackerX: 0,
      attackerZ: 0,
      forwardX: 0,
      forwardZ: 1,
      targetX: 0.4,
      targetZ: 1.6,
      maxRange: 2.1,
      minCosHalfAngle: Math.cos(Math.PI * 0.35),
      targetRadius: 0.4,
    });
    expect(frontHit.hit).toBe(true);

    const behindMiss = isTargetInMeleeArc({
      attackerX: 0,
      attackerZ: 0,
      forwardX: 0,
      forwardZ: 1,
      targetX: 0,
      targetZ: -1.2,
      maxRange: 2.1,
      minCosHalfAngle: Math.cos(Math.PI * 0.35),
      targetRadius: 0.3,
    });
    expect(behindMiss.hit).toBe(false);

    const farMiss = isTargetInMeleeArc({
      attackerX: 0,
      attackerZ: 0,
      forwardX: 0,
      forwardZ: 1,
      targetX: 0,
      targetZ: 4.0,
      maxRange: 2.1,
      minCosHalfAngle: Math.cos(Math.PI * 0.35),
      targetRadius: 0.4,
    });
    expect(farMiss.hit).toBe(false);
  });

  it('transfers exact rounds during partial and low-reserve reloads', () => {
    expect(calculateReloadTransfer(5, 12, 24)).toEqual({
      nextMag: 12,
      nextReserve: 17,
      transferred: 7,
    });

    expect(calculateReloadTransfer(2, 12, 4)).toEqual({
      nextMag: 6,
      nextReserve: 0,
      transferred: 4,
    });

    expect(calculateReloadTransfer(12, 12, 10)).toEqual({
      nextMag: 12,
      nextReserve: 10,
      transferred: 0,
    });
  });

  it('refills the magazine without depleting 500 reserve rounds in dev test mode', () => {
    expect(calculateReloadTransfer(11, 30, 500, true)).toEqual({
      nextMag: 30,
      nextReserve: 500,
      transferred: 19,
    });

    expect(calculateReloadTransfer(0, 12, 500, true)).toEqual({
      nextMag: 12,
      nextReserve: 500,
      transferred: 12,
    });
  });

  it('cycles cleanly across unlocked weapons in order', () => {
    const allUnlocked = ['knife', 'pistol', 'm416'] as const;
    expect(getNextUnlockedWeapon('knife', allUnlocked)).toBe('pistol');
    expect(getNextUnlockedWeapon('pistol', allUnlocked)).toBe('m416');
    expect(getNextUnlockedWeapon('m416', allUnlocked)).toBe('knife');
    expect(getNextUnlockedWeapon('knife', ['knife'])).toBe('knife');
  });

  it('tightens weapon spread when aiming and widens under movement/bloom', () => {
    const hipSpread = computeEffectiveSpreadRad(0.05, 0.012, false, 0, 0);
    const aimSpread = computeEffectiveSpreadRad(0.05, 0.012, true, 0, 0);
    const movingBloomSpread = computeEffectiveSpreadRad(0.05, 0.012, false, 4.5, 0.8);

    expect(aimSpread).toBeLessThan(hipSpread);
    expect(movingBloomSpread).toBeGreaterThan(hipSpread);
  });
});
