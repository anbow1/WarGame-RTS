// Campaign mission runtime: force spawning, objective tracking, win/loss rules and save state.

import { PACKAGES, packagesFor, type Package, type Side, SPEC } from '../config';
import { launchOffmapFpvDrone } from '../sim/drones';
import { createGroup } from '../sim/groups';
import { orderMove } from '../sim/orders';
import type { Sim } from '../sim/sim';
import { isCounterBatteryReady, isRevealedArtillery } from '../sim/spotting';
import type { Unit } from '../sim/unit';
import { applyMissionFloor } from './campaignSave';
import { missionById } from './missions';
import { findFreeSpot } from './placement';
import { PLAYER_PKG, resolveForceSpec } from './roles';
import type { CampaignDifficulty, CarriedUnit, ForceDef, MissionDef, Place } from './types';

export type ObjectiveStatus = 'active' | 'done' | 'failed';

export interface ObjectiveProgress {
  id: string;
  status: ObjectiveStatus;
  clearTimer: number;
}

export interface ActiveBombardment {
  weapon: 'mortar' | 'mlrs';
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
    if (pkg && !force.passengers) {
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

  for (const f of def.enemy.forces) {
    spawnForce(sim, f, enemySide, playerFaction);
  }
  if (difficulty === 'hard') {
    for (const f of def.enemy.hardForces ?? []) spawnForce(sim, f, enemySide, playerFaction);
  }

  const objectives: ObjectiveProgress[] = def.objectives.map((o) => ({
    id: o.id,
    status: 'active',
    clearTimer: 0,
  }));

  const state = new MissionState(def.id, playerFaction, objectives, startIds, startVehicleIds, difficulty, def);
  state.campaign = Boolean(options?.campaign);
  state.toppedUp = toppedUp;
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
    }
  }

  // Victory: every primary objective is done simultaneously.
  const primaries = def.objectives.filter((o) => o.primary);
  const allPrimariesDone =
    primaries.length > 0 &&
    primaries.every((o) => state.objectives.find((p) => p.id === o.id)?.status === 'done');
  if (allPrimariesDone) {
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
  if (def.fail.timeLimit !== undefined && sim.time > def.fail.timeLimit) {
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

  runTriggers(sim, def, state, playerSide, enemySide);
  updateBombardments(sim, state);
}

function runTriggers(sim: Sim, def: MissionDef, state: MissionState, playerSide: Side, enemySide: Side): void {
  if (!def.events || def.events.length === 0) return;
  const fired = new Set(state.firedTriggers);
  for (const trig of def.events) {
    if (fired.has(trig.id)) continue;
    const when = trig.when;
    const ready =
      when.kind === 'time'
        ? sim.time >= when.seconds
        : state.objectives.find((o) => o.id === when.id)?.status === 'done';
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
          for (const u of spawned) unitIds.push(u.id);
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
