// The opposing commander looks after its own base in a skirmish (base.ts): squads from an early
// truck stay there as sentries, and when enemies it can see close in on the buildings the nearest
// battle groups come back, as many as it takes, until they are gone.

import type { Side } from '../config';
import { combatPower, type Tactics } from './aiTactics';
import { baseOf } from './base';
import type { DepotState } from './depots';
import { cannotMove } from './fuel';
import { type BattleGroup, groupMove } from './groups';
import { orderMove, orderUnload } from './orders';
import type { Sim } from './sim';
import type { Unit } from './unit';

export const GUARD = {
  /** enemies this close to a building of the rear, or to an outpost under fire (m) */
  alarmM: 1150,
  outpostM: 700,
  /** below this the sentries have to manage */
  minThreat: 0.8,
  odds: 1.4,
  maxGroups: 2,
  reachM: 4800,
  /** a sighting counts for so long; the groups stay so long after the last one (s) */
  memoryS: 25,
  stayS: 20,
  /** two sentries, none for an easy opponent; new ones for the fallen after a while */
  sentries: 2,
  sentriesFrom: 0.9,
  relieveS: 240,
};

export interface GuardState {
  groups: number[];
  /** where the enemy is, and when it was last seen there */
  x: number;
  z: number;
  seenAt: number;
  sentAt: number;
  sentries: number[];
  carrierId: number;
  relieveAt: number;
}

export interface Threat {
  x: number;
  z: number;
  power: number;
}

export class BaseGuard {
  st: GuardState = { groups: [], x: 0, z: 0, seenAt: -1e6, sentAt: -1e6, sentries: [], carrierId: -1, relieveAt: 0 };

  constructor(
    private readonly side: Side,
    private readonly difficulty: number,
  ) {}

  /** True while the group is on its way to help the base, or fighting there. */
  commands(groupId: number): boolean {
    return this.st.groups.includes(groupId);
  }

  /** A sentry, or the truck bringing them: not for the commander to send to the front. */
  keeps(u: Unit): boolean {
    return u.id === this.st.carrierId || this.st.sentries.includes(u.id);
  }

  /** How much more a helicopter should want an enemy at (x, z). */
  urgency(sim: Sim, x: number, z: number): number {
    return sim.bases && this.rear(sim).some((d) => Math.hypot(d.x - x, d.z - z) < GUARD.alarmM) ? 3 : 1;
  }

  /** What closes in on the base, for a side that fights as one force (aiSiege.ts); its sentries are posted as well. */
  watch(sim: Sim): Threat | null {
    if (!sim.bases) return null;
    this.post(sim);
    return this.threat(sim);
  }

  update(sim: Sim, groups: BattleGroup[], tactics: Tactics, raiders: number): void {
    if (!sim.bases) return;
    this.post(sim);
    this.answer(sim, groups, tactics, raiders);
  }

  private rear(sim: Sim): DepotState[] {
    return baseOf(sim, this.side).filter((d) => d.kind !== 'outpost');
  }

  // --- sentries ---------------------------------------------------------------------------------

  private post(sim: Sim): void {
    const st = this.st;
    const alive = st.sentries.filter((id) => sim.units.get(id)?.alive);
    if (alive.length < st.sentries.length) st.relieveAt = sim.time + GUARD.relieveS;
    st.sentries = alive;
    const rear = this.rear(sim);
    if (rear.length === 0) return;
    if (st.carrierId >= 0) {
      const c = sim.units.get(st.carrierId);
      if (c?.alive && c.passengers.length > 0) {
        if (c.orders.length === 0) orderUnload(sim, [c]);
        return;
      }
      st.carrierId = -1;
    } else if (this.difficulty >= GUARD.sentriesFrom && st.sentries.length < GUARD.sentries && sim.time >= st.relieveAt) {
      const hq = rear.find((d) => d.kind === 'hq') ?? rear[0]!;
      const truck = sim.unitList.find((u) => u.alive && u.onMap && u.side === this.side && u.spec.cls === 'truck' && u.passengers.length > 0 && Math.hypot(u.x - hq.x, u.z - hq.z) < 1100);
      if (truck) {
        st.carrierId = truck.id;
        st.sentries.push(...truck.passengers.slice(0, GUARD.sentries - st.sentries.length));
        const at = this.place(hq);
        orderUnload(sim, [truck], at);
        return;
      }
    }
    // one by the camp, the other by the next building of the rear
    rear.sort((a, b) => Number(b.kind === 'hq') - Number(a.kind === 'hq'));
    st.sentries.forEach((id, i) => {
      const u = sim.units.get(id)!;
      if (!u.onMap || u.orders.length > 0 || u.path) return;
      const at = this.place(rear[Math.min(i, rear.length - 1)]!);
      if (Math.hypot(at.x - u.x, at.z - u.z) > 45) orderMove(sim, [u], at.x, at.z);
    });
  }

