// Scripted player for the Russian mission 6: first the hill north of Lipnik, then the town from above.
import { callMissionJet } from '../../src/rts/campaign/mission';
import type { MissionDef, WestFaction } from '../../src/rts/campaign/types';
import { callReconMission } from '../../src/rts/sim/drones';
import { orderFireMission, orderMove, unloadNow } from '../../src/rts/sim/orders';
import type { Sim } from '../../src/rts/sim/sim';
import type { Unit } from '../../src/rts/sim/unit';
import { buy, type EastResult, foes, isFighter, isRifle, type Marks, ME, march, mine, playFpv, playMortars, runBattle, site, startBattle } from './east';
import type { Mode, RunMissionOptions } from './types';

/** In the dead ground behind the wooded ridge, out of sight of the hill and the town. */
const RALLY = { x: -1830, z: -330 };
/** The trench on the hill, the wood to the east of it, and the edge of that wood. */
const HILL = { x: -2660, z: -170 };
const WOOD = { x: -2500, z: -260 };
/** On the way there, deep enough in the wood not to be seen from the town. */
const VIA = { x: -2270, z: -430 };
const EDGE = [{ x: -2592, z: -165 }, { x: -2594, z: -190 }, { x: -2603, z: -215 }, { x: -2590, z: -145 }, { x: -2575, z: -178 }, { x: -2580, z: -205 }];
/** On the crest, for the vehicles that fire down into the town. */
const CREST = [{ x: -2660, z: -190 }, { x: -2700, z: -205 }, { x: -2740, z: -200 }, { x: -2640, z: -160 }, { x: -2770, z: -190 }, { x: -2610, z: -200 }];
/** Outside the town, on the slope below the hill. */
const NORTH = [{ x: -2780, z: 10 }, { x: -2820, z: 0 }, { x: -2740, z: 20 }, { x: -2860, z: 10 }, { x: -2700, z: 30 }, { x: -2800, z: -40 }];
const REPAIR = { x: -2450, z: -310 };

/** Howitzers fire at what stands still, away from our own men. */
function playHowitzers(s: Sim, marks: Marks): void {
  const own = mine(s);
  for (const h of mine(s, (u) => u.spec.cls === 'artillery')) {
    const w = h.weapons[0]!;
    if (w.ammo <= 0 || w.cooldown > 0 || w.burstLeft > 0 || h.orders.length > 0) continue;
    const target = [...marks]
      .map(([id, p]) => ({ e: s.units.get(id)!, p }))
      .filter(({ e, p }) => e && (e.isInfantry || s.time - p.at < 90) && Math.hypot(p.x - h.x, p.z - h.z) > 2050 && !own.some((f) => Math.hypot(f.x - p.x, f.z - p.z) < 170))
      .sort((a, b) => worth(b.e) - worth(a.e))[0];
    if (target) orderFireMission(s, [h], target.p.x, target.p.z, false, 1);
  }
}

const facesHill = (u: Unit): boolean => u.isInfantry && Math.hypot(u.x - HILL.x, u.z - HILL.z) < 375;

const worth = (u: Unit): number => (u.spec.cls === 'aa' ? 10 : facesHill(u) ? 9.5 : u.spec.cls === 'mortar' ? 9 : u.isInfantry ? 7 : u.spec.cls === 'ifv' ? 6 : 4);

