// The opposing commander attacking prepared positions (siege.ts). Everything that fights is one
// force: it gathers short of the next objective, the guns fire, then armour and infantry go in
// together, and what comes up later joins in. A beaten attack falls back, forms up and tries again,
// after two failures somewhere else. A few units stay to hold what was taken.

import { isIndirectWeapon, type Side, SUPPLY } from '../config';
import { type BaseGuard, GUARD, type Threat } from './aiGuard';
import { combatPower } from './aiTactics';
import { cannotMove, usesFuel } from './fuel';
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
/** At most so many vehicles go back to save the camp. */
const RECALL_MAX = 6;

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
  /** units called back to the base, and until when */
  recalled?: number[];
  recallUntil?: number;
  /** nearest the force has got to the objective (m), and when */
  best: number;
  bestAt: number;
  charge: boolean;
}

/** Supply trucks keep this far from enemies in sight (m). */
const TRUCK_KEEP_M = 900;

const FIGHTS = new Set(['tank', 'ifv', 'aa', 'infantry']);

export class SiegeAssault {
  st: AssaultState | null = null;
  /** vehicles away on a raid (aiRaid.ts), not under this command until they are back */
  raiders: ReadonlySet<number> = new Set();
  private keeps: (u: Unit) => boolean = () => false;

  constructor(private readonly side: Side) {}

  /** Objective of the attack once it goes in, or -1. */
  get target(): number {
    return this.st ? this.st.target : -1;
  }

  update(sim: Sim, guard: BaseGuard): void {
    const siege = sim.siege!;
    if (sim.time < siege.startsAt) return;
    for (const g of [...sim.groups.values()]) if (g.side === this.side && !g.members.some((id) => this.raiders.has(id))) disband(sim, g);
    this.keeps = (u) => guard.keeps(u);
    const st = this.st ?? this.begin(sim, null);
    const threat = guard.watch(sim);
    if (!st) return;
    this.protect(sim, st, threat);
    const o = sim.objectives[st.target]!;
    if (o.owner === this.side) {
      this.leaveGuard(sim, st, o);
      this.begin(sim, st);
      return;
    }
    const force = this.own(sim).filter((u) => !st.holding.includes(u.id) && !st.recalled?.includes(u.id));
    const age = sim.time - st.since;
    if (st.phase === 'form') this.form(sim, st, o, force, age);
    else if (st.phase === 'barrage') {
      this.bringUp(sim, st, force);
      if (age >= BARRAGE_S) this.strike(sim, st, o, force);
    } else this.press(sim, st, o, force, age);
  }

  /** Who could leave the force for a raid: nobody while the camp is in danger or a strike has gone in. */
  free(sim: Sim): Unit[] {
    const st = this.st;
    if (!st || st.recalled?.length) return [];
    return this.own(sim).filter((u) => !st.holding.includes(u.id) && (st.phase !== 'strike' || !st.force.includes(u.id)));
  }

  /**
   * Supply trucks go where the most is missing among vehicles standing together. The force has no
   * groups to look after, and with only its first tank of fuel it would never see the third objective.
   */
  feed(sim: Sim): void {
    const own = sim.unitList.filter((u) => u.alive && u.onMap && u.side === this.side && !u.isAir && !u.haul);
    const trucks = own.filter((u) => u.spec.supply !== undefined);
    const wanting = own
      .filter((u) => u.spec.supply === undefined && !u.moving)
      .map((u) => ({ x: u.x, z: u.z, need: needOf(u) }))
      .filter((n) => n.need > 0.25 && !sim.unitList.some((e) => e.onMap && e.side !== this.side && !e.isAir && e.visibleTo[this.side] && Math.hypot(e.x - n.x, e.z - n.z) < TRUCK_KEEP_M));
    const served: { x: number; z: number }[] = [];
    const home = sim.map.entries.find((e) => e.side === this.side)!;
    for (const t of trucks) {
      if (t.supplyLeft < t.spec.supply! * 0.15 || (t.supplyLeft < t.spec.supply! * 0.9 && Math.hypot(home.x - t.x, home.z - t.z) < SUPPLY.refillRange)) {
        if (Math.hypot(home.x - t.x, home.z - t.z) > 400 && t.orders.length === 0 && !t.path) orderMove(sim, [t], home.x, home.z);
        continue;
      }
      const near = (n: { x: number; z: number }, p: { x: number; z: number }, r: number) => Math.hypot(n.x - p.x, n.z - p.z) < r;
      const sum = (p: { x: number; z: number }) => wanting.reduce((a, n) => a + (near(n, p, SUPPLY.radius * 0.8) ? n.need : 0), 0);
      if (t.orders.length > 0 || t.path) {
        served.push(t.path ? { x: t.path.at(-1)![0], z: t.path.at(-1)![1] } : t);
        continue;
      }
      // stays while there is work round it
      if (sum(t) > 0.6) {
        served.push(t);
        continue;
      }
      let best: { x: number; z: number } | null = null;
      let bestScore = 0.4;
      for (const n of wanting) {
        if (served.some((p) => near(n, p, SUPPLY.radius * 1.5))) continue;
        const score = sum(n) / (1 + Math.hypot(n.x - t.x, n.z - t.z) / 2500);
        if (score > bestScore) {
          bestScore = score;
          best = n;
        }
      }
      if (!best) {
        // nothing to do: up with the force, so that it is at hand
        const st = this.st;
        if (st && !near(st, t, 350) && !sim.unitList.some((e) => e.onMap && e.side !== this.side && !e.isAir && e.visibleTo[this.side] && near(e, st, TRUCK_KEEP_M))) orderMove(sim, [t], st.x, st.z);
        continue;
      }
      served.push(best);
      if (!near(best, t, 40)) orderMove(sim, [t], best.x + (this.side === 0 ? -22 : 22), best.z);
    }
  }

