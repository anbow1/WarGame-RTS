// Campaign mission runtime: force spawning, objective tracking, win/loss rules and save state.

import { EDGE_MARGIN_M, MAP_HALF_M, PACKAGES, packagesFor, type Package, type Side, SPEC, WATER_LEVEL_M } from '../config';
import { isEngaging } from '../sim/combat';
import { launchLancetDrone, launchOffmapFpvDrone } from '../sim/drones';
import { createGroup } from '../sim/groups';
import { checkDepotSpottingAlarm, type DepotState, depotRadius } from '../sim/depots';
import { orderMove, orderStop, orderUnload } from '../sim/orders';
import type { Sim } from '../sim/sim';
import { isCounterBatteryReady, isRevealedArtillery } from '../sim/spotting';
import { type Unit, weaponCanEngage } from '../sim/unit';
import { applyMissionFloor } from './campaignSave';
import { type ConvoyPlain, ConvoyState } from './convoy';
import { missionById } from './missions';
import { findFreeSpot } from './placement';
import { PLAYER_PKG, resolveForceSpec } from './roles';
import type { CampaignDifficulty, CarriedUnit, EnemySupply, ForceDef, MissionDef, Place } from './types';

export type ObjectiveStatus = 'active' | 'done' | 'failed';

export interface ObjectiveProgress {
  id: string;
  status: ObjectiveStatus;
  clearTimer: number;
}

export interface ActiveBombardment {
  weapon: 'mortar' | 'howitzer' | 'mlrs';
  side: Side;
  x: number;
  z: number;
  radius: number;
  until: number;
  nextShotAt: number;
}

export interface PendingWave {
  unitIds: number[];
  route: { x: number; z: number }[];
  target: { x: number; z: number };
}

export interface PendingAmbush {
  unitId: number;
  triggerRange: number;
  holdSeconds: number;
  retreatStrength: number;
  retreatTo: { x: number; z: number };
}

export interface ReserveGroup {
  unitIds: number[];
  delay: number;
  dispatched: boolean;
  targetDepotId: string | null;
  messageSent: boolean;
}

export interface PatrolGroup {
  unitIds: number[];
  route: { x: number; z: number }[];
  waypointIdx: number;
  divertOnAlarm: boolean;
  diverted: boolean;
  targetDepotId: string | null;
  lastCombatAt: number;
  inCombat: boolean;
}

export interface AirSupportState {
  kind: 'apache';
  usesLeft: number;
  cooldown: number;
  readyAt: number;
}

export interface ActiveHeliSupport {
  unitId: number;
  side: Side;
  tx: number;
  tz: number;
  exitX: number;
  exitZ: number;
  phase: 'inbound' | 'onStation' | 'egress';
  stationUntil: number;
}

export interface MissionSaveData {
  defId: string;
  playerFaction: 'pl' | 'nato';
  difficulty?: CampaignDifficulty;
  campaign?: boolean;
  toppedUp?: boolean;
  objectives: ObjectiveProgress[];
  startIds: number[];
  startVehicleIds: number[];
  result: -1 | 0 | 1;
  failReason: string;
  firedTriggers?: string[];
  bombardments?: ActiveBombardment[];
  pendingWaves?: PendingWave[];
  pendingAmbushes?: PendingAmbush[];
  reserves?: ReserveGroup[];
  patrols?: PatrolGroup[];
  airSupport?: AirSupportState | null;
  activeHeliSupports?: ActiveHeliSupport[];
  enemyAmmoScale?: number;
  convoy?: ConvoyPlain | null;
  alarmAt?: number | null;
  alarmDepotId?: string | null;
}

export class MissionState {
  defId: string;
  playerFaction: 'pl' | 'nato';
  difficulty: CampaignDifficulty;
  campaign = false;
  toppedUp = false;
  objectives: ObjectiveProgress[];
  startIds: number[];
  startVehicleIds: number[];
  /** -1 = running, 1 = won, 0 = lost */
  result: -1 | 0 | 1 = -1;
  failReason = '';
  firedTriggers: string[] = [];
  bombardments: ActiveBombardment[] = [];
  pendingWaves: PendingWave[] = [];
  pendingAmbushes: PendingAmbush[] = [];
  reserves: ReserveGroup[] = [];
  patrols: PatrolGroup[] = [];
  airSupport: AirSupportState | null = null;
  activeHeliSupports: ActiveHeliSupport[] = [];
  enemyAmmoScale = 1;
  convoy: ConvoyState | null = null;
  /** Sim time when an enemy depot first took damage or spotted an intruder, and which depot triggered it (for AI reserve reaction). */
  alarmAt: number | null = null;
  alarmDepotId: string | null = null;
  /** In-memory definition reference so custom/test missions work even if not in global MISSIONS. */
  readonly def?: MissionDef;

  constructor(
    defId: string,
    playerFaction: 'pl' | 'nato',
    objectives: ObjectiveProgress[],
    startIds: number[],
    startVehicleIds: number[],
    difficulty: CampaignDifficulty = 'normal',
    def?: MissionDef,
  ) {
    this.defId = defId;
    this.playerFaction = playerFaction;
    this.difficulty = difficulty;
    this.objectives = objectives;
    this.startIds = startIds;
    this.startVehicleIds = startVehicleIds;
    this.def = def;
  }

  /** True when `unitId` belongs to a mission-controlled reserve or patrol group. */
  isManagedEnemyUnit(unitId: number): boolean {
    for (const r of this.reserves) {
      if (r.unitIds.includes(unitId)) return true;
    }
    for (const p of this.patrols) {
      if (p.unitIds.includes(unitId)) return true;
    }
    return false;
  }

  toPlain(): MissionSaveData {
    return {
      defId: this.defId,
      playerFaction: this.playerFaction,
      difficulty: this.difficulty,
      ...(this.campaign ? { campaign: true } : {}),
      ...(this.toppedUp ? { toppedUp: true } : {}),
      objectives: this.objectives.map((o) => ({ ...o })),
      startIds: [...this.startIds],
      startVehicleIds: [...this.startVehicleIds],
      result: this.result,
      failReason: this.failReason,
      firedTriggers: [...this.firedTriggers],
      bombardments: this.bombardments.map((b) => ({ ...b })),
      pendingWaves: this.pendingWaves.map((w) => ({
        unitIds: [...w.unitIds],
        route: w.route.map((p) => ({ ...p })),
        target: { ...w.target },
      })),
      ...(this.pendingAmbushes.length > 0 ? { pendingAmbushes: this.pendingAmbushes.map((a) => ({ ...a, retreatTo: { ...a.retreatTo } })) } : {}),
      ...(this.reserves.length > 0 ? { reserves: this.reserves.map((r) => ({ ...r, unitIds: [...r.unitIds] })) } : {}),
      ...(this.patrols.length > 0 ? { patrols: this.patrols.map((p) => ({ ...p, unitIds: [...p.unitIds], route: p.route.map((pt) => ({ ...pt })) })) } : {}),
      ...(this.airSupport ? { airSupport: { ...this.airSupport } } : {}),
      ...(this.activeHeliSupports.length > 0 ? { activeHeliSupports: this.activeHeliSupports.map((h) => ({ ...h })) } : {}),
      ...(this.enemyAmmoScale !== 1 ? { enemyAmmoScale: this.enemyAmmoScale } : {}),
      ...(this.convoy ? { convoy: this.convoy.toPlain() } : {}),
      ...(this.alarmAt !== null ? { alarmAt: this.alarmAt } : {}),
      ...(this.alarmDepotId !== null ? { alarmDepotId: this.alarmDepotId } : {}),
    };
  }