  /** In front of a building, on the enemy's side. */
  private place(d: DepotState): { x: number; z: number } {
    return { x: d.x + (this.side === 0 ? 1 : -1) * (d.radius + 16), z: d.z };
  }

  // --- help -------------------------------------------------------------------------------------

  /** What is known of the enemy by the building most in danger. */
  private threat(sim: Sim): Threat | null {
    const near = sim.unitList.filter((u) => {
      if (!u.alive || u.isAir || u.side === this.side) return false;
      const at = u.ghost[this.side];
      return at !== null && sim.time - at.time < GUARD.memoryS;
    });
    let worst: Threat | null = null;
    for (const d of baseOf(sim, this.side)) {
      const outpost = d.kind === 'outpost';
      if (outpost && sim.time - (d.hitAt ?? -1e6) > 10) continue;
      const t: Threat = { x: 0, z: 0, power: 0 };
      for (const u of near) {
        const at = u.ghost[this.side]!;
        if (Math.hypot(at.x - d.x, at.z - d.z) > (outpost ? GUARD.outpostM : GUARD.alarmM)) continue;
        const p = combatPower(u);
        t.x += at.x * p;
        t.z += at.z * p;
        t.power += p;
      }
      if (t.power < GUARD.minThreat || (worst && t.power <= worst.power)) continue;
      worst = { x: t.x / t.power, z: t.z / t.power, power: t.power };
    }
    return worst;
  }

  private answer(sim: Sim, groups: BattleGroup[], tactics: Tactics, raiders: number): void {
    const st = this.st;
    const can = (g: BattleGroup) => g.id !== raiders && !tactics.isWithdrawing(g.id) && force(sim, g) > 0;
    st.groups = st.groups.filter((id) => groups.some((g) => g.id === id && can(g)));
    const t = this.threat(sim);
    if (!t) {
      if (sim.time - st.seenAt > GUARD.stayS) st.groups = [];
      return;
    }
    const moved = Math.hypot(t.x - st.x, t.z - st.z);
    st.seenAt = sim.time;
    let sent = 0;
    for (const g of groups) if (this.commands(g.id)) sent += force(sim, g);
    // whoever is there already counts as well
    for (const g of groups) if (!this.commands(g.id) && can(g) && Math.hypot(g.ax - t.x, g.az - t.z) < 700) sent += force(sim, g);
    if (sent < t.power * GUARD.odds && st.groups.length < GUARD.maxGroups) {
      const far = (g: BattleGroup) => Math.hypot(g.ax - t.x, g.az - t.z) + (tactics.mayLeave(g.id) ? 0 : 1500);
      const next = groups.filter((g) => !this.commands(g.id) && can(g) && far(g) < GUARD.reachM).sort((a, b) => far(a) - far(b));
      for (const g of next) {
        if (sent >= t.power * GUARD.odds || st.groups.length >= GUARD.maxGroups) break;
        tactics.release(g.id);
        st.groups.push(g.id);
        sent += force(sim, g);
        g.path = null;
      }
    }
    const again = moved > 250 || sim.time - st.sentAt > 20;
    if (again) {
      st.x = t.x;
      st.z = t.z;
      st.sentAt = sim.time;
    }
    for (const g of groups) {
      if (!this.commands(g.id) || (g.path && !again)) continue;
      const dist = Math.hypot(st.x - g.ax, st.z - g.az);
      if (dist < 250 || tactics.boarding(sim, g, dist)) continue;
      g.formation = dist > 1200 ? 'column' : 'wedge';
      groupMove(sim, g, st.x, st.z, { aggressive: true });
    }
  }
}

function force(sim: Sim, g: BattleGroup): number {
  return g.units(sim).reduce((a, u) => a + (cannotMove(u) ? 0 : combatPower(u)), 0);
}
