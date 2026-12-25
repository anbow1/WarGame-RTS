// Scripted player for the Russian mission 3: the bridge of Mostki before it is blown up.
import type { MissionDef, WestFaction } from '../../src/rts/campaign/types';
import { demolitionLeft } from '../../src/rts/campaign/demolition';
import { callReconMission } from '../../src/rts/sim/drones';
import { orderMove, unloadNow } from '../../src/rts/sim/orders';
import type { Sim } from '../../src/rts/sim/sim';
import type { Unit } from '../../src/rts/sim/unit';
import { buy, type EastResult, foes, isRifle, type Marks, ME, map, march, mine, playFpv, playMortars, runBattle, startBattle, updateMarks } from './east';
import type { Mode, RunMissionOptions } from './types';

/** Jump-off lines out of sight of the town: under the wood in the north, behind the rise in the south. */
const NORTH = [{ x: 860, z: 900 }, { x: 460, z: 800 }, { x: 220, z: 645 }];
const SOUTH = [{ x: 1250, z: -790 }, { x: 850, z: -790 }, { x: 480, z: -765 }];
const CHARGES = { x: -148, z: -10 };
const BRIDGE = { x: -200, z: -10 };
/** A place for a vehicle to shoot at men in the houses from a distance: the closest one with a clear view. */
function firePoint(s: Sim, u: Unit, e: { x: number; z: number }, house = -1): { x: number; z: number } {
  let best: { x: number; z: number; d: number } | null = null;
  for (const r of [150, 200, 260]) {
    for (let a = 0; a < 24; a++) {
      const x = e.x + Math.cos((a * Math.PI) / 12) * r;
      const z = e.z + Math.sin((a * Math.PI) / 12) * r;
      // stay on our bank
      if (x < -130 || map.buildingHeightAt(x, z) > 0) continue;
      const d = Math.hypot(u.x - x, u.z - z);
      if (best && d >= best.d) continue;
      if (s.clearLine(x, map.heightAt(x, z) + u.eyeHeight, z, e.x, map.heightAt(e.x, e.z) + (house >= 0 ? 4 : 1.5), e.z, -1, house)) best = { x, z, d };
    }
  }
  return best ?? { x: u.x + (e.x - u.x) * 0.3, z: u.z + (e.z - u.z) * 0.3 };
}
const near = (p: { x: number; z: number }, q: { x: number; z: number }) => Math.hypot(p.x - q.x, p.z - q.z);

