// Tactics of the opposing commander in a skirmish: groups that are beaten or badly outnumbered pull
// back behind smoke to a rally point and join up again, and enemy-held objectives are attacked by
// several groups at once, gathered out of contact and led in by artillery. Missions keep their own
// scripted behaviour (see ai.ts).

import { isIndirectWeapon, type Side } from '../config';
import { cannotMove } from './fuel';
import { type BattleGroup, disband, groupMove, groupNavClass, joinGroup, leaveGroup } from './groups';
import { orderEmbark, orderFireMission, orderMove } from './orders';
import type { Objective, Sim } from './sim';
import { wants } from './siege';
import { popSmoke } from './support';
import type { Unit } from './unit';

/** Until then (s) every group simply races for the objectives nobody holds yet. */
export const OPENING_S = 210;
/** Distance (m) short of the objective where the groups of an assault gather. */
const GATHER_DIST_M = 1150;
/** Time (s) allowed for the drive to the gathering point and for the assault, plus so much per km. */
const GATHER_LIMIT_S = 60;
const ASSAULT_LIMIT_S = 150;
const LIMIT_S_PER_KM = 110;
const BARRAGE_S = 24;
/** Drives longer than this (m) are made with the squads inside; the group waits so long (s) for them. */
const BOARDING_MIN_M = 900;
const BOARDING_S = 35;
/** Groups farther than this (m) from the objective do not take part. */
const REACH_M = 4800;
/** Enemies within this distance (m) of a group count against it. */
const THREAT_RANGE_M = 1300;
/** A lost enemy contact is still reckoned with for this long (s). */
const MEMORY_S = 40;

const POWER: Record<string, number> = { tank: 3, ifv: 2, aa: 1, infantry: 1.1, heli: 2.5, mortar: 0.5, artillery: 0.5, truck: 0.2, supply: 0, ew: 0 };

/** Rough fighting value of a unit in its present state. */
export function combatPower(u: Unit): number {
  return (POWER[u.spec.cls] ?? 1) * u.strength();
}

/** Whether a group of power `own` (at its best `peak`) should break off against `enemy`, with `friends` nearby. */
export function shouldWithdraw(own: number, peak: number, friends: number, enemy: number): boolean {
  if (enemy <= 0) return false;
  const left = own / Math.max(1e-6, peak);
  if (left < 0.45) return enemy > 0.5 * own;
  return left < 0.85 && enemy > 2 * (own + friends * 0.6);
}

export interface AssaultPlan {
  objective: number;
  phase: 'gather' | 'barrage' | 'assault';
  since: number;
  /** where the groups gather */
  x: number;
  z: number;
  groups: number[];
  startPower: number;
  /** when to stop waiting for the slower groups */
  gatherBy: number;
}

interface Withdrawal {
  x: number;
  z: number;
  until: number;
  resting: boolean;
}

export interface TacticsState {
  plan: AssaultPlan | null;
  nextPlanAt: number;
  withdrawals: [number, Withdrawal][];
  peaks: [number, number][];
  /** owner of each objective at the last look, and when this side last lost it */
  owners: number[];
  lostAt: number[];
  boarding: [number, number][];
}

interface Contact {
  x: number;
  z: number;
  power: number;
}

export class Tactics {
  plan: AssaultPlan | null = null;
  /** groups out on a raid (aiRaid.ts) or called back to the base (aiGuard.ts): left out of assaults, not joined by strays */
  away: ReadonlySet<number> = new Set();
  private nextPlanAt = OPENING_S;
  private readonly withdrawals = new Map<number, Withdrawal>();
  private readonly peaks = new Map<number, number>();
  private owners: number[] = [];
  private lostAt: number[] = [];
  /** group id -> until when it waits for its squads to get in */
  private readonly boardingUntil = new Map<number, number>();

  constructor(private readonly side: Side) {}

  saveState(): TacticsState {
    return structuredClone({
      plan: this.plan,
      nextPlanAt: this.nextPlanAt,
      withdrawals: [...this.withdrawals],
      peaks: [...this.peaks],
      owners: this.owners,
      lostAt: this.lostAt,
      boarding: [...this.boardingUntil],
    });
  }

  loadState(s: TacticsState): void {
    const c = structuredClone(s);
    this.plan = c.plan;
    this.nextPlanAt = c.nextPlanAt;
    this.withdrawals.clear();
    for (const [k, v] of c.withdrawals) this.withdrawals.set(k, v);
    this.peaks.clear();
    for (const [k, v] of c.peaks) this.peaks.set(k, v);
    this.owners = c.owners;
    this.lostAt = c.lostAt;
    this.boardingUntil.clear();
    for (const [k, v] of c.boarding) this.boardingUntil.set(k, v);
  }

