// Scripted player for the Russian mission 5: the ambush on the column where the road leaves the wood north of Stara Wieś.
import { callMissionAirSupport } from '../../src/rts/campaign/mission';
import type { MissionDef, WestFaction } from '../../src/rts/campaign/types';
import { orderAttack, orderMove, orderStop, orderUnload } from '../../src/rts/sim/orders';
import type { Sim } from '../../src/rts/sim/sim';
import { type EastResult, foes, isFighter, isRifle, type Marks, ME, march, mine, playFpv, runBattle, startBattle } from './east';
import type { Mode, RunMissionOptions } from './types';

/** The open stretch of road, seen from the edge of the wood to the west of it. */
const KILL = { x: -3165, z: -1230 };
/** The first truck this far up the road: a good part of the others is in the open behind it. */
const TRIGGER = { x: -3400, z: -1070 };
const KORNETS = [{ x: -3450, z: -1420 }, { x: -3310, z: -1480 }];
const VEHICLES = [{ x: -3435, z: -1445 }, { x: -3400, z: -1465 }, { x: -3340, z: -1490 }];
const RIFLES = [{ x: -3420, z: -1430 }, { x: -3370, z: -1465 }, { x: -3480, z: -1420 }];

export function runMission(def: MissionDef, west: WestFaction, seed: number, mode: Mode = 'sensible', opts?: RunMissionOptions): EastResult {
  const b = startBattle(def, west, seed, opts);
  const trucks = (s: Sim) => foes(s, (u) => u.spec.cls === 'truck');

  if (mode === 'careless') {
    // stands on the road and fires at the first vehicle that comes by
    return runBattle(b, def, west, seed, mode, (s) => {
      if (Math.round(s.time) % 40 !== 1) return;
      orderMove(s, mine(s, (u) => isFighter(u) || isRifle(u)), KILL.x, KILL.z, { aggressive: true });
    });
  }

  const marks: Marks = new Map();
  let sprung = false;
  return runBattle(b, def, west, seed, mode, (s) => {
    const t = Math.round(s.time);
    const col = s.mission!.enemyColumn!;
    const quiet = mine(s, (u) => isFighter(u) || u.isInfantry);
    if (!sprung) {
      // the scout goes by unharmed
      for (const u of quiet) u.holdFire = true;
      if (trucks(s).some((u) => u.z > TRIGGER.z) || col.scouted || col.alarmedAt >= 0) {
        sprung = true;
        for (const u of quiet) u.holdFire = false;
      }
    } else {
      for (const e of foes(s, (u) => u.visibleTo[ME])) marks.set(e.id, { x: e.x, z: e.z, at: s.time });
      playFpv(s, marks);
      const best = trucks(s).filter((u) => u.visibleTo[ME] && !u.immobilized).sort((p, q) => q.z - p.z)[0];
      if (best) callMissionAirSupport(s, ME, best.x, best.z);
    }
    if (t % 5 !== 0) return;
    const rifles = mine(s, isRifle);
    if (!sprung) {
      for (const v of mine(s, (u) => u.passengers.length > 0)) {
        if (Math.hypot(v.x + 3390, v.z + 1460) < 90) orderUnload(s, [v]);
      }
      const at = (list: { x: number; z: number }[], i: number) => list[i % list.length]!;
      const place = (u: (typeof rifles)[number], p: { x: number; z: number }, row: number) => {
        if (Math.hypot(u.x - p.x - 22 * row, u.z - p.z) > 12 && u.orders.length === 0) orderMove(s, [u], p.x + 22 * row, p.z, { fast: true });
      };
      march(s, mine(s, (u) => u.spec.cls === 'truck' && u.passengers.length > 0), -3390, -1500, { fast: true });
      mine(s, (u) => u.spec.cls === 'ifv').forEach((u, i) => place(u, at(VEHICLES, i), Math.floor(i / 3)));
      rifles.filter((u) => u.key !== 'ruAtgm').forEach((u, i) => place(u, at(RIFLES, i), Math.floor(i / 3)));
      rifles.filter((u) => u.key === 'ruAtgm').forEach((u, i) => place(u, at(KORNETS, i), Math.floor(i / 2)));
      return;
    }
    // missiles are for the trucks, and the first one for the air defence that brings down the drones
    const prey = foes(s, (u) => u.visibleTo[ME] && (u.spec.cls === 'aa' || (u.spec.cls === 'truck' && !u.immobilized)))
      .sort((p, q) => (p.spec.cls === 'aa' ? -1 : 0) - (q.spec.cls === 'aa' ? -1 : 0) || q.z - p.z);
    const aimed = new Set(quiet.map((u) => u.orders[0]).filter((o) => o?.kind === 'attack').map((o) => o!.targetId));
    for (const u of quiet) {
      if (!u.weapons.some((w) => w.spec.kind === 'atgm' && w.ammo > 0)) continue;
      const now = u.orders[0]?.kind === 'attack' ? s.units.get(u.orders[0].targetId!) : undefined;
      if (now?.alive && !now.immobilized && u.los.has(now.id)) continue;
      const next = prey.find((e) => !aimed.has(e.id) && u.los.has(e.id));
      if (next) {
        aimed.add(next.id);
        orderAttack(s, [u], next);
      } else if (now) orderStop(s, [u]);
    }
    // afterwards the vehicles go after those that have slipped by
    const ahead = trucks(s).filter((u) => !u.immobilized && u.z > -700)[0];
    if (ahead && t % 10 === 0) march(s, mine(s, (u) => u.spec.cls === 'ifv' && !u.immobilized && u.orders[0]?.kind !== 'attack'), ahead.x, ahead.z);
  });
}
