// The opposing commander's specialists in a skirmish: engineers (mines before what it holds,
// positions for its infantry, repairs), a jammer once enemy drones become a nuisance, shells on
// enemy jammers it has a bearing on, and light over the fighting at night.

import { COVER } from '../map/gameMap';
import { type Side } from '../config';
import { packagesOf } from './armies';
import { buyPackage } from './battle';
import { type FieldOrder, groundForWork, needsRepair, orderFieldWork } from './engineers';
import { orderFireMission, orderMove, orderUnload } from './orders';
import type { Objective, Sim } from './sim';
import type { Unit } from './unit';
import { isLit } from './weatherRules';

const FIRST_ENGINEERS_S = 150;
const BUY_AGAIN_S = 360;
/** Enemy drones seen before a jammer is worth its price, and how long a sighting keeps it switched on. */
const DRONES_FOR_JAMMER = 2;
const DRONE_MEMORY_S = 100;
const FLARE_EVERY_S = 55;
/** The jammer keeps this far behind the objective it covers. */
const JAMMER_BACK_M = 450;

export interface SpecialState {
  dronesSeen: number;
  lastDroneId: number;
  lastDroneAt: number;
  engineersAt: number;
  jammerAt: number;
  flareAt: number;
  shotAtFix: number;
}

export class Specialists {
  private st: SpecialState = { dronesSeen: 0, lastDroneId: 0, lastDroneAt: -1e6, engineersAt: -1e6, jammerAt: -1e6, flareAt: 0, shotAtFix: 0 };

  constructor(private readonly side: Side) {}

  saveState(): SpecialState {
    return { ...this.st };
  }

  loadState(s: SpecialState): void {
    this.st = { ...this.st, ...s };
  }

  update(sim: Sim, mayBuy: boolean): void {
    for (const d of sim.drones) {
      if (d.side === this.side || d.done || !d.visibleTo[this.side]) continue;
      this.st.lastDroneAt = sim.time;
      if (d.id > this.st.lastDroneId) {
        this.st.lastDroneId = d.id;
        this.st.dronesSeen++;
      }
    }
    const own = sim.unitList.filter((u) => u.alive && u.side === this.side && !u.haul);
    if (mayBuy) this.buy(sim, own);
    const held = sim.objectives.filter((o) => o.owner === this.side);
    for (const u of own) {
      if (!u.onMap) continue;
      if (u.spec.jammer) this.runJammer(sim, u, held);
      else if (u.spec.engineer) this.runEngineers(sim, u, own, held);
      else if (held.length > 0 && u.orders.length === 0 && u.groupId < 0 && u.passengers.some((id) => sim.units.get(id)?.spec.engineer)) {
        const o = nearest(held, u.x, u.z);
        orderUnload(sim, [u], { x: o.site.x + this.back() * 120, z: o.site.z });
      }
    }
    this.shellJammer(sim, own);
    if (sim.wx.night) this.lightUp(sim, own);
  }

  /** Towards home along x. */
  private back(): number {
    return this.side === 0 ? -1 : 1;
  }

  private buy(sim: Sim, own: Unit[]): void {
    const st = sim.sides[this.side];
    const pkgs = packagesOf(sim, this.side).filter((p) => p.special);
    const order = (id: string): boolean => {
      const p = pkgs.find((k) => k.id.endsWith(id));
      return Boolean(p && st.points >= p.cost + 20 && buyPackage(sim, this.side, p));
    };
    if (
      this.st.dronesSeen >= DRONES_FOR_JAMMER && sim.time - this.st.lastDroneAt < DRONE_MEMORY_S * 2 &&
      sim.time - this.st.jammerAt > BUY_AGAIN_S && !own.some((u) => u.spec.jammer)
    ) {
      if (order('-ew')) this.st.jammerAt = sim.time;
      return;
    }
    if (
      sim.time > FIRST_ENGINEERS_S && sim.time - this.st.engineersAt > BUY_AGAIN_S && !own.some((u) => u.spec.engineer) &&
      sim.objectives.some((o) => o.owner === this.side)
    ) {
      if (order('-eng')) this.st.engineersAt = sim.time;
    }
  }

  private runJammer(sim: Sim, u: Unit, held: Objective[]): void {
    u.jamOn = sim.time - this.st.lastDroneAt < DRONE_MEMORY_S;
    if (sim.time - u.hitAt < 5) {
      orderMove(sim, [u], u.x + this.back() * 600, u.z, { fast: true });
      return;
    }
    if (u.orders.length > 0 || u.path) return;
    const o = sim.objectives.find((k) => k.contested) ?? (held.length > 0 ? nearest(held, this.back() * -4000, 0) : null);
    if (!o) return;
    const x = o.site.x + this.back() * JAMMER_BACK_M;
    if (Math.hypot(x - u.x, o.site.z - u.z) > 500) orderMove(sim, [u], x, o.site.z);
  }

