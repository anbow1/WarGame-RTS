import { describe, expect, it } from 'vitest';
import {
  expSmooth, stanceFromHeights, stanceSamplePoints, stepSpring, suspensionBob, suspensionTargets,
} from '../src/rts/render/stance';

describe('vehicle stance and suspension math', () => {
  it('places front/rear/left/right sample points at ±0.4 × size along heading', () => {
    const p0 = stanceSamplePoints(10, 20, 0, 8, 4);
    expect(p0.frontX).toBeCloseTo(10, 5);
    expect(p0.frontZ).toBeCloseTo(23.2, 5);
    expect(p0.rearX).toBeCloseTo(10, 5);
    expect(p0.rearZ).toBeCloseTo(16.8, 5);
    expect(p0.leftX).toBeCloseTo(11.6, 5);
    expect(p0.leftZ).toBeCloseTo(20, 5);
    expect(p0.rightX).toBeCloseTo(8.4, 5);
    expect(p0.rightZ).toBeCloseTo(20, 5);

    const p90 = stanceSamplePoints(0, 0, Math.PI / 2, 10, 5);
    expect(p90.frontX).toBeCloseTo(4, 5);
    expect(p90.frontZ).toBeCloseTo(0, 5);
    expect(p90.rearX).toBeCloseTo(-4, 5);
    expect(p90.leftX).toBeCloseTo(0, 5);
    expect(p90.leftZ).toBeCloseTo(-2, 5);
  });

  it('derives pitch and roll from four ground heights', () => {
    expect(stanceFromHeights(5, 5, 5, 5, 8, 4)).toEqual({ pitch: 0, roll: 0 });

    // uphill (front higher than rear): negative pitch lifts +Z nose in YXZ Euler
    const uphill = stanceFromHeights(11.6, 10, 10, 10, 5, 4);
    expect(uphill.pitch).toBeCloseTo(-Math.atan2(1.6, 4), 5);
    expect(uphill.roll).toBeCloseTo(0, 5);

    // left side higher than right side: positive roll lifts +X left side
    const tilted = stanceFromHeights(10, 10, 11.6, 10, 8, 5);
    expect(tilted.pitch).toBeCloseTo(0, 5);
    expect(tilted.roll).toBeCloseTo(Math.atan2(1.6, 4), 5);
  });

  it('smooths stance exponentially and clamps suspension targets', () => {
    expect(expSmooth(0, 1, 0.15, 0.15)).toBeCloseTo(1 - Math.exp(-1), 5);
    expect(expSmooth(0.5, 1, 0, 0.15)).toBe(0.5);

    // acceleration lifts nose (negative pitch), braking dips nose, both clamped to ±0.06
    expect(suspensionTargets(2.5, 0, 5).pitch).toBeCloseTo(-0.03, 5);
    expect(suspensionTargets(20, 0, 5).pitch).toBeCloseTo(-0.06, 5);
    expect(suspensionTargets(-20, 0, 5).pitch).toBeCloseTo(0.06, 5);

    // turning at speed rolls outward, clamped to ±0.04
    expect(suspensionTargets(0, 0.5, 10).roll).toBeCloseTo(0.02, 5);
    expect(suspensionTargets(0, 2, 20).roll).toBeCloseTo(0.04, 5);
  });

  it('advances and settles the suspension spring-damper', () => {
    const s = { pos: 0, vel: 0 };
    for (let i = 0; i < 12; i++) stepSpring(s, -0.05, 1 / 60);
    // after ~0.2 s, spring has moved meaningfully toward target
    expect(s.pos).toBeLessThan(-0.015);
    expect(s.pos).toBeGreaterThan(-0.06);

    for (let i = 0; i < 180; i++) stepSpring(s, -0.05, 1 / 60);
    expect(s.pos).toBeCloseTo(-0.05, 3);
    expect(Math.abs(s.vel)).toBeLessThan(1e-3);

    // large dt step remains stable and settles back to zero
    for (let i = 0; i < 40; i++) stepSpring(s, 0, 0.1);
    expect(s.pos).toBeCloseTo(0, 3);
  });

  it('computes tracked and wheeled vibration bob scaled by speed', () => {
    expect(suspensionBob(1, 0, true)).toBe(0);
    const phase = Math.PI / (2 * 2.3);
    expect(suspensionBob(phase, 10, true)).toBeCloseTo(0.03, 5);
    expect(suspensionBob(phase, 10, false)).toBeCloseTo(0.015, 5);
    expect(suspensionBob(phase, 2.5, true)).toBeCloseTo(0.015, 5);
  });
});