  static fromPlain(data: MissionSaveData): MissionState {
    const st = new MissionState(
      data.defId,
      data.playerFaction,
      data.objectives.map((o) => ({ id: o.id, status: o.status, clearTimer: o.clearTimer })),
      [...data.startIds],
      [...data.startVehicleIds],
      data.difficulty ?? 'normal',
    );
    st.campaign = Boolean(data.campaign);
    st.toppedUp = Boolean(data.toppedUp);
    st.result = data.result;
    st.failReason = data.failReason ?? '';
    st.firedTriggers = [...(data.firedTriggers ?? [])];
    st.bombardments = (data.bombardments ?? []).map((b) => ({ ...b }));
    st.pendingWaves = (data.pendingWaves ?? []).map((w) => ({
      unitIds: [...w.unitIds],
      route: w.route.map((p) => ({ ...p })),
      target: { ...w.target },
    }));
    st.pendingAmbushes = (data.pendingAmbushes ?? []).map((a) => ({ ...a, retreatTo: { ...a.retreatTo } }));
    st.reserves = (data.reserves ?? []).map((r) => ({ ...r, unitIds: [...r.unitIds] }));
    st.patrols = (data.patrols ?? []).map((p) => ({ ...p, unitIds: [...p.unitIds], route: p.route.map((pt) => ({ ...pt })) }));
    st.airSupport = data.airSupport ? { ...data.airSupport } : null;
    st.activeHeliSupports = (data.activeHeliSupports ?? []).map((h) => ({ ...h }));
    st.enemyAmmoScale = data.enemyAmmoScale ?? 1;
    st.convoy = data.convoy ? ConvoyState.fromPlain(data.convoy) : null;
    st.alarmAt = data.alarmAt ?? null;
    st.alarmDepotId = data.alarmDepotId ?? null;
    return st;
  }
}

function resolvePlace(sim: Sim, place: Place, side: Side = 0): { x: number; z: number } {
  if ('entry' in place) {
    const entries = sim.map.entries.filter((e) => e.side === side);
    const entry = entries[place.entry % entries.length]!;
    const p = sim.map.alongEntryRoad(entry, 650 - (place.offset ?? 0));
    return { x: p.x, z: p.z };
  }
  if ('site' in place) {
    const site = sim.map.settlements.find((s) => s.name === place.site);
    if (!site) throw new Error(`mission: unknown site ${place.site}`);
    return { x: site.x + place.dx, z: site.z + place.dz };
  }
  return { x: place.x, z: place.z };
}

function spawnForce(sim: Sim, force: ForceDef, side: Side, playerFaction: 'pl' | 'nato'): Unit[] {
  const before = sim.unitList.length;
  const spec = resolveForceSpec(force, playerFaction);
  const pkg = spec.pkg;
  const place = force.at;

  if ('entry' in place) {
    if (pkg && !force.passengers && !force.passengersFor) {
      sim.spawnPackage(pkg, side, place.entry, place.offset ?? 0);
    } else if (spec.units.length > 0) {
      const synthetic: Package = {
        id: pkg?.id ?? 'custom',
        faction: sim.factions[side],
        label: pkg?.label ?? 'custom',
        cost: 0,
        units: spec.units,
        passengers: spec.passengers,
        grouped: pkg?.grouped ?? false,
      };
      sim.spawnPackage(synthetic, side, place.entry, place.offset ?? 0);
    }
    return sim.unitList.slice(before);
  }

  const { x: bx, z: bz } = resolvePlace(sim, place, side);
  const heading = force.heading ?? (side === 0 ? Math.PI / 2 : -Math.PI / 2);
  const spacing = force.spacing ?? 25;
  const unitKeys = spec.units;
  const rx = Math.cos(heading);
  const rz = -Math.sin(heading);

  const vehicles: Unit[] = [];
  for (let i = 0; i < unitKeys.length; i++) {
    const key = unitKeys[i]!;
    const uspec = SPEC[key];
    const lat = (i - (unitKeys.length - 1) / 2) * spacing;
    const tx = bx + rx * lat;
    const tz = bz + rz * lat;
    let sx = tx;
    let sz = tz;
    if (uspec.mobility !== 'air') {
      const navCls = sim.map.navClass(uspec.mobility, uspec.amphibious);
      const occupied = sim.unitList.filter((u) => u.onMap);
      const spot = findFreeSpot(sim.map, tx, tz, navCls, occupied, uspec.cls === 'infantry');
      sx = spot.x;
      sz = spot.z;
    }
    vehicles.push(sim.spawn(key, side, sx, sz, heading));
  }

  if (spec.passengers.length > 0) {
    for (const pkey of spec.passengers) {
      const carrier = vehicles.find((c) => c.passengers.length < c.spec.capacity);
      if (!carrier) throw new Error(`force: no room for ${pkey}`);
      const sq = sim.spawn(pkey, side, carrier.x, carrier.z, carrier.heading);
      sq.carrierId = carrier.id;
      carrier.passengers.push(sq.id);
    }
  }

  if (pkg?.grouped) createGroup(sim, vehicles, `${++sim.sides[side].platoons}. pluton czołgów`);
  return sim.unitList.slice(before);
}

export interface SetupMissionOptions {
  carriedUnits?: readonly CarriedUnit[];
  campaign?: boolean;
  skipFloor?: boolean;
  enemySupply?: EnemySupply;
}

function scaleUnitAmmo(u: Unit, ammoScale: number): void {
  if (ammoScale >= 1) return;
  for (const w of u.weapons) {
    if (w.ammo <= 0 || w.spec.ammo >= 9999) continue;
    w.ammo = Math.max(1, Math.floor(w.ammo * ammoScale));
  }
}

function applyCarriedState(u: Unit, cu: CarriedUnit): void {
  if (!u.isInfantry) {
    u.hp = Math.max(0.05, Math.min(u.spec.hp, cu.hp));
    u.immobilized = Boolean(cu.immobilized);
    u.gunDamaged = Boolean(cu.gunDamaged);
  } else {
    const targetMen = Math.max(1, Math.min(u.spec.hp, Math.round(cu.men)));
    for (let i = 0; i < u.soldiers.length; i++) {
      u.soldiers[i]!.alive = i < targetMen;
    }
  }
  for (let i = 0; i < u.weapons.length; i++) {
    const v = cu.ammo[i];
    if (v !== undefined) {
      u.weapons[i]!.ammo = Math.max(0, Math.min(u.weapons[i]!.spec.ammo, v));
    }
  }
  if (cu.smokeLeft !== undefined) u.smokeLeft = Math.max(0, Math.min(u.spec.smoke ?? 0, cu.smokeLeft));
  if (cu.apsLeft !== undefined) u.apsLeft = Math.max(0, Math.min(u.spec.aps?.charges ?? 0, cu.apsLeft));
  if (cu.supplyLeft !== undefined) u.supplyLeft = Math.max(0, Math.min(u.spec.supply ?? 0, cu.supplyLeft));
  if (cu.reconDrones !== undefined) u.reconDrones = Math.max(0, Math.min(u.spec.reconDrones ?? 0, cu.reconDrones));
  if (cu.fpvDrones !== undefined) u.fpvDrones = Math.max(0, Math.min(u.spec.fpvDrones ?? 0, cu.fpvDrones));
}

