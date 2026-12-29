// Is a player at the controls too strong? The same fights with a machine commanded as usual and with
// one steered by a hand that never misses the cross and never hesitates, which no player beats.

import { afterEach, describe, expect, it } from 'vitest';
import { SIM_DT, type UnitKey } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { muzzleHeight } from '../src/rts/sim/combat';
import { type Controls, rounds, setControls, takeControls } from '../src/rts/sim/hands';
import { orderMove } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';

const map = new GameMap(2025);
const SEEDS = 12;
// let vitest get its messages through between long fights
afterEach(() => new Promise<void>((done) => setTimeout(done, 20)));

/** Open ground with clear views from `up` metres over one end, `len` metres to the east. */
function field(len: number, up: number): [number, number] {
  for (let x = -3000; x + len <= 3000; x += 100) {
    for (let z = -3000; z <= 3000; z += 100) {
      let clear = true;
      for (let k = 0; clear && k <= len; k += 25) clear = [COVER.OPEN, COVER.ROAD].includes(map.coverAt(x + k, z) as 0) && map.lineOfSight(x, map.heightAt(x, z) + up, z, x + k, map.heightAt(x + k, z) + 2, z);
      if (clear) return [x, z];
    }
  }
  throw new Error('no field');
}

interface Tally { won: number; lost: number; kills: number }

function fight(own: UnitKey, foes: UnitKey[], far: number, seconds: number, byHand: boolean): Tally {
  const [X, Z] = field(far, own === 'ah64' ? 35 : 2.2);
  const out: Tally = { won: 0, lost: 0, kills: 0 };
  for (let seed = 1; seed <= SEEDS; seed++) {
    const sim = new Sim(map, seed);
    const u = sim.spawn(own, 0, X, Z, Math.PI / 2);
    if (u.isAir) u.y = map.heightAt(X, Z) + 35;
    const them = foes.map((k, i) => sim.spawn(k, 1, X + far, Z + (i - (foes.length - 1) / 2) * 40, -Math.PI / 2));
    orderMove(sim, them, X + 200, Z);
    if (byHand) takeControls(sim, 0, u);
    for (let t = 0; t < seconds && u.alive && them.some((f) => f.alive); t += SIM_DT) {
      if (sim.hands) setControls(sim.hands, bot(u, them));
      sim.step();
      sim.events.length = 0;
    }
    const down = them.filter((f) => !f.alive).length;
    out.kills += down;
    if (!u.alive) out.lost++;
    else if (down === them.length) out.won++;
  }
  return out;
}

/** Looks at the nearest enemy seen and fires whenever it can. */
function bot(u: Unit, them: Unit[]): Controls {
  const seen = them.filter((f) => f.alive && f.visibleTo[0]).sort((a, b) => Math.hypot(a.x - u.x, a.z - u.z) - Math.hypot(b.x - u.x, b.z - u.z))[0];
  const o: [number, number, number] = [u.x, u.y + (u.isAir ? 0 : muzzleHeight(u)), u.z];
  const list = rounds(u);
  const armour = list.findIndex((r) => r.w.ammo > 0 && (!u.isAir || r.round.guided));
  const at = seen ? [seen.x - o[0], seen.y + 1.3 - o[1], seen.z - o[2]] : [1, 0, 0];
  return { drive: 0, turn: 0, climb: 0, o, d: at as [number, number, number], fire: !!seen, lase: false, weapon: Math.max(0, armour) };
}

describe('a machine steered by hand is no wonder weapon', () => {
  const cases: [string, UnitKey, UnitKey[], number, number][] = [
    ['tank against two tanks', 'k2', ['t72b3m', 't72b3m'], 1400, 120],
    ['tank against a tank and a fighting vehicle', 'm1a2', ['t90m', 'bmp3'], 1200, 120],
    ['helicopter against tanks', 'ah64', ['t72b3m', 't72b3m', 'bmp2m'], 1500, 75],
  ];
  it.each(cases)('%s', { timeout: 120000 }, (name, own, foes, far, seconds) => {
    const usual = fight(own, foes, far, seconds, false);
    const hand = fight(own, foes, far, seconds, true);
    console.log(name, '| commanded', usual, '| by hand', hand);
    expect(hand.kills).toBeLessThanOrEqual(usual.kills * 1.35 + 3);
    expect(hand.kills).toBeGreaterThanOrEqual(usual.kills * 0.6);
  });
});
