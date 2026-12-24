// The opposing commander attacking prepared positions (siege.ts). Everything that fights is one
// force: it gathers short of the next objective, the guns fire, then armour and infantry go in
// together, and what comes up later joins in. A beaten attack falls back, forms up and tries again,
// after two failures somewhere else. A few units stay to hold what was taken.

import { isIndirectWeapon, type Side } from '../config';
import { combatPower } from './aiTactics';
import { cannotMove } from './fuel';
import { disband } from './groups';
import { orderFireMission, orderMove, orderUnload } from './orders';
import type { Objective, Sim } from './sim';
import { popSmoke } from './support';
import type { Unit } from './unit';

/** Distance (m) short of the objective where the force gathers, and where the squads get out. */
const GATHER_M = 1150;
const DISMOUNT_M = 420;
/** Longest wait for the force to gather (s): the first time, and later on. */
const FORM_FIRST_S = 330;
const FORM_S = 150;
const BARRAGE_S = 26;
/** An attack that gains no ground for this long (s) stops trading shots from afar and drives in. */
const STALL_S = 40;
const STRIKE_LIMIT_S = 420;

export interface AssaultState {
  phase: 'form' | 'barrage' | 'strike';
  since: number;
  target: number;
  /** where the force gathers */
  x: number;
  z: number;
  startPower: number;
  /** failed attacks on each objective */
  fails: number[];
  first: boolean;
  /** units in the attack, and those left behind to hold what was taken */
  force: number[];
  holding: number[];
  /** nearest the force has got to the objective (m), and when */
  best: number;
  bestAt: number;
  charge: boolean;
}

const FIGHTS = new Set(['tank', 'ifv', 'aa', 'infantry']);

export class SiegeAssault {
  st: AssaultState | null = null;

  constructor(private readonly side: Side) {}

  /** Objective of the attack once it goes in, or -1. */
  get target(): number {
    return this.st ? this.st.target : -1;
  }

  update(sim: Sim): void {
    const siege = sim.siege!;
    if (sim.time < siege.startsAt) return;
    for (const g of [...sim.groups.values()]) if (g.side === this.side) disband(sim, g);
    const st = this.st ?? this.begin(sim, null);
    if (!st) return;
    const o = sim.objectives[st.target]!;
    if (o.owner === this.side) {
      this.leaveGuard(sim, st, o);
      this.begin(sim, st);
      return;
    }
    const force = this.own(sim).filter((u) => !st.holding.includes(u.id));
    const age = sim.time - st.since;
    if (st.phase === 'form') this.form(sim, st, o, force, age);
    else if (st.phase === 'barrage') {
      this.bringUp(sim, st, force);
      if (age >= BARRAGE_S) this.strike(sim, st, o, force);
    } else this.press(sim, st, o, force, age);
  }

  /** Vehicles, squads on foot and loaded trucks that take part. */
  private own(sim: Sim): Unit[] {
    return sim.unitList.filter(
      (u) => u.alive && u.onMap && u.side === this.side && !u.isAir && !u.spec.engineer && !cannotMove(u) &&
        (FIGHTS.has(u.spec.cls) || (u.spec.cls === 'truck' && u.passengers.some((id) => !sim.units.get(id)?.spec.engineer))),
    );
  }

  /** Picks the next objective and sends everyone to the gathering point. */
  private begin(sim: Sim, last: AssaultState | null): AssaultState | null {
    const siege = sim.siege!;
    const entries = sim.map.entries.filter((e) => e.side === this.side);
    const fails = last?.fails ?? sim.objectives.map(() => 0);
    const force = this.own(sim).filter((u) => !last?.holding.includes(u.id));
    const from = force.length > 0 ? force : entries;
    const cx = from.reduce((a, p) => a + p.x, 0) / from.length;
    const cz = from.reduce((a, p) => a + p.z, 0) / from.length;
    let target = -1;
    let bestScore = Infinity;
    for (const i of siege.defended) {
      const o = sim.objectives[i]!;
      if (o.owner === this.side) continue;
      const score = Math.hypot(o.site.x - cx, o.site.z - cz) + Math.floor(fails[i]! / 2) * 2500;
      if (score < bestScore) {
        bestScore = score;
        target = i;
      }
    }
    if (target < 0) return null;
    const o = sim.objectives[target]!;
    const d = Math.max(1, Math.hypot(cx - o.site.x, cz - o.site.z));
    // short of the objective, clear of the river, so that nobody has to swim to the others
    let at = { x: cx, z: cz };
    for (let k = GATHER_M; k < d; k += 60) {
      const p = { x: o.site.x + ((cx - o.site.x) / d) * k, z: o.site.z + ((cz - o.site.z) / d) * k };
      if (Math.abs(sim.map.river.distance(p.x, p.z)) < sim.map.river.halfWidth(p.z) + 160) continue;
      at = p;
      break;
    }
    this.st = {
      phase: 'form', since: sim.time, target, x: at.x, z: at.z,
      startPower: 0, fails, first: last === null, force: [], holding: last?.holding ?? [], best: Infinity, bestAt: sim.time, charge: false,
    };
    this.bringUp(sim, this.st, force);
    return this.st;
  }

