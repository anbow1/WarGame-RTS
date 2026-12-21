import { describe, expect, it } from 'vitest';
import { dustParams } from '../src/rts/render/effects';

describe('vehicle dust by speed', () => {
  it('grows bigger, longer-lived and more opaque with speed, within bounds', () => {
    const slow = dustParams(4);
    const fast = dustParams(17);
    expect(fast.size).toBeGreaterThan(slow.size);
    expect(fast.life).toBeGreaterThan(slow.life);
    expect(fast.alpha).toBeGreaterThan(slow.alpha);
    expect(fast.alpha).toBeLessThanOrEqual(0.35);
    expect(dustParams(40)).toEqual(fast);
  });
});
