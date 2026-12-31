// Campaign mission runtime: force spawning, objective tracking, win/loss rules and save state.

import { BRIDGE, EDGE_MARGIN_M, FIELD, MAP_HALF_M, MISSION_JETS, type MissionJetId, PACKAGES, type Package, type Side, SPEC, type UnitKey, WATER_LEVEL_M } from '../config';
import { spawnAirstrike } from '../sim/air';
import { packagesOf } from '../sim/armies';
import { type BridgeSimState, initDestructibleBridges } from '../sim/bridges';
import { isEngaging } from '../sim/combat';
import { launchLancetDrone, launchOffmapFpvDrone } from '../sim/drones';
import { setExperience } from '../sim/experience';
import { cannotMove, CARRY_MIN_FUEL, clampFuel, ENEMY_MIN_FUEL, usesFuel } from '../sim/fuel';
import { createGroup } from '../sim/groups';
import { checkDepotSpottingAlarm, type DepotState, depotRadius } from '../sim/depots';
import { orderMove, orderStop, orderUnload } from '../sim/orders';
import type { Sim } from '../sim/sim';
import { isCounterBatteryReady, isRevealedArtillery } from '../sim/spotting';
import { type Unit, weaponCanEngage } from '../sim/unit';
import { type BatteryGun, cloneBatteryGun, updateBatteries } from './battery';
import { applyMissionFloor, unitFloorRole } from './campaignSave';
import { type BreakoutUnitState, updateBreakout } from './breakout';
import { type ConvoyPlain, ConvoyState } from './convoy';
import { columnTrucksLeft, EnemyColumn, type EnemyColumnPlain, updateEnemyColumn } from './enemyColumn';
import { cloneDemolition, type DemolitionState, endDemolition, updateDemolition } from './demolition';
import { missionById } from './missions';
import { clampMorale, DEFAULT_START_MORALE, updateMorale } from './morale';
import { findFreeSpot } from './placement';
import { factionOnSide, PLAYER_PKG, resolveForceSpec } from './roles';
import type { BridgeRef, CampaignDifficulty, CarriedUnit, EnemySupply, ForceDef, MissionDef, ObjectiveDef, Place, WestFaction } from './types';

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

export interface CounterattackGroup {
  unitIds: number[];
  sites: string[];
  /** the player's units this close to the site set it off too (m) */
  within?: number;
  delay: number;
  triggeredAt: number | null;
  targetSite: string | null;
  dispatched: boolean;
}

export interface JetSupportSlotState {
  id: MissionJetId;
  usesLeft: number;
}

export interface AirSupportState {
  kind: 'apache' | 'lancet' | 'jets';
  usesLeft?: number;
  aircraft?: JetSupportSlotState[];
  cooldown: number;
  readyAt: number;
}

function cloneAirSupport(air: AirSupportState): AirSupportState {
  return {
    ...air,
    ...(air.aircraft ? { aircraft: air.aircraft.map((a) => ({ ...a })) } : {}),
  };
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
  /** the western faction of the battle: the player's own, or the opponent when the player is Russia */
  playerFaction: WestFaction;
  difficulty?: CampaignDifficulty;
  enemyHard?: boolean;
  campaign?: boolean;
  toppedUp?: boolean;
  objectives: ObjectiveProgress[];
  startIds: number[];
  startVehicleIds: number[];
  result: -1 | 0 | 1;
  failReason: string;
  phase?: number;
  phaseStartedAt?: number;
  firedTriggers?: string[];
  bombardments?: ActiveBombardment[];
  pendingWaves?: PendingWave[];
  pendingAmbushes?: PendingAmbush[];
  reserves?: ReserveGroup[];
  patrols?: PatrolGroup[];
  counterattacks?: CounterattackGroup[];
  groupStartIds?: Record<string, number[]>;
  capturedOnceSites?: string[];
  recaptureTimers?: Record<string, number>;
  pocketClosed?: boolean;
  pocketAnnounced?: boolean;
  cutOffEnemyCount?: number;
  airSupport?: AirSupportState | null;
  activeHeliSupports?: ActiveHeliSupport[];
  enemyAmmoScale?: number;
  enemyFuelScale?: number;
  convoy?: ConvoyPlain | null;
  enemyColumn?: EnemyColumnPlain | null;
  alarmAt?: number | null;
  alarmDepotId?: string | null;
  prisoners?: number;
  retreatingUnitIds?: number[];
  moraleProcessedDeaths?: number[];
  escaped?: number;
  breakoutFired?: number[];
  breakoutUnits?: BreakoutUnitState[];
  airKillsByKey?: Record<string, number>;
  heliKills?: number;
  batteries?: BatteryGun[];
  demolition?: DemolitionState;
  heldUnitIds?: number[];
  lesson?: number;
}

export class MissionState {
  defId: string;
  /** the western faction of the battle: the player's own, or the opponent when the player is Russia */
  playerFaction: WestFaction;
  difficulty: CampaignDifficulty;
  enemyHard: boolean;
  campaign = false;
  toppedUp = false;
  objectives: ObjectiveProgress[];
  startIds: number[];
  startVehicleIds: number[];
  /** -1 = running, 1 = won, 0 = lost */
  result: -1 | 0 | 1 = -1;
  failReason = '';
  phase = 1;
  phaseStartedAt = 0;
  firedTriggers: string[] = [];
  bombardments: ActiveBombardment[] = [];
  pendingWaves: PendingWave[] = [];
  pendingAmbushes: PendingAmbush[] = [];
  reserves: ReserveGroup[] = [];
  patrols: PatrolGroup[] = [];
  counterattacks: CounterattackGroup[] = [];
  groupStartIds: Record<string, number[]> = {};
  capturedOnceSites: string[] = [];
  recaptureTimers: Record<string, number> = {};
  pocketClosed = false;
  pocketAnnounced = false;
  cutOffEnemyCount = 0;
  airSupport: AirSupportState | null = null;
  activeHeliSupports: ActiveHeliSupport[] = [];
  enemyAmmoScale = 1;
  enemyFuelScale = 1;
  convoy: ConvoyState | null = null;
  enemyColumn: EnemyColumn | null = null;
  /** Sim time when an enemy depot first took damage or spotted an intruder, and which depot triggered it (for AI reserve reaction). */
  alarmAt: number | null = null;
  alarmDepotId: string | null = null;
  prisoners = 0;
  retreatingUnitIds = new Set<number>();
  moraleProcessedDeaths = new Set<number>();
  escaped = 0;
  breakoutFired: number[] = [];
  breakoutUnits: BreakoutUnitState[] = [];
  /** Enemy aircraft and drones brought down by player units, counted per shooter unit key (`airKills` objectives). */
  airKillsByKey: Record<string, number> = {};
  /** Enemy helicopters shot down by player units (`heliKills` objectives). */
  heliKills = 0;
  batteries: BatteryGun[] = [];
  demolition: DemolitionState | null = null;
  /** enemy units that stay where the mission puts them */
  heldUnitIds: number[] = [];
  /** the training mission: index of the current lesson (campaign/training.ts) */
  lesson = 0;
  /** In-memory definition reference so custom/test missions work even if not in global MISSIONS. */
  readonly def?: MissionDef;

