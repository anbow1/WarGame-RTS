// Raids of the opposing commander on the enemy's base in a meeting battle (base.ts): one group leaves
// the fight for the objectives, goes round the front, destroys a building or two and comes back. It
// only knows the buildings its side has seen; when it has seen none it sends a drone to look first.
// In a siege the attacker fights as one force: a few vehicles are picked out of it for each raid.

import type { Side } from '../config';
import { type BaseKind, isBaseKind } from './base';
import { combatPower, type Tactics } from './aiTactics';
import type { DepotState } from './depots';
import { callReconMission } from './drones';
import { cannotMove, usesFuel } from './fuel';
import { type BattleGroup, createGroup, disband, groupMove, groupNavClass } from './groups';
import { isAttacker } from './siege';
import type { Sim } from './sim';
import { popSmoke } from './support';
import type { Unit } from './unit';

/** First raid and the pause between raids (s), at normal difficulty. */
export const RAID = { first: 270, pause: 180, retry: 12, rerouteS: 45, scoutAhead: 200, scout: 200, maxRisk: 2.6, maxWayM: 9500, memoryS: 180, quietM: 1700, minPower: 3.6, stayPower: 8, campPower: 9, closeM: 260, vainS: 25, strikeS: 170, nextM: 700 };
/** In a siege: after the start of the attack and between raids (s), vehicles sent, what stays with the force, the raiders' share of it, and what a tank of fuel allows (there and back). */
export const SIEGE_RAID = { first: 300, scoutAhead: 200, scout: 130, pause: 300, retry: 40, max: 5, stayPower: 16, share: 0.35, minFuel: 0.7, maxWayM: 9000 };
const MARCH_S = 80;
const MARCH_S_PER_KM = 130;

const WORTH: Record<BaseKind, number> = { supply: 3, barracks: 2, outpost: 1.6, hq: 2.6 };

export interface RaidState {
  phase: 'march' | 'strike';
  groupId: number;
  targetId: string;
  /** where the group crosses the front */
  x: number;
  z: number;
  across: boolean;
  routeAt: number;
  /** how many sides of the target were tried for a clear shot */
  turns: number;
  /** the target's strength when last hit for real, and when that was */
  hp?: number;
  hpAt?: number;
  until: number;
  startPower: number;
  razed: number;
}

export interface RaidsState {
  raid: RaidState | null;
  nextAt: number;
  scoutAt: number;
}

export class Raids {
  raid: RaidState | null = null;
  private nextAt: number;
  private scoutAt = 0;

  constructor(
    private readonly side: Side,
    private readonly difficulty: number,
  ) {
    this.nextAt = RAID.first / difficulty;
  }

  saveState(): RaidsState {
    return structuredClone({ raid: this.raid, nextAt: this.nextAt, scoutAt: this.scoutAt });
  }

  loadState(s: RaidsState): void {
    this.raid = s.raid ? { ...s.raid } : null;
    this.nextAt = s.nextAt;
    this.scoutAt = s.scoutAt;
  }

  /** True while the group follows the raid and nothing else. */
  commands(groupId: number): boolean {
    return this.raid?.groupId === groupId;
  }

  /** Both sides of a meeting battle; in a siege the defender has nobody to spare. */
  private takesPart(sim: Sim): boolean {
    return sim.bases && (!sim.siege || isAttacker(sim, this.side));
  }

  private first(sim: Sim): number {
    return sim.siege ? sim.siege.startsAt + SIEGE_RAID.first / this.difficulty : RAID.first / this.difficulty;
  }

  /** One drone (in a siege two) is kept back until the enemy's rear has been seen. */
  keepsDrone(sim: Sim): boolean {
    return this.takesPart(sim) && !this.seenRear(sim) && sim.sides[this.side].reconMissions <= (sim.siege ? 2 : 1);
  }

