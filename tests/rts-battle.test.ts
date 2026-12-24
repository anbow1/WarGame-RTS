import { describe, expect, it } from 'vitest';
import { PACKAGES, START_FORCE, type Side } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { Sim } from '../src/rts/sim/sim';
import { shopPackages } from '../src/rts/ui/hud';

describe('AI against AI', () => {
  it('fights a battle for ten minutes: units move, objectives change hands, vehicles die', () => {
    const map = new GameMap(2025);
    const sim = new Sim(map, 7);
    for (const s of [0, 1] as Side[]) START_FORCE[sim.factions[s]].forEach((pkg, i) => sim.spawnPackage(pkg, s, i, Math.floor(i / 2) * 100));
    const ai = [new AiCommander(0, 1), new AiCommander(1, 1)];
    const t0 = performance.now();
    const start = new Map(sim.unitList.map((u) => [u.id, [u.x, u.z] as const]));
    for (let i = 0; i < 30 * 600 && sim.winner < 0; i++) {
      sim.step();
      for (const a of ai) a.update(sim);
      sim.events.length = 0;
    }
    const ms = performance.now() - t0;
    const moved = sim.unitList.filter((u) => {
      const s = start.get(u.id);
      return s && Math.hypot(u.x - s[0], u.z - s[1]) > 300;
    }).length;
    const owned = sim.objectives.filter((o) => o.owner >= 0).length;
    console.log({ ms: Math.round(ms), moved, owned, losses: sim.sides.map((s) => s.losses), vp: sim.sides.map((s) => s.victory), units: sim.unitList.filter((u) => u.alive).length });
    expect(moved).toBeGreaterThan(10);
    expect(owned).toBeGreaterThan(0);
    expect(sim.sides[0].losses + sim.sides[1].losses).toBeGreaterThan(0);
  }, 120000);

  it('fights a Polish vs Russian battle for ten minutes and AI buys only Polish packages', () => {
    const map = new GameMap(2025);
    const sim = new Sim(map, 17, ['pl', 'ru']);
    for (const s of [0, 1] as Side[]) START_FORCE[sim.factions[s]].forEach((pkg, i) => sim.spawnPackage(pkg, s, i, Math.floor(i / 2) * 100));
    const ai = [new AiCommander(0, 1), new AiCommander(1, 1)];
    const start = new Map(sim.unitList.map((u) => [u.id, [u.x, u.z] as const]));
    for (let i = 0; i < 30 * 600 && sim.winner < 0; i++) {
      sim.step();
      for (const a of ai) a.update(sim);
      sim.events.length = 0;
    }
    const moved = sim.unitList.filter((u) => {
      const s = start.get(u.id);
      return s && Math.hypot(u.x - s[0], u.z - s[1]) > 300;
    }).length;
    const owned = sim.objectives.filter((o) => o.owner >= 0).length;
    const plAllowed = new Set(['k2', 'm1a2pl', 'narew', 'borsuk', 'rosomak', 'plInf', 'jelcz', 'jelczS', 'plSap', 'plEw', 'rak', 'krab', 'homar', 'poprad', 'plAaInf', 'ah64']);
    const side0Keys = new Set(sim.unitList.filter((u) => u.side === 0).map((u) => u.key));
    expect(moved).toBeGreaterThan(10);
    expect(owned).toBeGreaterThan(0);
    expect(sim.sides[0].losses + sim.sides[1].losses).toBeGreaterThan(0);
    for (const k of side0Keys) expect(plAllowed.has(k)).toBe(true);
    for (const q of sim.sides[0].queue) expect(q.pkg.faction).toBe('pl');
  }, 120000);

  it('lists only Polish packages in the shop for Polska', () => {
    const map = new GameMap(2025);
    const sim = new Sim(map, 1, ['pl', 'ru']);
    const plShop = shopPackages(sim, 0);
    const expectedPl = PACKAGES.filter((p) => p.faction === 'pl');
    expect(plShop.length).toBe(expectedPl.length);
    expect(plShop.length).toBeGreaterThan(0);
    expect(plShop.every((p) => p.faction === 'pl')).toBe(true);
    expect(plShop.map((p) => p.id)).toEqual(expectedPl.map((p) => p.id));
    expect(shopPackages(sim, 1).every((p) => p.faction === 'ru')).toBe(true);
  });
});