  constructor(
    defId: string,
    playerFaction: WestFaction,
    objectives: ObjectiveProgress[],
    startIds: number[],
    startVehicleIds: number[],
    difficulty: CampaignDifficulty = 'normal',
    def?: MissionDef,
    enemyHard: boolean = difficulty === 'hard',
  ) {
    this.defId = defId;
    this.playerFaction = playerFaction;
    this.difficulty = difficulty;
    this.enemyHard = enemyHard;
    this.objectives = objectives;
    this.startIds = startIds;
    this.startVehicleIds = startVehicleIds;
    this.def = def;
  }

  /** True when `unitId` belongs to a mission-controlled reserve, patrol, counter-attack, breakout, or retreating group. */
  isManagedEnemyUnit(unitId: number): boolean {
    if (this.retreatingUnitIds.has(unitId) || this.heldUnitIds.includes(unitId)) return true;
    if (this.batteries.some((g) => g.unitId === unitId)) return true;
    if (this.activeHeliSupports.some((h) => h.unitId === unitId)) return true;
    if (this.enemyColumn?.has(unitId)) return true;
    for (const b of this.breakoutUnits) {
      if (b.unitId === unitId) return true;
    }
    for (const r of this.reserves) {
      if (r.unitIds.includes(unitId)) return true;
    }
    for (const p of this.patrols) {
      if (p.unitIds.includes(unitId)) return true;
    }
    for (const c of this.counterattacks) {
      if (c.unitIds.includes(unitId)) return true;
    }
    return false;
  }

  /** Credits the player's unit `shooter` with bringing down an enemy drone or aircraft (`heli`: a helicopter). */
  creditAirKill(shooter: Unit | undefined, heli = false): void {
    if (!shooter) return;
    const def = this.def ?? missionById(this.defId);
    if (!def || shooter.side !== def.playerSide) return;
    this.airKillsByKey[shooter.key] = (this.airKillsByKey[shooter.key] ?? 0) + 1;
    if (heli) this.heliKills++;
  }

  /** Total air kills credited to units whose key is in `unitKeys`. */
  airKillCount(unitKeys: readonly UnitKey[]): number {
    let n = 0;
    for (const k of unitKeys) n += this.airKillsByKey[k] ?? 0;
    return n;
  }

  toPlain(): MissionSaveData {
    return {
      defId: this.defId,
      playerFaction: this.playerFaction,
      difficulty: this.difficulty,
      enemyHard: this.enemyHard,
      ...(this.campaign ? { campaign: true } : {}),
      ...(this.toppedUp ? { toppedUp: true } : {}),
      objectives: this.objectives.map((o) => ({ ...o })),
      startIds: [...this.startIds],
      startVehicleIds: [...this.startVehicleIds],
      result: this.result,
      failReason: this.failReason,
      ...(this.phase !== 1 ? { phase: this.phase } : {}),
      ...(this.phaseStartedAt !== 0 ? { phaseStartedAt: this.phaseStartedAt } : {}),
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
      ...(this.counterattacks.length > 0
        ? { counterattacks: this.counterattacks.map((c) => ({ ...c, unitIds: [...c.unitIds], sites: [...c.sites] })) }
        : {}),
      ...(Object.keys(this.groupStartIds).length > 0
        ? { groupStartIds: Object.fromEntries(Object.entries(this.groupStartIds).map(([k, v]) => [k, [...v]])) }
        : {}),
      ...(this.capturedOnceSites.length > 0 ? { capturedOnceSites: [...this.capturedOnceSites] } : {}),
      ...(Object.keys(this.recaptureTimers).length > 0 ? { recaptureTimers: { ...this.recaptureTimers } } : {}),
      ...(this.pocketClosed ? { pocketClosed: true } : {}),
      ...(this.pocketAnnounced ? { pocketAnnounced: true } : {}),
      ...(this.cutOffEnemyCount > 0 ? { cutOffEnemyCount: this.cutOffEnemyCount } : {}),
      ...(this.airSupport ? { airSupport: cloneAirSupport(this.airSupport) } : {}),
      ...(this.activeHeliSupports.length > 0 ? { activeHeliSupports: this.activeHeliSupports.map((h) => ({ ...h })) } : {}),
      ...(this.enemyAmmoScale !== 1 ? { enemyAmmoScale: this.enemyAmmoScale } : {}),
      ...(this.enemyFuelScale !== 1 ? { enemyFuelScale: this.enemyFuelScale } : {}),
      ...(this.convoy ? { convoy: this.convoy.toPlain() } : {}),
      ...(this.enemyColumn ? { enemyColumn: this.enemyColumn.toPlain() } : {}),
      ...(this.alarmAt !== null ? { alarmAt: this.alarmAt } : {}),
      ...(this.alarmDepotId !== null ? { alarmDepotId: this.alarmDepotId } : {}),
      ...(this.prisoners > 0 ? { prisoners: this.prisoners } : {}),
      ...(this.retreatingUnitIds.size > 0 ? { retreatingUnitIds: [...this.retreatingUnitIds] } : {}),
      ...(this.moraleProcessedDeaths.size > 0 ? { moraleProcessedDeaths: [...this.moraleProcessedDeaths] } : {}),
      ...(this.escaped > 0 ? { escaped: this.escaped } : {}),
      ...(this.breakoutFired.length > 0 ? { breakoutFired: [...this.breakoutFired] } : {}),
      ...(this.breakoutUnits.length > 0 ? { breakoutUnits: this.breakoutUnits.map((b) => ({ ...b })) } : {}),
      ...(Object.keys(this.airKillsByKey).length > 0 ? { airKillsByKey: { ...this.airKillsByKey } } : {}),
      ...(this.heliKills > 0 ? { heliKills: this.heliKills } : {}),
      ...(this.batteries.length > 0 ? { batteries: this.batteries.map(cloneBatteryGun) } : {}),
      ...(this.demolition ? { demolition: cloneDemolition(this.demolition) } : {}),
      ...(this.heldUnitIds.length > 0 ? { heldUnitIds: [...this.heldUnitIds] } : {}),
      ...(this.lesson > 0 ? { lesson: this.lesson } : {}),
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
      undefined,
      data.enemyHard ?? data.difficulty === 'hard',
    );
    st.campaign = Boolean(data.campaign);
    st.toppedUp = Boolean(data.toppedUp);
    st.result = data.result;
    st.failReason = data.failReason ?? '';
    st.phase = data.phase ?? 1;
    st.phaseStartedAt = data.phaseStartedAt ?? 0;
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
    st.counterattacks = (data.counterattacks ?? []).map((c) => ({ ...c, unitIds: [...c.unitIds], sites: [...c.sites] }));
    st.groupStartIds = Object.fromEntries(
      Object.entries(data.groupStartIds ?? {}).map(([k, v]) => [k, [...v]]),
    );
    st.capturedOnceSites = [...(data.capturedOnceSites ?? [])];
    st.recaptureTimers = { ...(data.recaptureTimers ?? {}) };
    st.pocketClosed = Boolean(data.pocketClosed);
    st.pocketAnnounced = Boolean(data.pocketAnnounced);
    st.cutOffEnemyCount = data.cutOffEnemyCount ?? 0;
    st.airSupport = data.airSupport ? cloneAirSupport(data.airSupport) : null;
    st.activeHeliSupports = (data.activeHeliSupports ?? []).map((h) => ({ ...h }));
    st.enemyAmmoScale = data.enemyAmmoScale ?? 1;
    st.enemyFuelScale = data.enemyFuelScale ?? 1;
    st.convoy = data.convoy ? ConvoyState.fromPlain(data.convoy) : null;
    st.enemyColumn = data.enemyColumn ? EnemyColumn.fromPlain(data.enemyColumn) : null;
    st.alarmAt = data.alarmAt ?? null;
    st.alarmDepotId = data.alarmDepotId ?? null;
    st.prisoners = data.prisoners ?? 0;
    st.retreatingUnitIds = new Set(data.retreatingUnitIds ?? []);
    st.moraleProcessedDeaths = new Set(data.moraleProcessedDeaths ?? []);
    st.escaped = data.escaped ?? 0;
    st.breakoutFired = [...(data.breakoutFired ?? [])];
    st.breakoutUnits = (data.breakoutUnits ?? []).map((b) => ({ ...b }));
    st.airKillsByKey = { ...(data.airKillsByKey ?? {}) };
    st.heliKills = data.heliKills ?? 0;
    st.batteries = (data.batteries ?? []).map(cloneBatteryGun);
    st.demolition = data.demolition ? cloneDemolition(data.demolition) : null;
    st.heldUnitIds = [...(data.heldUnitIds ?? [])];
    st.lesson = data.lesson ?? 0;
    return st;
  }
}