export function runMission(def: MissionDef, west: WestFaction, seed: number, mode: Mode = 'sensible', opts?: RunMissionOptions): EastResult {
  const b = startBattle(def, west, seed, opts);
  const town = site('Lipnik');
  const { sim } = b;
  const rear = (u: Unit) => ['aa', 'supply', 'mortar', 'artillery', 'truck'].includes(u.spec.cls);

  if (mode === 'careless') {
    // straight across the fields into the town, squads in their vehicles, no reconnaissance and no artillery
    return runBattle(b, def, west, seed, mode, (s) => {
      if (Math.round(s.time) % 40 !== 1) return;
      orderMove(s, mine(s, (u) => !rear(u) || u.spec.cls === 'truck'), town.x, town.z, { aggressive: true, fast: true });
    });
  }

  let stage: 'wood' | 'hill' | 'watch' | 'crest' | 'assault' = 'wood';
  let since = 0;
  let lastRecon = -200;
  let aaDownAt = -1;
  const leg = new Map<number, number>();
  const marks: Marks = new Map();
  const bought = new Map<string, number>();
  const onHill = (e: Unit) => Math.hypot(e.x - HILL.x, e.z - HILL.z) < 200;
  const go = (s: typeof stage) => {
    stage = s;
    since = sim.time;
  };
  return runBattle(b, def, west, seed, mode, (s) => {
    const t = Math.round(s.time);
    const taken = stage === 'watch' || stage === 'crest' || stage === 'assault';
    if (!taken) {
      // nobody has seen the outpost yet, but the top of the hill is the place for it
      const guns = mine(s, (u) => u.spec.cls === 'mortar');
      if (t === 120 || t === 170 || (t % 30 === 0 && (stage === 'wood' || (stage === 'hill' && s.time - since < 45)))) orderFireMission(s, guns, HILL.x, HILL.z, false, 1);
    } else {
      // after the air defence, the houses from which they fire at the hill
      playMortars(s, marks, (e) => e.spec.cls === 'aa' || facesHill(e), false);
      playHowitzers(s, marks);
    }
    playFpv(s, marks);
    buy(s, bought, 'r-tank2', 1);
    if (bought.has('r-tank2')) buy(s, bought, 'r-ifv', 1);
    // air defence stays between the guns and the enemy's drones
    if (t % 10 === 0) march(s, mine(s, (u) => u.spec.cls === 'aa'), -1540, 200);
    // the jets come once the air-defence vehicle is gone, on the same targets
    if (aaDownAt < 0 && foes(s, (u) => u.spec.cls === 'aa').length === 0) aaDownAt = s.time;
    if (aaDownAt >= 0 && s.time - lastRecon > 110 && callReconMission(s, ME, town.x, town.z)) lastRecon = s.time;
    if (taken && aaDownAt >= 0) {
      const own = mine(s);
      const at = [...marks]
        .map(([id, p]) => ({ e: s.units.get(id)!, p }))
        .filter(({ e, p }) => e?.alive && s.time - p.at < (e.isInfantry ? 200 : 20) && !own.some((f) => Math.hypot(f.x - p.x, f.z - p.z) < 160))
        .sort((p, q) => worth(q.e) - worth(p.e))[0];
      if (at) callMissionJet(s, ME, 'su25', at.p.x, at.p.z);
    }
    if (t % 5 !== 0) return;

    const tanks = mine(s, (u) => u.spec.cls === 'tank');
    const ifvs = mine(s, (u) => u.spec.cls === 'ifv');
    const rifles = mine(s, isRifle);
    const carriers = mine(s, (u) => u.passengers.length > 0);
    const fit = [...tanks, ...ifvs].filter((u) => isFighter(u) && !u.gunDamaged && !u.immobilized);
    const outpost = foes(s, onHill);
    const sappers = mine(s, (u) => Boolean(u.spec.engineer));
    const post = (places: { x: number; z: number }[], who = fit) =>
      who.forEach((u, i) => {
        const p = places[i % places.length]!;
        if (Math.hypot(u.x - p.x, u.z - p.z) > 25 && u.orders.length === 0) orderMove(s, [u], p.x, p.z, { aggressive: true });
      });
    if (stage === 'wood') {
      // through the wood to its far edge, then everyone out
      const all = [...fit, ...rifles, ...sappers, ...mine(s, (u) => u.spec.cls === 'truck')];
      const way = [RALLY, VIA, WOOD];
      way.forEach((p, i) => {
        const now = all.filter((u) => (leg.get(u.id) ?? 0) === i);
        if (i < 2) for (const u of now) if (Math.hypot(u.x - p.x, u.z - p.z) < 110) leg.set(u.id, i + 1);
        march(s, now, p.x, p.z);
      });
      const there = [...fit, ...carriers].filter((u) => Math.hypot(u.x - WOOD.x, u.z - WOOD.z) < 130);
      if (there.length >= [...fit, ...carriers].length * 0.8 || s.time - since > 420) {
        for (const v of carriers) unloadNow(s, v);
        go('hill');
      }
    } else if (stage === 'hill') {
      // guns at the edge of the wood keep the trench down while the squads walk up to it
      // the infantry fighting vehicles first: the tanks are worth more
      post(EDGE, s.time - since < 90 ? ifvs : fit);
      if (s.time - since > 100) march(s, rifles, HILL.x, HILL.z);
      if ((outpost.length === 0 && s.time - since > 60) || s.time - since > 500) go('watch');
    } else if (stage === 'watch') {
      // the squads on the crest find the targets, the artillery does the work
      // with the air defence gone the drones do that, and the squads go back into the trench
      if (aaDownAt < 0) march(s, rifles, HILL.x - 40, HILL.z);
      else for (const u of rifles) if (Math.hypot(u.x - HILL.x, u.z - HILL.z) > 22 && u.orders.length === 0) orderMove(s, [u], HILL.x + 8, HILL.z);
      if ((aaDownAt >= 0 && s.time - Math.max(since, aaDownAt) > 270) || s.time - since > 600) go('crest');
    } else if (stage === 'crest') {
      post(CREST);
      const known = foes(s, (e) => marks.has(e.id)).length;
      if (s.time - since > 420 || (s.time - since > 150 && known === 0)) go('assault');
    } else {
      const left = foes(s);
      // house by house: first the squad last seen nearest to the hill
      const held = [...marks].filter(([id, p]) => s.units.get(id)?.isInfantry && Math.hypot(p.x - town.x, p.z - town.z) < 450).map(([, p]) => p);
      held.sort((a, q) => Math.hypot(a.x - HILL.x, a.z - HILL.z) - Math.hypot(q.x - HILL.x, q.z - HILL.z));
      const goal = s.time - since > 300 && left.length > 0 && left.length <= 3 ? left[0]! : (held[0] ?? town);
      if (t % 30 === 0) {
        orderMove(s, rifles, goal.x, goal.z, { aggressive: true });
        // fighting vehicles follow to the slope below, the tanks wait on the crest for the counter-attack;
        // all go in when no squad is left in the houses, or none of ours to clear them
        if (held.length > 0 && rifles.some((u) => Math.hypot(u.x - town.x, u.z - town.z) < 600)) {
          if (s.time - since > 60) post(NORTH, fit.filter((u) => u.spec.cls === 'ifv'));
        } else orderMove(s, fit, goal.x, goal.z, { aggressive: true });
      }
    }
    if (taken) {
      march(s, sappers, REPAIR.x, REPAIR.z, {});
      // late arrivals
      march(s, mine(s, (u) => isFighter(u) && u.x > -2300), VIA.x - 60, VIA.z);
      if (sappers.length > 0) march(s, [...tanks, ...ifvs].filter((u) => u.gunDamaged), REPAIR.x, REPAIR.z, {});
    }
  });
}