  /** True while the group follows orders given here, not its own objective. */
  commands(groupId: number): boolean {
    return this.withdrawals.has(groupId) || Boolean(this.plan?.groups.includes(groupId));
  }

  /** Whether a group can be sent elsewhere: free, or one of several still gathering for an assault. */
  mayLeave(groupId: number): boolean {
    if (this.withdrawals.has(groupId)) return false;
    if (!this.plan?.groups.includes(groupId)) return true;
    return this.plan.phase === 'gather' && this.plan.groups.length > 1;
  }

  release(groupId: number): void {
    if (this.plan) this.plan.groups = this.plan.groups.filter((id) => id !== groupId);
  }

  isWithdrawing(groupId: number): boolean {
    return this.withdrawals.has(groupId);
  }

  /**
   * Before a long drive the squads on foot get back into their vehicles; those without a seat stay
   * behind on their own. True while the group should wait for them.
   */
  boarding(sim: Sim, g: BattleGroup, dist: number): boolean {
    const until = this.boardingUntil.get(g.id) ?? -Infinity;
    const units = g.units(sim);
    if (sim.time < until) {
      return sim.unitList.some((u) => u.alive && u.onMap && u.orders[0]?.kind === 'embark' && g.members.includes(u.orders[0].targetId ?? -1));
    }
    const foot = units.filter((u) => u.isInfantry);
    if (dist < BOARDING_MIN_M || foot.length === 0 || foot.length === units.length) return false;
    const free = new Map(units.map((u) => [u, u.spec.capacity - u.passengers.length]));
    let waiting = false;
    for (const sq of foot) {
      const carrier = units
        .filter((u) => !u.isInfantry && !cannotMove(u) && free.get(u)! > 0 && Math.hypot(u.x - sq.x, u.z - sq.z) < 150)
        .sort((a, b) => Math.hypot(a.x - sq.x, a.z - sq.z) - Math.hypot(b.x - sq.x, b.z - sq.z))[0];
      if (!carrier) {
        leaveGroup(sim, sq);
        continue;
      }
      free.set(carrier, free.get(carrier)! - 1);
      orderEmbark(sim, [sq], carrier);
      waiting = true;
    }
    if (waiting) this.boardingUntil.set(g.id, sim.time + BOARDING_S);
    return waiting;
  }

  /** Objective the loose infantry and transports should make for, or -1. */
  focus(): number {
    return this.plan && this.plan.phase !== 'gather' ? this.plan.objective : -1;
  }

  /** Whether a group left to itself may go for objective `o`: after the opening, held ones are left to assaults. */
  mayTakeAlone(sim: Sim, o: Objective): boolean {
    return sim.time < OPENING_S || o.owner !== 1 - this.side || !sim.objectives.some((x) => x.owner !== 1 - this.side);
  }

  update(sim: Sim, groups: BattleGroup[]): void {
    const contacts = this.contacts(sim);
    sim.objectives.forEach((o, i) => {
      if (this.owners[i] === this.side && o.owner === 1 - this.side) {
        this.lostAt[i] = sim.time;
        // strike back before the enemy settles in
        this.nextPlanAt = Math.min(this.nextPlanAt, sim.time + 5);
      }
      this.owners[i] = o.owner;
    });
    // a crippled vehicle fights on where it stands and no longer holds its group back
    for (const g of groups) for (const u of g.units(sim)) if (u.immobilized && g.members.length > 1) leaveGroup(sim, u);
    const alive = new Set(groups.map((g) => g.id));
    for (const id of [...this.withdrawals.keys()]) if (!alive.has(id)) this.withdrawals.delete(id);
    for (const id of [...this.peaks.keys()]) if (!alive.has(id)) this.peaks.delete(id);
    for (const g of groups) this.watchGroup(sim, g, groups, contacts);
    this.gatherStrays(sim, groups);
    if (this.plan) this.runPlan(sim, groups, contacts);
    else if (sim.time >= this.nextPlanAt) this.makePlan(sim, groups, contacts);
  }

  /** Enemies seen now or a short while ago. */
  private contacts(sim: Sim): Contact[] {
    const out: Contact[] = [];
    for (const t of sim.unitList) {
      if (!t.alive || !t.onMap || t.side === this.side) continue;
      if (t.visibleTo[this.side]) out.push({ x: t.x, z: t.z, power: combatPower(t) });
      else {
        const g = t.ghost[this.side];
        if (g && sim.time - g.time < MEMORY_S) out.push({ x: g.x, z: g.z, power: combatPower(t) * 0.7 });
      }
    }
    return out;
  }

