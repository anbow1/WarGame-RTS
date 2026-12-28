import { describe, expect, it } from 'vitest';
import { ASIDE_GAP, type Aside, type Passing, stepAside } from '../src/rts/render/stepAside';

const DT = 1 / 60;
const tank = (over: Partial<Passing> = {}): Passing => ({ id: 1, x: 0, z: -60, heading: 0, speed: 12, w: 3.6, l: 7.5, ...over });

/** Drives the tank along its heading past a man; returns the smallest gap between him and its hull and his last offset. */
function drivePast(mx: number, mz: number, v: Passing, seconds: number): { gap: number; jump: number; a: Aside } {
  const a: Aside = { x: 0, z: 0, id: -1, side: 0 };
  let gap = Infinity;
  let jump = 0;
  for (let t = 0; t < seconds; t += DT) {
    v.x += Math.sin(v.heading) * v.speed * DT;
    v.z += Math.cos(v.heading) * v.speed * DT;
    const px = a.x;
    const pz = a.z;
    stepAside(a, mx, mz, [v], DT);
    jump = Math.max(jump, Math.hypot(a.x - px, a.z - pz));
    const dx = mx + a.x - v.x;
    const dz = mz + a.z - v.z;
    const along = Math.abs(dx * Math.sin(v.heading) + dz * Math.cos(v.heading)) - v.l / 2;
    const lat = Math.abs(dx * Math.cos(v.heading) - dz * Math.sin(v.heading)) - v.w / 2;
    gap = Math.min(gap, Math.max(along, lat));
  }
  return { gap, jump, a };
}

describe('soldiers step aside for vehicles', () => {
  it('nobody is driven over, at any speed or place in front of the tank', () => {
    for (const speed of [3, 8, 12, 19]) {
      for (const x of [-2.5, -1, 0, 0.4, 2]) {
        const r = drivePast(x, 0, tank({ speed }), 120 / speed);
        expect(r.gap, `speed ${speed} x ${x}`).toBeGreaterThan(0.4);
        expect(r.jump).toBeLessThanOrEqual(9 * DT + 1e-6);
      }
    }
  });

  it('works for any heading and for a vehicle that reverses', () => {
    expect(drivePast(0, 0, tank({ x: -60, z: 0, heading: Math.PI / 2 }), 10).gap).toBeGreaterThan(0.4);
    expect(drivePast(0, 0, tank({ z: 30, speed: -4 }), 15).gap).toBeGreaterThan(0.4);
  });

  it('goes back to his place once the tank has passed', () => {
    const { a } = drivePast(0.5, 0, tank(), 12);
    expect(Math.hypot(a.x, a.z)).toBeLessThan(0.01);
  });

  it('men beside the way stay where they are', () => {
    const { a, jump } = drivePast(1.8 + ASIDE_GAP + 0.1, 0, tank(), 10);
    expect(jump).toBe(0);
    expect(a).toEqual({ x: 0, z: 0, id: -1, side: 0 });
  });
});