  /** Sends the nearest vehicles back when enemies close in on the camp, as many as it takes. */
  private protect(sim: Sim, st: AssaultState, t: Threat | null): void {
    const back = (st.recalled ?? []).filter((id) => sim.units.get(id)?.alive);
    if (!t) {
      // they drive to the gathering point again on their own (bringUp)
      st.recalled = sim.time > (st.recallUntil ?? 0) ? [] : back;
      return;
    }
    st.recallUntil = sim.time + GUARD.stayS;
    const far = (u: Unit) => Math.hypot(u.x - t.x, u.z - t.z);
    let power = back.reduce((a, id) => a + combatPower(sim.units.get(id)!), 0);
    for (const u of this.own(sim).filter((v) => !v.isInfantry && v.spec.cls !== 'aa' && v.passengers.length === 0 && !st.holding.includes(v.id) && !back.includes(v.id) && far(v) < GUARD.reachM).sort((a, b) => far(a) - far(b))) {
      if (power >= t.power * GUARD.odds || back.length >= RECALL_MAX) break;
      back.push(u.id);
      power += combatPower(u);
      orderMove(sim, [u], t.x, t.z, { aggressive: true });
    }
    st.force = st.force.filter((id) => !back.includes(id));
    st.recalled = back;
    for (const id of back) {
      const u = sim.units.get(id)!;
      if (u.orders.length === 0 && !u.path && far(u) > 300) orderMove(sim, [u], t.x, t.z, { aggressive: true });
    }
  }

  /** Vehicles, squads on foot and loaded trucks that take part. */
  private own(sim: Sim): Unit[] {
    const trucks = sim.unitList.filter((t) => t.onMap && t.side === this.side && t.spec.supply !== undefined && !t.haul && t.supplyLeft > 0 && !t.moving);
    // standing by a truck: stays the few seconds until the tank is full
    const filling = (u: Unit) => usesFuel(u) && !u.moving && u.fuel < 0.9 && trucks.some((t) => Math.hypot(t.x - u.x, t.z - u.z) < SUPPLY.radius);
    return sim.unitList.filter(
      (u) => u.alive && u.onMap && u.side === this.side && !u.isAir && !u.spec.engineer && !cannotMove(u) && !this.keeps(u) && !this.raiders.has(u.id) && !filling(u) &&
        (FIGHTS.has(u.spec.cls) || (u.spec.cls === 'truck' && u.passengers.some((id) => !sim.units.get(id)?.spec.engineer))),
    );
  }

  /** Picks the next objective and sends everyone to the gathering point. */
  private begin(sim: Sim, last: AssaultState | null): AssaultState | null {
    const siege = sim.siege!;
    const entries = sim.map.entries.filter((e) => e.side === this.side);
    const fails = last?.fails ?? sim.objectives.map(() => 0);
    const force = this.own(sim).filter((u) => !last?.holding.includes(u.id) && !last?.recalled?.includes(u.id));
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
      startPower: 0, fails, first: last === null, force: [], holding: last?.holding ?? [], recalled: last?.recalled, recallUntil: last?.recallUntil, best: Infinity, bestAt: sim.time, charge: false,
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

/** What a unit lacks: a full load of ammunition is 1, an empty tank 2. */
function needOf(u: Unit): number {
  let ammo = 0;
  for (const w of u.weapons) if (w.spec.ammo < 9999) ammo = Math.max(ammo, 1 - w.ammo / w.spec.ammo);
  return ammo + (usesFuel(u) ? (1 - u.fuel) * 2 : 0);
}

function orderBack(sim: Sim, units: Unit[], st: AssaultState): void {
  if (units.length > 0) orderMove(sim, units, st.x, st.z, { fast: true });
}
