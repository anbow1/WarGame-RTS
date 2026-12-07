// The opposing commander. Every few seconds it buys reinforcements, forms idle armour into battle
// groups, sends groups and motorised infantry at the objectives that matter most, halts groups to
// fight when they make contact, and uses its helicopters and air support on what it can see.

import { AIRSTRIKE, ARTILLERY, type Package, PACKAGES, type Side, SPEC } from '../config';
import { airstrikeReadyIn, callAirstrike } from './air';
import { artilleryReadyIn, callArtillery } from './support';
import { buyPackage } from './battle';
import { type BattleGroup, createGroup, groupMove } from './groups';
import { orderAttack, orderMove, orderUnload } from './orders';
import type { Objective, Sim } from './sim';
import type { Unit } from './unit';

interface GroupTask {
  objective: number;
  resumeAt: number;
  retaskAt: number;
}

interface TruckTask {
  objective: number;
  phase: 'drive' | 'unloading' | 'home';
}

/** Wanted shares of each kind of package in the AI's purchases. */
const MIX: Record<string, number> = { tank: 0.28, ifv: 0.28, truck: 0.17, aa: 0.07, heli: 0.1, mortar: 0.06, supply: 0.04 };

export class AiCommander {
  private nextThink = 3;
  private readonly groupTasks = new Map<number, GroupTask>();
  private readonly truckTasks = new Map<number, TruckTask>();

  constructor(
    readonly side: Side,
    /** 0.7 easy … 1.4 hard: scales the AI's command-point income */
    readonly difficulty: number,
  ) {}

  /** Plain state for a saved game. */
  saveState(): { nextThink: number; groupTasks: [number, GroupTask][]; truckTasks: [number, TruckTask][] } {
    return { nextThink: this.nextThink, groupTasks: [...this.groupTasks], truckTasks: [...this.truckTasks] };
  }

  loadState(saved: ReturnType<AiCommander['saveState']>): void {
    const s = structuredClone(saved);
    this.nextThink = s.nextThink;
    this.groupTasks.clear();
    for (const [k, v] of s.groupTasks) this.groupTasks.set(k, v);
    this.truckTasks.clear();
    for (const [k, v] of s.truckTasks) this.truckTasks.set(k, v);
  }

  update(sim: Sim): void {
    if (sim.time < this.nextThink || sim.winner >= 0) return;
    this.nextThink = sim.time + 2.5;
    sim.sides[this.side].points += (this.difficulty - 1) * 3;
    this.buy(sim);
    this.formGroups(sim);
    this.runGroups(sim);
    this.runTransports(sim);
    this.runHelicopters(sim);
    this.runSupport(sim);
    this.callAir(sim);
    this.callArtillery(sim);
  }

  private own(sim: Sim): Unit[] {
    return sim.unitList.filter((u) => u.alive && u.side === this.side);
  }

  private buy(sim: Sim): void {
    const pkgs = PACKAGES[this.side];
    const units = this.own(sim);
    const queued = sim.sides[this.side].queue.map((q) => q.pkg);
    const count = (cls: string) => units.filter((u) => u.spec.cls === cls).length + queued.filter((p) => kindOf(p) === cls).length;
    const total = Math.max(1, Object.keys(MIX).reduce((a, c) => a + count(c), 0));
    // the most under-represented kind is bought first
    let best: Package | undefined;
    let bestGap = -Infinity;
    for (const p of pkgs) {
      const k = kindOf(p);
      const gap = (MIX[k] ?? 0) - count(k) / total;
      if (gap > bestGap) {
        bestGap = gap;
        best = p;
      }
    }
    if (best && sim.sides[this.side].points >= best.cost + 40) buyPackage(sim, this.side, best);
  }

  /** Idle armour near each other becomes a battle group of up to five. */
  private formGroups(sim: Sim): void {
    const idle = this.own(sim).filter((u) => u.onMap && u.groupId < 0 && !u.isAir && !u.isInfantry && (u.spec.cls === 'tank' || u.spec.cls === 'ifv' || u.spec.cls === 'aa') && u.orders.length === 0 && !u.path);
    while (idle.length >= 2) {
      const lead = idle.shift()!;
      const near = idle.filter((u) => Math.hypot(u.x - lead.x, u.z - lead.z) < 700).slice(0, 4);
      if (near.length === 0) continue;
      for (const u of near) idle.splice(idle.indexOf(u), 1);
      const g = createGroup(sim, [lead, ...near]);
      if (g) g.formation = 'column';
    }
  }

  private objectiveScore(o: Objective, fromX: number, fromZ: number, i: number): number {
    let v = o.owner === this.side ? 0.6 : o.owner === -1 ? 3 : 2.2;
    if (o.contested) v += 1.5;
    // do not send everyone to the same place
    let assigned = 0;
    for (const t of this.groupTasks.values()) if (t.objective === i) assigned++;
    v /= 1 + assigned * 0.8;
    return v / (1 + Math.hypot(o.site.x - fromX, o.site.z - fromZ) / 2500);
  }

