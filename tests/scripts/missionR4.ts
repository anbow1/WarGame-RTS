// Scripted player for the Russian mission 4: holding the bridgehead of Mostki against three waves and helicopters.
import type { MissionDef, WestFaction } from '../../src/rts/campaign/types';
import { orderFieldWork } from '../../src/rts/sim/engineers';
import { buildingCapacity, garrisonWindow } from '../../src/rts/sim/garrison';
import { orderFireMission, orderGarrison, orderMove, orderUnload } from '../../src/rts/sim/orders';
import type { Sim } from '../../src/rts/sim/sim';
import type { Unit } from '../../src/rts/sim/unit';
import { buy, type EastResult, isRifle, map, type Marks, march, mine, playFpv, playMortars, runBattle, seen, startBattle } from './east';
import type { Mode, RunMissionOptions } from './types';

/** Where the waves come from, in turn: Kamionka, the Lipnik road, Grabowo. */
const APPROACH = [{ x: -1050, z: 420 }, { x: -1150, z: 150 }, { x: -900, z: -520 }];
/** Places for the tanks at the western edge of the town, for each wave. */
const LINE = [
  [{ x: -470, z: 230 }, { x: -480, z: 160 }, { x: -470, z: 90 }],
  [{ x: -480, z: 130 }, { x: -480, z: 60 }, { x: -470, z: -10 }],
  [{ x: -450, z: -150 }, { x: -470, z: -80 }, { x: -480, z: -10 }],
];
const WEST = -Math.PI / 2;

/** A house at the western edge for each squad, with a view of one of the approaches. */
function houseFor(s: Sim, sq: Unit, look: { x: number; z: number }, taken: Map<number, number>): number {
  let best = -1;
  let bestScore = 0;
  for (const bi of map.buildingsNear(-400, 60, 330)) {
    const b = map.buildings[bi]!;
    if (s.isBuildingWrecked(bi) || b.x > -260) continue;
    if ((taken.get(bi) ?? 0) + s.buildingOccupants(bi).length >= buildingCapacity(b.kind)) continue;
    const w = garrisonWindow(s, bi, look.x, look.z, 0.4);
    const clear = s.clearLine(w.x, w.y, w.z, look.x, map.heightAt(look.x, look.z) + 2.5, look.z, bi);
    const score = (clear ? 6 : 1) - (taken.has(bi) ? 2 : 0) - Math.hypot(b.x - sq.x, b.z - sq.z) * 0.006;
    if (score > bestScore) {
      bestScore = score;
      best = bi;
    }
  }
  return best;
}

export function runMission(def: MissionDef, west: WestFaction, seed: number, mode: Mode = 'sensible', opts?: RunMissionOptions): EastResult {
  const b = startBattle(def, west, seed, opts);

  if (mode === 'careless') {
    // out into the open to meet every wave, the air defence left behind the river
    return runBattle(b, def, west, seed, mode, (s) => {
      if (Math.round(s.time) % 30 !== 1) return;
      const p = APPROACH[s.time < 500 ? 0 : s.time < 770 ? 1 : 2]!;
      orderMove(s, mine(s, (u) => ['tank', 'ifv'].includes(u.spec.cls)), p.x, p.z, { aggressive: true });
      march(s, mine(s, (u) => u.spec.cls === 'aa'), 700, 60);
    });
  }

  const marks: Marks = new Map();
  const bought = new Map<string, number>();
  const posted = new Map<number, number>();
  let dug = 0;
  return runBattle(b, def, west, seed, mode, (s) => {
    const t = Math.round(s.time);
    playMortars(s, marks, undefined, false);
    // moving vehicles are targets for the drones as well
    for (const e of seen(s)) marks.set(e.id, { x: e.x, z: e.z, at: s.time });
    playFpv(s, marks);
    for (const h of mine(s, (u) => u.spec.cls === 'artillery')) {
      const w = h.weapons[0]!;
      if (w.ammo <= 0 || w.cooldown > 0 || w.burstLeft > 0 || h.orders.length > 0) continue;
      const own = mine(s);
      const target = seen(s)
        .map((e) => {
          // the shells are 15 s on their way in all
          const lead = Math.min(140, Math.abs(e.speed) * 14);
          return { x: e.x + Math.sin(e.heading) * lead, z: e.z + Math.cos(e.heading) * lead, v: e.isInfantry ? 1 : e.moving ? 2 : 4 };
        })
        .filter((p) => Math.hypot(p.x - h.x, p.z - h.z) > 2050 && !own.some((f) => Math.hypot(f.x - p.x, f.z - p.z) < 200))
        .sort((p, q) => q.v - p.v)[0];
      if (target) orderFireMission(s, [h], target.x, target.z, false, 1);
    }
    buy(s, bought, 'r-aainf', 1);
    buy(s, bought, 'r-ifv', 1);
    if (t % 5 !== 0) return;

    const wave = s.time < 490 ? 0 : s.time < 760 ? 1 : 2;
    const tanks = mine(s, (u) => u.spec.cls === 'tank' && !u.immobilized);
    const ifvs = mine(s, (u) => u.spec.cls === 'ifv' && !u.immobilized);
    // squads into the houses, first those of the western edge
    const loaded = mine(s, (u) => u.passengers.length > 0 && u.orders.length === 0);
    for (const v of loaded) if (v.x < -150) orderUnload(s, [v]);
      else march(s, [v], -290, 20);
    const taken = new Map<number, number>();
    for (const bi of posted.values()) taken.set(bi, (taken.get(bi) ?? 0) + 1);
    for (const sq of mine(s, (u) => isRifle(u) && u.garrison < 0)) {
      if (sq.orders.length > 0 && posted.has(sq.id)) continue;
      const bi = houseFor(s, sq, APPROACH[posted.size % 3]!, taken);
      if (bi < 0) continue;
      posted.set(sq.id, bi);
      taken.set(bi, (taken.get(bi) ?? 0) + 1);
      orderGarrison(s, [sq], bi);
    }
    // positions dug for the tanks before the first wave
    if (dug < 3 && t > 10) {
      const p = LINE[1]![dug]!;
      if (orderFieldWork(s, mine(s), 'dig', p.x, p.z, WEST, true)) dug++;
      else if (t > 60) dug = 3;
    }
    if (t % 10 === 0) {
      tanks.forEach((u, i) => {
        const p = LINE[wave]![i % 3]!;
        const q = { x: p.x + (i >= 3 ? 40 : 0), z: p.z };
        if (Math.hypot(u.x - q.x, u.z - q.z) > 25 && u.orders.length === 0) orderMove(s, [u], q.x, q.z, { aggressive: true });
      });
      ifvs.forEach((u, i) => {
        const p = LINE[wave]![i % 3]!;
        const q = { x: p.x + 70, z: p.z + (i % 2 === 0 ? 40 : -40) };
        if (Math.hypot(u.x - q.x, u.z - q.z) > 40 && u.orders.length === 0) orderMove(s, [u], q.x, q.z, { aggressive: true });
      });
    }
  });
}
