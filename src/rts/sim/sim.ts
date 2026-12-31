// The battle simulation: owns units, battle groups, projectiles and both sides' state, and steps
// everything at a fixed SIM_HZ. Rendering only reads it; the UI and the AI talk to it through
// orders.ts. Events (shots, impacts, deaths) are queued for the renderer and the HUD.

import { Rng } from '../../core/rng';
import { missionObjectiveSiteNames, type MissionState, updateMissionAirSupport, updateMissionColumn } from '../campaign/mission';
import { updateConvoy } from '../campaign/convoy';
import type { Area, DepotKind, MissionDef } from '../campaign/types';
import { DRONE, ECONOMY, type Faction, FIELD, type Package, type Side, SIM_DT, SPEC, type UnitKey, type WeaponKind } from '../config';
import { type GameMap, type NavClass, COVER, DECK_HALF_M } from '../map/gameMap';
import type { Settlement } from '../map/mapgen';
import { type Airstrike, updateAirstrikes } from './air';
import { updateBattle } from './battle';
import { blockDestroyedBridgeNav, type BridgeSimState, distToSegment, isOnDestroyedBridgeSpan } from './bridges';
import { updateCombat } from './combat';
import { coverProtection } from './damage';
import { type BaseKind, besideBase, type NestSite, updateBases } from './base';
import { onHaulDestroyed } from './haul';
import { type DepotState, updateDepots } from './depots';
import { type Drone, updateDrones } from './drones';
import {
  buildingMaxHp, type BuildingState, exitBuilding, RUBBLE_COVER_PROT, RUBBLE_INFANTRY_COVER, segmentVsBuilding,
} from './garrison';
import { creditAttacker, killXp } from './experience';
import { type BattleGroup, createGroup, leaveGroup, updateGroup } from './groups';
import { updateMovement, updateDigIn } from './movement';
import { updateOrders } from './orders';
import { updateProjectiles, type Projectile } from './projectiles';
import { SpatialHash } from './spatial';
import { updateInfantryCover } from './cover';
import { type PathRole, pathRole, ThreatMap } from './threat';
import { type Shell, type SmokeCloud, smokeBlocks, updateSupport } from './support';
import { updateSpotting } from './spotting';
import { Unit } from './unit';
import { avoidMines, type MineField, updateEngineers, type Work, workAt } from './engineers';
import { type Hands, updateHands } from './hands';
import { updateJamming } from './jamming';
import type { Siege } from './siege';
import { type Flare, WEATHER_RULES, type WeatherId, type WeatherRules } from './weatherRules';

export type SimEvent =
  | { t: 'shot'; x: number; y: number; z: number; kind: WeaponKind; side: number; unitId: number }
  | { t: 'tracer'; x: number; y: number; z: number; tx: number; ty: number; tz: number; delay: number; side: number }
  | { t: 'hit'; x: number; y: number; z: number; pen: boolean }
  | { t: 'impact'; x: number; y: number; z: number; size: number; water: boolean }
  | { t: 'bomb'; x: number; y: number; z: number }
  | { t: 'smoke'; x: number; y: number; z: number; big: boolean }
  | { t: 'aps'; x: number; y: number; z: number; unitId: number }
  | { t: 'incoming'; x: number; z: number; size: number }
  | { t: 'death'; unitId: number; catastrophic: boolean; x: number; z: number }
  | { t: 'surrender'; unitId: number; x: number; z: number }
  | { t: 'depotDestroyed'; depotId: string; kind: DepotKind | BaseKind; x: number; y: number; z: number }
  | { t: 'bridgeDamaged'; index: number; x: number; z: number }
  | { t: 'bridgeDestroyed'; index: number; x: number; z: number }
  | { t: 'message'; side: number; text: string };

/** known enemy guns this close to a route make a combat vehicle plan tactically */
const TACTICAL_RANGE_M = 1500;

export interface SideState {
  points: number;
  victory: number;
  airReadyAt: number;
  /** remaining support-panel fixed-wing recon drone missions (starts at 4) */
  reconMissions: number;
  queue: { pkg: Package; eta: number; entry: number }[];
  groupsMade: number;
  platoons: number;
  losses: number;
  kills: number;
  /** where fresh reinforcements drive to; null = a little inside the entry */
  rally: { x: number; z: number } | null;
  /** cargo (command points) lost with haul trucks waiting to be reported */
  haulLost: number;
  /** earliest sim.time when the next haul-loss message may be sent */
  haulLostReadyAt: number;
}

