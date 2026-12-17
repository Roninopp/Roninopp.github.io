import { describe, expect, it, vi } from 'vitest';
import { EventBus } from '../core/EventBus';

interface TestEvents {
  ping: { count: number };
  reset: undefined;
}

describe('EventBus', () => {
  it('delivers typed payloads and unsubscribes cleanly', () => {
    const bus = new EventBus<TestEvents>();
    const spy = vi.fn();

    const unsubscribe = bus.on('ping', spy);
    bus.emit('ping', { count: 1 });
    expect(spy).toHaveBeenCalledWith({ count: 1 });

    unsubscribe();
    bus.emit('ping', { count: 2 });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
