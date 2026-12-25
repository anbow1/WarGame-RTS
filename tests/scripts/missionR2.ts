// Scripted player for the Russian mission 2: the howitzers behind Zalesie.
import { callMissionAirSupport } from '../../src/rts/campaign/mission';
import type { MissionDef, WestFaction } from '../../src/rts/campaign/types';
import { callReconMission } from '../../src/rts/sim/drones';
import { orderMove, unloadNow } from '../../src/rts/sim/orders';
import type { Unit } from '../../src/rts/sim/unit';
import { buy, type EastResult, foes, isRifle, type Marks, ME, march, mine, playFpv, playMortars, runBattle, seen, site, startBattle } from './east';
import type { Mode, RunMissionOptions } from './types';

/** The wood closer to the guns than they can fire. */
const WOOD = { x: 1560, z: 760 };
const HALT = { x: 1250, z: 100 };
/** Behind the rise and the woods east of Zalesie, where its anti-tank squads cannot see. */
const FLANK = [{ x: 1960, z: 860 }, { x: 2000, z: 1330 }, { x: 1880, z: 1950 }];
/** Between the two firing areas, north of the wood, out of sight of the village. */
const NORTH = { x: 1080, z: 2560, at: 0 };
/** Likely firing positions, searched in turn when nothing is known. */
const SWEEP = [{ x: 1560, z: 2380 }, { x: 1500, z: 2560 }, { x: 1440, z: 2900 }, { x: 1720, z: 2800 }, { x: 900, z: 2430 }, { x: 640, z: 2450 }, { x: 460, z: 2650 }, { x: 420, z: 2860 }, { x: 620, z: 2850 }];