export interface Objective {
  site: Settlement;
  /** -1 = neutral, else the owning side */
  owner: number;
  /** +1 fully NATO, -1 fully Russia */
  control: number;
  contested: boolean;
  /** seconds each side has fought for the place without seeing any of the enemies holding on in it */
  searchT?: [number, number];
}

export class Sim {
  readonly rng: Rng;
  time = 0;
  tick = 0;
  nextId = 1;
  readonly units = new Map<number, Unit>();
  unitList: Unit[] = [];
  readonly groups = new Map<number, BattleGroup>();
  projectiles: Projectile[] = [];
  airstrikes: Airstrike[] = [];
  drones: Drone[] = [];
  /** counter-drone fire per weapon kind: shots taken and drones brought down (diagnostics, not saved) */
  droneFire: Record<string, { shots: number; hits: number }> = {};
  shells: Shell[] = [];
  smokes: SmokeCloud[] = [];
  /** illumination rounds burning, minefields and prepared positions */
  flares: Flare[] = [];
  mineFields: MineField[] = [];
  works: Work[] = [];
  /** a skirmish with bases (base.ts), and the sandbag positions ordered from them */
  bases = false;
  nests: NestSite[] = [];
  /** weather and hour of the battle, and what they do; always clear daylight in the campaign */
  weather: WeatherId = 'storm';
  wx: WeatherRules = WEATHER_RULES.storm;
  readonly hash = new SpatialHash(100);
  /** known enemy guns per side (cached, rebuilt every few seconds; not saved) */
  readonly threat = new ThreatMap();
  /** the human player's side (not saved; set by the game screen). Its idle squads only shuffle a short way to cover. */
  playerSide: Side | null = null;
  /** the machine the player steers by hand (hands.ts; not saved), null as a rule */
  hands: Hands | null = null;
  /** the unit whose fire is doing damage right now (experience.ts; -1 between shots, not saved) */
  attackerId = -1;
  /** last sim time each side received the counter-battery radar warning */
  radarWarnAt: [number, number] = [-100, -100];
  readonly sides: [SideState, SideState];
  readonly objectives: Objective[];
  /** building HP and wrecked flags (indexed like map.buildings) */
  readonly buildings: BuildingState[];
  /** destructible supply depots for the current mission */
  depots: DepotState[] = [];
  /** destructible bridges for the current mission (empty unless opted in) */
  bridges: BridgeSimState[] = [];
  /** helipads where helicopters rearm */
  readonly pads: [{ x: number; z: number }, { x: number; z: number }];
  events: SimEvent[] = [];
  winner = -1;
  /** Optional second western army fighting on side 0 in a skirmish (not used in missions). */
  ally: Faction | null = null;
  mission: MissionState | null = null;
  /** attack and defence in a skirmish (siege.ts); null in a meeting battle and in missions */
  siege: Siege | null = null;
  area: Area | null = null;
  /** battle.ts clocks: whole seconds and the 10 s income period */
  secondAcc = 0;
  incomeAcc = 0;
  private repath = new Set<number>();
  private navCostCache: Partial<Record<NavClass, Float32Array>> = {};
  private tacticalCostCache: Partial<Record<NavClass, Float32Array>> = {};

  constructor(
    readonly map: GameMap,
    seed: number,
    readonly factions: [Faction, Faction] = ['nato', 'ru'],
    mission?: MissionDef,
  ) {
    this.rng = new Rng(seed);
    const side = (): SideState => ({ points: ECONOMY.startPoints, victory: 0, airReadyAt: 60, reconMissions: DRONE.missionCount, queue: [], groupsMade: 0, platoons: 0, losses: 0, kills: 0, rally: null, haulLost: 0, haulLostReadyAt: 0 });
    this.sides = [side(), side()];
    if (mission) {
      this.objectives = [];
      for (const name of missionObjectiveSiteNames(mission)) {
        const site = map.settlements.find((s) => s.name === name);
        if (!site) throw new Error(`mission ${mission.id}: unknown site ${name}`);
        this.objectives.push({ site, owner: -1, control: 0, contested: false });
      }
    } else {
      this.objectives = map.settlements.filter((s) => s.objective).map((site) => ({ site, owner: -1, control: 0, contested: false }));
    }
    const padFor = (s: Side) => {
      const e = map.entries.filter((en) => en.side === s);
      const z = (e[0]!.z + e[1]!.z) / 2;
      const x = (s === 0 ? -1 : 1) * 3600;
      return { x, z };
    };
    this.pads = [padFor(0), padFor(1)];
    this.buildings = map.buildings.map((b) => {
      const maxHp = buildingMaxHp(b);
      return { hp: maxHp, maxHp, wrecked: false };
    });
  }

