// One battle played from outside: takes the player's commands, steps the rules and the opponent, and
// writes what the player may know as messages. No input or output of its own, so tests drive it directly.

import { ECONOMY, factionSide, packagesFor, type Side, SIM_DT, START_FORCE } from '../config';
import { GameMap } from '../map/gameMap';
import { CHURCH_H, type HousePlacement, placeHouses } from '../map/housePlacement';
import { ruinLayout } from '../map/ruinLayout';
import { AiCommander } from '../sim/ai';
import { setupBases } from '../sim/base';
import { buyPackage } from '../sim/battle';
import { contextOrder } from '../sim/contextOrder';
import { type DepotState, segmentVsDepot } from '../sim/depots';
import { raycastBuildings } from '../sim/garrison';
import { orderExitBuilding, orderMove, orderStop, orderUnload } from '../sim/orders';
import { Sim, type SimEvent } from '../sim/sim';
import { popSmoke } from '../sim/support';
import type { Unit } from '../sim/unit';
import { encodeMap, HOUSE_CATALOG } from './map';
import { type Command, DRONE_KINDS, type HouseDown, MSG, type Panel, type StartCommand, STATE, UNIT_FLAG, type UnitCard } from './protocol';

export type Message = [kind: number, body: Uint8Array];

export const MAX_SPEED = 4;
/** most steps made in one go; a computer that cannot keep up slows the battle down instead of stalling */
const MAX_STEPS = 12;
const PANEL_EVERY_S = 0.2;
const RAY_M = 40000;
/** loose brick heaps around a ruin */
const RUIN_HEAPS = 5;

const json = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v));

export class RemoteBattle {
  readonly sim: Sim;
  readonly ai: AiCommander;
  readonly side: Side;
  speed = 1;
  paused = false;
  /** the unit steered by hand, with the latest movement of the player's hands */
  steer: Extract<Command, { k: 'steer' }> | null = null;
  private acc = 0;
  private lastCommand = 0;
  private panelAt = -Infinity;
  private readonly carded = new Set<number>();
  private readonly houses: HousePlacement[];
  /** houses the player has been told are down */
  private readonly down = new Set<number>();
  private readonly out: Message[] = [];

  constructor(start: StartCommand, map = new GameMap(start.seed)) {
    this.side = factionSide(start.player);
    // the same battle as in the browser (main.ts): the west is always side 0
    const west = start.player === 'ru' ? (start.enemy === 'nato' ? 'nato' : 'pl') : start.player;
    const sim = new Sim(map, start.seed * 31 + 7, [west, 'ru']);
    this.sim = sim;
    sim.playerSide = this.side;
    for (const s of [0, 1] as Side[]) START_FORCE[sim.factions[s]].forEach((pkg, i) => sim.spawnPackage(pkg, s, i, Math.floor(i / 2) * 100));
    if (start.bases) setupBases(sim);
    if (start.weather) sim.setWeather(start.weather);
    this.ai = new AiCommander((1 - this.side) as Side, start.difficulty);
    this.houses = placeHouses(map, HOUSE_CATALOG);
    this.out.push([MSG.MAP, encodeMap(map, this.houses)]);
    this.report();
  }

  /** Messages written since the last call. */
  take(): Message[] {
    return this.out.splice(0);
  }

  /** Lets `seconds` of real time pass. */
  advance(seconds: number): void {
    if (this.paused || this.sim.winner >= 0) return;
    this.acc = Math.min(this.acc + seconds * this.speed, MAX_STEPS * SIM_DT);
    while (this.acc >= SIM_DT && this.sim.winner < 0) {
      this.acc -= SIM_DT;
      this.sim.step();
      this.ai.update(this.sim);
      this.report();
    }
  }