  private seenRear(sim: Sim): boolean {
    return sim.depots.some((d) => d.side !== this.side && isBaseKind(d.kind) && d.kind !== 'outpost' && d.knownTo[this.side]);
  }

  /** The enemy came from the edge behind its landing ground, so that is where to look. */
  private lookBehind(sim: Sim): void {
    if (sim.time < this.scoutAt || sim.time < this.first(sim) - (sim.siege ? SIEGE_RAID.scoutAhead : RAID.scoutAhead) || this.seenRear(sim)) return;
    const pad = sim.pads[1 - this.side]!;
    if (callReconMission(sim, this.side, pad.x + (this.side === 0 ? -350 : 350), pad.z)) this.scoutAt = sim.time + (sim.siege ? SIEGE_RAID.scout : RAID.scout);
  }

  update(sim: Sim, groups: BattleGroup[], tactics: Tactics): void {
    if (!this.takesPart(sim)) return;
    this.lookBehind(sim);
    if (this.raid) this.run(sim, tactics);
    else if (sim.time >= this.nextAt) this.start(sim, groups, tactics);
  }

  /** The same for a side that fights as one force: `free` may be taken out of it for a raid. */
  updateSiege(sim: Sim, free: Unit[], tactics: Tactics): void {
    if (!this.takesPart(sim)) return;
    this.lookBehind(sim);
    if (this.raid) return this.run(sim, tactics);
    if (sim.time < Math.max(this.first(sim), this.nextAt)) return;
    this.nextAt = sim.time + SIEGE_RAID.retry;
    if (this.targets(sim).length === 0) return;
    const team = this.pick(sim, free);
    const g = team.length > 1 ? createGroup(sim, team, 'Wypad') : null;
    if (!g) return;
    this.start(sim, [g], tactics);
    if (!this.raid) disband(sim, g);
  }

  /** Tanks and fighting vehicles near one another, out of the fight and with fuel for the way there and back. */
  private pick(sim: Sim, free: Unit[]): Unit[] {
    const all = free.reduce((a, u) => a + combatPower(u), 0);
    const most = Math.min(all - SIEGE_RAID.stayPower, all * SIEGE_RAID.share);
    if (most < RAID.minPower) return [];
    const fit = free.filter((u) => (u.spec.cls === 'tank' || u.spec.cls === 'ifv') && u.passengers.length === 0 && (!usesFuel(u) || u.fuel > SIEGE_RAID.minFuel) && u.strength() > 0.7 && !this.enemyBy(sim, u.x, u.z, RAID.quietM));
    let best: Unit[] = [];
    let bestPower = 0;
    for (const lead of fit) {
      const team: Unit[] = [];
      let power = 0;
      for (const u of fit.filter((v) => Math.hypot(v.x - lead.x, v.z - lead.z) < 450).sort((a, b) => Math.hypot(a.x - lead.x, a.z - lead.z) - Math.hypot(b.x - lead.x, b.z - lead.z))) {
        if (team.length >= SIEGE_RAID.max || power + combatPower(u) > most) continue;
        team.push(u);
        power += combatPower(u);
      }
      if (power > bestPower) {
        best = team;
        bestPower = power;
      }
    }
    return bestPower >= RAID.minPower ? best : [];
  }

  /** Buildings worth going for; outposts of a siege stand where the main attack goes anyway. */
  private known(sim: Sim): DepotState[] {
    return sim.depots.filter((d) => !(sim.siege && d.kind === 'outpost') && !d.destroyed && d.side !== this.side && isBaseKind(d.kind) && d.knownTo[this.side]);
  }

  /**
   * What a raid can set out for. When every drone was lost and nothing has been seen, a siege still knows
   * where the enemy's supply road ends: there, at the camp, the raid looks for itself (see `sight`).
   */
  private targets(sim: Sim): DepotState[] {
    const known = this.known(sim);
    if (known.length > 0 || !sim.siege || sim.sides[this.side].reconMissions > 0 || sim.time < this.scoutAt) return known;
    return sim.depots.filter((d) => d.kind === 'hq' && !d.destroyed && d.side !== this.side);
  }