  /** Whoever stands idle away from the gathering point drives there. */
  private bringUp(sim: Sim, st: AssaultState, force: Unit[]): void {
    const idle = force.filter((u) => u.orders.length === 0 && !u.path && Math.hypot(u.x - st.x, u.z - st.z) > 320);
    // by threes, so a jam does not hold up everybody
    for (let i = 0; i < idle.length; i += 3) {
      orderMove(sim, idle.slice(i, i + 3), st.x + (sim.rng.next() - 0.5) * 280, st.z + (sim.rng.next() - 0.5) * 280, { aggressive: true });
    }
  }

  private form(sim: Sim, st: AssaultState, o: Objective, force: Unit[], age: number): void {
    this.bringUp(sim, st, force);
    const there = force.filter((u) => Math.hypot(u.x - st.x, u.z - st.z) < 480);
    const power = (us: Unit[]) => us.reduce((a, u) => a + combatPower(u), 0);
    const ready = power(there);
    const wait = st.first ? FORM_FIRST_S : FORM_S;
    // no handful of tanks on its own: late means with whoever is there, but not with next to nothing
    if (!(ready >= Math.max(10, power(force) * 0.65) || (age > wait && ready >= 12) || (age > wait * 2 && ready >= 6))) return;
    st.phase = 'barrage';
    st.since = sim.time - (this.shell(sim, o) > 0 ? 0 : BARRAGE_S);
  }

  private strike(sim: Sim, st: AssaultState, o: Objective, force: Unit[]): void {
    st.phase = 'strike';
    st.since = sim.time;
    st.best = Infinity;
    st.bestAt = sim.time;
    st.charge = false;
    st.force = [];
    this.join(sim, st, o, force.filter((u) => Math.hypot(u.x - o.site.x, u.z - o.site.z) < GATHER_M + 700));
    st.startPower = this.powerOf(sim, st);
  }

  private powerOf(sim: Sim, st: AssaultState): number {
    let p = 0;
    for (const id of st.force) {
      const u = sim.units.get(id);
      if (u?.alive && u.onMap && !cannotMove(u)) p += combatPower(u);
    }
    return p;
  }

  /** Sends units in: vehicles on a broad front, loaded ones to where their squads get out. */
  private join(sim: Sim, st: AssaultState, o: Objective, units: Unit[]): void {
    for (const u of units) {
      if (!st.force.includes(u.id)) st.force.push(u.id);
      const d = Math.max(1, Math.hypot(o.site.x - u.x, o.site.z - u.z));
      if (u.passengers.length > 0) {
        const k = Math.max(0, d - DISMOUNT_M) / d;
        orderUnload(sim, [u], { x: u.x + (o.site.x - u.x) * k, z: u.z + (o.site.z - u.z) * k });
        continue;
      }
      const r = u.spec.cls === 'aa' ? 420 : 170;
      const a = Math.atan2(u.x - o.site.x, u.z - o.site.z) + (sim.rng.next() - 0.5) * 1.6;
      const s = (u.spec.cls === 'aa' ? 0.8 : sim.rng.next()) * r;
      orderMove(sim, [u], o.site.x + Math.sin(a) * s, o.site.z + Math.cos(a) * s, { aggressive: !st.charge || u.spec.cls === 'aa' });
    }
  }

