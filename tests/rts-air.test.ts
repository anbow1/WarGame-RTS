import { describe, expect, it } from 'vitest';
import { GameMap, COVER } from '../src/rts/map/gameMap';
import { Sim } from '../src/rts/sim/sim';
import { callAirstrike } from '../src/rts/sim/air';

describe('air strike', () => {
  it('lays its bombs on the target point and damages vehicles there', () => {
    const map = new GameMap(2025);
    const sim = new Sim(map, 3);
    let spot: [number, number] | null = null;
    for (let x = -2600; x < -800 && !spot; x += 100)
      for (let z = -3000; z < 3000 && !spot; z += 100) {
        let ok = true;
        for (const [dx, dz] of [[0, 0], [60, 0], [-60, 0], [0, 60], [0, -60]]) if (map.coverAt(x + dx!, z + dz!) !== COVER.OPEN) ok = false;
        if (ok) spot = [x, z];
      }
    const [x, z] = spot!;
    const targets = [0, 1, 2, 3].map((i) => sim.spawn(i < 3 ? 't72b3m' : 'bmp2m', 1, x + (i - 1.5) * 25, z + (i % 2) * 15, 0.4));
    sim.sides[0].points = 10000;
    sim.sides[0].airReadyAt = 0;
    expect(callAirstrike(sim, 0, x, z)).toBe(true);
    const dir = [sim.airstrikes[0]!.dx, sim.airstrikes[0]!.dz];
    const impacts: [number, number][] = [];
    for (let i = 0; i < 30 * 60 && (sim.airstrikes.length > 0 || i < 10); i++) {
      sim.step();
      for (const e of sim.events) if (e.t === 'bomb') impacts.push([e.x, e.z]);
      sim.events.length = 0;
    }
    const miss = impacts.map(([bx, bz]) => Math.hypot(bx - x, bz - z));
    console.log({ along: impacts.map(([bx, bz]) => Math.round((bx - x) * dir[0] + (bz - z) * dir[1])), impacts: impacts.length, miss: miss.map((m) => Math.round(m)), hp: targets.map((u) => (u.alive ? u.hp.toFixed(2) : 'dead')) });
    expect(impacts.length).toBeGreaterThan(0);
    expect(Math.min(...miss)).toBeLessThan(40);
    expect(targets.some((u) => !u.alive || u.hp < 1)).toBe(true);
  }, 60000);
});
