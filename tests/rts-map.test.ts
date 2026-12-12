import { describe, expect, it } from 'vitest';
import { GameMap, COVER } from '../src/rts/map/gameMap';
import { onAnyRoad, type Building } from '../src/rts/map/mapgen';

function obbsOverlap(a: Building, b: Building): boolean {
  const ca = Math.cos(a.rot), sa = Math.sin(a.rot);
  const cb = Math.cos(b.rot), sb = Math.sin(b.rot);
  const afx = ca, afz = -sa, agx = sa, agz = ca;
  const bfx = cb, bfz = -sb, bgx = sb, bgz = cb;
  const tx = b.x - a.x, tz = b.z - a.z;
  for (const [ux, uz] of [[afx, afz], [agx, agz], [bfx, bfz], [bgx, bgz]] as const) {
    const d = Math.abs(tx * ux + tz * uz);
    const rA = a.w * 0.5 * Math.abs(afx * ux + afz * uz) + a.d * 0.5 * Math.abs(agx * ux + agz * uz);
    const rB = b.w * 0.5 * Math.abs(bfx * ux + bfz * uz) + b.d * 0.5 * Math.abs(bgx * ux + bgz * uz);
    if (d >= rA + rB) return false;
  }
  return true;
}

describe('RTS battlefield', () => {
  const t0 = performance.now();
  const map = new GameMap(1985);
  const buildMs = performance.now() - t0;

  it('builds in a few seconds', () => {
    expect(buildMs).toBeLessThan(8000);
  });

  it('has five objectives, a river town among them, and roads with bridges over the river', () => {
    expect(map.settlements.filter((s) => s.objective)).toHaveLength(5);
    expect(map.settlements.some((s) => s.kind === 'town' && s.objective)).toBe(true);
    expect(map.roads.length).toBeGreaterThan(8);
    expect(map.bridges.length).toBeGreaterThanOrEqual(2);
    expect(map.buildings.length).toBeGreaterThan(200);
  });

  it('is roughly a quarter woodland and the river is water', () => {
    let forest = 0;
    let water = 0;
    for (const c of map.cover) {
      if (c === COVER.FOREST) forest++;
      if (c === COVER.WATER) water++;
    }
    const n = map.cover.length;
    expect(forest / n).toBeGreaterThan(0.12);
    expect(forest / n).toBeLessThan(0.45);
    expect(water / n).toBeGreaterThan(0.002);
    const rz = 0;
    expect(map.heightAt(map.river.x(rz), rz)).toBeLessThan(-1);
  });

  it('lets trucks drive from one side’s entry to the other (wheels cannot swim, so over a bridge)', () => {
    const a = map.entries.find((e) => e.side === 0)!;
    const b = map.entries.find((e) => e.side === 1)!;
    const path = map.nav.find(map.navCost.wheeled, a.x + 60, a.z, b.x - 60, b.z);
    expect(path).not.toBeNull();
    expect(Math.sign(a.x - map.river.x(a.z))).not.toBe(Math.sign(b.x - map.river.x(b.z)));
  });

  it('blocks line of sight through a hill', () => {
    // find a high point and look across it at ground level from both sides
    let best = { x: 0, z: 0, h: -1 };
    for (let x = -3000; x <= 3000; x += 200) for (let z = -3000; z <= 3000; z += 200) {
      const h = map.heightAt(x, z);
      if (h > best.h) best = { x, z, h };
    }
    const lo1 = map.heightAt(best.x - 1500, best.z);
    const lo2 = map.heightAt(best.x + 1500, best.z);
    if (best.h - Math.max(lo1, lo2) > 20) {
      expect(map.lineOfSight(best.x - 1500, lo1 + 2, best.z, best.x + 1500, lo2 + 2, best.z)).toBe(false);
    }
    expect(map.lineOfSight(best.x, best.h + 400, best.z, best.x + 50, best.h + 400, best.z)).toBe(true);
  });

  it('generates tiered modern settlements with non-overlapping buildings clear of road centrelines across seeds', () => {
    for (const seed of [1985, 7, 42, 2025]) {
      const m = seed === 1985 ? map : new GameMap(seed);
      const towns = m.settlements.filter((s) => s.kind === 'town');
      const smalls = m.settlements.filter((s) => s.kind === 'smallTown');
      const villages = m.settlements.filter((s) => s.kind === 'village');
      expect(towns).toHaveLength(1);
      expect(smalls).toHaveLength(2);
      expect(villages.length).toBeGreaterThanOrEqual(8);

      for (const s of m.settlements) {
        const bs = m.buildings.filter((b) => Math.hypot(b.x - s.x, b.z - s.z) <= s.r * 1.1);
        if (s.kind === 'town') {
          expect(bs.length).toBeGreaterThanOrEqual(180);
          expect(bs.length).toBeLessThanOrEqual(260);
          for (const k of [0, 1, 2, 3, 4, 5, 6, 7]) expect(bs.some((b) => b.kind === k)).toBe(true);
          const towers = bs.filter((b) => b.kind === 6);
          expect(towers.length).toBeGreaterThanOrEqual(4);
          expect(towers.length).toBeLessThanOrEqual(8);
          expect(bs.filter((b) => b.kind === 5)).toHaveLength(1);
        } else if (s.kind === 'smallTown') {
          expect(bs.length).toBeGreaterThanOrEqual(70);
          expect(bs.length).toBeLessThanOrEqual(110);
          expect(bs.filter((b) => b.kind === 5)).toHaveLength(1);
          expect(bs.some((b) => b.kind === 6)).toBe(false);
        } else {
          expect(bs.length).toBeGreaterThanOrEqual(15);
          expect(bs.length).toBeLessThanOrEqual(35);
        }
      }

      for (let i = 0; i < m.buildings.length; i++) {
        const a = m.buildings[i]!;
        expect(onAnyRoad(m.roads, a.x, a.z, 3)).toBe(false);
        for (let j = i + 1; j < m.buildings.length; j++) {
          const b = m.buildings[j]!;
          if (Math.abs(a.x - b.x) > 80 || Math.abs(a.z - b.z) > 80) continue;
          expect(obbsOverlap(a, b)).toBe(false);
        }
      }
    }
  }, 30000);

  it('is deterministic for the same seed', () => {
    const again = new GameMap(7);
    const ref = new GameMap(7);
    expect(again.settlements).toEqual(ref.settlements);
    expect(again.buildings).toEqual(ref.buildings);
    expect(again.roads).toEqual(ref.roads);
  }, 30000);

  it('blocks LOS over a 30 m tower block but not over a ~7 m house from a 40 m vantage', () => {
    const tower = map.buildings.find((b) => b.kind === 6 && b.h >= 27)!;
    const house = map.buildings.find((b) => {
      if (b.kind !== 0 || b.h > 8.5) return false;
      // pick an isolated outer house without taller buildings within 60 m
      return !map.buildings.some((o) => o !== b && Math.hypot(o.x - b.x, o.z - b.z) < 60 && Math.max(o.h, o.tower ?? 0) > 10);
    })!;
    expect(tower).toBeDefined();
    expect(house).toBeDefined();

    // 40 m hill / vantage at -50 m, ground target at +50 m (ray passes midpoint at +21 m above terrain)
    const testAt = (b: Building) => {
      const ground = map.heightAt(b.x, b.z);
      const ax = b.x - 50, az = b.z;
      const bx = b.x + 50, bz = b.z;
      const ay = Math.max(ground, map.heightAt(ax, az)) + 40;
      const by = ground + 2;
      return map.lineOfSight(ax, ay, az, bx, by, bz);
    };
    expect(testAt(tower)).toBe(false);
    expect(testAt(house)).toBe(true);
    // 30 m exemption near either end lets a unit right beside a tower block see past it
    const g = map.heightAt(tower.x, tower.z);
    expect(map.lineOfSight(tower.x - 10, g + 2, tower.z, tower.x + 18, g + 2, tower.z)).toBe(true);
  });
});