  private pickObjective(sim: Sim, x: number, z: number): number {
    let best = 0;
    let bestScore = -Infinity;
    sim.objectives.forEach((o, i) => {
      const s = this.objectiveScore(o, x, z, i);
      if (s > bestScore) {
        bestScore = s;
        best = i;
      }
    });
    return best;
  }

  private runGroups(sim: Sim): void {
    for (const [id] of this.groupTasks) if (!sim.groups.has(id)) this.groupTasks.delete(id);
    for (const g of sim.groups.values()) {
      if (g.side !== this.side) continue;
      const units = g.units(sim);
      if (units.length === 0) continue;
      let task = this.groupTasks.get(g.id);
      if (!task || sim.time > task.retaskAt) {
        const objective = this.pickObjective(sim, g.ax, g.az);
        task = { objective, resumeAt: 0, retaskAt: sim.time + 60 };
        this.groupTasks.set(g.id, task);
        this.sendGroup(sim, g, objective);
      }
      const o = sim.objectives[task.objective]!;
      const dist = Math.hypot(o.site.x - g.ax, o.site.z - g.az);
      // contact: halt and fight for a while, then press on
      const contact = units.some((u) => [...u.los].some((id) => sim.units.get(id)?.visibleTo[this.side]));
      if (contact && g.path && task.resumeAt < sim.time) {
        g.path = null;
        g.formation = 'line';
        task.resumeAt = sim.time + 15;
      } else if (!g.path && task.resumeAt > 0 && sim.time > task.resumeAt && !contact) {
        task.resumeAt = 0;
        this.sendGroup(sim, g, task.objective);
      }
      // deploy squads from the IFVs short of the objective
      if (dist < 600) {
        if (g.formation === 'column') g.formation = 'wedge';
        const carriers = units.filter((u) => u.passengers.length > 0);
        if (carriers.length > 0) orderUnload(sim, carriers);
      }
      if (!g.path && dist < 200 && o.owner === this.side && !contact) task.retaskAt = Math.min(task.retaskAt, sim.time + 20);
    }
  }

  private sendGroup(sim: Sim, g: BattleGroup, objective: number): void {
    const o = sim.objectives[objective]!;
    const dist = Math.hypot(o.site.x - g.ax, o.site.z - g.az);
    g.formation = dist > 1500 ? 'column' : 'wedge';
    groupMove(sim, g, o.site.x + (sim.rng.next() - 0.5) * 120, o.site.z + (sim.rng.next() - 0.5) * 120, { aggressive: true });
  }

  /** Trucks (and loose IFVs) drive their squads to a dismount point short of an objective. */
  private runTransports(sim: Sim): void {
    for (const u of this.own(sim)) {
      if (!u.onMap || u.isAir || u.groupId >= 0 || u.spec.capacity === 0) continue;
      let task = this.truckTasks.get(u.id);
      if (!task && u.passengers.length > 0 && u.orders.length === 0) {
        const objective = this.pickObjective(sim, u.x, u.z);
        const o = sim.objectives[objective]!;
        const d = Math.hypot(o.site.x - u.x, o.site.z - u.z);
        const stop = Math.max(0, d - (u.spec.cls === 'truck' ? 650 : 400)) / d;
        orderUnload(sim, [u], { x: u.x + (o.site.x - u.x) * stop, z: u.z + (o.site.z - u.z) * stop });
        task = { objective, phase: 'drive' };
        this.truckTasks.set(u.id, task);
      }
      if (!task) continue;
      // under fire on the way: everyone out now
      if (task.phase === 'drive' && sim.time - u.hitAt < 3 && u.passengers.length > 0) orderUnload(sim, [u]);
      if (task.phase === 'drive' && u.passengers.length === 0) {
        task.phase = 'unloading';
        const o = sim.objectives[task.objective]!;
        const squads = this.own(sim).filter((s) => s.isInfantry && s.onMap && s.orders.length === 0 && Math.hypot(s.x - u.x, s.z - u.z) < 60);
        orderMove(sim, squads, o.site.x, o.site.z, { aggressive: true });
        if (u.spec.cls === 'truck') {
          const pad = sim.pads[this.side];
          orderMove(sim, [u], pad.x, pad.z + 200);
          task.phase = 'home';
        } else {
          orderMove(sim, [u], o.site.x, o.site.z, { aggressive: true });
        }
      }
    }
    // idle squads (dismounted from groups or survivors) head for the nearest objective worth taking
    for (const sq of this.own(sim)) {
      if (!sq.isInfantry || !sq.onMap || sq.groupId >= 0 || sq.orders.length > 0 || sq.path) continue;
      if (sim.tick % 4 !== 0) continue;
      const i = this.pickObjective(sim, sq.x, sq.z);
      const o = sim.objectives[i]!;
      if (Math.hypot(o.site.x - sq.x, o.site.z - sq.z) > 150) orderMove(sim, [sq], o.site.x + (sim.rng.next() - 0.5) * 200, o.site.z + (sim.rng.next() - 0.5) * 200, { aggressive: true });
    }
  }