  private watchGroup(sim: Sim, g: BattleGroup, groups: BattleGroup[], contacts: Contact[]): void {
    const units = g.units(sim);
    const own = sum(units, combatPower);
    const peak = Math.max(this.peaks.get(g.id) ?? 0, own);
    this.peaks.set(g.id, peak);
    const w = this.withdrawals.get(g.id);
    if (w) {
      this.runWithdrawal(sim, g, w, units);
      return;
    }
    if (units.length === 0 || units.every((u) => cannotMove(u))) return;
    const enemy = near(contacts, g.ax, g.az, THREAT_RANGE_M);
    let friends = 0;
    for (const u of sim.unitList) {
      if (u.alive && u.onMap && u.side === this.side && u.groupId !== g.id && Math.hypot(u.x - g.ax, u.z - g.az) < 700) friends += combatPower(u);
    }
    if (!shouldWithdraw(own, peak, friends, enemy)) return;
    const at = this.rallyPoint(sim, g, groups, contacts);
    for (const u of units) popSmoke(sim, u);
    g.formation = 'column';
    groupMove(sim, g, at.x, at.z, { fast: true, aggressive: false });
    this.withdrawals.set(g.id, { x: at.x, z: at.z, until: sim.time + 120, resting: false });
    if (this.plan) this.plan.groups = this.plan.groups.filter((id) => id !== g.id);
  }

  private runWithdrawal(sim: Sim, g: BattleGroup, w: Withdrawal, units: Unit[]): void {
    if (!w.resting && (!g.path || Math.hypot(w.x - g.ax, w.z - g.az) < 180 || sim.time > w.until)) {
      w.resting = true;
      w.until = sim.time + 25;
      g.path = null;
      g.formation = 'line';
    }
    if (!w.resting || sim.time < w.until) return;
    this.withdrawals.delete(g.id);
    // what is left is a new force: judged by its present strength, or split up to join others
    this.peaks.delete(g.id);
    if (units.length < 3) disband(sim, g);
  }