export function resolvePlace(sim: Sim, place: Place, side: Side = 0): { x: number; z: number } {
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

function spawnForce(sim: Sim, force: ForceDef, side: Side, west: WestFaction): Unit[] {
  const before = sim.unitList.length;
  const spec = resolveForceSpec(force, west, factionOnSide(side, west));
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
    const spawned = sim.unitList.slice(before);
    if (force.fuel !== undefined) {
      const startFuel = clampFuel(force.fuel);
      for (const u of spawned) if (usesFuel(u)) u.fuel = startFuel;
    }
    return spawned;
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
  const spawned = sim.unitList.slice(before);
  if (force.fuel !== undefined) {
    const startFuel = clampFuel(force.fuel);
    for (const u of spawned) if (usesFuel(u)) u.fuel = startFuel;
  }
  return spawned;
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

function scaleUnitFuel(u: Unit, fuelScale: number): void {
  if (fuelScale >= 1 || !usesFuel(u)) return;
  u.fuel = Math.max(ENEMY_MIN_FUEL, Math.min(1, u.fuel * fuelScale));
}

function applyCarriedState(u: Unit, cu: CarriedUnit): void {
  setExperience(u, cu.xp);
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
  if (usesFuel(u) && typeof cu.fuel === 'number' && Number.isFinite(cu.fuel)) {
    u.fuel = Math.max(CARRY_MIN_FUEL, clampFuel(cu.fuel));
  }
  if (cu.smokeLeft !== undefined) u.smokeLeft = Math.max(0, Math.min(u.spec.smoke ?? 0, cu.smokeLeft));
  if (cu.apsLeft !== undefined) u.apsLeft = Math.max(0, Math.min(u.spec.aps?.charges ?? 0, cu.apsLeft));
  if (cu.supplyLeft !== undefined) u.supplyLeft = Math.max(0, Math.min(u.spec.supply ?? 0, cu.supplyLeft));
  if (cu.reconDrones !== undefined) u.reconDrones = Math.max(0, Math.min(u.spec.reconDrones ?? 0, cu.reconDrones));
  if (cu.fpvDrones !== undefined) u.fpvDrones = Math.max(0, Math.min(u.spec.fpvDrones ?? 0, cu.fpvDrones));
}

function spawnCarriedUnits(sim: Sim, units: readonly CarriedUnit[], anchorPlace: Place, side: Side, artilleryAt?: Place): Unit[] {
  const anchor = resolvePlace(sim, anchorPlace, side);
  const guns = artilleryAt ? resolvePlace(sim, artilleryAt, side) : null;
  const heading = side === 0 ? Math.PI / 2 : -Math.PI / 2;
  // the tanks stand in front: east of the anchor for the west, west of it for Russia
  const front = side === 0 ? 1 : -1;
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
      while (sim.unitList.some((other) => other.onMap && other.isAir && Math.hypot(other.x - sx, other.z - sz) < 15)) {
        sz += 30;
      }
    } else {
      const idx = nextIdx(uspec.cls);
      const off = placeOffset(uspec.cls, idx);
      const rear = uspec.cls === 'artillery' ? guns : null;
      const tx = rear ? rear.x : anchor.x + off.dx * front;
      const tz = rear ? rear.z + idx * 45 : anchor.z + off.dz;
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
      const spot = findFreeSpot(sim.map, anchor.x + off.dx * front, anchor.z + off.dz, navCls, occupied, true);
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

function spawnConvoyUnits(sim: Sim, def: MissionDef, playerSide: Side, west: WestFaction): ConvoyState | null {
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
    const spec = resolveForceSpec(f, west, factionOnSide(playerSide, west));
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
        if (f.fuel !== undefined && usesFuel(u)) u.fuel = clampFuel(f.fuel);
        u.cargo = convDef.cargo?.[cargoIdx] ?? (cargoIdx % 2 === 0 ? 'fuel' : 'ammo');
        cargoIdx++;
        truckIds.push(u.id);
      }
    } else {
      const spawned = spawnForce(sim, f, playerSide, west);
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

function makeEnemyColumn(sim: Sim, def: MissionDef, enemySide: Side, hard: boolean): EnemyColumn | null {
  const c = def.enemyColumn;
  if (!c) return null;
  const route = c.route.map((p) => resolvePlace(sim, p, enemySide));
  const dest = resolvePlace(sim, { site: c.destination.site, dx: c.destination.dx ?? 0, dz: c.destination.dz ?? 0 }, enemySide);
  return new EnemyColumn({
    queue: c.vehicles
      .filter((v) => hard || !v.hardOnly)
      .map((v) => ({
        role: v.role,
        gap: v.gap ?? 45,
        force: { unitsFor: v.unitsFor, ...(v.passengersFor ? { passengersFor: v.passengersFor } : {}), at: route[0]!, heading: c.heading },
      })),
    departAt: c.departAt,
    convoy: new ConvoyState({ truckIds: [], route, detourRoute: [], destination: { ...dest, radius: c.destination.radius } }),
    cruise: c.cruise,
    haltSeconds: (hard ? c.hardHaltSeconds : undefined) ?? c.haltSeconds ?? 25,
  });
}

/** Runs the enemy column; called three times per second. */
export function updateMissionColumn(sim: Sim, dt: number): void {
  const state = sim.mission;
  const col = state?.enemyColumn;
  if (!state || !col || sim.winner >= 0) return;
  const def = state.def ?? missionById(state.defId);
  if (!def) return;
  const enemySide = (1 - def.playerSide) as Side;
  updateEnemyColumn(
    sim,
    col,
    dt,
    def.playerSide,
    (f) => spawnForce(sim, f, enemySide, state.playerFaction),
    (x, z) => state.bombardments.push({ weapon: 'mortar', side: enemySide, x, z, radius: 110, until: sim.time + 45, nextShotAt: sim.time + 12 }),
  );
}

/** Collects unique settlement names tracked as objectives for a mission. */
export function missionObjectiveSiteNames(def: MissionDef): string[] {
  const seen = new Set<string>();
  const add = (name: string) => {
    if (!seen.has(name)) seen.add(name);
  };
  for (const obj of def.objectives) {
    if (obj.kind === 'capture' || obj.kind === 'clear' || obj.kind === 'hold') {
      add(obj.site);
    } else if (obj.kind === 'encircle') {
      for (const s of obj.sites) add(s);
    }
  }
  if (def.fail.recaptureHold) {
    for (const s of def.fail.recaptureHold.sites) add(s);
  }
  if (def.pocket) {
    for (const s of def.pocket.cutWhenHeld) add(s);
  }
  for (const f of [...def.enemy.forces, ...(def.enemy.hardForces ?? [])]) {
    if (f.counterattack) {
      for (const s of f.counterattack.sites) add(s);
    }
  }
  return [...seen];
}

/** Splits carried-over units round-robin per role across `groupKeys`, keeping embarked passengers with their carriers. */
function splitCarriedUnitsByGroup(units: readonly CarriedUnit[], groupKeys: readonly string[]): Map<string, CarriedUnit[]> {
  const byGroup = new Map<string, CarriedUnit[]>();
  for (const k of groupKeys) byGroup.set(k, []);
  if (groupKeys.length === 0) return byGroup;

  const roleCounter = new Map<string, number>();
  let nextRoleOffset = 0;
  const origIdxToGroupSlot = new Map<number, { group: string; localIdx: number }>();
  const deferredPassengers: number[] = [];

  for (let i = 0; i < units.length; i++) {
    const cu = units[i]!;
    if (cu.carrierIndex !== undefined && cu.carrierIndex >= 0 && cu.carrierIndex < units.length && cu.carrierIndex !== i) {
      deferredPassengers.push(i);
      continue;
    }
    const role = unitFloorRole(cu.key) ?? SPEC[cu.key].cls;
    let count = roleCounter.get(role);
    if (count === undefined) {
      count = nextRoleOffset++;
    }
    roleCounter.set(role, count + 1);
    const group = groupKeys[count % groupKeys.length]!;
    const bucket = byGroup.get(group)!;
    const localIdx = bucket.length;
    const clone: CarriedUnit = { ...cu, ammo: [...cu.ammo] };
    delete clone.carrierIndex;
    bucket.push(clone);
    origIdxToGroupSlot.set(i, { group, localIdx });
  }

  for (const i of deferredPassengers) {
    const cu = units[i]!;
    const slot = cu.carrierIndex !== undefined ? origIdxToGroupSlot.get(cu.carrierIndex) : undefined;
    if (slot) {
      const bucket = byGroup.get(slot.group)!;
      bucket.push({ ...cu, ammo: [...cu.ammo], carrierIndex: slot.localIdx });
    } else {
      const role = unitFloorRole(cu.key) ?? SPEC[cu.key].cls;
      let count = roleCounter.get(role);
      if (count === undefined) count = nextRoleOffset++;
      roleCounter.set(role, count + 1);
      const group = groupKeys[count % groupKeys.length]!;
      const clone: CarriedUnit = { ...cu, ammo: [...cu.ammo] };
      delete clone.carrierIndex;
      byGroup.get(group)!.push(clone);
    }
  }
  return byGroup;
}

const CLASS_STRENGTH: Record<string, number> = {
  tank: 3,
  ifv: 2,
  apc: 1.5,
  infantry: 1,
  aa: 1,
  mortar: 1,
  artillery: 1,
};

/** Computes total combat strength of `keys` weighted by unit class. */
export function forceStrength(keys: readonly UnitKey[]): number {
  let total = 0;
  for (const key of keys) {
    total += CLASS_STRENGTH[SPEC[key].cls] ?? 0;
  }
  return total;
}

/** Spawns mission forces, sets starting command points, mission area and MissionState on `sim`. */
export function setupMission(
  sim: Sim,
  def: MissionDef,
  west: WestFaction,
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
  for (const name of missionObjectiveSiteNames(def)) {
    if (sim.objectives.some((o) => o.site.name === name)) continue;
    const site = sim.map.settlements.find((s) => s.name === name);
    if (site) sim.objectives.push({ site, owner: -1, control: 0, contested: false });
  }

  // Defended sites begin under enemy control; hold sites begin under player control.
  for (const o of sim.objectives) {
    if (def.enemy.defendSites.includes(o.site.name)) {
      o.owner = enemySide;
      o.control = enemySide === 0 ? 1 : -1;
    } else if (
      def.objectives.some((obj) => obj.kind === 'hold' && obj.site === o.site.name && (obj.phase ?? 1) === 1) ||
      (def.pocket?.startHeld && def.pocket.cutWhenHeld.includes(o.site.name))
    ) {
      o.owner = playerSide;
      o.control = playerSide === 0 ? 1 : -1;
    }
  }

  const startIds: number[] = [];
  const startVehicleIds: number[] = [];
  const groupStartIds: Record<string, number[]> = {};
  const recordPlayerUnit = (u: Unit, group: string | null) => {
    if (group !== null) {
      u.missionGroup = group;
      (groupStartIds[group] ??= []).push(u.id);
    }
    startIds.push(u.id);
    if (!u.isInfantry) startVehicleIds.push(u.id);
  };

  let toppedUp = false;
  const carriedSpawnedKeys: UnitKey[] = [];
  if (options?.carriedUnits !== undefined) {
    const floorResult = options.skipFloor
      ? { units: [...options.carriedUnits], toppedUp: false }
      : applyMissionFloor(def, options.carriedUnits, west);
    toppedUp = floorResult.toppedUp;
    const groupEntries = def.player.groupAnchors ? Object.entries(def.player.groupAnchors) : [];
    if (groupEntries.length > 0) {
      const byGroup = splitCarriedUnitsByGroup(
        floorResult.units,
        groupEntries.map(([g]) => g),
      );
      for (const [groupName, anchorPlace] of groupEntries) {
        const share = byGroup.get(groupName) ?? [];
        if (share.length === 0) continue;
        const spawned = spawnCarriedUnits(sim, share, anchorPlace, playerSide);
        for (const u of spawned) {
          recordPlayerUnit(u, groupName);
          carriedSpawnedKeys.push(u.key);
        }
      }
    } else {
      const spawned = spawnCarriedUnits(sim, floorResult.units, def.player.carryOverAt ?? { site: 'Lipnik', dx: 0, dz: 0 }, playerSide, def.player.artilleryAt);
      for (const u of spawned) {
        recordPlayerUnit(u, null);
        carriedSpawnedKeys.push(u.key);
      }
    }
    for (const f of def.player.forces) {
      if (!f.fixed) continue;
      const spawned = spawnForce(sim, f, playerSide, west);
      const grp = f.group ?? null;
      for (const u of spawned) recordPlayerUnit(u, grp);
    }
  } else {
    for (const f of def.player.forces) {
      const spawned = spawnForce(sim, f, playerSide, west);
      const grp = f.group ?? null;
      for (const u of spawned) recordPlayerUnit(u, grp);
    }
  }

  const convoy = spawnConvoyUnits(sim, def, playerSide, west);

  const isCampaign = Boolean(options?.campaign);
  let strengthTriggeredHard = false;
  if (isCampaign && options?.carriedUnits !== undefined && def.enemy.matchStrength !== undefined) {
    const baseKeys: UnitKey[] = [];
    for (const f of def.player.forces) {
      if (f.fixed) continue;
      const spec = resolveForceSpec(f, west, factionOnSide(playerSide, west));
      baseKeys.push(...spec.units, ...spec.passengers);
    }
    const base = forceStrength(baseKeys);
    const carried = forceStrength(carriedSpawnedKeys);
    if (base > 0 && carried / base >= def.enemy.matchStrength) {
      strengthTriggeredHard = true;
    }
  }
  const enemyHard = difficulty === 'hard' || strengthTriggeredHard;
  const enemyAmmoScale = def.applyEnemySupply && isCampaign ? Math.max(0, options?.enemySupply?.ammo ?? 1) : 1;
  const enemyFuelScale = def.applyEnemySupply && isCampaign ? Math.max(0, options?.enemySupply?.fuel ?? 1) : 1;

  const pendingAmbushes: PendingAmbush[] = [];
  const reserves: ReserveGroup[] = [];
  const patrols: PatrolGroup[] = [];
  const counterattacks: CounterattackGroup[] = [];
  const batteries: BatteryGun[] = [];
  const heldUnitIds: number[] = [];
  const spawnEnemyForce = (f: ForceDef) => {
    const spawned = spawnForce(sim, f, enemySide, west);
    if (f.group !== undefined) {
      for (const u of spawned) u.missionGroup = f.group;
    }
    if (def.morale) {
      const startMorale = clampMorale(f.morale ?? def.morale.start ?? DEFAULT_START_MORALE);
      for (const u of spawned) {
        if (!u.isAir) u.morale = startMorale;
      }
    }
    if (enemyAmmoScale < 1) {
      for (const u of spawned) scaleUnitAmmo(u, enemyAmmoScale);
    }
    if (enemyFuelScale < 1) {
      for (const u of spawned) scaleUnitFuel(u, enemyFuelScale);
    }
    if (f.hold) heldUnitIds.push(...spawned.map((u) => u.id));
    if (f.battery) {
      const b = f.battery;
      const interval = enemyHard ? b.hardInterval ?? b.interval : b.interval;
      const watch = { ...resolvePlace(sim, b.watch.at, enemySide), radius: b.watch.radius };
      for (const u of spawned) {
        u.holdFire = true; // fires only the salvos ordered by battery.ts
        batteries.push({
          unitId: u.id,
          positions: b.positions.map((p) => resolvePlace(sim, p, enemySide)),
          at: 0,
          interval,
          // the guns of a battery take turns
          readyAt: interval * (0.5 + 0.5 * batteries.length),
          spent: false,
          salvos: 0,
          watch,
          haltSeconds: b.haltSeconds ?? 25,
        });
      }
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
      const delay = enemyHard && f.reserve.hardDelay !== undefined ? f.reserve.hardDelay : f.reserve.delay;
      reserves.push({
        unitIds: spawned.map((u) => u.id),
        delay,
        dispatched: false,
        targetDepotId: null,
        messageSent: false,
      });
    }
    if (f.counterattack && f.counterattack.sites.length > 0) {
      const delay =
        enemyHard && f.counterattack.hardDelay !== undefined
          ? f.counterattack.hardDelay
          : (f.counterattack.delay ?? 30);
      counterattacks.push({
        unitIds: spawned.map((u) => u.id),
        sites: [...f.counterattack.sites],
        ...(f.counterattack.within !== undefined ? { within: f.counterattack.within } : {}),
        delay,
        triggeredAt: null,
        targetSite: null,
        dispatched: false,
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
  if (enemyHard) {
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

  const ownOnly: [boolean, boolean] = [enemySide === 0, enemySide === 1];
  for (const f of def.fieldWorks?.mines ?? []) {
    if (f.hardOnly && !enemyHard) continue;
    const pt = resolvePlace(sim, f.at, enemySide);
    sim.mineFields.push({ id: sim.nextId++, side: enemySide, x: pt.x, z: pt.z, heading: f.heading, mines: FIELD.mines, knownTo: [...ownOnly] });
  }
  for (const f of def.fieldWorks?.positions ?? []) {
    if (f.hardOnly && !enemyHard) continue;
    const pt = resolvePlace(sim, f.at, enemySide);
    sim.works.push({ id: sim.nextId++, side: enemySide, x: pt.x, z: pt.z, heading: f.heading });
  }

  if (def.bridges?.destructible) {
    initDestructibleBridges(sim, def.bridges.hp ?? BRIDGE.hp);
  }

  const objectives: ObjectiveProgress[] = def.objectives.map((o) => ({
    id: o.id,
    status: 'active',
    clearTimer: 0,
  }));

  const state = new MissionState(def.id, west, objectives, startIds, startVehicleIds, difficulty, def, enemyHard);
  state.campaign = isCampaign;
  state.toppedUp = toppedUp;
  state.convoy = convoy;
  state.enemyColumn = makeEnemyColumn(sim, def, enemySide, enemyHard);
  state.pendingAmbushes = pendingAmbushes;
  state.reserves = reserves;
  state.patrols = patrols;
  state.counterattacks = counterattacks;
  state.batteries = batteries;
  state.heldUnitIds = heldUnitIds;
  if (def.demolition) {
    const d = def.demolition;
    const bridge = resolveBridgeForObjective(sim, d.bridge, enemySide);
    if (!bridge) throw new Error('mission: demolition without a destructible bridge');
    state.demolition = {
      bridge: bridge.index,
      group: d.group,
      at: resolvePlace(sim, d.at, enemySide),
      town: { ...resolvePlace(sim, d.town.at, enemySide), radius: d.town.radius },
      seconds: enemyHard ? d.hardSeconds ?? d.seconds : d.seconds,
      phase: d.phase ?? 1,
      startedAt: null,
      work: 0,
      working: false,
      warned: 0,
      toldAt: -1000,
      homes: sim.unitList.filter((u) => u.side === enemySide && u.missionGroup === d.group).map((u) => ({ id: u.id, x: u.x, z: u.z })),
    };
  }
  state.groupStartIds = groupStartIds;
  state.enemyAmmoScale = enemyAmmoScale;
  state.enemyFuelScale = enemyFuelScale;
  if (def.support?.air) {
    if (def.support.air.kind !== 'jets') {
      const uses = difficulty === 'hard' && def.support.air.hardUses !== undefined
        ? def.support.air.hardUses
        : def.support.air.uses;
      state.airSupport = {
        kind: def.support.air.kind,
        usesLeft: uses,
        cooldown: def.support.air.cooldown,
        readyAt: 0,
      };
    } else {
      state.airSupport = {
        kind: 'jets',
        cooldown: def.support.air.cooldown,
        readyAt: 0,
        aircraft: def.support.air.aircraft.map((a) => ({
          id: a.id,
          usesLeft: difficulty === 'hard' && a.hardUses !== undefined ? a.hardUses : a.uses,
        })),
      };
    }
  }
  sim.mission = state;
  if (enemyHard && difficulty !== 'hard') {
    sim.message(playerSide, 'Wróg widzi siłę twojego zgrupowania i wzmocnił obronę.');
  }
  return state;
}

/** Allowed shop packages for `side` in a mission (filtered by player roles), or all faction packages. */
export function missionPackages(sim: Sim, side: Side): Package[] {
  if (!sim.mission) return packagesOf(sim, side);
  const def = missionById(sim.mission.defId);
  if (!def || side !== def.playerSide) return packagesOf(sim, side);
  const faction = factionOnSide(side, sim.mission.playerFaction);
  const out: Package[] = [];
  for (const role of def.player.roles) {
    const id = PLAYER_PKG[role][faction];
    const pkg = PACKAGES.find((p) => p.id === id);
    if (pkg) out.push(pkg);
  }
  return out;
}

export function isUnitLiving(u: Unit | undefined): boolean {
  return Boolean(u && u.alive && u.hp > 0 && (!u.isInfantry || u.men > 0));
}

/** Resolves a `protect` objective's bridge to a `sim.bridges` entry by index or nearest midpoint. */
export function resolveBridgeForObjective(
  sim: Sim,
  bridge: BridgeRef,
  side: Side = 0,
): BridgeSimState | null {
  if (sim.bridges.length === 0) return null;
  if (typeof bridge === 'number') {
    return sim.bridges.find((b) => b.index === bridge) ?? sim.bridges[bridge] ?? null;
  }
  const pt = resolvePlace(sim, { site: bridge.site, dx: bridge.dx ?? 0, dz: bridge.dz ?? 0 }, side);
  let best: BridgeSimState | null = null;
  let bestD = Infinity;
  for (const b of sim.bridges) {
    const d = Math.hypot(b.x - pt.x, b.z - pt.z);
    if (d < bestD) {
      bestD = d;
      best = b;
    }
  }
  return best;
}

const objPhase = (o: { phase?: number }): number => o.phase ?? 1;

function checkMoraleObjectives(sim: Sim, def: MissionDef, state: MissionState, playerSide: Side, enemySide: Side): void {
  for (const objDef of def.objectives) {
    if (objPhase(objDef) > state.phase) continue;
    if (objDef.kind !== 'eliminate' && objDef.kind !== 'prisoners') continue;
    const prog = state.objectives.find((o) => o.id === objDef.id);
    if (!prog || prog.status === 'done') continue;
    if (objDef.kind === 'eliminate') {
      const remaining = sim.unitList.filter(
        (u) => u.side === enemySide && isUnitLiving(u) && u.missionGroup === objDef.group,
      ).length;
      if (remaining === 0) {
        prog.status = 'done';
        sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
      }
    } else if (state.prisoners >= objDef.required) {
      prog.status = 'done';
      sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
    }
  }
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

  updateBatteries(sim, state.batteries, playerSide);
  const charges = state.demolition;
  if (charges && charges.phase === state.phase) updateDemolition(sim, charges, sim.bridges.find((b) => b.index === charges.bridge), playerSide);

  for (const objDef of def.objectives) {
    const pNum = objPhase(objDef);
    if (pNum > state.phase) continue;
    const prog = state.objectives.find((o) => o.id === objDef.id);
    if (!prog) continue;
    if (pNum < state.phase && prog.status === 'done') continue;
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
        const cx = (site?.x ?? 0) + (objDef.dx ?? 0);
        const cz = (site?.z ?? 0) + (objDef.dz ?? 0);
        const present = (side: Side) =>
          sim.unitList.some((u) => u.onMap && u.side === side && !u.isAir && Math.hypot(u.x - cx, u.z - cz) <= radius);
        const enemiesPresent = site ? present(enemySide) : false;
        if (!enemiesPresent && (!objDef.occupy || present(playerSide))) {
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
      const baseTime = pNum > 1 ? state.phaseStartedAt : 0;
      if (prog.status === 'active' && sim.time + 1e-6 >= baseTime + objDef.seconds && ob && ob.owner === playerSide) {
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
    } else if (objDef.kind === 'encircle') {
      if (prog.status !== 'done') {
        const allHeld =
          objDef.sites.length > 0 &&
          objDef.sites.every((name) => sim.objectives.find((o) => o.site.name === name)?.owner === playerSide);
        if (allHeld) {
          prog.clearTimer += 1;
          if (prog.clearTimer >= objDef.seconds) {
            prog.status = 'done';
            sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
          }
        } else {
          prog.clearTimer = 0;
        }
      }
    } else if (objDef.kind === 'groupLosses') {
      if (prog.status !== 'failed') {
        for (const ids of Object.values(state.groupStartIds)) {
          if (ids.length === 0) continue;
          let dead = 0;
          for (const id of ids) {
            if (!isUnitLiving(sim.units.get(id))) dead++;
          }
          if (dead / ids.length > objDef.maxFraction) {
            prog.status = 'failed';
            sim.message(playerSide, `Cel nieudany: ${objDef.label}`);
            break;
          }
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
          return Boolean(u && u.alive && !cannotMove(u));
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
    } else if (objDef.kind === 'airKills') {
      if (prog.status !== 'done' && state.airKillCount(objDef.unitKeys) >= objDef.required) {
        prog.status = 'done';
        sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
      }
    } else if (objDef.kind === 'interdict') {
      const col = state.enemyColumn;
      if (col) {
        if (col.through > objDef.maxThrough) {
          if (prog.status !== 'failed') {
            prog.status = 'failed';
            sim.message(playerSide, `Cel nieudany: ${objDef.label}`);
          }
          if (objDef.primary) {
            state.result = 0;
            state.failReason = `Przedarło się za dużo ciężarówek (${col.through}).`;
            sim.winner = enemySide;
            sim.message(playerSide, `Misja nieudana: ${state.failReason}`);
            return;
          }
        } else if (prog.status !== 'done' && col.through + columnTrucksLeft(sim, col) <= objDef.maxThrough) {
          prog.status = 'done';
          sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
        }
      }
    } else if (objDef.kind === 'heliKills') {
      if (prog.status !== 'done' && state.heliKills >= objDef.required) {
        prog.status = 'done';
        sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
      }
    } else if (objDef.kind === 'protect') {
      if (prog.status === 'active') {
        const br = resolveBridgeForObjective(sim, objDef.bridge, playerSide);
        if (br && br.state === 'destroyed') {
          prog.status = 'failed';
          state.result = 0;
          state.failReason = 'Most został zniszczony.';
          sim.winner = enemySide;
          sim.message(playerSide, `Cel nieudany: ${objDef.label}`);
          sim.message(playerSide, `Misja nieudana: ${state.failReason}`);
          return;
        }
      }
    }
  }
  checkMoraleObjectives(sim, def, state, playerSide, enemySide);

  updatePocket(sim, def, state, playerSide, enemySide);
  if (def.morale) {
    updateMorale(sim, def, state, playerSide, enemySide);
    checkMoraleObjectives(sim, def, state, playerSide, enemySide);
  }
  if (def.breakout) {
    updateBreakout(sim, def, state, playerSide, enemySide);
    checkMoraleObjectives(sim, def, state, playerSide, enemySide);
  }

  if (def.fail.maxEscaped !== undefined && state.escaped > def.fail.maxEscaped) {
    state.result = 0;
    state.failReason = 'Z kotła wyrwało się zbyt wielu wrogów';
    sim.winner = enemySide;
    sim.message(playerSide, `Misja nieudana: ${state.failReason}`);
    return;
  }

  // Phase advancement and victory: check current phase primaries first.
  const phaseSet = new Set<number>([1]);
  for (const p of def.phases ?? []) phaseSet.add(p.phase);
  for (const o of def.objectives) phaseSet.add(objPhase(o));
  const phases = [...phaseSet].sort((a, b) => a - b);
  const nextPhase = phases.find((p) => p > state.phase);
  const currentPhaseDef = def.phases?.find((p) => p.phase === state.phase);

  const isSatisfied = (o: ObjectiveDef) => {
    const prog = state.objectives.find((p) => p.id === o.id);
    if (!prog) return false;
    return o.kind === 'protect' ? prog.status !== 'failed' : prog.status === 'done';
  };
  const currentPrimaries = def.objectives.filter((o) => o.primary && objPhase(o) === state.phase);
  const hasNonProtectCurrent = currentPrimaries.some((o) => o.kind !== 'protect');
  const currentPrimariesDone =
    currentPrimaries.length > 0 &&
    (hasNonProtectCurrent || currentPrimaries.every((o) => state.objectives.find((p) => p.id === o.id)?.status === 'done')) &&
    currentPrimaries.every(isSatisfied);
  const earlierPrimariesDone = def.objectives
    .filter((o) => o.primary && objPhase(o) < state.phase)
    .every(isSatisfied);

  const convoyStillDriving = Boolean(
    state.convoy &&
      state.convoy.truckIds.some((id) => {
        if (state.convoy!.arrivedIds.includes(id)) return false;
        const u = sim.units.get(id);
        return Boolean(u && u.alive && !cannotMove(u));
      }),
  ) || Boolean(state.enemyColumn && columnTrucksLeft(sim, state.enemyColumn) > 0);
  const waitingForMoreDepots =
    def.fail.timeLimit !== undefined &&
    def.objectives.some(
      (o) =>
        o.kind === 'destroy' &&
        o.winAtTimeout &&
        o.depots.some((id) => !sim.depots.find((d) => d.id === id)?.destroyed),
    );
  const timeUp = def.fail.timeLimit !== undefined && sim.time > def.fail.timeLimit;

  let advancedPhase = false;
  if (nextPhase !== undefined) {
    if (currentPrimariesDone) {
      for (const objDef of def.objectives) {
        if (objPhase(objDef) !== state.phase || objDef.kind !== 'protect') continue;
        const prog = state.objectives.find((p) => p.id === objDef.id);
        if (prog && prog.status === 'active') {
          prog.status = 'done';
          sim.message(playerSide, `Cel osiągnięty: ${objDef.label}`);
        }
      }
      if (state.demolition?.phase === state.phase) endDemolition(sim, state.demolition, playerSide);
      state.phase = nextPhase;
      state.phaseStartedAt = sim.time;
      const nextPhaseDef = def.phases?.find((p) => p.phase === nextPhase);
      if (nextPhaseDef?.message) {
        sim.message(playerSide, nextPhaseDef.message);
      }
      advancedPhase = true;
    }
  } else if (
    currentPrimariesDone &&
    earlierPrimariesDone &&
    ((!convoyStillDriving && !waitingForMoreDepots) || timeUp)
  ) {
    for (const objDef of def.objectives) {
      if (objDef.kind !== 'preserve' && objDef.kind !== 'buildings' && objDef.kind !== 'groupLosses' && objDef.kind !== 'protect') {
        continue;
      }
      if (objPhase(objDef) > state.phase) continue;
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

  // Defeat: phase time limit exceeded, mission time limit exceeded, excessive losses, recaptured site held, or wiped group.
  if (
    !advancedPhase &&
    currentPhaseDef?.timeLimit !== undefined &&
    sim.time - state.phaseStartedAt > currentPhaseDef.timeLimit + 1e-6
  ) {
    state.result = 0;
    state.failReason = 'Nie zdążono wykonać zadań fazy.';
    sim.winner = enemySide;
    sim.message(playerSide, `Misja nieudana: ${state.failReason}`);
    return;
  }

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

  if (def.fail.recaptureHold) {
    const { sites, seconds } = def.fail.recaptureHold;
    for (const siteName of sites) {
      const ob = sim.objectives.find((o) => o.site.name === siteName);
      if (!ob) continue;
      if (ob.owner === playerSide) {
        if (!state.capturedOnceSites.includes(siteName)) state.capturedOnceSites.push(siteName);
        state.recaptureTimers[siteName] = 0;
      } else if (ob.owner === enemySide && state.capturedOnceSites.includes(siteName)) {
        const next = (state.recaptureTimers[siteName] ?? 0) + 1;
        state.recaptureTimers[siteName] = next;
        if (next >= seconds) {
          state.result = 0;
          state.failReason = `Wróg odbił ${siteName} i utrzymał go.`;
          sim.winner = enemySide;
          sim.message(playerSide, `Misja nieudana: ${state.failReason}`);
          return;
        }
      } else {
        state.recaptureTimers[siteName] = 0;
      }
    }
  }

  if (def.fail.groupDestroyed) {
    for (const [grp, ids] of Object.entries(state.groupStartIds)) {
      if (ids.length === 0) continue;
      if (!ids.some((id) => isUnitLiving(sim.units.get(id)))) {
        const name = def.player.groupNames?.[grp] ?? grp;
        state.result = 0;
        state.failReason = `Zgrupowanie ${name} zostało rozbite.`;
        sim.winner = enemySide;
        sim.message(playerSide, `Misja nieudana: ${state.failReason}`);
        return;
      }
    }
  }

  checkDepotSpottingAlarm(sim);
  updateReserves(sim, state, playerSide);
  updateCounterattacks(sim, state, playerSide);
  updatePatrols(sim, state);
  runTriggers(sim, def, state, playerSide, enemySide);
  updateBombardments(sim, state);
}

function runTriggers(sim: Sim, def: MissionDef, state: MissionState, playerSide: Side, enemySide: Side): void {
  if (!def.events || def.events.length === 0) return;
  const fired = new Set(state.firedTriggers);
  for (const trig of def.events) {
    if (fired.has(trig.id)) continue;
    if (trig.phase !== undefined && trig.phase > state.phase) continue;
    if (trig.hardOnly && state.difficulty !== 'hard') continue;
    const when = trig.when;
    let ready = false;
    if (when.kind === 'time') {
      ready = sim.time >= when.seconds;
    } else if (when.kind === 'phase') {
      ready = state.phase === when.phase && sim.time + 1e-6 >= state.phaseStartedAt + (when.delay ?? 0);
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
        const allForces = state.enemyHard && wave.hardForces
          ? [...wave.forces, ...wave.hardForces]
          : wave.forces;
        for (const f of allForces) {
          const spawned = spawnForce(sim, f, enemySide, state.playerFaction);
          const startMorale = def.morale ? clampMorale(f.morale ?? def.morale.start ?? DEFAULT_START_MORALE) : null;
          for (const u of spawned) {
            if (f.group !== undefined) u.missionGroup = f.group;
            if (startMorale !== null && !u.isAir) u.morale = startMorale;
            if (state.enemyAmmoScale < 1) scaleUnitAmmo(u, state.enemyAmmoScale);
            if (state.enemyFuelScale < 1) scaleUnitFuel(u, state.enemyFuelScale);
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
      } else if (action.kind === 'heliRaid') {
        const count = state.enemyHard ? action.hardCount ?? action.count : action.count;
        const at = resolvePlace(sim, action.at, enemySide);
        for (let i = 0; i < count; i++) launchHeliSortie(sim, state, enemySide, at.x, at.z + (i - (count - 1) / 2) * (action.spacing ?? 260));
      } else if (action.kind === 'fpvWave') {
        const count = state.enemyHard && action.hardCount !== undefined ? action.hardCount : action.count;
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
      .filter((u): u is Unit => Boolean(u && u.alive && u.onMap && !state.retreatingUnitIds.has(u.id)));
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

function updateCounterattacks(sim: Sim, state: MissionState, playerSide: Side): void {
  if (state.counterattacks.length === 0) return;
  for (const c of state.counterattacks) {
    if (c.triggeredAt === null) {
      const captured = c.sites.find((name) => {
        if (sim.objectives.find((o) => o.site.name === name)?.owner === playerSide) return true;
        const near = c.within;
        const s = near === undefined ? undefined : sim.map.settlements.find((p) => p.name === name);
        return s !== undefined && sim.unitList.some((u) => u.side === playerSide && u.alive && u.onMap && !u.isAir && Math.hypot(u.x - s.x, u.z - s.z) < near!);
      });
      if (captured) {
        c.triggeredAt = sim.time;
        c.targetSite = captured;
      }
    }
    if (c.triggeredAt === null || c.targetSite === null) continue;
    if (sim.time + 1e-6 < c.triggeredAt + c.delay) continue;

    const site = sim.map.settlements.find((s) => s.name === c.targetSite);
    if (!site) continue;
    const units = c.unitIds
      .map((id) => sim.units.get(id))
      .filter((u): u is Unit => Boolean(u && u.alive && u.onMap && !state.retreatingUnitIds.has(u.id)));
    if (units.length === 0) continue;
    const ground = units.filter((u) => !u.isAir);

    if (!c.dispatched) {
      c.dispatched = true;
      if (ground.length > 0) orderMove(sim, ground, site.x, site.z, { fast: true, aggressive: true });
      sim.message(playerSide, `Wróg kontratakuje na ${c.targetSite}!`);
      continue;
    }

    for (const u of ground) {
      if (
        u.passengers.length > 0 &&
        (Math.hypot(u.x - site.x, u.z - site.z) <= 350 ||
          (sim.time - u.hitAt < 3 && Math.hypot(u.x - site.x, u.z - site.z) <= 550))
      ) {
        orderUnload(sim, [u]);
      } else if (
        u.orders.length === 0 &&
        !u.path &&
        Math.hypot(u.x - site.x, u.z - site.z) > 250 &&
        !unitInCombat(sim, u)
      ) {
        orderMove(sim, [u], site.x, site.z, { fast: true, aggressive: true });
      }
    }
  }
}

function updatePocket(sim: Sim, def: MissionDef, state: MissionState, playerSide: Side, enemySide: Side): void {
  const pocket = def.pocket;
  if (!pocket) return;
  const allHeld =
    pocket.cutWhenHeld.length > 0 &&
    pocket.cutWhenHeld.every((name) => sim.objectives.find((o) => o.site.name === name)?.owner === playerSide);

  if (!allHeld) {
    state.pocketClosed = false;
    state.cutOffEnemyCount = 0;
    for (const u of sim.unitList) {
      if (u.side === enemySide && u.cutOff) u.cutOff = false;
    }
    return;
  }

  state.pocketClosed = true;
  if (!state.pocketAnnounced) {
    state.pocketAnnounced = true;
    sim.message(playerSide, 'Wróg w kotle został odcięty od zaopatrzenia!');
  }

  const centre = resolvePlace(sim, pocket.at, enemySide);
  let cutOffCount = 0;
  for (const u of sim.unitList) {
    if (u.side !== enemySide) continue;
    if (!u.alive || u.isAir) {
      u.cutOff = false;
      continue;
    }
    const carrier = u.carrierId >= 0 ? sim.units.get(u.carrierId) : undefined;
    const ux = carrier ? carrier.x : u.x;
    const uz = carrier ? carrier.z : u.z;
    const inside = Math.hypot(ux - centre.x, uz - centre.z) <= pocket.radius;
    u.cutOff = inside;
    if (inside) cutOffCount++;
  }
  state.cutOffEnemyCount = cutOffCount;
}

function updatePatrols(sim: Sim, state: MissionState): void {
  if (state.patrols.length === 0) return;
  for (const p of state.patrols) {
    const units = p.unitIds
      .map((id) => sim.units.get(id))
      .filter((u): u is Unit => Boolean(u && u.alive && u.onMap && !u.isAir && !state.retreatingUnitIds.has(u.id)));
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

/** The helicopter each side gets as on-demand support. */
export const SUPPORT_HELI: Record<Side, { key: UnitKey; name: string }> = {
  0: { key: 'ah64', name: 'AH-64E' },
  1: { key: 'mi28', name: 'Mi-28NM' },
};

/** Loitering munitions come from launchers this far behind the target (m), out of the player's sight. */
const LANCET_FROM_M = 2300;
/** A Lancet called near a spotted vehicle goes for that one (m). */
const LANCET_PICK_M = 260;

/** Calls mission-defined on-demand support (AH-64E or Mi-28NM helicopter, or a Lancet) onto `(x, z)` if uses and cooldown allow. */
export function callMissionAirSupport(sim: Sim, side: Side, x: number, z: number): boolean {
  const state = sim.mission;
  if (!state || sim.winner >= 0 || state.result !== -1) return false;
  const def = state.def ?? missionById(state.defId);
  const playerSide = def?.playerSide ?? sim.playerSide ?? 0;
  if (side !== playerSide) return false;
  const air = state.airSupport;
  if (!air || air.kind === 'jets' || (air.usesLeft ?? 0) <= 0 || sim.time < air.readyAt) return false;

  air.usesLeft = (air.usesLeft ?? 0) - 1;
  air.readyAt = sim.time + air.cooldown;

  if (air.kind === 'lancet') {
    const target = sim.unitList
      .filter((u) => u.side !== side && u.onMap && u.alive && !u.isInfantry && !u.isAir && u.visibleTo[side])
      .map((u) => ({ u, d: Math.hypot(u.x - x, u.z - z) }))
      .filter((c) => c.d < LANCET_PICK_M)
      .sort((a, b) => a.d - b.d)[0]?.u;
    const lim = MAP_HALF_M - EDGE_MARGIN_M;
    const fromX = Math.max(-lim, Math.min(lim, x + (side === 0 ? -LANCET_FROM_M : LANCET_FROM_M)));
    launchLancetDrone(sim, side, fromX, z, x, z, target?.id ?? -1);
    sim.message(side, target ? `Lancet leci na cel: ${target.spec.short}` : 'Lancet leci w ten rejon i sam poszuka celu');
    return true;
  }
  launchHeliSortie(sim, state, side, x, z);
  sim.message(side, `Śmigłowiec ${SUPPORT_HELI[side].name} w drodze`);
  return true;
}

/** A helicopter of `side` flies in from its own map edge, fights around `(x, z)` and goes home. */
function launchHeliSortie(sim: Sim, state: MissionState, side: Side, x: number, z: number): void {
  const lim = MAP_HALF_M - EDGE_MARGIN_M;
  const tx = Math.max(-lim, Math.min(lim, x));
  const tz = Math.max(-lim, Math.min(lim, z));
  const edgeX = side === 0 ? -lim : lim;
  const edgeZ = tz;
  const heading = Math.atan2(tx - edgeX, tz - edgeZ);

  const u = sim.spawn(SUPPORT_HELI[side].key, side, edgeX, edgeZ, heading);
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
}

/** Calls mission-defined on-demand fixed-wing jet air support onto `(x, z)`. */
export function callMissionJet(sim: Sim, side: Side, id: MissionJetId, x: number, z: number): boolean {
  const state = sim.mission;
  if (!state || sim.winner >= 0 || state.result !== -1) return false;
  const def = state.def ?? missionById(state.defId);
  const playerSide = def?.playerSide ?? sim.playerSide ?? 0;
  if (side !== playerSide) return false;
  const air = state.airSupport;
  if (!air || air.kind !== 'jets' || sim.time < air.readyAt) return false;
  const slot = air.aircraft?.find((a) => a.id === id);
  if (!slot || slot.usesLeft <= 0) return false;

  slot.usesLeft -= 1;
  air.readyAt = sim.time + air.cooldown;

  const lim = MAP_HALF_M - EDGE_MARGIN_M;
  const tx = Math.max(-lim, Math.min(lim, x));
  const tz = Math.max(-lim, Math.min(lim, z));
  spawnAirstrike(sim, side, tx, tz, MISSION_JETS[id], id);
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
        sim.message(s.side, `Śmigłowiec ${SUPPORT_HELI[s.side].name} wraca do bazy`);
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