  /** On a march to a camp nobody has seen: the first building that comes in sight is as good. */
  private sight(sim: Sim, g: BattleGroup, target: DepotState): DepotState {
    if (target.kind !== 'hq' || power(sim, g) >= RAID.campPower) return target;
    const off = (d: DepotState) => Math.hypot(d.x - g.ax, d.z - g.az);
    return this.known(sim).filter((d) => d.kind !== 'hq' && off(d) < 1500).sort((a, b) => off(a) - off(b))[0] ?? target;
  }

  private start(sim: Sim, groups: BattleGroup[], tactics: Tactics): void {
    if (!sim.siege) this.nextAt = sim.time + RAID.retry;
    const targets = this.targets(sim);
    if (targets.length === 0) return;
    // the objectives come first: somebody has to stay with them
    if (!sim.siege && !sim.objectives.some((o) => o.owner === this.side)) return;
    const all = sim.unitList.reduce((a, u) => a + (u.alive && u.side === this.side && !u.isAir ? combatPower(u) : 0), 0);
    const free = groups.filter((g) => drivers(sim, g).length >= 2 && all - power(sim, g) >= RAID.stayPower && tactics.mayLeave(g.id) && power(sim, g) >= RAID.minPower && !this.enemyBy(sim, g.ax, g.az, RAID.quietM));
    if (free.length === 0) return;
    let best: { g: BattleGroup; d: DepotState; score: number } | null = null;
    for (const g of free) {
      const p = power(sim, g);
      for (const d of targets) {
        const guard = this.guards(sim, d.x, d.z, 800);
        if (guard > p * 0.8 || (d.kind === 'hq' && d.knownTo[this.side] && p < RAID.campPower)) continue;
        const score = (WORTH[d.kind as BaseKind] * (1.3 - (0.5 * d.hp) / d.maxHp)) / (1 + Math.hypot(d.x - g.ax, d.z - g.az) / 1800) / (1 + guard * 0.25);
        if (!best || score > best.score) best = { g, d, score };
      }
    }
    if (!best) return;
    const { g, d } = best;
    const at = this.crossing(sim, g, d);
    if (!at || tactics.boarding(sim, g, Math.hypot(at.x - g.ax, at.z - g.az))) return;
    tactics.release(g.id);
    this.raid = { phase: 'march', groupId: g.id, targetId: d.id, x: at.x, z: at.z, across: false, routeAt: sim.time + RAID.rerouteS, turns: 0, until: sim.time + MARCH_S + (at.way / 1000) * MARCH_S_PER_KM, startPower: power(sim, g), razed: 0 };
    g.formation = 'column';
    groupMove(sim, g, at.x, at.z, { avoid: true, aggressive: true });
  }

  /** The point to cross the front at: few enemies and enemy places along the real way there and on to the target. */
  private crossing(sim: Sim, g: BattleGroup, d: DepotState): { x: number; z: number; way: number } | null {
    const x = (g.ax + d.x) / 2;
    const cls = groupNavClass(drivers(sim, g));
    const spots = [-3300, -2200, -1100, 0, 1100, 2200, 3300].map((z) => ({ x, z, guess: this.look(sim, [[g.ax, g.az], [x, z], [d.x, d.z]]).score }));
    spots.sort((a, b) => a.guess - b.guess);
    let best: { x: number; z: number; way: number } | null = null;
    let bestScore = Infinity;
    if (sim.siege) {
      // straight there, as far as known threats allow: at best no detour for the sake of a crossing
      const line = sim.findPath(cls, this.side, 'logistic', g.ax, g.az, d.x, d.z, false);
      const at = line?.[Math.floor(line.length / 2)];
      const { risk, way, score } = line ? this.look(sim, [[g.ax, g.az], ...line]) : { risk: Infinity, way: 0, score: 0 };
      if (at && risk <= RAID.maxRisk && way <= SIEGE_RAID.maxWayM) {
        bestScore = score;
        best = { x: at[0], z: at[1], way };
      }
    }
    // finding a way costs time, so only the likeliest are looked at closely
    for (const p of spots.slice(0, 3)) {
      if (p.guess >= bestScore) break;
      const there = sim.findPath(cls, this.side, 'logistic', g.ax, g.az, p.x, p.z, false);
      const on = there && sim.findPath(cls, this.side, 'logistic', p.x, p.z, d.x, d.z, false);
      if (!there || !on) continue;
      const { risk, way, score } = this.look(sim, [[g.ax, g.az], ...there, ...on]);
      if (risk > RAID.maxRisk || way > (sim.siege ? SIEGE_RAID.maxWayM : RAID.maxWayM) || score >= bestScore) continue;
      bestScore = score;
      best = { x: p.x, z: p.z, way };
    }
    return best;
  }