function spawnCarriedUnits(sim: Sim, units: readonly CarriedUnit[], anchorPlace: Place, side: Side): Unit[] {
  const anchor = resolvePlace(sim, anchorPlace, side);
  const heading = side === 0 ? Math.PI / 2 : -Math.PI / 2;
  const spawnedByIdx = new Map<number, Unit>();
  const clsCount = new Map<string, number>();
  const nextIdx = (k: string) => {
    const n = clsCount.get(k) ?? 0;
    clsCount.set(k, n + 1);
    return n;
  };
  const tanks: Unit[] = [];

  const placeOffset = (cls: string, idx: number): { dx: number; dz: number } => {
    if (cls === 'tank') return { dx: 60 - Math.floor(idx / 3) * 45, dz: 60 + ((idx % 3) - 1) * 35 };
    if (cls === 'ifv') return { dx: 110 - Math.floor(idx / 2) * 45, dz: idx % 2 === 0 ? -80 : 140 };
    if (cls === 'mortar' || cls === 'artillery') return { dx: -180, dz: -40 + idx * 45 };
    if (cls === 'supply') return { dx: -150, dz: 70 + idx * 45 };
    if (cls === 'truck') return { dx: -150, dz: -110 + idx * 45 };
    if (cls === 'aa') return { dx: -70, dz: 115 + idx * 45 };
    return { dx: 90 - Math.floor(idx / 3) * 45, dz: -60 + (idx % 3) * 60 };
  };

  // First pass: spawn non-passenger units (or passengers whose carrier index is out of range).
  const deferredPassengers: number[] = [];
  for (let i = 0; i < units.length; i++) {
    const cu = units[i]!;
    if (cu.carrierIndex !== undefined && cu.carrierIndex >= 0 && cu.carrierIndex < units.length && cu.carrierIndex !== i) {
      deferredPassengers.push(i);
      continue;
    }
    const uspec = SPEC[cu.key];
    let sx: number;
    let sz: number;
    if (uspec.mobility === 'air') {
      const pad = sim.pads[side];
      sx = pad.x;
      sz = pad.z + nextIdx('heli') * 30;
    } else {
      const idx = nextIdx(uspec.cls);
      const off = placeOffset(uspec.cls, idx);
      const tx = anchor.x + off.dx;
      const tz = anchor.z + off.dz;
      const navCls = sim.map.navClass(uspec.mobility, uspec.amphibious);
      const occupied = sim.unitList.filter((u) => u.onMap);
      const spot = findFreeSpot(sim.map, tx, tz, navCls, occupied, uspec.cls === 'infantry');
      sx = spot.x;
      sz = spot.z;
    }
    const u = sim.spawn(cu.key, side, sx, sz, heading);
    applyCarriedState(u, cu);
    spawnedByIdx.set(i, u);
    if (uspec.cls === 'tank') tanks.push(u);
  }

  // Second pass: place passengers inside their carried-over carriers when capacity allows, else on foot.
  for (const i of deferredPassengers) {
    const cu = units[i]!;
    const carrier = cu.carrierIndex !== undefined ? spawnedByIdx.get(cu.carrierIndex) : undefined;
    if (carrier && carrier.alive && carrier.passengers.length < carrier.spec.capacity) {
      const sq = sim.spawn(cu.key, side, carrier.x, carrier.z, carrier.heading);
      applyCarriedState(sq, cu);
      sq.carrierId = carrier.id;
      carrier.passengers.push(sq.id);
      spawnedByIdx.set(i, sq);
    } else {
      const uspec = SPEC[cu.key];
      const idx = nextIdx(uspec.cls);
      const off = placeOffset(uspec.cls, idx);
      const navCls = sim.map.navClass(uspec.mobility, uspec.amphibious);
      const occupied = sim.unitList.filter((u) => u.onMap);
      const spot = findFreeSpot(sim.map, anchor.x + off.dx, anchor.z + off.dz, navCls, occupied, true);
      const sq = sim.spawn(cu.key, side, spot.x, spot.z, heading);
      applyCarriedState(sq, cu);
      spawnedByIdx.set(i, sq);
    }
  }

  if (tanks.length >= 2) {
    createGroup(sim, tanks, `${++sim.sides[side].platoons}. pluton czołgów`);
  }
  return [...spawnedByIdx.values()];
}

/** Walks `distM` metres along a road polyline starting at `entry` (oriented away from `entry`). */
function alongRoadPolyline(road: readonly [number, number][], entry: { x: number; z: number }, distM: number): { x: number; z: number; heading: number } {
  const [ax0, az0] = road[0]!;
  const ordered = Math.hypot(ax0 - entry.x, az0 - entry.z) < 5 ? road : [...road].reverse();
  let left = Math.max(40, distM);
  for (let k = 1; k < ordered.length; k++) {
    const [ax, az] = ordered[k - 1]!;
    const [bx, bz] = ordered[k]!;
    const len = Math.hypot(bx - ax, bz - az);
    if (left <= len && len > 1e-3) {
      const t = left / len;
      return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, heading: Math.atan2(bx - ax, bz - az) };
    }
    left -= len;
  }
  const [x, z] = ordered[ordered.length - 1]!;
  return { x, z, heading: entry.x < 0 ? Math.PI / 2 : -Math.PI / 2 };
}

/** Picks the entry road heading closest to `towards` so convoy columns spawn on the intended branch. */
function pickEntryRoadToward(sim: Sim, entry: { x: number; z: number }, towards: { x: number; z: number }): readonly [number, number][] | null {
  let bestRoad: readonly [number, number][] | null = null;
  let bestScore = Infinity;
  for (const r of sim.map.roads) {
    if (r.length < 2) continue;
    const [ax, az] = r[0]!;
    const [bx, bz] = r[r.length - 1]!;
    if (Math.hypot(ax - entry.x, az - entry.z) >= 5 && Math.hypot(bx - entry.x, bz - entry.z) >= 5) continue;
    const sample = alongRoadPolyline(r, entry, 900);
    const d = Math.hypot(sample.x - towards.x, sample.z - towards.z);
    if (d < bestScore) {
      bestScore = d;
      bestRoad = r;
    }
  }
  return bestRoad;
}

function spawnConvoyUnits(sim: Sim, def: MissionDef, playerSide: Side, playerFaction: 'pl' | 'nato'): ConvoyState | null {
  const convDef = def.convoy;
  if (!convDef) return null;
  const route = convDef.route.map((p) => resolvePlace(sim, p, playerSide));
  const detourRoute = convDef.detourRoute.map((p) => resolvePlace(sim, p, playerSide));
  const destSite = sim.map.settlements.find((s) => s.name === convDef.destination.site);
  if (!destSite) throw new Error(`mission ${def.id}: unknown convoy destination ${convDef.destination.site}`);
  const destination = {
    x: destSite.x + (convDef.destination.dx ?? 0),
    z: destSite.z + (convDef.destination.dz ?? 0),
    radius: convDef.destination.radius,
  };

  const spacing = convDef.spacing ?? 30;
  const truckIds: number[] = [];
  let cargoIdx = 0;

  for (const f of convDef.forces) {
    const spec = resolveForceSpec(f, playerFaction);
    if ('entry' in f.at) {
      const entries = sim.map.entries.filter((e) => e.side === playerSide);
      const entry = entries[f.at.entry % entries.length]!;
      const branch = route[0] ? pickEntryRoadToward(sim, entry, route[0]) : null;
      const leadDist = 420 - (f.at.offset ?? 0);
      for (let i = 0; i < spec.units.length; i++) {
        const key = spec.units[i]!;
        const dist = Math.max(180, leadDist - i * spacing);
        const pos = branch ? alongRoadPolyline(branch, entry, dist) : sim.map.alongEntryRoad(entry, dist);
        const u = sim.spawn(key, playerSide, pos.x, pos.z, pos.heading);
        u.cargo = convDef.cargo?.[cargoIdx] ?? (cargoIdx % 2 === 0 ? 'fuel' : 'ammo');
        cargoIdx++;
        truckIds.push(u.id);
      }
    } else {
      const spawned = spawnForce(sim, f, playerSide, playerFaction);
      for (const u of spawned) {
        if (u.isInfantry) continue;
        u.cargo = convDef.cargo?.[cargoIdx] ?? (cargoIdx % 2 === 0 ? 'fuel' : 'ammo');
        cargoIdx++;
        truckIds.push(u.id);
      }
    }
  }

  return new ConvoyState({
    truckIds,
    route,
    detourRoute,
    destination,
    slowScale: convDef.slowScale,
    normalScale: convDef.normalScale,
    bonusPerExtra: convDef.bonusPerExtra,
  });
}