  private runEngineers(sim: Sim, u: Unit, own: Unit[], held: Objective[]): void {
    if (u.orders.length > 0 || u.path || u.garrison >= 0 || u.suppression > 0.5) return;
    const danger = (x: number, z: number, r: number) =>
      sim.unitList.some((e) => e.onMap && e.side !== this.side && !e.isAir && e.visibleTo[this.side] && Math.hypot(e.x - x, e.z - z) < r);
    let broken: Unit | null = null;
    let bd = 1000;
    for (const v of own) {
      if (needsRepair(v) !== 'track' || sim.time - v.hitAt < 12) continue;
      const d = Math.hypot(v.x - u.x, v.z - u.z);
      if (d < bd && !danger(v.x, v.z, 600)) {
        bd = d;
        broken = v;
      }
    }
    if (broken) {
      if (bd > 18) orderMove(sim, [u], broken.x + 7, broken.z + 4);
      return;
    }
    if (held.length === 0) return;
    const o = nearest(held, u.x, u.z);
    if (danger(o.site.x, o.site.z, 500)) return;
    if (u.minesLeft > 0 && !sim.mineFields.some((f) => f.side === this.side && Math.hypot(f.x - o.site.x, f.z - o.site.z) < 520)) {
      if (this.place(sim, u, 'mine', o, 260, 420)) return;
    }
    if (u.worksLeft > 0 && !sim.works.some((w) => Math.hypot(w.x - o.site.x, w.z - o.site.z) < 260)) {
      if (this.place(sim, u, 'dig', o, 90, 190)) return;
    }
    if (Math.hypot(o.site.x - u.x, o.site.z - u.z) > o.site.r + 150) orderMove(sim, [u], o.site.x, o.site.z);
  }

  /** Works on the enemy's side of an objective, on a road if one comes in there. */
  private place(sim: Sim, u: Unit, kind: FieldOrder, o: Objective, near: number, far: number): boolean {
    const entries = sim.map.entries.filter((e) => e.side !== this.side);
    const ex = entries.reduce((a, e) => a + e.x, 0) / Math.max(1, entries.length) - o.site.x;
    const ez = entries.reduce((a, e) => a + e.z, 0) / Math.max(1, entries.length) - o.site.z;
    const to = Math.atan2(ex, ez);
    let best: { x: number; z: number; a: number } | null = null;
    let bestScore = -Infinity;
    for (let r = near; r <= far; r += 32) {
      for (let k = -5; k <= 5; k++) {
        const a = to + k * 0.16;
        const x = o.site.x + Math.sin(a) * r;
        const z = o.site.z + Math.cos(a) * r;
        if (!groundForWork(sim, kind, x, z)) continue;
        const c = sim.map.coverAt(x, z);
        if (c === COVER.WATER || c === COVER.SHALLOW || c === COVER.BRIDGE || (c === COVER.ROAD && kind === 'dig')) continue;
        const score = (c === COVER.ROAD ? 2 : c === COVER.FOREST ? -0.6 : 0) - Math.abs(k) * 0.12 - (r - near) / 400;
        if (score > bestScore) {
          bestScore = score;
          best = { x, z, a };
        }
      }
    }
    return best !== null && orderFieldWork(sim, [u], kind, best.x, best.z, best.a) !== null;
  }

  /** One salvo at a fresh bearing on an enemy jammer. */
  private shellJammer(sim: Sim, own: Unit[]): void {
    for (const t of sim.unitList) {
      if (!t.onMap || t.side === this.side || !t.spec.jammer || t.visibleTo[this.side]) continue;
      const g = t.ghost[this.side];
      if (!g || sim.time - g.time > 20 || g.time <= this.st.shotAtFix) continue;
      const gun = own.find((u) => idleGun(u) && inRange(u, g.x, g.z));
      if (!gun) continue;
      this.st.shotAtFix = g.time;
      orderFireMission(sim, [gun], g.x, g.z, false, 1);
      return;
    }
  }

  /** Night: an illumination round over the objective being fought for. */
  private lightUp(sim: Sim, own: Unit[]): void {
    if (sim.time < this.st.flareAt) return;
    for (const o of sim.objectives) {
      const { x, z } = o.site;
      const near = (side: number, r: number) => sim.unitList.some((u) => u.onMap && u.side === side && !u.isAir && Math.hypot(u.x - x, u.z - z) < r);
      const fight = o.contested || (o.owner === 1 - this.side && near(this.side, 900)) || (o.owner === this.side && sim.unitList.some((u) => u.onMap && u.side !== this.side && u.visibleTo[this.side] && Math.hypot(u.x - x, u.z - z) < 900));
      if (!fight || isLit(sim, x, z)) continue;
      const gun = own.find((u) => idleGun(u) && inRange(u, x, z));
      if (!gun) continue;
      this.st.flareAt = sim.time + FLARE_EVERY_S;
      orderFireMission(sim, [gun], x, z, false, 1, { light: true });
      return;
    }
  }
}

function nearest(list: Objective[], x: number, z: number): Objective {
  return list.reduce((a, b) => (Math.hypot(b.site.x - x, b.site.z - z) < Math.hypot(a.site.x - x, a.site.z - z) ? b : a));
}

const tube = (u: Unit) => u.weapons.find((w) => w.spec.kind === 'mortar' || w.spec.kind === 'howitzer');

function idleGun(u: Unit): boolean {
  const w = tube(u);
  return Boolean(w && u.onMap && u.orders.length === 0 && !u.moving && w.ammo > w.spec.burst && w.burstLeft === 0 && w.cooldown < 3);
}

function inRange(u: Unit, x: number, z: number): boolean {
  const w = tube(u)!.spec;
  const d = Math.hypot(u.x - x, u.z - z);
  return d < w.range * 0.95 && d > (w.minRange ?? 0) * 1.05;
}
