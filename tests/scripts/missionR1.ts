// Scripted player for the Russian mission 1: the strongpoint of Olszyny.
import type { MissionDef, WestFaction } from '../../src/rts/campaign/types';
import { callReconMission } from '../../src/rts/sim/drones';
import { orderMove, unloadNow } from '../../src/rts/sim/orders';
import type { Unit } from '../../src/rts/sim/unit';
import { buy, type EastResult, foes, isFighter, isRifle, type Marks, ME, march, mine, playFpv, playMortars, runBattle, seen, site, startBattle } from './east';
import type { Mode, RunMissionOptions } from './types';

/** Behind the last rise before the wood, out of reach of the anti-tank squad. */
const RALLY = { x: 2420, z: -430 };
/** The anti-tank squad's wood, and the mined stretch of road below it. */
const WOOD = { x: 1700, z: -1160 };
const LIFT = { x: 1795, z: -1050 };
const REPAIR = { x: 1700, z: -1140 };

export function runMission(def: MissionDef, west: WestFaction, seed: number, mode: Mode = 'sensible', opts?: RunMissionOptions): EastResult {
  const b = startBattle(def, west, seed, opts);
  const town = site('Olszyny');
  const { sim } = b;
  const rear = (u: Unit) => u.spec.cls === 'aa' || u.spec.cls === 'supply' || u.spec.cls === 'mortar' || u.spec.cls === 'truck';

  if (mode === 'careless') {
    // everything down the main road at once, squads in their vehicles, no reconnaissance and no mortars
    return runBattle(b, def, west, seed, mode, (s) => {
      if (Math.round(s.time) % 40 !== 1) return;
      orderMove(s, mine(s, (u) => !rear(u) || u.spec.cls === 'truck'), town.x, town.z, { aggressive: true, fast: true });
    });
  }

  let stage: 'soften' | 'wood' | 'lift' | 'assault' = 'soften';
  let since = 0;
  let lastRecon = -200;
  const marks: Marks = new Map();
  const bought = new Map<string, number>();
  const inWood = (e: Unit) => Math.hypot(e.x - WOOD.x, e.z - WOOD.z) < 260;
  const go = (s: typeof stage) => {
    stage = s;
    since = sim.time;
  };
  return runBattle(b, def, west, seed, mode, (s) => {
    const t = Math.round(s.time);
    // first the squad in the wood, then the fighting vehicle that covers the way out of it
    playMortars(s, marks, (e) => inWood(e) || (stage !== 'soften' && stage !== 'wood' && e.spec.cls === 'ifv'));
    playFpv(s, marks);
    buy(s, bought, 'r-ifv', 2);
    if (s.time - lastRecon > 110 && s.sides[ME].reconMissions > 0 && (t > 5)) {
      const at = stage === 'soften' && s.sides[ME].reconMissions % 2 === 0 ? WOOD : town;
      if (callReconMission(s, ME, at.x, at.z)) lastRecon = s.time;
    }
    if (t % 5 !== 0) return;
    const tanks = mine(s, (u) => u.spec.cls === 'tank');
    const ifvs = mine(s, (u) => u.spec.cls === 'ifv');
    const rifles = mine(s, isRifle);
    const sappers = mine(s, (u) => Boolean(u.spec.engineer));
    const nearWood = foes(s, inWood);
    if (stage === 'soften') {
      march(s, [...tanks, ...ifvs, ...mine(s, (u) => u.spec.cls === 'truck')], RALLY.x, RALLY.z);
      // the Pancyr stays between the column and the mortars, against drones
      march(s, mine(s, (u) => u.spec.cls === 'aa'), 2590, -250);
      if (s.time > 300 || (s.time > 120 && nearWood.length === 0)) go('wood');
    } else if (stage === 'wood') {
      // the squads ride up to the wood and clear it on foot, the vehicles shoot them in from the bend of the road
      const carriers = mine(s, (u) => u.passengers.length > 0);
      march(s, carriers, 2060, -830);
      for (const v of carriers) if (Math.hypot(v.x - 2060, v.z + 830) < 110) unloadNow(s, v);
      const dug = nearWood.map((e) => marks.get(e.id)).find((m) => m) ?? WOOD;
      if (rifles.length > 0) march(s, rifles, dug.x, dug.z);
      else if (carriers.length === 0) march(s, tanks, dug.x, dug.z);
      march(s, sappers, LIFT.x + 130, LIFT.z + 130);
      march(s, rifles.length > 0 || carriers.length > 0 ? [...tanks, ...ifvs] : ifvs, 2060, -830);
      if (s.time - since > 700 || (nearWood.length === 0 && (rifles.length === 0 || rifles.some((u) => Math.hypot(u.x - WOOD.x, u.z - WOOD.z) < 200)))) go('lift');
    } else if (stage === 'lift') {
      march(s, sappers, LIFT.x, LIFT.z, {});
      const field = s.mineFields.find((f) => Math.hypot(f.x - LIFT.x, f.z - LIFT.z) < 200);
      if (!field || field.mines === 0 || sappers.length === 0 || s.time - since > 200) go('assault');
    } else {
      const known = seen(s).sort((a, q) => Math.hypot(a.x - town.x, a.z - town.z) - Math.hypot(q.x - town.x, q.z - town.z));
      const left = foes(s);
      const goal = s.time - since > 240 && left.length > 0 && left.length <= 3 ? left[0]! : (known.find((e) => Math.hypot(e.x - town.x, e.z - town.z) < 320) ?? town);
      if (t % 30 === 0) {
        orderMove(s, rifles, goal.x, goal.z, { aggressive: true });
        orderMove(s, [...tanks, ...ifvs].filter((u) => isFighter(u) && !u.gunDamaged), goal.x, goal.z, { aggressive: true });
      }
      // the engineers set up a repair point behind the wood; vehicles with a broken gun come back to it
      march(s, sappers, REPAIR.x, REPAIR.z, {});
      if (sappers.length > 0) march(s, [...tanks, ...ifvs].filter((u) => u.gunDamaged), REPAIR.x, REPAIR.z, {});
    }
  });
}