  private runHelicopters(sim: Sim): void {
    for (const h of this.own(sim)) {
      if (!h.isAir || !h.onMap || h.rearmLeft > 0 || h.orders.length > 0) continue;
      // the nearest armour the side can see, preferring tanks
      let best: Unit | null = null;
      let bestScore = 0;
      for (const t of sim.unitList) {
        if (!t.onMap || t.side === this.side || !t.visibleTo[this.side] || !t.armoured) continue;
        const d = Math.hypot(t.x - h.x, t.z - h.z);
        const score = (t.spec.cls === 'tank' ? 2 : t.spec.cls === 'aa' ? 0.2 : 1) / (1 + d / 2000);
        if (score > bestScore) {
          bestScore = score;
          best = t;
        }
      }
      if (best) {
        orderAttack(sim, [h], best);
        continue;
      }
      // nothing seen: loiter behind the most contested objective
      const o = sim.objectives.find((ob) => ob.contested) ?? sim.objectives[this.pickObjective(sim, h.x, h.z)]!;
      const back = this.side === 0 ? -900 : 900;
      if (Math.hypot(o.site.x + back - h.x, o.site.z - h.z) > 300) orderMove(sim, [h], o.site.x + back, o.site.z);
    }
  }

  /** Mortars set up behind the fighting; supply vehicles keep near the battle groups. */
  private runSupport(sim: Sim): void {
    const back = this.side === 0 ? -1 : 1;
    const groups = [...sim.groups.values()].filter((g) => g.side === this.side && g.members.length > 0);
    for (const u of this.own(sim)) {
      if (!u.onMap || u.orders.length > 0 || u.path) continue;
      if (u.spec.cls === 'mortar') {
        const o = sim.objectives.find((ob) => ob.contested) ?? sim.objectives[this.pickObjective(sim, u.x, u.z)]!;
        const x = o.site.x + back * 1800;
        if (Math.hypot(x - u.x, o.site.z - u.z) > 500) orderMove(sim, [u], x + (sim.rng.next() - 0.5) * 300, o.site.z + (sim.rng.next() - 0.5) * 300);
      } else if (u.spec.cls === 'supply') {
        // back home to refill, else to the nearest group short of ammunition
        if (u.supplyLeft < (u.spec.supply ?? 0) * 0.15) {
          const e = sim.map.entries.find((en) => en.side === this.side)!;
          if (Math.hypot(e.x - u.x, e.z - u.z) > 400) orderMove(sim, [u], e.x, e.z);
          continue;
        }
        let best: { x: number; z: number } | null = null;
        let bestScore = 0;
        for (const g of groups) {
          const us = g.units(sim);
          let need = 0;
          for (const m of us) for (const w of m.weapons) if (w.spec.ammo < 9999) need += 1 - w.ammo / w.spec.ammo;
          const score = need / (1 + Math.hypot(g.ax - u.x, g.az - u.z) / 2000);
          if (score > bestScore && g.path === null) {
            bestScore = score;
            best = { x: g.ax + back * 60, z: g.az };
          }
        }
        if (best && bestScore > 0.3 && Math.hypot(best.x - u.x, best.z - u.z) > 50) orderMove(sim, [u], best.x, best.z);
      }
    }
  }

  private callArtillery(sim: Sim): void {
    if (artilleryReadyIn(sim, this.side) > 0 || sim.sides[this.side].points < ARTILLERY[this.side].cost + 80) return;
    const seen = sim.unitList.filter((t) => t.onMap && t.side !== this.side && t.visibleTo[this.side] && !t.isAir);
    let best: Unit | null = null;
    let bestScore = 0;
    for (const t of seen) {
      let score = 0;
      for (const o of seen) if (Math.hypot(o.x - t.x, o.z - t.z) < 120) score += o.isInfantry ? 2 : o.spec.cls === 'tank' ? 0.5 : 1;
      // not on our own troops
      for (const f of sim.unitList) if (f.onMap && f.side === this.side && Math.hypot(f.x - t.x, f.z - t.z) < 200) score = 0;
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    if (best && bestScore >= 4) callArtillery(sim, this.side, best.x, best.z);
  }

  private callAir(sim: Sim): void {
    if (airstrikeReadyIn(sim, this.side) > 0 || sim.sides[this.side].points < AIRSTRIKE[this.side].cost + 60) return;
    const seen = sim.unitList.filter((t) => t.onMap && t.side !== this.side && t.visibleTo[this.side] && !t.isAir);
    let best: Unit | null = null;
    let bestScore = 0;
    for (const t of seen) {
      let score = 0;
      for (const o of seen) if (Math.hypot(o.x - t.x, o.z - t.z) < 90) score += o.spec.cls === 'tank' ? 3 : o.spec.cls === 'ifv' ? 2 : 1;
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    if (best && bestScore >= 5) callAirstrike(sim, this.side, best.x, best.z);
  }
}

function kindOf(p: Package): string {
  return SPEC[p.units[0]!].cls;
}
