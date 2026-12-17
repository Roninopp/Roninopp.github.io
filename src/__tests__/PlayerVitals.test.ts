import { describe, expect, it } from 'vitest';
import { PlayerVitals } from '../player/PlayerVitals';

describe('PlayerVitals', () => {
  it('drains stamina while sprinting, locks sprint on exhaustion, and recovers after delay', () => {
    const vitals = new PlayerVitals();

    // Drain stamina completely
    for (let i = 0; i < 6; i++) {
      vitals.update(1.0, true, true);
    }
    expect(vitals.getSnapshot().stamina).toBe(0);
    expect(vitals.getSnapshot().exhausted).toBe(true);
    expect(vitals.canSprint()).toBe(false);

    // Wait through regen delay (0.85s) -> still 0
    vitals.update(0.8, false, false);
    expect(vitals.getSnapshot().stamina).toBe(0);

    // Regenerate past recovery threshold (20)
    vitals.update(1.2, false, false);
    expect(vitals.getSnapshot().stamina).toBeGreaterThanOrEqual(20);
    expect(vitals.canSprint()).toBe(true);
  });

  it('tracks jump stamina cost, damage, death, and respawn cleanly', () => {
    const vitals = new PlayerVitals();
    expect(vitals.consumeJumpStamina()).toBe(true);
    expect(vitals.getSnapshot().stamina).toBeLessThan(100);

    vitals.takeDamage(120);
    expect(vitals.isDead()).toBe(true);
    expect(vitals.getSnapshot().health).toBe(0);

    vitals.respawn();
    expect(vitals.isDead()).toBe(false);
    expect(vitals.getSnapshot().health).toBe(100);
    expect(vitals.getSnapshot().stamina).toBe(100);
  });
});