export function runMission(def: MissionDef, west: WestFaction, seed: number, mode: Mode = 'sensible', opts?: RunMissionOptions): EastResult {
  const b = startBattle(def, west, seed, opts);
  const { sim, state } = b;
  const north = new Set(sim.unitList.filter((u) => u.side === ME && u.missionGroup === 'north').map((u) => u.id));
  const front = (u: Unit) => ['tank', 'ifv', 'truck'].includes(u.spec.cls);
  const marks: Marks = new Map();

  if (mode === 'careless') {
    // mortars wake the town up at once, then everything comes down the main road in one long column
    return runBattle(b, def, west, seed, mode, (s) => {
      if (Math.round(s.time) % 40 !== 1) return;
      playMortars(s, marks);
      const x = state.phase === 1 ? CHARGES.x + 60 : -400;
      orderMove(s, mine(s, (u) => front(u)), x, 0, { aggressive: true });
    });
  }

  let stage: 'approach' | 'assault' | 'gather' | 'cross' = 'approach';
  let since = 0;
  let lastRecon = -200;
  const bought = new Map<string, number>();
  /** how far each vehicle has got along its way to the jump-off line */
  const legs = new Map<number, number>();
  const go = (s: typeof stage) => {
    stage = s;
    since = sim.time;
  };
  return runBattle(b, def, west, seed, mode, (s) => {
    const t = Math.round(s.time);
    if (stage === 'approach') updateMarks(s, marks);
    else {
      // never on the bridge or next to it
      const safe: Marks = new Map([...marks].filter(([, p]) => near(p, BRIDGE) > 95));
      playMortars(s, safe, undefined, false);
      for (const [id, p] of safe) if (near(p, BRIDGE) > 95) marks.set(id, p);
      updateMarks(s, marks);
      playFpv(s, marks);
    }
    buy(s, bought, 'r-ifv', 1);
    if (s.time - lastRecon > 100 && s.sides[ME].reconMissions > 0 && t > 60) {
      const at = state.phase === 1 ? { x: 40, z: 60 } : { x: -400, z: 0 };
      if (callReconMission(s, ME, at.x, at.z)) lastRecon = s.time;
    }
    if (state.phase === 2 && (stage === 'assault' || stage === 'approach')) go('gather');
    if (t % 5 !== 0) return;
    const fit = mine(s, (u) => front(u) && !u.immobilized);
    const rifles = mine(s, isRifle);
    if (stage === 'approach') {
      for (const u of fit) {
        const way = north.has(u.id) ? NORTH : SOUTH;
        const leg = legs.get(u.id) ?? 0;
        if (leg < way.length - 1 && near(u, way[leg]!) < 130) legs.set(u.id, leg + 1);
        const p = way[legs.get(u.id) ?? 0]!;
        march(s, [u], p.x, p.z);
      }
      const ready = fit.filter((u) => s.time < 300 || (legs.get(u.id) ?? 0) > 0).every((u) => near(u, (north.has(u.id) ? NORTH : SOUTH)[2]!) < 160);
      if ((ready && t > 60) || s.time > 480) go('assault');
      return;
    }
    if (stage === 'assault') {
      const dt = s.time - since;
      for (const v of fit) {
        const up = v.z > 0;
        // the south waits until the north has drawn the fire
        if (!up && dt < 75) continue;
        const edge = up ? { x: 150, z: 390 } : { x: 170, z: -330 };
        if (v.passengers.length > 0) {
          if (near(v, edge) < 90 || (s.time - v.hitAt < 2 && v.hp < 60)) unloadNow(s, v);
          else march(s, [v], edge.x, edge.z, { fast: true });
        } else if (v.spec.cls !== 'truck' && t % 20 === 0) {
          const targets = [...marks].filter(([, p]) => p.x > -200).sort(([, p], [, q]) => near(p, v) - near(q, v));
          // the engineers first: under fire they stop working
          const e = targets.find(([, p]) => near(p, CHARGES) < 60 && dt > 160) ?? targets[0];
          const p = dt < 100 || !e ? edge : firePoint(s, v, e[1], s.units.get(e[0])?.garrison);
          orderMove(s, [v], p.x, p.z, { aggressive: true });
        }
      }
      if (t % 15 === 0) {
        // the clock is on the screen: with little time left everybody goes for the bridge
        const urgent = state.demolition?.startedAt != null && demolitionLeft(state.demolition) < 300;
        const sappers = foes(s, (e) => Boolean(e.spec.engineer) && near(e, CHARGES) < 80);
        rifles.forEach((sq, i) => {
          const known = [...marks.values()].filter((p) => p.x > -200).sort((p, q) => near(p, sq) - near(q, sq))[0];
          const goal = sappers.length > 0 && (urgent || i % 2 === 0) ? CHARGES : known ?? (sappers.length > 0 ? CHARGES : { x: 20 + ((i * 60) % 120), z: 60 - ((i * 90) % 180) });
          orderMove(s, [sq], goal.x, goal.z, { aggressive: true, fast: true });
        });
      }
      return;
    }
    const heavy = fit.filter((u) => u.spec.cls === 'tank');
    const known = [...marks.values()].filter((p) => p.x < -120);
    const nearest = (u: Unit) => [...known].sort((p, q) => near(p, u) - near(q, u))[0] ?? { x: -420 - ((u.id * 37) % 90), z: -60 + ((u.id * 53) % 150) };
    if (stage === 'gather') {
      // around the open ground in the south, never along the road the west bank looks at
      for (const u of fit) {
        const leg = legs.get(u.id) ?? 0;
        const inside = u.x < 260 && Math.abs(u.z) < 330;
        const via = inside ? 2 : u.x < 760 || leg >= 10 ? 1 : 0;
        const p = [{ x: 760, z: -260 }, { x: 230, z: -240 }, { x: 60, z: 0 }][via]!;
        march(s, [u], p.x, p.z);
      }
      if (t % 20 === 0) for (const sq of rifles) orderMove(s, [sq], -60, 20 - ((sq.id * 31) % 70), { aggressive: true, fast: true });
      const fresh = fit.filter((u) => u.key === 't90m');
      if (s.time - since > 480 || (fresh.length > 0 && fresh.every((u) => u.x < 200))) go('cross');
      return;
    }
    if (t % 20 === 0) {
      // tanks first over the bridge, the rest behind them, infantry into the houses
      for (const u of heavy) orderMove(s, [u], nearest(u).x, nearest(u).z, { aggressive: true });
      if (s.time - since > 40) for (const u of [...fit.filter((v) => v.spec.cls === 'ifv'), ...rifles]) orderMove(s, [u], nearest(u).x, nearest(u).z, { aggressive: true });
    }
  });
}