  private press(sim: Sim, st: AssaultState, o: Objective, force: Unit[], age: number): void {
    const inIt = new Set(st.force);
    const dist = (u: Unit) => Math.hypot(u.x - o.site.x, u.z - o.site.z);
    for (const u of force) {
      // under fire on the way: everybody out
      if (u.passengers.length > 0 && inIt.has(u.id) && sim.time - u.hitAt < 3 && dist(u) < 1100) orderUnload(sim, [u]);
      const idle = u.orders.length === 0 && !u.path;
      if (!inIt.has(u.id) ? dist(u) < GATHER_M + 500 && idle : idle && u.spec.cls !== 'aa' && dist(u) > (u.passengers.length > 0 ? DISMOUNT_M + 60 : 230)) this.join(sim, st, o, [u]);
    }
    this.bringUp(sim, st, force.filter((u) => !st.force.includes(u.id)));
    const near = st.force.map((id) => sim.units.get(id)).filter((u): u is Unit => Boolean(u?.alive && u.onMap && !cannotMove(u))).map(dist).sort((a, b) => a - b);
    const mid = near[Math.floor(near.length / 2)] ?? Infinity;
    if (mid < st.best - 40) {
      st.best = mid;
      st.bestAt = sim.time;
      st.charge = false;
    } else if (!st.charge && sim.time - st.bestAt > STALL_S && mid > 260) {
      // bogged down in a firefight: smoke, and drive in
      st.charge = true;
      st.bestAt = sim.time;
      const go = force.filter((u) => st.force.includes(u.id) && dist(u) > 260 && u.passengers.length === 0);
      for (const u of go) if (!u.isInfantry && sim.rng.next() < 0.5) popSmoke(sim, u);
      this.join(sim, st, o, go);
    }
    const power = this.powerOf(sim, st);
    st.startPower = Math.max(st.startPower, power);
    const inside = sim.unitList.some((u) => u.alive && u.onMap && u.side === this.side && !u.isAir && dist(u) < 260);
    if (power > st.startPower * 0.3 && (age < STRIKE_LIMIT_S || inside)) return;
    // beaten off: back to where the next lot gathers
    const last = { ...st, fails: st.fails.map((f, i) => (i === st.target ? f + 1 : f)) };
    const back = this.begin(sim, last);
    if (back) orderBack(sim, force.filter((u) => dist(u) < GATHER_M), back);
  }

  /** Mortars and guns in range fire at what is seen in the objective, or into its middle; returns how many. */
  private shell(sim: Sim, o: Objective): number {
    const seen = sim.unitList.filter((t) => t.onMap && t.side !== this.side && t.visibleTo[this.side] && !t.isAir && Math.hypot(t.x - o.site.x, t.z - o.site.z) < 450);
    const at = seen.length > 0 ? seen[sim.rng.int(0, seen.length - 1)]! : o.site;
    if (sim.unitList.some((f) => f.alive && f.onMap && f.side === this.side && !f.isAir && Math.hypot(f.x - at.x, f.z - at.z) < 230)) return 0;
    const guns = sim.unitList.filter((u) => {
      if (!u.alive || !u.onMap || u.side !== this.side || (u.spec.cls !== 'mortar' && u.spec.cls !== 'artillery')) return false;
      const w = u.weapons.find((ws) => isIndirectWeapon(ws.spec.kind));
      if (!w || w.ammo < w.spec.burst) return false;
      const d = Math.hypot(u.x - at.x, u.z - at.z);
      return d < w.spec.range * 0.97 && d > (w.spec.minRange ?? 0) + 50;
    });
    return guns.length > 0 ? orderFireMission(sim, guns, at.x, at.z, false) : 0;
  }

  /** Two squads and a vehicle keep the objective just taken. */
  private leaveGuard(sim: Sim, st: AssaultState, o: Objective): void {
    const near = this.own(sim)
      .filter((u) => !st.holding.includes(u.id) && Math.hypot(u.x - o.site.x, u.z - o.site.z) < 400)
      .sort((a, b) => Math.hypot(a.x - o.site.x, a.z - o.site.z) - Math.hypot(b.x - o.site.x, b.z - o.site.z));
    const stay = [...near.filter((u) => u.isInfantry).slice(0, 2), ...near.filter((u) => !u.isInfantry && u.spec.cls !== 'truck').slice(0, 1)];
    st.holding.push(...stay.map((u) => u.id));
  }
}

function orderBack(sim: Sim, units: Unit[], st: AssaultState): void {
  if (units.length > 0) orderMove(sim, units, st.x, st.z, { fast: true });
}