  command(c: Command): void {
    if (typeof c.n === 'number') this.lastCommand = c.n;
    const { sim, side } = this;
    switch (c.k) {
      case 'speed':
        if (Number.isFinite(c.v)) this.speed = Math.max(0.25, Math.min(MAX_SPEED, c.v));
        break;
      case 'pause':
        this.paused = c.on === true;
        break;
      case 'click': {
        const unit = sim.units.get(c.unit);
        const [ox, oy, oz] = c.o;
        const [dx, dy, dz] = c.d;
        if (![...c.o, ...c.d].every(Number.isFinite)) break;
        const mark = contextOrder(sim, side, this.own(c.ids), {
          // an enemy may have gone out of sight while the command was on its way
          unit: unit?.onMap && (unit.side === side || unit.visibleTo[side]) ? unit : null,
          depot: () => this.depotOnRay(ox, oy, oz, dx, dy, dz),
          building: () => this.buildingOnRay(ox, oy, oz, dx, dy, dz),
          ground: () => {
            const g = sim.map.raycast(ox, oy, oz, dx, dy, dz);
            return g ? [g[0], g[2]] : null;
          },
        }, c.queue === true, c.fast === true);
        if (mark) this.out.push([MSG.MARK, json(mark)]);
        break;
      }
      case 'assault':
        if (!Number.isFinite(c.x) || !Number.isFinite(c.z)) break;
        orderMove(sim, this.own(c.ids), c.x, c.z, { aggressive: true, fast: c.fast === true });
        this.out.push([MSG.MARK, json({ x: c.x, z: c.z, kind: 'attack' })]);
        break;
      case 'stop':
        orderStop(sim, this.own(c.ids));
        break;
      case 'holdFire':
        for (const u of this.own(c.ids)) u.holdFire = c.on === true;
        break;
      case 'unload':
        orderUnload(sim, this.own(c.ids));
        break;
      case 'leave':
        orderExitBuilding(sim, this.own(c.ids));
        break;
      case 'smoke':
        for (const u of this.own(c.ids)) popSmoke(sim, u);
        break;
      case 'buy': {
        const pkg = packagesFor(sim.factions[side]).find((p) => p.id === c.pkg);
        if (pkg) buyPackage(sim, side, pkg);
        break;
      }
      case 'steer':
        this.steer = this.own([c.id]).length > 0 ? c : null;
        break;
      case 'release':
        this.steer = null;
        break;
      default:
        return;
    }
    // while paused no step would show the new speed, orders or purchase
    if (this.paused) this.report(true);
  }

  /** The player's living units among the ids: nobody else's can be ordered about. */
  private own(ids: number[]): Unit[] {
    const out: Unit[] = [];
    for (const id of new Set(ids)) {
      const u = this.sim.units.get(id);
      if (u && u.alive && u.side === this.side && !u.aiControlled) out.push(u);
    }
    return out;
  }