/** Spawns mission forces, sets starting command points, mission area and MissionState on `sim`. */
export function setupMission(
  sim: Sim,
  def: MissionDef,
  playerFaction: 'pl' | 'nato',
  difficulty: CampaignDifficulty = 'normal',
  options?: SetupMissionOptions,
): MissionState {
  const playerSide = def.playerSide;
  const enemySide = (1 - playerSide) as Side;
  sim.playerSide = playerSide;

  sim.sides[playerSide].points = def.player.points;
  sim.sides[enemySide].points = def.enemy.points;
  sim.area = { ...def.area };

  // Ensure objectives exist if Sim was constructed without the mission parameter.
  if (sim.objectives.length === 0) {
    const seen = new Set<string>();
    for (const obj of def.objectives) {
      if (obj.kind !== 'capture' && obj.kind !== 'clear' && obj.kind !== 'hold') continue;
      if (seen.has(obj.site)) continue;
      seen.add(obj.site);
      const site = sim.map.settlements.find((s) => s.name === obj.site);
      if (site) sim.objectives.push({ site, owner: -1, control: 0, contested: false });
    }
  }

  // Defended sites begin under enemy control; hold sites begin under player control.
  for (const o of sim.objectives) {
    if (def.enemy.defendSites.includes(o.site.name)) {
      o.owner = enemySide;
      o.control = enemySide === 0 ? 1 : -1;
    } else if (def.objectives.some((obj) => obj.kind === 'hold' && obj.site === o.site.name)) {
      o.owner = playerSide;
      o.control = playerSide === 0 ? 1 : -1;
    }
  }

  const startIds: number[] = [];
  const startVehicleIds: number[] = [];
  let toppedUp = false;
  if (options?.carriedUnits !== undefined) {
    const floorResult = options.skipFloor
      ? { units: [...options.carriedUnits], toppedUp: false }
      : applyMissionFloor(def, options.carriedUnits, playerFaction);
    toppedUp = floorResult.toppedUp;
    const spawned = spawnCarriedUnits(sim, floorResult.units, def.player.carryOverAt ?? { site: 'Lipnik', dx: 0, dz: 0 }, playerSide);
    for (const u of spawned) {
      startIds.push(u.id);
      if (!u.isInfantry) startVehicleIds.push(u.id);
    }
  } else {
    for (const f of def.player.forces) {
      const spawned = spawnForce(sim, f, playerSide, playerFaction);
      for (const u of spawned) {
        startIds.push(u.id);
        if (!u.isInfantry) startVehicleIds.push(u.id);
      }
    }
  }

  const convoy = spawnConvoyUnits(sim, def, playerSide, playerFaction);

  const isCampaign = Boolean(options?.campaign);
  const enemyAmmoScale = def.applyEnemySupply && isCampaign ? Math.max(0, options?.enemySupply?.ammo ?? 1) : 1;

  const pendingAmbushes: PendingAmbush[] = [];
  const reserves: ReserveGroup[] = [];
  const patrols: PatrolGroup[] = [];
  const spawnEnemyForce = (f: ForceDef) => {
    const spawned = spawnForce(sim, f, enemySide, playerFaction);
    if (enemyAmmoScale < 1) {
      for (const u of spawned) scaleUnitAmmo(u, enemyAmmoScale);
    }
    if (f.ambush) {
      const retreatTo = resolvePlace(sim, f.ambush.retreatTo, enemySide);
      for (const u of spawned) {
        u.holdFire = true;
        pendingAmbushes.push({
          unitId: u.id,
          triggerRange: f.ambush.triggerRange,
          holdSeconds: f.ambush.holdSeconds,
          retreatStrength: f.ambush.retreatStrength ?? 0.65,
          retreatTo,
        });
      }
    }
    if (f.reserve) {
      const delay = difficulty === 'hard' && f.reserve.hardDelay !== undefined ? f.reserve.hardDelay : f.reserve.delay;
      reserves.push({
        unitIds: spawned.map((u) => u.id),
        delay,
        dispatched: false,
        targetDepotId: null,
        messageSent: false,
      });
    }
    if (f.patrol && f.patrol.route.length > 0) {
      const route = f.patrol.route.map((p) => resolvePlace(sim, p, enemySide));
      const ground = spawned.filter((u) => u.onMap && !u.isAir);
      let startIdx = 0;
      if (ground.length > 0 && route.length > 1) {
        const cx = ground.reduce((a, u) => a + u.x, 0) / ground.length;
        const cz = ground.reduce((a, u) => a + u.z, 0) / ground.length;
        if (Math.hypot(cx - route[0]!.x, cz - route[0]!.z) <= 55) startIdx = 1;
      }
      patrols.push({
        unitIds: spawned.map((u) => u.id),
        route,
        waypointIdx: startIdx,
        divertOnAlarm: Boolean(f.patrol.divertOnAlarm),
        diverted: false,
        targetDepotId: null,
        lastCombatAt: -100,
        inCombat: false,
      });
      if (ground.length > 0) {
        const wp = route[startIdx]!;
        orderMove(sim, ground, wp.x, wp.z, { fast: true, aggressive: true });
      }
    }
  };
  for (const f of def.enemy.forces) spawnEnemyForce(f);
  if (difficulty === 'hard') {
    for (const f of def.enemy.hardForces ?? []) spawnEnemyForce(f);
  }

  sim.depots = (def.depots ?? []).map((d) => {
    const pt = resolvePlace(sim, d.at, enemySide);
    const knownTo: [boolean, boolean] = [enemySide === 0, enemySide === 1];
    return {
      id: d.id,
      kind: d.kind,
      side: enemySide,
      x: pt.x,
      y: sim.map.groundY(pt.x, pt.z),
      z: pt.z,
      rotation: d.rotation ?? 0,
      hp: d.hp,
      maxHp: d.hp,
      destroyed: false,
      radius: depotRadius(d.kind),
      label: d.label,
      knownTo,
      destroyedAt: -1,
      ...(d.campaignSupply ? { campaignSupply: true } : {}),
    };
  });

  const objectives: ObjectiveProgress[] = def.objectives.map((o) => ({
    id: o.id,
    status: 'active',
    clearTimer: 0,
  }));

  const state = new MissionState(def.id, playerFaction, objectives, startIds, startVehicleIds, difficulty, def);
  state.campaign = isCampaign;
  state.toppedUp = toppedUp;
  state.convoy = convoy;
  state.pendingAmbushes = pendingAmbushes;
  state.reserves = reserves;
  state.patrols = patrols;
  state.enemyAmmoScale = enemyAmmoScale;
  if (def.support?.air) {
    const uses = difficulty === 'hard' && def.support.air.hardUses !== undefined
      ? def.support.air.hardUses
      : def.support.air.uses;
    state.airSupport = {
      kind: def.support.air.kind,
      usesLeft: uses,
      cooldown: def.support.air.cooldown,
      readyAt: 0,
    };
  }
  sim.mission = state;
  return state;
}

/** Allowed shop packages for `side` in a mission (filtered by player roles), or all faction packages. */
export function missionPackages(sim: Sim, side: Side): Package[] {
  if (!sim.mission) return packagesFor(sim.factions[side]);
  const def = missionById(sim.mission.defId);
  if (!def || side !== def.playerSide) return packagesFor(sim.factions[side]);
  const faction = sim.mission.playerFaction;
  const out: Package[] = [];
  for (const role of def.player.roles) {
    const id = PLAYER_PKG[role][faction];
    const pkg = PACKAGES.find((p) => p.id === id);
    if (pkg) out.push(pkg);
  }
  return out;
}

