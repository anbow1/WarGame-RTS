import { describe, expect, it } from 'vitest';
import { clampSpeedIdx, cycleSpeedIdx, drainSteps, MAX_STEPS_PER_FRAME, SPEEDS, stepSpeedIdx } from '../src/rts/ui/speed';
import { unitRanges } from '../src/rts/ui/rangeDisplay';
import { SIM_DT, SPEC } from '../src/rts/config';

describe('game speed', () => {
  it('offers 0.5, 1, 2, 3', () => expect([...SPEEDS]).toEqual([0.5, 1, 2, 3]));
  it('clamps and steps', () => {
    expect(clampSpeedIdx(-3)).toBe(0);
    expect(clampSpeedIdx(9)).toBe(3);
    expect(stepSpeedIdx(3, 1)).toBe(3);
    expect(stepSpeedIdx(0, -1)).toBe(0);
    expect(stepSpeedIdx(1, 1)).toBe(2);
  });
  it('cycles back to the start', () => {
    expect(cycleSpeedIdx(0)).toBe(1);
    expect(cycleSpeedIdx(3)).toBe(0);
  });
  it('x0.5 runs half the steps, x3 is capped', () => {
    expect(drainSteps(0.5 * 1 * 0.1, SIM_DT).steps).toBe(Math.floor((0.05 + 1e-9) / SIM_DT));
    const slow = drainSteps(3 * 0.1 * 10, SIM_DT);
    expect(slow.steps).toBe(MAX_STEPS_PER_FRAME);
    expect(slow.rest).toBe(0);
    const ok = drainSteps(SIM_DT * 2.5, SIM_DT);
    expect(ok.steps).toBe(2);
    expect(ok.rest).toBeCloseTo(SIM_DT * 0.5);
  });
});

describe('range display', () => {
  it('direct unit has a direct range only', () => {
    const w = SPEC.m1a2.weapons;
    const r = unitRanges({ weapons: w.map((spec) => ({ spec })) } as never);
    expect(r.direct).toBeGreaterThan(0);
    expect(r.indirectMax).toBe(0);
  });
  it('mortar has indirect max and min range', () => {
    const r = unitRanges({ weapons: SPEC.m1129.weapons.map((spec) => ({ spec })) } as never);
    expect(r.indirectMax).toBeGreaterThan(r.indirectMin);
    expect(r.indirectMin).toBeGreaterThan(0);
  });
});
