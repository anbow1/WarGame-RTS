import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/rts/map/gameMap';
import { orderMove } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';

function insideAny(map: GameMap, x: number, z: number, r: number, list = map.buildings): boolean {
  for (const b of list) {
    const dx = x - b.x;
    const dz = z - b.z;
    const px = dx * Math.cos(b.rot) - dz * Math.sin(b.rot);
    const pz = dx * Math.sin(b.rot) + dz * Math.cos(b.rot);
    if (Math.abs(px) < b.w / 2 + r && Math.abs(pz) < b.d / 2 + r) return true;
  }
  return false;
}

describe('vehicles and buildings', () => {
  for (const seed of [2025, 7]) {
    it(`never drive into a house crossing a town (seed ${seed})`, () => {
      const map = new GameMap(seed);
      const town = [...map.settlements].filter((s) => map.buildings.filter((b) => Math.hypot(b.x - s.x, b.z - s.z) < s.r).length > 15).sort((a, b) => b.r - a.r)[0]!;
      const sim = new Sim(map, seed, ['pl', 'ru']);
      const keys = ['m1a2', 'm2a4', 'fmtv', 'm1a2', 'm2a4'] as const;
      const units = keys.map((k, i) => sim.spawn(k, 0, town.x - town.r * 1.4, town.z + (i - 2) * 25, Math.PI / 2));
      // aim at a point inside a house, so the destination fix is exercised too
      const target = map.buildings.filter((b) => Math.hypot(b.x - town.x, b.z - town.z) < town.r * 0.5).sort((a, b) => b.x - a.x)[0]!;
      orderMove(sim, units, target.x, target.z, { fast: true });
      const local = map.buildings.filter((b) => Math.hypot(b.x - town.x, b.z - town.z) < town.r * 2.5);
      let worst = 0;
      for (let i = 0; i < 30 * 240; i++) {
        sim.step();
        sim.events.length = 0;
        for (const u of units) {
          if (insideAny(map, u.x, u.z, 1.5, local)) worst++;
        }
      }
      const travelled = units.map((u) => Math.hypot(u.x - (town.x - town.r * 1.4), u.z - town.z));
      expect(Math.max(...travelled)).toBeGreaterThan(town.r * 0.8);
      expect(worst).toBe(0);
      expect(insideAny(map, target.x, target.z, 0)).toBe(true);
    }, 60000);
  }

  it('moves a destination inside a house to free ground', () => {
    const map = new GameMap(2025);
    const b = map.buildings[0]!;
    const p = map.pushOutOfBuildings(b.x, b.z, 3)!;
    expect(p).not.toBeNull();
    expect(insideAny(map, p.x, p.z, 2.9)).toBe(false);
  });
});