/** Called once per second from updateBattle when `sim.mission` is active. */
export function updateMission(sim: Sim): void {
  const state = sim.mission;
  if (!state || state.result !== -1 || sim.winner >= 0) return;
  const def = state.def ?? missionById(state.defId);
  if (!def) return;

  const playerSide = def.playerSide;
  const enemySide = (1 - playerSide) as Side;
  sim.playerSide = playerSide;
  const startVehSet = new Set(state.startVehicleIds);

  for (const objDef of def.objectives) {
    const prog = state.objectives.find((o) => o.id === objDef.id);
    if (!prog) continue;
    const prev = prog.status;

    if (objDef.kind === 'capture') {
      const ob = sim.objectives.find((o) => o.site.name === objDef.site);
      prog.status = ob && ob.owner === playerSide ? 'done' : 'active';
      if (prev !== 'done' && prog.status === 'done') {
        sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
      }
    } else if (objDef.kind === 'clear') {
      if (prog.status !== 'done') {
        const site = sim.map.settlements.find((s) => s.name === objDef.site);
        const radius = objDef.radius ?? (site ? site.r + 150 : 450);
        const hold = objDef.holdSeconds ?? 20;
        const enemiesPresent = site
          ? sim.unitList.some(
              (u) => u.onMap && u.side === enemySide && !u.isAir && Math.hypot(u.x - site.x, u.z - site.z) <= radius,
            )
          : false;
        if (!enemiesPresent) {
          prog.clearTimer += 1;
          if (prog.clearTimer >= hold) {
            prog.status = 'done';
            sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
          }
        } else {
          prog.clearTimer = 0;
        }
      }
    } else if (objDef.kind === 'hold') {
      const ob = sim.objectives.find((o) => o.site.name === objDef.site);
      if (ob && ob.owner === enemySide) {
        prog.status = 'failed';
        state.result = 0;
        state.failReason = `Nieprzyjaciel zajął ${objDef.site}.`;
        sim.winner = enemySide;
        sim.message(playerSide, `Cel nieudany: ${objDef.label}`);
        sim.message(playerSide, `Misja nieudana: ${state.failReason}`);
        return;
      }
      if (prog.status === 'active' && sim.time >= objDef.seconds && ob && ob.owner === playerSide) {
        prog.status = 'done';
        sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
      }
    } else if (objDef.kind === 'buildings') {
      if (prog.status === 'active') {
        const site = sim.map.settlements.find((s) => s.name === objDef.site);
        if (site) {
          const zx = site.x + objDef.dx;
          const zz = site.z + objDef.dz;
          const bit = 1 << playerSide;
          const wreckedGarrison = sim.map.buildings.some(
            (b, bi) =>
              Math.hypot(b.x - zx, b.z - zz) <= objDef.radius &&
              sim.isBuildingWrecked(bi) &&
              ((sim.buildings[bi]?.garrisonMask ?? 0) & bit) !== 0,
          );
          if (wreckedGarrison) {
            prog.status = 'failed';
            sim.message(playerSide, `Cel nieudany: ${objDef.label}`);
          }
        }
      }
    } else if (objDef.kind === 'preserve') {
      if (prog.status !== 'failed') {
        let deadVehicles = 0;
        for (const id of state.startVehicleIds) {
          const u = sim.units.get(id);
          if (!u || !u.alive) deadVehicles++;
        }
        for (const u of sim.unitList) {
          if (u.side === playerSide && !u.isInfantry && !u.alive && !startVehSet.has(u.id)) {
            deadVehicles++;
          }
        }
        if (deadVehicles >= objDef.maxVehicleLosses) {
          prog.status = 'failed';
          sim.message(playerSide, `Cel nieudany: ${objDef.label}`);
        }
      }
    } else if (objDef.kind === 'escort') {
      const convoy = state.convoy;
      if (convoy) {
        const arrivedSet = new Set(convoy.arrivedIds);
        const arrived = convoy.arrivedIds.length;
        const aliveMovable = convoy.truckIds.filter((id) => {
          if (arrivedSet.has(id)) return false;
          const u = sim.units.get(id);
          return Boolean(u && u.alive && !u.immobilized);
        }).length;
        const possible = arrived + aliveMovable;
        if (possible < objDef.required) {
          if (prog.status !== 'failed') {
            prog.status = 'failed';
            sim.message(playerSide, `Cel nieudany: ${objDef.label}`);
          }
          if (objDef.primary) {
            state.result = 0;
            state.failReason = `Zbyt mało ciężarówek może jeszcze dotrzeć (${possible}/${objDef.required}).`;
            sim.winner = enemySide;
            sim.message(playerSide, `Misja nieudana: ${state.failReason}`);
            return;
          }
        } else if (arrived >= objDef.required && prog.status !== 'done') {
          prog.status = 'done';
          sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
        }
      }
    } else if (objDef.kind === 'destroy') {
      const targetIds = new Set(objDef.depots);
      const req = objDef.required ?? objDef.depots.length;
      const destroyedCount = sim.depots.filter((d) => targetIds.has(d.id) && d.destroyed).length;
      if (destroyedCount >= req && prog.status !== 'done') {
        prog.status = 'done';
        sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
      }
    }
  }

  // Victory: every primary objective is done (for escort missions, wait while movable trucks are still finishing the drive unless time expires).
  const primaries = def.objectives.filter((o) => o.primary);
  const allPrimariesDone =
    primaries.length > 0 &&
    primaries.every((o) => state.objectives.find((p) => p.id === o.id)?.status === 'done');
  const convoyStillDriving = Boolean(
    state.convoy &&
      state.convoy.truckIds.some((id) => {
        if (state.convoy!.arrivedIds.includes(id)) return false;
        const u = sim.units.get(id);
        return Boolean(u && u.alive && !u.immobilized);
      }),
  );
  const waitingForMoreDepots =
    def.fail.timeLimit !== undefined &&
    def.objectives.some(
      (o) =>
        o.kind === 'destroy' &&
        o.winAtTimeout &&
        o.depots.some((id) => !sim.depots.find((d) => d.id === id)?.destroyed),
    );
  const timeUp = def.fail.timeLimit !== undefined && sim.time > def.fail.timeLimit;
  if (allPrimariesDone && ((!convoyStillDriving && !waitingForMoreDepots) || timeUp)) {
    for (const objDef of def.objectives) {
      if (objDef.kind !== 'preserve' && objDef.kind !== 'buildings') continue;
      const prog = state.objectives.find((p) => p.id === objDef.id);
      if (prog && prog.status === 'active') {
        prog.status = 'done';
        sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
      }
    }
    state.result = 1;
    sim.winner = playerSide;
    sim.message(playerSide, 'Misja zakończona sukcesem!');
    return;
  }

  // Defeat: time limit exceeded or excessive losses among starting units.
  if (timeUp) {
    state.result = 0;
    state.failReason = 'Przekroczono limit czasu misji.';
    sim.winner = enemySide;
    sim.message(playerSide, `Misja nieudana: ${state.failReason}`);
    return;
  }

  if (def.fail.maxLossFraction !== undefined && state.startIds.length > 0) {
    let deadStart = 0;
    for (const id of state.startIds) {
      const u = sim.units.get(id);
      if (!u || !u.alive) deadStart++;
    }
    if (deadStart / state.startIds.length > def.fail.maxLossFraction) {
      state.result = 0;
      state.failReason = 'Zbyt duże straty własne.';
      sim.winner = enemySide;
      sim.message(playerSide, `Misja nieudana: ${state.failReason}`);
      return;
    }
  }

  checkDepotSpottingAlarm(sim);
  updateReserves(sim, state, playerSide);
  updatePatrols(sim, state);
  runTriggers(sim, def, state, playerSide, enemySide);
  updateBombardments(sim, state);
}

