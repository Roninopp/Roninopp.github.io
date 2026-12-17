import { describe, expect, it } from 'vitest';
import { PlayerVitals } from '../player/PlayerVitals';

describe('PlayerVitals', () => {
  it('drains stamina while sprinting, locks sprint on exhaustion, and recovers after delay', () => {
    const vitals = new PlayerVitals();

    for (let i = 0; i < 6; i++) {
      vitals.update(1.0, true, true);
    }
    expect(vitals.getSnapshot().stamina).toBe(0);
    expect(vitals.getSnapshot().exhausted).toBe(true);
    expect(vitals.canSprint()).toBe(false);

    vitals.update(0.8, false, false);
    expect(vitals.getSnapshot().stamina).toBe(0);

    vitals.update(1.2, false, false);
    expect(vitals.getSnapshot().stamina).toBeGreaterThanOrEqual(20);
    expect(vitals.canSprint()).toBe(true);
  });

  it('tracks jump stamina cost, melee stamina drain, damage, death, and respawn cleanly', () => {
    const vitals = new PlayerVitals();
    expect(vitals.consumeJumpStamina()).toBe(true);
    const afterJump = vitals.getSnapshot().stamina;
    expect(afterJump).toBeLessThan(100);

    vitals.drainStamina(10);
    expect(vitals.getSnapshot().stamina).toBe(afterJump - 10);

    vitals.takeDamage(120);
    expect(vitals.isDead()).toBe(true);
    expect(vitals.getSnapshot().health).toBe(0);

    vitals.respawn();
    expect(vitals.isDead()).toBe(false);
    expect(vitals.getSnapshot().health).toBe(100);
    expect(vitals.getSnapshot().stamina).toBe(100);
  });
});