  /** Length of a way and what is known to lie by it. */
  private look(sim: Sim, line: readonly (readonly [number, number])[]): { risk: number; way: number; score: number } {
    const off = (x: number, z: number) => {
      let best = Infinity;
      for (let i = 1; i < line.length; i++) {
        const [ax, az] = line[i - 1]!;
        const [bx, bz] = line[i]!;
        const l2 = Math.max(1, (bx - ax) ** 2 + (bz - az) ** 2);
        const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / l2));
        best = Math.min(best, Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z));
      }
      return best;
    };
    let way = 0;
    for (let i = 1; i < line.length; i++) way += Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]);
    let risk = 0;
    for (const o of sim.objectives) if ((o.owner !== this.side || o.contested) && off(o.site.x, o.site.z) < 1000) risk += o.owner === -1 ? 0.8 : 1.6;
    for (const u of sim.unitList) {
      if (!u.alive || u.isAir || u.side === this.side) continue;
      const at = u.ghost[this.side];
      if (at && sim.time - at.time < RAID.memoryS && off(at.x, at.z) < 1300) risk += combatPower(u) * 0.25;
    }
    return { risk, way, score: risk + way / 3000 };
  }

  private seen(u: Sim['unitList'][number]): boolean {
    return u.alive && u.onMap && !u.isAir && u.side !== this.side && u.visibleTo[this.side];
  }

  /** An enemy seen there lately. */
  private enemyBy(sim: Sim, x: number, z: number, r: number): boolean {
    return sim.unitList.some((u) => {
      const at = u.ghost[this.side];
      return u.alive && !u.isAir && u.side !== this.side && at && sim.time - at.time < 90 && Math.hypot(at.x - x, at.z - z) < r;
    });
  }

  private guards(sim: Sim, x: number, z: number, r: number): number {
    let p = 0;
    for (const u of sim.unitList) if (this.seen(u) && Math.hypot(u.x - x, u.z - z) < r) p += combatPower(u);
    return p;
  }

  private run(sim: Sim, tactics: Tactics): void {
    const r = this.raid!;
    const g = sim.groups.get(r.groupId);
    if (!g || tactics.isWithdrawing(r.groupId) || drivers(sim, g).length === 0 || power(sim, g) < r.startPower * 0.4) return this.end(sim);
    const target = sim.depots.find((d) => d.id === r.targetId);
    if (!target || target.destroyed) {
      if (target?.destroyed && r.phase === 'strike') r.razed++;
      const near = this.known(sim)
        .filter((d) => Math.hypot(d.x - g.ax, d.z - g.az) < RAID.nextM + RAID.closeM && (d.kind !== 'hq' || power(sim, g) >= RAID.campPower))
        .sort((a, b) => Math.hypot(a.x - g.ax, a.z - g.az) - Math.hypot(b.x - g.ax, b.z - g.az))[0];
      if (!near || r.razed === 0 || r.razed >= 3 || power(sim, g) < r.startPower * 0.6) return this.end(sim);
      r.targetId = near.id;
      this.strike(sim, g, near);
      return;
    }
    if (sim.time > r.until) return this.end(sim);
    for (const u of g.units(sim)) if (sim.time - u.hitAt < 4) popSmoke(sim, u);
    if (r.phase === 'march') {
      const better = this.sight(sim, g, target);
      if (better !== target) {
        r.targetId = better.id;
        if (r.across) g.path = null;
        return;
      }
      if (Math.hypot(target.x - g.ax, target.z - g.az) < 700) {
        this.strike(sim, g, target);
        return;
      }
      if (!r.across && Math.hypot(r.x - g.ax, r.z - g.az) < 250) {
        r.across = true;
        g.path = null;
      }
      // looks for a better way now and then: more is known of the enemy by now
      // (not in a siege: the front is all known threats, and the way would swing from one bridge to the other)
      if (!g.path || (!sim.siege && sim.time >= r.routeAt && this.enemyBy(sim, g.ax, g.az, 2500))) {
        r.routeAt = sim.time + RAID.rerouteS;
        const to = r.across ? target : r;
        // on its own side of the front it fights what it meets, past it nothing holds it up
        groupMove(sim, g, to.x, to.z, { avoid: true, aggressive: !r.across });
      }
      return;
    }
    if (target.hp < (r.hp ?? Infinity) - 1) {
      r.hp = target.hp;
      r.hpAt = sim.time;
    } else if (sim.time - (r.hpAt ?? sim.time) > RAID.vainS) {
      // shells that hit a rise or a tree: right up to it, without halting to fire, on another side each time
      r.hpAt = sim.time;
      this.approach(sim, g, target, 110, ++r.turns, false);
      return;
    }
    if (!g.path && Math.hypot(target.x - g.ax, target.z - g.az) > RAID.closeM) this.approach(sim, g, target);
    else if (!g.path && !g.units(sim).some((u) => u.weapons.some((w) => w.targetDepotId === target.id || w.targetId >= 0))) {
      // no shot from here: round to another side
      r.turns++;
      this.approach(sim, g, target, 110, r.turns);
    }
  }

  private strike(sim: Sim, g: BattleGroup, d: DepotState): void {
    const r = this.raid!;
    r.phase = 'strike';
    r.turns = 0;
    r.hp = d.hp;
    r.hpAt = sim.time;
    r.until = sim.time + RAID.strikeS + (Math.hypot(d.x - g.ax, d.z - g.az) / 1000) * MARCH_S_PER_KM;
    g.formation = 'wedge';
    this.approach(sim, g, d);
  }

  /** Up to a distance to fire from, not into the building. */
  private approach(sim: Sim, g: BattleGroup, d: DepotState, stop = RAID.closeM * 0.75, turn = 0, aggressive = true): void {
    const len = Math.max(1, Math.hypot(g.ax - d.x, g.az - d.z));
    const k = turn > 0 ? stop / len : Math.min(1, stop / len);
    const a = turn * 1.1;
    const dx = ((g.ax - d.x) * Math.cos(a) - (g.az - d.z) * Math.sin(a)) * k;
    const dz = ((g.ax - d.x) * Math.sin(a) + (g.az - d.z) * Math.cos(a)) * k;
    groupMove(sim, g, d.x + dx, d.z + dz, { aggressive });
  }

  private end(sim: Sim): void {
    this.raid = null;
    this.nextAt = sim.time + (sim.siege ? SIEGE_RAID.pause : RAID.pause) / this.difficulty;
  }
}

function drivers(sim: Sim, g: BattleGroup) {
  return g.units(sim).filter((u) => !u.isInfantry && !cannotMove(u));
}

function power(sim: Sim, g: BattleGroup): number {
  return drivers(sim, g).reduce((a, u) => a + combatPower(u), 0);
}