function runTriggers(sim: Sim, def: MissionDef, state: MissionState, playerSide: Side, enemySide: Side): void {
  if (!def.events || def.events.length === 0) return;
  const fired = new Set(state.firedTriggers);
  for (const trig of def.events) {
    if (fired.has(trig.id)) continue;
    if (trig.hardOnly && state.difficulty !== 'hard') continue;
    const when = trig.when;
    let ready = false;
    if (when.kind === 'time') {
      ready = sim.time >= when.seconds;
    } else if (when.kind === 'objective') {
      ready = state.objectives.find((o) => o.id === when.id)?.status === 'done';
    } else if (when.kind === 'distance') {
      const pt = resolvePlace(sim, when.to, playerSide);
      const who = when.who ?? (state.convoy ? 'convoy' : 'player');
      const candidates =
        who === 'convoy' && state.convoy
          ? state.convoy.truckIds
              .map((id) => sim.units.get(id))
              .filter((u): u is Unit => Boolean(u && u.alive && u.onMap))
          : sim.unitList.filter((u) => u.alive && u.onMap && u.side === playerSide && !u.isAir);
      ready = candidates.some((u) => Math.hypot(u.x - pt.x, u.z - pt.z) <= when.maxDist);
    }
    if (!ready) continue;

    state.firedTriggers.push(trig.id);
    fired.add(trig.id);

    for (const action of trig.actions) {
      if (action.kind === 'message') {
        sim.message(playerSide, action.text);
      } else if (action.kind === 'reinforce') {
        const spawned: Unit[] = [];
        for (const f of action.forces) {
          spawned.push(...spawnForce(sim, f, playerSide, state.playerFaction));
        }
        const ground = spawned.filter((u) => u.onMap && !u.isAir);
        if (ground.length > 0) {
          let rx: number;
          let rz: number;
          if (action.rally) {
            ({ x: rx, z: rz } = resolvePlace(sim, action.rally, playerSide));
          } else {
            const first = action.forces[0]?.at;
            const entries = sim.map.entries.filter((e) => e.side === playerSide);
            const entry = first && 'entry' in first ? entries[first.entry % entries.length]! : entries[0]!;
            rx = entry.x + (playerSide === 0 ? 450 : -450);
            rz = entry.z;
          }
          orderMove(sim, ground, rx, rz);
        }
      } else if (action.kind === 'wave') {
        const wave = action.wave;
        const unitIds: number[] = [];
        const allForces = state.difficulty === 'hard' && wave.hardForces
          ? [...wave.forces, ...wave.hardForces]
          : wave.forces;
        for (const f of allForces) {
          const spawned = spawnForce(sim, f, enemySide, state.playerFaction);
          for (const u of spawned) {
            if (state.enemyAmmoScale < 1) scaleUnitAmmo(u, state.enemyAmmoScale);
            unitIds.push(u.id);
          }
        }
        const route = (wave.route ?? []).map((p) => resolvePlace(sim, p, enemySide));
        let target: { x: number; z: number };
        if (typeof wave.target === 'string') {
          const site = sim.map.settlements.find((s) => s.name === wave.target);
          if (!site) throw new Error(`mission: unknown wave target site ${wave.target}`);
          target = { x: site.x, z: site.z };
        } else if (wave.target) {
          target = resolvePlace(sim, wave.target, enemySide);
        } else {
          const ob = sim.objectives[0]?.site;
          target = ob ? { x: ob.x, z: ob.z } : { x: 0, z: 0 };
        }
        state.pendingWaves.push({ unitIds, route, target });

        if (wave.fpvDrones && wave.fpvDrones > 0) {
          const anchor = unitIds.map((id) => sim.units.get(id)).find((u) => u && u.onMap);
          const fromX = anchor ? anchor.x : route[0]?.x ?? target.x + 1200;
          const fromZ = anchor ? anchor.z : route[0]?.z ?? target.z;
          const seenTargets = sim.unitList
            .filter(
              (u) =>
                u.onMap &&
                u.side === playerSide &&
                !u.isAir &&
                !u.isInfantry &&
                u.visibleTo[enemySide] &&
                isCounterBatteryReady(sim, u, enemySide),
            )
            .sort((a, b) => (isRevealedArtillery(sim, b, enemySide) ? 1 : 0) - (isRevealedArtillery(sim, a, enemySide) ? 1 : 0));
          for (let i = 0; i < wave.fpvDrones; i++) {
            const pick = seenTargets.length > 0 ? seenTargets[i % seenTargets.length]! : null;
            const tx = pick ? pick.x : target.x + (sim.rng.next() - 0.5) * 200;
            const tz = pick ? pick.z : target.z + (sim.rng.next() - 0.5) * 200;
            launchOffmapFpvDrone(sim, enemySide, fromX, fromZ + (i - (wave.fpvDrones - 1) / 2) * 30, tx, tz, pick?.id ?? -1);
          }
        }
      } else if (action.kind === 'fpvWave') {
        const count = state.difficulty === 'hard' && action.hardCount !== undefined ? action.hardCount : action.count;
        const from = resolvePlace(sim, action.from, enemySide);
        const fallbackPt = action.target
          ? resolvePlace(sim, action.target, playerSide)
          : state.convoy?.destination ?? { x: 0, z: 0 };

        if (action.lancet) {
          const aaTargets = sim.unitList.filter(
            (u) => u.onMap && u.side === playerSide && u.spec.cls === 'aa',
          );
          const fallbackVehs =
            aaTargets.length > 0
              ? aaTargets
              : sim.unitList.filter((u) => u.onMap && u.side === playerSide && !u.isAir && !u.isInfantry);
          for (let i = 0; i < count; i++) {
            const pick = fallbackVehs.length > 0 ? fallbackVehs[i % fallbackVehs.length]! : null;
            const tx = pick ? pick.x : fallbackPt.x;
            const tz = pick ? pick.z : fallbackPt.z;
            launchLancetDrone(sim, enemySide, from.x, from.z + (i - (count - 1) / 2) * 40, tx, tz, pick?.id ?? -1);
          }
        } else {
          const arrivedSet = new Set(state.convoy?.arrivedIds ?? []);
          const convoyTargets =
            action.preferConvoy && state.convoy
              ? state.convoy.truckIds
                  .filter((id) => !arrivedSet.has(id))
                  .map((id) => sim.units.get(id))
                  .filter((u): u is Unit => Boolean(u && u.alive && u.onMap))
              : [];
          const otherTargets = sim.unitList.filter(
            (u) => u.onMap && u.side === playerSide && !u.isAir && !u.isInfantry,
          );
          const pool = convoyTargets.length > 0 ? convoyTargets : otherTargets;
          for (let i = 0; i < count; i++) {
            const pick = pool.length > 0 ? pool[i % pool.length]! : null;
            const tx = pick ? pick.x : fallbackPt.x + (sim.rng.next() - 0.5) * 160;
            const tz = pick ? pick.z : fallbackPt.z + (sim.rng.next() - 0.5) * 160;
            launchOffmapFpvDrone(
              sim,
              enemySide,
              from.x + i * 140,
              from.z + (i - (count - 1) / 2) * 35,
              tx,
              tz,
              pick?.id ?? -1,
              { preferConvoy: action.preferConvoy, seekerRange: 1400, lockWithoutSpot: true },
            );
          }
        }
      } else if (action.kind === 'bombardment') {
        const pt = resolvePlace(sim, action.at, enemySide);
        state.bombardments.push({
          weapon: action.weapon,
          side: enemySide,
          x: pt.x,
          z: pt.z,
          radius: action.radius,
          until: sim.time + action.duration,
          nextShotAt: sim.time,
        });
      }
    }
  }
}