  /** A held objective or, failing that, open ground towards home, away from the enemies in sight. */
  private rallyPoint(sim: Sim, g: BattleGroup, groups: BattleGroup[], contacts: Contact[]): { x: number; z: number } {
    const pad = sim.pads[this.side];
    const len = Math.max(1, Math.hypot(pad.x - g.ax, pad.z - g.az));
    const step = Math.min(len, 1300);
    const spots = [{ x: g.ax + ((pad.x - g.ax) / len) * step, z: g.az + ((pad.z - g.az) / len) * step }];
    for (const o of sim.objectives) if (o.owner === this.side && !o.contested) spots.push({ x: o.site.x, z: o.site.z });
    for (const f of groups) if (f !== g && !this.withdrawals.has(f.id)) spots.push({ x: f.ax, z: f.az });
    let best = spots[0]!;
    let bestScore = -Infinity;
    for (const s of spots) {
      const d = Math.hypot(s.x - g.ax, s.z - g.az);
      if (d < 500 || d > 3200) continue;
      const score = -d / 1000 - near(contacts, s.x, s.z, 1000) * 0.8 + (Math.hypot(s.x - pad.x, s.z - pad.z) < len ? 0.6 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return best;
  }

  /** Lone vehicles left over from beaten groups join the nearest group, or drive to it first. */
  private gatherStrays(sim: Sim, groups: BattleGroup[]): void {
    for (const u of sim.unitList) {
      if (!u.alive || u.side !== this.side || !u.onMap || u.groupId >= 0 || u.isAir || u.isInfantry) continue;
      if (u.spec.cls !== 'tank' && u.spec.cls !== 'ifv' && u.spec.cls !== 'aa') continue;
      if (u.orders.length > 0 || u.path || u.passengers.length > 0 || cannotMove(u)) continue;
      let best: BattleGroup | null = null;
      let bestD = 6000;
      for (const g of groups) {
        const d = Math.hypot(g.ax - u.x, g.az - u.z);
        if (!this.away.has(g.id) && g.members.length < 6 && g.members.length > 0 && d < bestD) {
          bestD = d;
          best = g;
        }
      }
      if (!best) continue;
      if (bestD < 500) joinGroup(sim, best, u);
      else orderMove(sim, [u], best.ax, best.az, { aggressive: true });
    }
  }

  private makePlan(sim: Sim, groups: BattleGroup[], contacts: Contact[]): void {
    this.nextPlanAt = sim.time + 15;
    const ready = groups.filter((g) => !this.away.has(g.id) && !this.withdrawals.has(g.id) && mobile(sim, g).length >= 2);
    if (ready.length === 0) return;
    const held = sim.objectives.filter((o) => o.owner === this.side).length;
    const theirs = sim.objectives.filter((o) => o.owner === 1 - this.side).length;
    // the likeliest objectives first, until one is found that enough groups can drive to
    const targets = sim.objectives
      .map((o, i) => ({ o, i }))
      .filter(({ o, i }) => o.owner === 1 - this.side && wants(sim, this.side, i))
      .map(({ o, i }) => {
        const d = Math.min(...ready.map((g) => Math.hypot(o.site.x - g.ax, o.site.z - g.az)));
        // (a gap in the list comes back from a save as null)
        const fresh = this.lostAt[i] != null && sim.time - this.lostAt[i]! < 180 ? 1.8 : 1;
        return { o, i, score: fresh / (1 + d / 1500) / (1 + near(contacts, o.site.x, o.site.z, 700) * 0.08) };
      })
      .sort((p, q) => q.score - p.score);
    let target = -1;
    let chosen: BattleGroup[] = [];
    let power = 0;
    // the main effort: most of the groups, the rest hold what was won
    const most = Math.max(1, Math.min(3, Math.ceil(ready.length * 0.6)));
    for (const { o, i } of targets) {
      chosen = ready
        .filter((g) => Math.hypot(g.ax - o.site.x, g.az - o.site.z) < REACH_M)
        .sort((p, q) => Math.hypot(p.ax - o.site.x, p.az - o.site.z) - Math.hypot(q.ax - o.site.x, q.az - o.site.z))
        .filter((g) => canReach(sim, g, o.site.x, o.site.z))
        .slice(0, most);
      power = sum(chosen, (g) => sum(mobile(sim, g), combatPower));
      const against = near(contacts, o.site.x, o.site.z, 900);
      // whoever is behind has to take risks
      if (power >= (held < theirs ? 5 : 8) && power >= against * (held < theirs ? 0.8 : 1.2)) {
        target = i;
        break;
      }
    }
    if (target < 0) return;
    const o = sim.objectives[target]!;
    const gx = sum(chosen, (g) => g.ax) / chosen.length;
    const gz = sum(chosen, (g) => g.az) / chosen.length;
    const d = Math.max(1, Math.hypot(gx - o.site.x, gz - o.site.z));
    const k = Math.min(1, GATHER_DIST_M / d);
    const plan: AssaultPlan = {
      objective: target,
      phase: 'gather',
      since: sim.time,
      x: o.site.x + (gx - o.site.x) * k,
      z: o.site.z + (gz - o.site.z) * k,
      groups: chosen.map((g) => g.id),
      startPower: power,
      gatherBy: 0,
    };
    const far = Math.max(...chosen.map((g) => Math.hypot(g.ax - plan.x, g.az - plan.z)));
    plan.gatherBy = sim.time + GATHER_LIMIT_S + (far / 1000) * LIMIT_S_PER_KM;
    this.plan = plan;
    chosen.forEach((g, i) => this.sendTo(sim, g, plan, i, chosen.length));
  }

  /** Orders a group to its place at the gathering point or, in the assault, on the objective. */
  private sendTo(sim: Sim, g: BattleGroup, plan: AssaultPlan, i: number, n: number): void {
    const o = sim.objectives[plan.objective]!;
    const dx = o.site.x - plan.x;
    const dz = o.site.z - plan.z;
    const len = Math.max(1, Math.hypot(dx, dz));
    const side = (i - (n - 1) / 2) * 190;
    const toObjective = plan.phase === 'assault';
    const x = (toObjective ? o.site.x : plan.x) + (-dz / len) * side * (toObjective ? 0.5 : 1);
    const z = (toObjective ? o.site.z : plan.z) + (dx / len) * side * (toObjective ? 0.5 : 1);
    if (this.boarding(sim, g, Math.hypot(x - g.ax, z - g.az))) {
      g.path = null;
      return;
    }
    g.formation = toObjective || Math.hypot(x - g.ax, z - g.az) < 900 ? 'wedge' : 'column';
    groupMove(sim, g, x, z, { aggressive: true });
  }

  private runPlan(sim: Sim, groups: BattleGroup[], contacts: Contact[]): void {
    const plan = this.plan!;
    const o = sim.objectives[plan.objective]!;
    const mine = plan.groups.map((id) => groups.find((g) => g.id === id)).filter((g): g is BattleGroup => Boolean(g));
    plan.groups = mine.map((g) => g.id);
    const power = sum(mine, (g) => sum(g.units(sim), combatPower));
    const age = sim.time - plan.since;
    // a foothold in the objective is not given up while the fight for it goes on
    const inside = mine.some((g) => Math.hypot(o.site.x - g.ax, o.site.z - g.az) < 260);
    if (mine.length === 0 || (power < plan.startPower * 0.35 && !inside) || (o.owner === this.side && !o.contested) || (plan.phase === 'assault' && !inside && age > ASSAULT_LIMIT_S + (GATHER_DIST_M / 1000) * LIMIT_S_PER_KM)) {
      this.plan = null;
      this.nextPlanAt = sim.time + (o.owner === this.side ? 12 : 45);
      return;
    }
    if (plan.phase === 'gather') {
      const there = mine.filter((g) => Math.hypot(plan.x - g.ax, plan.z - g.az) < 420);
      if (sum(there, (g) => sum(g.units(sim), combatPower)) > power * 0.65 || sim.time > plan.gatherBy) {
        plan.phase = 'barrage';
        plan.since = sim.time - (this.barrage(sim, o, contacts) > 0 ? 0 : BARRAGE_S);
      } else {
        mine.forEach((g, i) => {
          if (!g.path && Math.hypot(plan.x - g.ax, plan.z - g.az) >= 420 && !inContact(sim, g, this.side)) this.sendTo(sim, g, plan, i, mine.length);
        });
      }
      return;
    }
    if (plan.phase === 'barrage') {
      if (age < BARRAGE_S) return;
      plan.phase = 'assault';
      plan.since = sim.time;
      plan.startPower = power; // losses on the way do not count: judged by what goes in
      mine.forEach((g, i) => this.sendTo(sim, g, plan, i, mine.length));
      return;
    }
    mine.forEach((g, i) => {
      if (!g.path && Math.hypot(o.site.x - g.ax, o.site.z - g.az) > 160 && (sim.time - plan.since) % 12 < 2.6) this.sendTo(sim, g, plan, i, mine.length);
    });
  }

  /** Mortars and artillery within reach shell the objective; returns how many fire. */
  private barrage(sim: Sim, o: Objective, contacts: Contact[]): number {
    let ax = o.site.x;
    let az = o.site.z;
    let best = 0;
    for (const c of contacts) {
      if (Math.hypot(c.x - o.site.x, c.z - o.site.z) > o.site.r + 200) continue;
      const p = near(contacts, c.x, c.z, 130);
      if (p > best) {
        best = p;
        ax = c.x;
        az = c.z;
      }
    }
    if (sim.unitList.some((f) => f.alive && f.onMap && f.side === this.side && !f.isAir && Math.hypot(f.x - ax, f.z - az) < 230)) return 0;
    const guns = sim.unitList.filter((u) => {
      if (!u.alive || !u.onMap || u.side !== this.side || (u.spec.cls !== 'mortar' && u.spec.cls !== 'artillery')) return false;
      const w = u.weapons.find((ws) => isIndirectWeapon(ws.spec.kind));
      if (!w || w.ammo < w.spec.burst) return false;
      const d = Math.hypot(u.x - ax, u.z - az);
      return d < w.spec.range * 0.97 && d > (w.spec.minRange ?? 0) + 50;
    });
    return guns.length > 0 ? orderFireMission(sim, guns, ax, az, false) : 0;
  }
}

/** Members that can still drive (or walk). */
function mobile(sim: Sim, g: BattleGroup): Unit[] {
  return g.units(sim).filter((u) => !cannotMove(u));
}

/** Whether the group has a way there (a blown bridge can cut an objective off from tanks). */
export function canReach(sim: Sim, g: BattleGroup, x: number, z: number): boolean {
  return sim.findPath(groupNavClass(mobile(sim, g)), g.side, 'other', g.ax, g.az, x, z, true) !== null;
}

/** Whether any member of the group has an enemy in its own sight. */
export function inContact(sim: Sim, g: BattleGroup, side: Side): boolean {
  return g.units(sim).some((u) => [...u.los].some((id) => sim.units.get(id)?.visibleTo[side]));
}

function near(contacts: readonly Contact[], x: number, z: number, r: number): number {
  let p = 0;
  for (const c of contacts) if (Math.hypot(c.x - x, c.z - z) < r) p += c.power;
  return p;
}

function sum<T>(list: readonly T[], f: (t: T) => number): number {
  let s = 0;
  for (const t of list) s += f(t);
  return s;
}
