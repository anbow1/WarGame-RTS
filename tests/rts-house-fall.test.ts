import { describe, expect, it } from 'vitest';
import { breakUp, holeRadius, pierce, stepFall, type Hole, type HouseBox } from '../src/rts/map/houseFall';
import { houseDetail } from '../src/rts/render/houseDamage';

const HOUSE: HouseBox = { minX: -6, maxX: 6, minZ: -4, maxZ: 4, tall: 7 };
const BLOCK: HouseBox = { minX: -14, maxX: 14, minZ: -6, maxZ: 6, tall: 18 };
const half = () => 0.5;

describe('a house falls apart', () => {
  it('into pieces that fill it once and all come to rest in a few seconds', () => {
    for (const box of [HOUSE, BLOCK]) {
      const f = breakUp(box, { x: 0, z: 0 }, 3, Math.random);
      expect(new Set(f.pieces.map((p) => `${p.i},${p.j},${p.k}`)).size).toBe(f.pieces.length);
      expect(f.pieces.length).toBeLessThanOrEqual(27);
      let t = 0;
      while (stepFall(f, 0.05)) {
        t += 0.05;
        expect(t).toBeLessThan(8);
        for (const p of f.pieces) expect(Number.isFinite(p.px + p.py + p.pz + p.ax)).toBe(true);
      }
      expect(t).toBeGreaterThan(1);
      expect(f.lands).toBeLessThan(t);
    }
  });

  it('the struck wall flies out and goes first', () => {
    const f = breakUp(HOUSE, { x: 0, z: 5 }, 3, half);
    const struck = f.pieces.filter((p) => p.k === f.grid[2] - 1 && p.j === 0);
    const other = f.pieces.filter((p) => p.k === 0 && p.j === 0);
    const mean = (l: typeof struck, of: (p: (typeof struck)[number]) => number) => l.reduce((s, p) => s + of(p), 0) / l.length;
    expect(mean(struck, (p) => p.vz)).toBeGreaterThan(1);
    expect(mean(struck, (p) => p.wait)).toBeLessThan(mean(other, (p) => p.wait));
  });

  it('a block goes down storey after storey', () => {
    const f = breakUp(BLOCK, { x: 0, z: 0 }, 4, half);
    const wait = (j: number) => f.pieces.find((p) => p.j === j)!.wait;
    for (let j = 1; j < f.grid[1]; j++) expect(wait(j)).toBeGreaterThan(wait(j - 1));
  });
});

describe('holes in the walls', () => {
  it('grow with the shell, widen when struck again and never pile up', () => {
    expect(holeRadius(0.3, 8)).toBeLessThan(holeRadius(1, 8));
    expect(holeRadius(8, 4)).toBeLessThanOrEqual(1.2);
    const holes: Hole[] = [];
    pierce(holes, { x: 0, y: 2, z: 0, r: 1 }, 3, 8);
    pierce(holes, { x: 0.3, y: 2, z: 0, r: 1 }, 3, 8);
    expect(holes).toHaveLength(1);
    expect(holes[0]!.r).toBeGreaterThan(1);
    for (let i = 1; i < 9; i++) pierce(holes, { x: i * 5, y: 2, z: 0, r: 0.5 }, 3, 8);
    expect(holes).toHaveLength(3);
    expect(holes.some((h) => h.r > 1)).toBe(true);
  });

  it('weaker devices get fewer of everything', () => {
    const [m, l, h, u] = (['minimal', 'low', 'high', 'ultra'] as const).map(houseDetail);
    for (const k of ['pieces', 'wounded', 'falls', 'bits'] as const) {
      expect(m![k]).toBeLessThanOrEqual(l![k]);
      expect(l![k]).toBeLessThanOrEqual(h![k]);
      expect(h![k]).toBeLessThanOrEqual(u![k]);
    }
    expect(m!.bits).toBe(0);
  });
});