  private buildingOnRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
    const hit = raycastBuildings(this.sim, ox, oy, oz, dx, dy, dz);
    if (hit) return hit.index;
    const g = this.sim.map.raycast(ox, oy, oz, dx, dy, dz);
    const bi = g ? this.sim.map.buildingAt(g[0], g[2], 1) : -1;
    return bi >= 0 && !this.sim.isBuildingWrecked(bi) ? bi : -1;
  }

  private depotOnRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): DepotState | null {
    let bestT = 2;
    let best: DepotState | null = null;
    for (const d of this.sim.depots) {
      if (d.destroyed || d.side === this.side || !d.knownTo[this.side]) continue;
      const t = segmentVsDepot(d, ox, oy, oz, ox + dx * RAY_M, oy + dy * RAY_M, oz + dz * RAY_M);
      if (t >= 0 && t < bestT) {
        bestT = t;
        best = d;
      }
    }
    return best;
  }

  /** What the player sees of a unit: own ones, enemies in sight, and wrecks of enemies once seen. */
  private shown(u: Unit): boolean {
    if (u.escaped || u.carrierId >= 0) return false;
    if (u.side === this.side) return true;
    return u.alive ? u.visibleTo[this.side] : this.carded.has(u.id);
  }

  private report(panel = false): void {
    const { sim } = this;
    const units = sim.unitList.filter((u) => this.shown(u));
    const cards: UnitCard[] = [];
    for (const u of units) {
      if (this.carded.has(u.id)) continue;
      this.carded.add(u.id);
      const { l, w, h } = u.spec.size;
      cards.push({ id: u.id, key: u.key, name: u.spec.name, short: u.spec.short, cls: u.spec.cls, side: u.side, size: [l, w, h] });
    }
    if (cards.length > 0) this.out.push([MSG.CARDS, json(cards)]);
    this.out.push([MSG.STATE, this.state(units)]);
    const events = [...sim.events.filter((e) => this.told(e)), ...this.collapsed()];
    sim.events.length = 0;
    if (events.length > 0) this.out.push([MSG.EVENTS, json(events)]);
    if (panel || sim.winner >= 0 || sim.time - this.panelAt >= PANEL_EVERY_S * this.speed) {
      this.panelAt = sim.time;
      this.out.push([MSG.PANEL, json(this.panel())]);
    }
  }

  /** Houses that came down since the last call, with their rubble laid out as in the browser version. */
  private collapsed(): HouseDown[] {
    const { sim } = this;
    const out: HouseDown[] = [];
    sim.buildings.forEach((state, index) => {
      if (!state?.wrecked || this.down.has(index)) return;
      this.down.add(index);
      const h = this.houses.find((p) => p.bi === index);
      if (!h) return;
      const b = sim.map.buildings[index]!;
      const r = (v: number) => Math.round(v * 1000) / 1000;
      const height = (h.variant?.h ?? CHURCH_H) * h.sy;
      const cos = Math.cos(b.rot);
      const sin = Math.sin(b.rot);
      const pieces = ruinLayout(b, height, index, RUIN_HEAPS).map((p): HouseDown['pieces'][number] => {
        const x = b.x + cos * p.x + sin * p.z;
        const z = b.z - sin * p.x + cos * p.z;
        const y = p.outside ? sim.map.heightAt(x, z) - 0.12 : h.y + 0.2;
        return [p.kind, r(x), r(y), r(z), r(b.rot + p.yaw), r(p.tilt), r(p.sx), r(p.sy), r(p.sz), r(p.shade)];
      });
      out.push({ t: 'houseDown', index, height: r(height), x: r(b.x), y: r(h.y), z: r(b.z), pieces });
    });
    return out;
  }

  /** Events that give away nothing the player does not see. Shells and tracers in the air are seen by all. */
  private told(e: SimEvent): boolean {
    switch (e.t) {
      case 'message':
        return e.side === this.side;
      case 'shot':
      case 'aps':
      case 'death':
      case 'surrender': {
        const u = this.sim.units.get(e.unitId);
        return !!u && (u.side === this.side || u.visibleTo[this.side] || (!u.alive && this.carded.has(u.id)));
      }
      case 'depotDestroyed':
        return this.sim.depots.some((d) => d.id === e.depotId && (d.side === this.side || d.knownTo[this.side]));
      default:
        return true;
    }
  }

  private state(units: Unit[]): Uint8Array {
    const { sim, side } = this;
    const squads = units.filter((u) => u.isInfantry && u.garrison < 0);
    const shells = sim.projectiles;
    const drones = sim.drones.filter((d) => !d.done && (d.side === side || d.visibleTo[side] || d.shotDown));
    const jets = sim.airstrikes.filter((j) => !j.done);
    let n = STATE.HEAD + units.length * STATE.UNIT + shells.length * STATE.SHELL + drones.length * STATE.DRONE + jets.length * STATE.JET;
    for (const u of squads) n += STATE.SQUAD + u.soldiers.length * STATE.MAN;
    const a = new Float32Array(n);
    a.set([sim.time, this.lastCommand, sim.winner, this.paused ? 0 : this.speed, units.length, squads.length, shells.length, drones.length, jets.length]);
    let o: number = STATE.HEAD;
    const put = (...v: number[]) => {
      a.set(v, o);
      o += v.length;
    };
    for (const u of units) {
      const mine = u.side === side;
      const F = UNIT_FLAG;
      const flags = (u.alive ? F.ALIVE : 0) | (u.garrison >= 0 ? F.INSIDE : 0) | (mine && u.holdFire ? F.HOLD_FIRE : 0) | (u.suppression > 0.5 ? F.SUPPRESSED : 0)
        | (sim.time - u.firedAt < 1.5 ? F.FIRING : 0) | (u.burning > 0 ? F.BURNING : 0) | (u.dugIn ? F.DUG_IN : 0);
      put(u.id, u.x, u.y, u.z, u.heading, u.turretYaw, u.speed, u.strength(), flags);
    }
    for (const u of squads) {
      put(u.id, u.soldiers.length);
      for (const m of u.soldiers) put(m.ox, m.oz, m.alive ? 1 : 0);
    }
    for (const p of shells) put(p.id, p.x, p.y, p.z, p.vx, p.vy, p.vz);
    for (const d of drones) put(d.id, d.x, d.y, d.z, d.heading, DRONE_KINDS.indexOf(d.kind), d.side, d.shotDown ? 1 : 0);
    for (const j of jets) put(j.id, j.x, j.y, j.z, j.dx, j.dz, j.side);
    return new Uint8Array(a.buffer);
  }

  private panel(): Panel {
    const { sim, side } = this;
    const st = sim.sides[side];
    return {
      time: sim.time, winner: sim.winner, victory: [sim.sides[0].victory, sim.sides[1].victory], victoryGoal: ECONOMY.victoryPoints, points: Math.floor(st.points),
      objectives: sim.objectives.map((o) => ({ name: o.site.name, x: o.site.x, z: o.site.z, r: o.site.r, owner: o.owner, control: o.control, contested: o.contested })),
      own: sim.unitList.filter((u) => u.side === side && u.alive).map((u) => {
        let left = 0;
        let full = 0;
        for (const w of u.weapons) {
          left += w.ammo / Math.max(1, w.spec.ammo);
          full++;
        }
        return { id: u.id, ammo: full > 0 ? left / full : 1, group: u.groupId, order: u.orders[0]?.kind ?? '' };
      }),
      ghosts: sim.unitList.flatMap((u) => {
        const g = u.side !== side && u.alive && !u.visibleTo[side] ? u.ghost[side] : null;
        return g ? [{ id: u.id, key: u.key, x: g.x, z: g.z, age: sim.time - g.time }] : [];
      }),
      depots: sim.depots.filter((d) => d.side === side || d.knownTo[side]).map((d) => ({
        id: d.id, kind: d.kind, side: d.side, x: d.x, y: d.y, z: d.z, rotation: d.rotation, hp: d.hp / d.maxHp, destroyed: d.destroyed, label: d.label,
      })),
      queue: st.queue.map((q) => ({ label: q.pkg.label, eta: Math.max(0, q.eta - sim.time) })),
    };
  }
}
