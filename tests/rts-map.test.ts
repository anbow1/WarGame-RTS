import { describe, expect, it } from 'vitest';
import { GameMap, COVER } from '../src/rts/map/gameMap';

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
});