export function runMission(def: MissionDef, west: WestFaction, seed: number, mode: Mode = 'sensible', opts?: RunMissionOptions): EastResult {
  const b = startBattle(def, west, seed, opts);
  const town = site('Zalesie');
  const { sim } = b;
  const front = (u: Unit) => u.spec.cls === 'tank' || u.spec.cls === 'ifv' || u.spec.cls === 'truck';
  /** last known places of the guns and of the air defence, from sight, drones and the radar */
  const guns: Marks = new Map();
  const aa: Marks = new Map();
  const note = () => {
    for (const e of seen(sim)) {
      if (e.missionGroup === 'battery') guns.set(e.id, { x: e.x, z: e.z, at: sim.time });
      if (e.missionGroup === 'aa') aa.set(e.id, { x: e.x, z: e.z, at: sim.time });
    }
    for (const m of [guns, aa]) for (const id of [...m.keys()]) if (!sim.units.get(id)?.alive) m.delete(id);
  };
  const freshest = (m: Marks) => [...m.values()].sort((p, q) => q.at - p.at)[0];

  if (mode === 'careless') {
    // up the open road, a long halt halfway, and the helicopter straight into the air defence
    return runBattle(b, def, west, seed, mode, (s) => {
      note();
      const g = freshest(guns);
      if (g) callMissionAirSupport(s, ME, g.x, g.z);
      if (Math.round(s.time) % 40 !== 1) return;
      const goal = s.time < 420 ? HALT : g ?? town;
      orderMove(s, mine(s, (u) => front(u) || u.spec.cls === 'mortar' || u.spec.cls === 'supply'), goal.x, goal.z, { aggressive: true, fast: true });
    });
  }

  let stage: 'patrol' | 'run' | 'flank' | 'hunt' = 'patrol';
  let since = 0;
  let lastRecon = -200;
  let sweep = 0;
  let leg = 0;
  let north = false;
  const marks: Marks = new Map();
  const bought = new Map<string, number>();
  const go = (s: typeof stage) => {
    stage = s;
    since = sim.time;
  };
  return runBattle(b, def, west, seed, mode, (s) => {
    const t = Math.round(s.time);
    note();
    playMortars(s, marks, (e) => e.missionGroup === 'aa' || (e.spec.cls === 'ifv' && e.z < 1200));
    playFpv(s, marks);
    buy(s, bought, 'r-truck', 1);
    if (s.time - lastRecon > 105 && s.sides[ME].reconMissions > 0 && t > 5) {
      const at = stage === 'patrol' || stage === 'run' ? { x: 1300, z: 600 } : freshest(guns) ?? { x: 1500, z: 2500 };
      if (callReconMission(s, ME, at.x, at.z)) lastRecon = s.time;
    }
    const g = freshest(guns);
    if (g && s.time - g.at < 25 && foes(s, (e) => e.missionGroup === 'aa').length === 0) callMissionAirSupport(s, ME, g.x, g.z);
    if (t % 5 !== 0) return;
    const tanks = mine(s, (u) => u.spec.cls === 'tank' && !u.immobilized);
    const ifvs = mine(s, (u) => u.spec.cls === 'ifv' && !u.immobilized);
    const trucks = mine(s, (u) => u.spec.cls === 'truck');
    const near = (us: Unit[], p: { x: number; z: number }, r: number) => us.filter((u) => Math.hypot(u.x - p.x, u.z - p.z) < r).length;
    if (stage === 'patrol') {
      // out of the watched stretch until the patrol has come into range
      if (s.time <= 210) {
        march(s, tanks, 1390, -1010);
        march(s, [...ifvs, ...trucks], 1450, -1180);
      }
      const patrol = foes(s, (e) => e.spec.cls !== 'aa' && e.spec.cls !== 'artillery' && !e.isInfantry && e.z < 1200);
      // what is left of it does not come any closer: go and get it, all together
      const known = patrol.map((e) => marks.get(e.id)).find((m) => m) ?? { x: 1100, z: 250 };
      if (s.time > 210 && patrol.length > 0) march(s, [...tanks, ...ifvs], known.x, known.z);
      if (patrol.length === 0 || s.time > 480) go('run');
    } else if (stage === 'run') {
      march(s, tanks, WOOD.x, WOOD.z, { fast: true, aggressive: true });
      if (s.time - since > 25) march(s, [...ifvs, ...trucks], WOOD.x + 60, WOOD.z - 90, { fast: true, aggressive: true });
      if (s.time - since > 60) march(s, mine(s, (u) => u.spec.cls === 'aa'), WOOD.x + 120, WOOD.z - 160, { fast: true });
      const all = [...tanks, ...ifvs];
      if (s.time - since > 300 || near(all, WOOD, 260) >= all.length) go('flank');
    } else if (stage === 'flank') {
      // round Zalesie through the woods east of it
      const all = [...tanks, ...ifvs, ...trucks];
      const p = FLANK[leg]!;
      march(s, all, p.x, p.z);
      if (s.time - since > 150 || near(all, p, 200) >= all.length) {
        since = s.time;
        if (++leg >= FLANK.length) go('hunt');
      }
    } else if (t % 20 === 0) {
      const force = [...tanks, ...ifvs].filter((u) => !u.gunDamaged);
      const lead = force[0];
      if (!lead) return;
      const dist = (p: { x: number; z: number }) => Math.hypot(p.x - lead.x, p.z - lead.z);
      const known = [...guns.values(), ...aa.values()].filter((p) => s.time - p.at < 90).sort((p, q) => dist(p) - dist(q))[0];
      // the gun that has been destroyed need not be looked for any more
      const alive = b.state.batteries.filter((gun) => s.units.get(gun.unitId)?.alive).map((gun) => gun.positions[0]!);
      const list = SWEEP.filter((p) => alive.some((q) => p.x < 1100 === q.x < 1100));
      if (!known && list.length > 0 && dist(list[sweep % list.length]!) < 160) sweep++;
      let goal = known ?? list[sweep % list.length] ?? NORTH;
      if (dist(NORTH) < 180) north = true;
      if (!north && lead.x > 1150 && goal.x < 1100) goal = NORTH;
      orderMove(s, force, goal.x, goal.z, { aggressive: true, fast: true });
      for (const v of ifvs) if (v.passengers.length > 0 && known && Math.hypot(v.x - known.x, v.z - known.z) < 450) unloadNow(s, v);
      orderMove(s, mine(s, isRifle), goal.x, goal.z, { aggressive: true });
    }
  });
}