  setWeather(id: WeatherId): void {
    this.weather = id;
    this.wx = WEATHER_RULES[id];
  }

  spawn(key: UnitKey, side: Side, x: number, z: number, heading: number): Unit {
    const u = new Unit(this.nextId++, key, side, x, z, heading);
    u.y = u.prevY = this.map.groundY(x, z);
    if (u.isAir) u.y = u.prevY = u.y + 1;
    if (side === this.playerSide && u.isIndirectOnly) u.holdFire = true;
    this.units.set(u.id, u);
    this.unitList.push(u);
    return u;
  }

  /**
   * A package of vehicles (and the squads riding in them) driving in at one of the side's entry
   * roads, lined up back along the road. Returns the vehicles.
   */
  spawnPackage(pkg: Package, side: Side, entryIndex: number, offsetM = 0): Unit[] {
    const entries = this.map.entries.filter((e) => e.side === side);
    const entry = entries[entryIndex % entries.length]!;
    const out: Unit[] = [];
    pkg.units.forEach((key, i) => {
      if (SPEC[key].cls === 'heli') {
        const pad = this.pads[side];
        out.push(this.spawn(key, side, pad.x, pad.z + i * 30, side === 0 ? Math.PI / 2 : -Math.PI / 2));
        return;
      }
      // in column on the entry road, the package's first vehicle furthest in
      const p = this.map.alongEntryRoad(entry, 650 - offsetM - i * 28);
      out.push(this.spawn(key, side, p.x, p.z, p.heading));
    });
    for (const key of pkg.passengers) {
      const carrier = out.find((c) => c.passengers.length < c.spec.capacity);
      if (!carrier) throw new Error(`package ${pkg.id}: no room for ${key}`);
      const sq = this.spawn(key, side, carrier.x, carrier.z, carrier.heading);
      sq.carrierId = carrier.id;
      carrier.passengers.push(sq.id);
    }
    if (pkg.grouped) createGroup(this, out, `${++this.sides[side].platoons}. pluton czołgów`);
    return out;
  }

  step(): void {
    const dt = SIM_DT;
    this.time += dt;
    this.tick++;
    for (const u of this.unitList) u.savePrev();
    this.hash.rebuild(this.unitList);
    updateSpotting(this, this.tick);
    if (this.hands) updateHands(this);
    for (const g of [...this.groups.values()]) updateGroup(this, g, dt);
    updateOrders(this, dt);
    if (this.mission?.activeHeliSupports.length) updateMissionAirSupport(this);
    if (this.mission?.convoy && this.tick % 10 === 0) updateConvoy(this, dt * 10);
    if (this.mission?.enemyColumn && this.tick % 10 === 0) updateMissionColumn(this, dt * 10);
    updateInfantryCover(this);
    for (const id of this.repath) {
      const u = this.units.get(id);
      if (u) this.repathNow(u);
    }
    this.repath.clear();
    for (const u of this.unitList) {
      if (u.onMap) updateMovement(this, u, dt);
      updateDigIn(u, dt);
    }
    for (const u of this.unitList) if (u.alive) updateCombat(this, u, dt);
    updateProjectiles(this, dt);
    updateAirstrikes(this, dt);
    updateJamming(this, dt);
    updateDrones(this, dt);
    updateEngineers(this, dt);
    updateSupport(this, dt);
    updateDepots(this);
    updateBases(this, dt);
    updateBattle(this, dt);
    if (this.tick % 300 === 0) this.prune();
  }

  /** Alive squads currently garrisoned inside building `bi`. */
  buildingOccupants(bi: number): Unit[] {
    return this.unitList.filter((u) => u.alive && u.garrison === bi);
  }

  isBuildingWrecked(bi: number): boolean {
    return this.buildings[bi]?.wrecked ?? false;
  }

