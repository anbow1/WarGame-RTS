import { describe, expect, it } from 'vitest';
import { START_FORCE, type Side } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { Sim } from '../src/rts/sim/sim';

describe('AI against AI', () => {
  it('fights a battle for ten minutes: units move, objectives change hands, vehicles die', () => {
    const map = new GameMap(1985);
    const sim = new Sim(map, 7);
    for (const s of [0, 1] as Side[]) START_FORCE[s].forEach((pkg, i) => sim.spawnPackage(pkg, s, i, Math.floor(i / 2) * 100));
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
});