function updateBombardments(sim: Sim, state: MissionState): void {
  if (state.bombardments.length === 0) return;
  const mortarRound = SPEC.chosta.weapons[0]!.round!;
  const howitzerRound = SPEC.msta.weapons[0]!.round!;
  const mlrsRound = SPEC.tornado.weapons[0]!.round!;
  for (const b of state.bombardments) {
    while (sim.time <= b.until && sim.time >= b.nextShotAt) {
      if (b.weapon === 'mortar') {
        for (let i = 0; i < 3; i++) {
          const ang = sim.rng.next() * Math.PI * 2;
          const r = Math.sqrt(sim.rng.next()) * b.radius;
          sim.shells.push({
            x: b.x + Math.cos(ang) * r,
            z: b.z + Math.sin(ang) * r,
            t: sim.time + 3.5 + i * 0.7 + sim.rng.next() * 0.8,
            side: b.side,
            round: mortarRound,
            topPen: 25,
            size: 0.9,
            warned: false,
          });
        }
        b.nextShotAt += 6;
      } else if (b.weapon === 'howitzer') {
        for (let i = 0; i < 3; i++) {
          const ang = sim.rng.next() * Math.PI * 2;
          const r = Math.sqrt(sim.rng.next()) * b.radius;
          sim.shells.push({
            x: b.x + Math.cos(ang) * r,
            z: b.z + Math.sin(ang) * r,
            t: sim.time + 4.5 + i * 1.1 + sim.rng.next() * 0.8,
            side: b.side,
            round: howitzerRound,
            topPen: 60,
            size: 1.5,
            warned: false,
          });
        }
        b.nextShotAt += 8;
      } else {
        const ang = sim.rng.next() * Math.PI * 2;
        const r = Math.sqrt(sim.rng.next()) * b.radius;
        sim.shells.push({
          x: b.x + Math.cos(ang) * r,
          z: b.z + Math.sin(ang) * r,
          t: sim.time + 4.5 + sim.rng.next() * 0.8,
          side: b.side,
          round: mlrsRound,
          topPen: 90,
          size: 1.8,
          warned: false,
        });
        b.nextShotAt += 1;
      }
    }
  }
  state.bombardments = state.bombardments.filter((b) => sim.time <= b.until);
}

const PATROL_RESUME_DELAY_S = 20;
const PATROL_WAYPOINT_REACH_M = 55;
const MISSION_HELI_RADIUS_M = 600;
const MISSION_HELI_STATION_S = 45;
const MISSION_HELI_ARRIVE_M = 450;
const MISSION_HELI_EXIT_M = 60;

function resolveAlarmDepot(sim: Sim, state: MissionState): DepotState | null {
  return (
    (state.alarmDepotId ? sim.depots.find((d) => d.id === state.alarmDepotId) : undefined) ??
    sim.depots.find((d) => !d.destroyed) ??
    sim.depots[0] ??
    null
  );
}

function unitInCombat(sim: Sim, u: Unit): boolean {
  if (isEngaging(sim, u)) return true;
  if (u.firedAt >= 0 && sim.time - u.firedAt < 1.5) return true;
  for (const id of u.los) {
    const t = sim.units.get(id);
    if (!t || !t.onMap || t.side === u.side || !t.visibleTo[u.side]) continue;
    const d = Math.hypot(t.x - u.x, t.z - u.z, t.y - u.y);
    if (u.weapons.some((w) => w.ammo > 0 && weaponCanEngage(w.spec, t) && d <= (t.isAir ? w.spec.airRange : w.spec.range))) {
      return true;
    }
  }
  return false;
}

function updateReserves(sim: Sim, state: MissionState, playerSide: Side): void {
  if (state.alarmAt === null || state.reserves.length === 0) return;
  const depot = resolveAlarmDepot(sim, state);
  if (!depot) return;

  for (const r of state.reserves) {
    if (sim.time < state.alarmAt + r.delay) continue;
    const units = r.unitIds
      .map((id) => sim.units.get(id))
      .filter((u): u is Unit => Boolean(u && u.alive && u.onMap));
    if (units.length === 0) continue;
    const ground = units.filter((u) => !u.isAir);

    if (!r.dispatched) {
      r.dispatched = true;
      r.targetDepotId = depot.id;
      if (ground.length > 0) orderMove(sim, ground, depot.x, depot.z, { fast: true, aggressive: true });
      if (!r.messageSent && units.some((u) => u.visibleTo[playerSide])) {
        r.messageSent = true;
        sim.message(playerSide, 'Wykryto ruch odwodu wroga!');
      }
      continue;
    }

    if (r.targetDepotId !== depot.id) {
      r.targetDepotId = depot.id;
      if (ground.length > 0) orderMove(sim, ground, depot.x, depot.z, { fast: true, aggressive: true });
      continue;
    }

    for (const u of ground) {
      if (
        u.passengers.length > 0 &&
        (Math.hypot(u.x - depot.x, u.z - depot.z) <= 350 ||
          (sim.time - u.hitAt < 3 && Math.hypot(u.x - depot.x, u.z - depot.z) <= 550))
      ) {
        orderUnload(sim, [u]);
      } else if (
        u.orders.length === 0 &&
        !u.path &&
        Math.hypot(u.x - depot.x, u.z - depot.z) > 250 &&
        !unitInCombat(sim, u)
      ) {
        orderMove(sim, [u], depot.x, depot.z, { fast: true, aggressive: true });
      }
    }
  }
}

function updatePatrols(sim: Sim, state: MissionState): void {
  if (state.patrols.length === 0) return;
  for (const p of state.patrols) {
    const units = p.unitIds
      .map((id) => sim.units.get(id))
      .filter((u): u is Unit => Boolean(u && u.alive && u.onMap && !u.isAir));
    if (units.length === 0) continue;

    if (p.divertOnAlarm && state.alarmAt !== null) {
      const depot = resolveAlarmDepot(sim, state);
      if (depot) {
        if (!p.diverted || p.targetDepotId !== depot.id) {
          p.diverted = true;
          p.inCombat = false;
          p.targetDepotId = depot.id;
          orderMove(sim, units, depot.x, depot.z, { fast: true, aggressive: true });
        } else {
          for (const u of units) {
            if (
              u.orders.length === 0 &&
              !u.path &&
              Math.hypot(u.x - depot.x, u.z - depot.z) > 250 &&
              !unitInCombat(sim, u)
            ) {
              orderMove(sim, [u], depot.x, depot.z, { fast: true, aggressive: true });
            }
          }
        }
        continue;
      }
    }

    if (p.route.length === 0) continue;

    if (units.some((u) => unitInCombat(sim, u))) {
      p.lastCombatAt = sim.time;
      if (!p.inCombat) {
        p.inCombat = true;
        orderStop(sim, units);
      }
      continue;
    }

    const cx = units.reduce((a, u) => a + u.x, 0) / units.length;
    const cz = units.reduce((a, u) => a + u.z, 0) / units.length;

    if (p.inCombat) {
      if (sim.time - p.lastCombatAt < PATROL_RESUME_DELAY_S) continue;
      p.inCombat = false;
      let bestIdx = 0;
      let bestD = Infinity;
      for (let i = 0; i < p.route.length; i++) {
        const pt = p.route[i]!;
        const d = Math.hypot(pt.x - cx, pt.z - cz);
        if (d < bestD) {
          bestD = d;
          bestIdx = i;
        }
      }
      if (bestD <= PATROL_WAYPOINT_REACH_M && p.route.length > 1) {
        bestIdx = (bestIdx + 1) % p.route.length;
      }
      p.waypointIdx = bestIdx;
      const wp = p.route[p.waypointIdx]!;
      orderMove(sim, units, wp.x, wp.z, { fast: true, aggressive: true });
      continue;
    }

    const wp = p.route[p.waypointIdx % p.route.length]!;
    if (Math.hypot(cx - wp.x, cz - wp.z) <= PATROL_WAYPOINT_REACH_M) {
      p.waypointIdx = (p.waypointIdx + 1) % p.route.length;
      const nextWp = p.route[p.waypointIdx]!;
      orderMove(sim, units, nextWp.x, nextWp.z, { fast: true, aggressive: true });
    } else if (units.every((u) => u.orders.length === 0 && !u.path)) {
      orderMove(sim, units, wp.x, wp.z, { fast: true, aggressive: true });
    }
  }
}