  /** True when `(x, z)` sits on a wrecked building footprint (and not an intact building). */
  isRubbleAt(x: number, z: number): boolean {
    if (this.map.buildingHeightAt(x, z) <= 0) return false;
    let rubble = false;
    for (const bi of this.map.buildingsNear(x, z, 8)) {
      if (!this.map.pointInBuilding(bi, x, z, 4)) continue;
      if (!this.isBuildingWrecked(bi)) return false;
      rubble = true;
    }
    return rubble;
  }

  coverProtectionAt(x: number, z: number): number {
    if (this.works.length > 0 && workAt(this, x, z)) return FIELD.workProt;
    if (this.isRubbleAt(x, z)) return RUBBLE_COVER_PROT;
    return coverProtection(this.map.coverAt(x, z));
  }

  infantryCoverAt(x: number, z: number): number {
    if (this.works.length > 0 && workAt(this, x, z)) return 0.95;
    if (this.isRubbleAt(x, z)) return RUBBLE_INFANTRY_COVER;
    return this.map.infantryCoverAt(x, z);
  }

  /** Line of sight over terrain, forest, buildings (exact 3D boxes) and smoke. */
  clearLine(ax: number, ay: number, az: number, bx: number, by: number, bz: number, ignoreA = -1, ignoreB = -1): boolean {
    if (!this.map.lineOfSight(ax, ay, az, bx, by, bz, () => 0)) return false;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len > 1e-6) {
      const minA = ignoreA >= 0 ? 4 : 30;
      const steps = Math.max(1, Math.ceil(len / 8));
      let checked: Set<number> | null = null;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const x = ax + dx * t;
        const z = az + dz * t;
        if (this.map.buildingHeightAt(x, z) <= 0) continue;
        for (const bi of this.map.buildingsNear(x, z, 8)) {
          if (bi === ignoreA || bi === ignoreB) continue;
          if (checked?.has(bi)) continue;
          (checked ??= new Set()).add(bi);
          const hitT = segmentVsBuilding(this.map, bi, this.isBuildingWrecked(bi), ax, ay, az, bx, by, bz);
          if (hitT >= 0 && hitT * len > minA) return false;
        }
      }
    }
    return this.smokes.length === 0 || !smokeBlocks(this, ax, ay, az, bx, by, bz);
  }

  emit(e: SimEvent): void {
    this.events.push(e);
  }

  message(side: number, text: string): void {
    this.emit({ t: 'message', side, text });
  }

  requestRepath(u: Unit): void {
    // blocked units ask at most every two seconds
    if (this.tick % 60 === u.id % 60) this.repath.add(u.id);
  }

  private repathNow(u: Unit): void {
    if (u.formationTarget || !u.path) return;
    // on its way out from between houses: a new path would lead it straight back in
    if (this.time < u.squeezeUntil && u.detourPts.length > 0) return;
    const [x, z] = u.path[u.path.length - 1]!;
    this.setPath(u, x, z);
  }

  /** Paths a unit to (x, z); false when there is no way there for it. */
  setPath(u: Unit, x: number, z: number): boolean {
    if (u.isAir) {
      u.path = [[x, z]];
      u.pathIdx = 0;
      return true;
    }
    if (!u.isInfantry) {
      // a point inside a house becomes the nearest free spot beside it
      const free = this.map.pushOutOfBuildings(x, z, Math.max(u.spec.size.l, u.spec.size.w) * 0.45 + 2);
      if (free) {
        x = free.x;
        z = free.z;
      }
      const beside = besideBase(this, x, z, Math.max(u.spec.size.l, u.spec.size.w) * 0.5);
      if (beside) {
        x = beside.x;
        z = beside.z;
      }
    }
    const o = u.orders[0];
    const fast = (o?.kind === 'move' || o?.kind === 'garrison') && o.fast === true;
    const path = this.findPath(this.map.navClass(u.spec.mobility, u.spec.amphibious), u.side, pathRole([u]), u.x, u.z, x, z, fast);
    u.path = path;
    u.pathIdx = 0;
    return path !== null;
  }

  private hasDestroyedBridge(): boolean {
    for (const b of this.bridges) if (b.state === 'destroyed') return true;
    return false;
  }

  /** Clears per-sim nav-cost and threat caches (called when bridge passability changes). */
  invalidateNavCache(): void {
    this.navCostCache = {};
    this.tacticalCostCache = {};
    this.threat.invalidateCache();
  }

  /** Navigation cost for `cls`, blocking destroyed bridge spans for this sim without mutating `map`. */
  navCostFor(cls: NavClass): Float32Array {
    if (!this.hasDestroyedBridge()) return this.map.navCost[cls];
    let out = this.navCostCache[cls];
    if (!out) {
      out = new Float32Array(this.map.navCost[cls]);
      blockDestroyedBridgeNav(this.map, this.bridges, out);
      this.navCostCache[cls] = out;
    }
    return out;
  }

  /** Road-free tactical navigation cost for `cls`, blocking destroyed bridge spans for this sim. */
  tacticalNavCostFor(cls: NavClass): Float32Array {
    if (!this.hasDestroyedBridge()) return this.map.tacticalNavCost(cls);
    let out = this.tacticalCostCache[cls];
    if (!out) {
      out = new Float32Array(this.map.tacticalNavCost(cls));
      blockDestroyedBridgeNav(this.map, this.bridges, out);
      this.tacticalCostCache[cls] = out;
    }
    return out;
  }

  /** Cover code at `(x, z)`, treating destroyed bridge spans as deep water. */
  effectiveCoverAt(x: number, z: number): number {
    const c = this.map.coverAt(x, z);
    return c === COVER.BRIDGE && isOnDestroyedBridgeSpan(this, x, z) ? COVER.WATER : c;
  }

  /**
   * Path for a navigation class. Combat vehicles that have known anti-armour guns within 1500 m of
   * the route plan without the road discount and keep out of the guns' reach; supply vehicles keep
   * the roads but also keep out of reach. A fast (run) move uses the plain costs.
   */
  findPath(cls: NavClass, side: number, role: PathRole, ax: number, az: number, bx: number, bz: number, fast: boolean): [number, number][] | null {
    let cost = this.navCostFor(cls);
    if (role !== 'other' && this.threat.hasThreat(this, side)) {
      if (role === 'logistic') cost = this.threat.costFor(this, side, cls, false);
      else if (!fast && this.threat.nearRoute(this, side, ax, az, bx, bz, TACTICAL_RANGE_M)) cost = this.threat.costFor(this, side, cls, true);
    }
    const plain = this.navCostFor(cls);
    const guarded = cost !== plain;
    if (cls !== 'foot' && this.mineFields.length > 0) cost = avoidMines(this, side, cost);
    // vehicles do not cut corners through houses: a shortcut is only taken when the line clears every footprint
    const clear = cls === 'foot' ? undefined : (px: number, pz: number, qx: number, qz: number) => this.map.segmentClearOfBuildings(px, pz, qx, qz, 4);
    let path = this.map.nav.find(cost, ax, az, bx, bz, clear);
    // the guns' reach can shut every way to a goal inside it: then go the plain way rather than not at all
    if (!path && guarded) path = this.map.nav.find(plain, ax, az, bx, bz, clear);
    return path && cls !== 'amphib' ? this.routeOverBridges(ax, az, path) : path;
  }

  /**
   * The nav grid is coarse: a cell that holds a bridge counts as road even where most of it is river,
   * so a pulled line can leave the deck at a bend (two bridge halves meeting mid-river) and the unit
   * stops dead at the water's edge. Where a leg crosses deep water, route it over the nearest bridge's
   * two ends instead.
   */
  private routeOverBridges(ax: number, az: number, path: [number, number][]): [number, number][] {
    const out = path.slice();
    let px = ax;
    let pz = az;
    let guard = 0;
    // from a bridge on to the end that lies on the way, never back to its beginning
    const off = this.endOfDeck(ax, az, out);
    if (off) {
      out.splice(0, off.from, [off.x, off.z]);
      px = off.x;
      pz = off.z;
    }
    for (let k = off ? 1 : 0; k < out.length; k++) {
      const [qx, qz] = out[k]!;
      // a cell-centre waypoint out in the river (not the goal): skip it, the bridge ends replace it
      if (k < out.length - 1 && this.effectiveCoverAt(qx, qz) === COVER.WATER) {
        out.splice(k, 1);
        k--;
        continue;
      }
      const wet = guard < 8 ? this.firstDeepWater(px, pz, qx, qz) : null;
      if (wet) {
        let best = -1;
        let bd = 80;
        for (let i = 0; i < this.map.bridges.length; i++) {
          const b = this.map.bridges[i]!;
          const st = this.bridges.find((s) => s.index === i);
          if (st?.state === 'destroyed') continue;
          // the bridge this leg starts from was just crossed: look for the next one
          if (Math.hypot(b.ax - px, b.az - pz) < 2 || Math.hypot(b.bx - px, b.bz - pz) < 2) continue;
          const d = distToSegment(wet.x, wet.z, b.ax, b.az, b.bx, b.bz);
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
        if (best >= 0) {
          const b = this.map.bridges[best]!;
          const aFirst = Math.hypot(b.ax - px, b.az - pz) <= Math.hypot(b.bx - px, b.bz - pz);
          const e1: [number, number] = aFirst ? [b.ax, b.az] : [b.bx, b.bz];
          const e2: [number, number] = aFirst ? [b.bx, b.bz] : [b.ax, b.az];
          if (Math.hypot(e2[0] - qx, e2[1] - qz) >= 2) {
            guard++;
            // overlapping halves (two decks meeting mid-river): drive straight on to the far end, no U-turn
            if (!this.firstDeepWater(px, pz, e2[0], e2[1])) out.splice(k, 0, e2);
            else out.splice(k, 0, e1, e2);
            k--;
            continue;
          }
        }
      }
      px = qx;
      pz = qz;
    }
    return out;
  }

  /** For a start on a deck with water between it and the way ahead: the bridge's end to leave by, and the first point after it. */
  private endOfDeck(ax: number, az: number, path: readonly [number, number][]): { x: number; z: number; from: number } | null {
    // (shoved to the very edge of the deck counts too)
    if (!this.map.onDeck(ax, az) && this.effectiveCoverAt(ax, az) !== COVER.WATER) return null;
    let from = path.findIndex(([x, z]) => !this.map.onDeck(x, z) && this.effectiveCoverAt(x, z) !== COVER.WATER);
    if (from < 0) from = path.length - 1;
    const [tx, tz] = path[from]!;
    if (this.map.onDeck(tx, tz) || !this.firstDeepWater(ax, az, tx, tz)) return null;
    const i = this.map.bridges.findIndex((b) => distToSegment(ax, az, b.ax, b.az, b.bx, b.bz) < DECK_HALF_M + 4);
    if (i < 0 || this.bridges.find((s) => s.index === i)?.state === 'destroyed') return null;
    const b = this.map.bridges[i]!;
    // the end from which it goes on dry, else the shorter way
    const way = (x: number, z: number) => Math.hypot(x - ax, z - az) + Math.hypot(tx - x, tz - z) + (this.firstDeepWater(x, z, tx, tz) ? 500 : 0);
    return way(b.ax, b.az) <= way(b.bx, b.bz) ? { x: b.ax, z: b.az, from } : { x: b.bx, z: b.bz, from };
  }

  /** First point (3 m steps) on the line a to b over deep water, or null when the line stays dry. */
  private firstDeepWater(ax: number, az: number, bx: number, bz: number): { x: number; z: number } | null {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(d / 3);
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      if (this.effectiveCoverAt(x, z) === COVER.WATER) return { x, z };
    }
    return null;
  }

  pathArrived(u: Unit): void {
    const o = u.orders[0];
    if (o && o.kind === 'move') {
      if (o.facing !== undefined && u.orders.length === 1) u.wantHeading = o.facing;
      u.orders.shift();
      if (u.orders[0]) this.startOrder(u);
    }
  }

  /** Begins the unit's current order: plans the path it needs. */
  startOrder(u: Unit): void {
    const o = u.orders[0];
    if (!o) {
      u.path = null;
      return;
    }
    if (o.kind === 'move' || o.kind === 'unload' || o.kind === 'rearm' || o.kind === 'garrison' || o.kind === 'mine' || o.kind === 'dig') {
      if (u.garrison >= 0 && (o.kind !== 'garrison' || o.targetId !== u.garrison)) exitBuilding(this, u, o.x, o.z);
      if (!this.setPath(u, o.x, o.z) && u.side === (this.playerSide ?? 0)) this.message(u.side, `${u.spec.short}: brak przejazdu`);
    }
    // attack and embark re-plan as their targets move (orders.ts)
  }

  destroy(u: Unit, catastrophic: boolean, killerSide: number): void {
    if (!u.alive) return;
    u.alive = false;
    u.garrison = -1;
    u.diedAt = this.time;
    u.speed = 0;
    u.path = null;
    u.orders = [];
    this.sides[u.side as Side].losses++;
    if (killerSide !== u.side && (killerSide === 0 || killerSide === 1)) {
      this.sides[killerSide].kills++;
      creditAttacker(this, u.side, killXp(u.spec.cls));
    }
    if (u.groupId >= 0) leaveGroup(this, u);
    for (const w of u.weapons) w.guiding = -1;
    // survivors bail out of a dead carrier
    for (const pid of u.passengers) {
      const sq = this.units.get(pid);
      if (!sq) continue;
      for (const s of sq.soldiers) if (s.alive && this.rng.next() < (catastrophic ? 0.7 : 0.35)) s.alive = false;
      sq.carrierId = -1;
      sq.x = sq.prevX = u.x - Math.sin(u.heading) * 8;
      sq.z = sq.prevZ = u.z - Math.cos(u.heading) * 8;
      sq.y = sq.prevY = this.map.groundY(sq.x, sq.z);
      if (sq.men === 0) {
        sq.alive = false;
        sq.diedAt = this.time;
      }
    }
    u.passengers = [];
    this.emit({ t: 'death', unitId: u.id, catastrophic, x: u.x, z: u.z });
    if (u.side === 0 || u.side === 1) this.message(u.side, `Stracono: ${u.spec.short}`);
    onHaulDestroyed(this, u);
  }

  /** Removes a unit that surrendered: intact, non-burning, passengers surrender with it, emits 'surrender'. */
  surrender(u: Unit, captorSide: number): void {
    if (!u.alive) return;
    u.alive = false;
    u.surrendered = true;
    u.garrison = -1;
    u.diedAt = this.time;
    u.speed = 0;
    u.burning = 0;
    u.path = null;
    u.orders = [];
    u.formationTarget = null;
    this.sides[u.side as Side].losses++;
    if (captorSide !== u.side && (captorSide === 0 || captorSide === 1)) this.sides[captorSide].kills++;
    if (u.groupId >= 0) leaveGroup(this, u);
    for (const w of u.weapons) w.guiding = -1;
    for (const pid of u.passengers) {
      const sq = this.units.get(pid);
      if (!sq || !sq.alive) continue;
      sq.alive = false;
      sq.surrendered = true;
      sq.carrierId = -1;
      sq.garrison = -1;
      sq.diedAt = this.time;
      sq.speed = 0;
      sq.path = null;
      sq.orders = [];
      sq.formationTarget = null;
      if (sq.groupId >= 0) leaveGroup(this, sq);
      for (const w of sq.weapons) w.guiding = -1;
    }
    u.passengers = [];
    this.emit({ t: 'surrender', unitId: u.id, x: u.x, z: u.z });
  }

  /** Removes a unit that escaped the battlefield: no death/wreck/burn/kill credit; passengers escape with it. */
  escape(u: Unit): number {
    if (!u.alive) return 0;
    let count = 1;
    if (u.carrierId >= 0) {
      const carrier = this.units.get(u.carrierId);
      if (carrier) carrier.passengers = carrier.passengers.filter((id) => id !== u.id);
      u.carrierId = -1;
    }
    u.alive = false;
    u.escaped = true;
    u.garrison = -1;
    u.diedAt = this.time;
    u.speed = 0;
    u.burning = 0;
    u.path = null;
    u.orders = [];
    u.formationTarget = null;
    if (u.groupId >= 0) leaveGroup(this, u);
    for (const w of u.weapons) w.guiding = -1;
    for (const pid of u.passengers) {
      const sq = this.units.get(pid);
      if (!sq || !sq.alive) continue;
      count++;
      sq.alive = false;
      sq.escaped = true;
      sq.carrierId = -1;
      sq.garrison = -1;
      sq.diedAt = this.time;
      sq.speed = 0;
      sq.burning = 0;
      sq.path = null;
      sq.orders = [];
      sq.formationTarget = null;
      if (sq.groupId >= 0) leaveGroup(this, sq);
      for (const w of sq.weapons) w.guiding = -1;
    }
    u.passengers = [];
    return count;
  }

  /** Drops squads killed long ago from the update lists (wrecks of vehicles stay). */
  private prune(): void {
    this.unitList = this.unitList.filter((u) => u.alive || !u.isInfantry || this.time - u.diedAt < 30);
    for (const [id, u] of this.units) if (!u.alive && u.isInfantry && this.time - u.diedAt >= 30) this.units.delete(id);
  }

  sideUnits(side: number): Unit[] {
    return this.unitList.filter((u) => u.alive && u.side === side);
  }
}