/** Calls mission-defined on-demand AH-64E air support onto `(x, z)` if uses and cooldown allow. */
export function callMissionAirSupport(sim: Sim, side: Side, x: number, z: number): boolean {
  const state = sim.mission;
  if (!state || sim.winner >= 0 || state.result !== -1) return false;
  const def = state.def ?? missionById(state.defId);
  const playerSide = def?.playerSide ?? sim.playerSide ?? 0;
  if (side !== playerSide) return false;
  const air = state.airSupport;
  if (!air || air.usesLeft <= 0 || sim.time < air.readyAt) return false;

  air.usesLeft -= 1;
  air.readyAt = sim.time + air.cooldown;

  const lim = MAP_HALF_M - EDGE_MARGIN_M;
  const tx = Math.max(-lim, Math.min(lim, x));
  const tz = Math.max(-lim, Math.min(lim, z));
  const edgeX = side === 0 ? -lim : lim;
  const edgeZ = tz;
  const heading = Math.atan2(tx - edgeX, tz - edgeZ);

  const u = sim.spawn('ah64', side, edgeX, edgeZ, heading);
  u.aiControlled = true;
  u.holdFire = true;
  u.engageZone = { x: tx, z: tz, radius: MISSION_HELI_RADIUS_M };
  const groundY = Math.max(sim.map.heightAt(edgeX, edgeZ), WATER_LEVEL_M);
  u.y = u.prevY = groundY + (u.spec.flightAlt ?? 35);
  u.altitude = u.y - sim.map.heightAt(edgeX, edgeZ);
  u.orders = [{ kind: 'move', x: tx, z: tz, fast: true }];
  sim.setPath(u, tx, tz);

  state.activeHeliSupports.push({
    unitId: u.id,
    side,
    tx,
    tz,
    exitX: edgeX,
    exitZ: edgeZ,
    phase: 'inbound',
    stationUntil: -1,
  });
  sim.message(side, 'Śmigłowiec AH-64E w drodze');
  return true;
}

function scoreHeliUnitTarget(heli: Unit, t: Unit): number {
  const c = t.spec.cls;
  const base =
    c === 'aa' ? 12 : c === 'tank' ? 10 : c === 'ifv' ? 8 : c === 'artillery' || c === 'mortar' ? 7 : t.armoured ? 6 : 4;
  return (base * (t.isAir ? 0.5 : 1)) / (1 + Math.hypot(t.x - heli.x, t.z - heli.z) / 1500);
}

/** Updates active mission air-support helicopters each tick (inbound -> 45 s on-station attack -> egress & remove). */
export function updateMissionAirSupport(sim: Sim): void {
  const state = sim.mission;
  if (!state || state.activeHeliSupports.length === 0) return;

  const kept: ActiveHeliSupport[] = [];
  for (const s of state.activeHeliSupports) {
    const u = sim.units.get(s.unitId);
    if (!u || !u.alive) continue;

    const missileWeapons = u.weapons.filter((w) => w.spec.kind === 'atgm' || w.spec.kind === 'rocket');
    const outOfMissiles = missileWeapons.length > 0 && missileWeapons.every((w) => w.ammo <= 0);

    if (s.phase === 'inbound') {
      if (Math.hypot(u.x - s.tx, u.z - s.tz) <= MISSION_HELI_ARRIVE_M || (!u.path && u.orders.length === 0)) {
        s.phase = 'onStation';
        s.stationUntil = sim.time + MISSION_HELI_STATION_S;
        u.holdFire = false;
      } else {
        kept.push(s);
        continue;
      }
    }

    if (s.phase === 'onStation') {
      if (sim.time >= s.stationUntil || outOfMissiles) {
        s.phase = 'egress';
        u.holdFire = true;
        u.orders = [{ kind: 'move', x: s.exitX, z: s.exitZ, fast: true }];
        sim.setPath(u, s.exitX, s.exitZ);
        sim.message(s.side, 'Śmigłowiec AH-64E wraca do bazy');
        kept.push(s);
        continue;
      }

      let bestUnit: Unit | null = null;
      let bestScore = 0;
      for (const t of sim.unitList) {
        if (!t.onMap || t.side === s.side || !t.visibleTo[s.side]) continue;
        if (Math.hypot(t.x - s.tx, t.z - s.tz) > MISSION_HELI_RADIUS_M) continue;
        if (!u.canFireAt(t)) continue;
        const sc = scoreHeliUnitTarget(u, t);
        if (sc > bestScore) {
          bestScore = sc;
          bestUnit = t;
        }
      }

      if (bestUnit) {
        u.holdFire = false;
        if (u.orders[0]?.kind !== 'attack' || u.orders[0]?.targetId !== bestUnit.id) {
          u.orders = [{ kind: 'attack', x: bestUnit.x, z: bestUnit.z, targetId: bestUnit.id }];
          u.path = null;
          for (const w of u.weapons) w.retargetIn = 0;
        }
      } else {
        let bestDepot: DepotState | null = null;
        let bestDepotDist = Infinity;
        if (u.canFireAtDepot()) {
          for (const d of sim.depots) {
            if (d.destroyed || d.side === s.side || !d.knownTo[s.side]) continue;
            const dz = Math.hypot(d.x - s.tx, d.z - s.tz);
            if (dz > MISSION_HELI_RADIUS_M) continue;
            const dh = Math.hypot(d.x - u.x, d.z - u.z);
            if (dh < bestDepotDist) {
              bestDepotDist = dh;
              bestDepot = d;
            }
          }
        }
        if (bestDepot) {
          u.holdFire = false;
          if (u.orders[0]?.kind !== 'attack' || u.orders[0]?.targetDepotId !== bestDepot.id) {
            u.orders = [{ kind: 'attack', x: bestDepot.x, z: bestDepot.z, targetDepotId: bestDepot.id }];
            u.path = null;
            for (const w of u.weapons) w.retargetIn = 0;
          }
        } else {
          u.holdFire = true;
          const distCenter = Math.hypot(u.x - s.tx, u.z - s.tz);
          if (distCenter > 120) {
            if (u.orders[0]?.kind !== 'move') {
              u.orders = [{ kind: 'move', x: s.tx, z: s.tz, fast: true }];
              sim.setPath(u, s.tx, s.tz);
            }
          } else if (u.orders[0]?.kind === 'attack') {
            u.orders = [];
            u.path = null;
          }
        }
      }
      kept.push(s);
      continue;
    }

    // phase === 'egress'
    u.holdFire = true;
    const distExit = Math.hypot(u.x - s.exitX, u.z - s.exitZ);
    if (distExit <= MISSION_HELI_EXIT_M || (!u.path && distExit <= 120)) {
      sim.units.delete(u.id);
      sim.unitList = sim.unitList.filter((x) => x.id !== u.id);
      continue;
    }
    if (u.orders.length === 0 && !u.path) {
      u.orders = [{ kind: 'move', x: s.exitX, z: s.exitZ, fast: true }];
      sim.setPath(u, s.exitX, s.exitZ);
    }
    kept.push(s);
  }
  state.activeHeliSupports = kept;
}
