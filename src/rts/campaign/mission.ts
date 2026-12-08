// Campaign mission runtime: force spawning, objective tracking, win/loss rules and save state.

import { PACKAGES, packagesFor, SPEC, type Package, type Side } from '../config';
import { createGroup } from '../sim/groups';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import { missionById } from './missions';
import { findFreeSpot } from './placement';
import { PLAYER_PKG } from './roles';
import type { CampaignDifficulty, ForceDef, MissionDef } from './types';

export type ObjectiveStatus = 'active' | 'done' | 'failed';

export interface ObjectiveProgress {
  id: string;
  status: ObjectiveStatus;
  clearTimer: number;
}

export interface MissionSaveData {
  defId: string;
  playerFaction: 'pl' | 'nato';
  objectives: ObjectiveProgress[];
  startIds: number[];
  startVehicleIds: number[];
  result: -1 | 0 | 1;
  failReason: string;
}

export class MissionState {
  defId: string;
  playerFaction: 'pl' | 'nato';
  objectives: ObjectiveProgress[];
  startIds: number[];
  startVehicleIds: number[];
  /** -1 = running, 1 = won, 0 = lost */
  result: -1 | 0 | 1 = -1;
  failReason = '';

  constructor(
    defId: string,
    playerFaction: 'pl' | 'nato',
    objectives: ObjectiveProgress[],
    startIds: number[],
    startVehicleIds: number[],
  ) {
    this.defId = defId;
    this.playerFaction = playerFaction;
    this.objectives = objectives;
    this.startIds = startIds;
    this.startVehicleIds = startVehicleIds;
  }

  toPlain(): MissionSaveData {
    return {
      defId: this.defId,
      playerFaction: this.playerFaction,
      objectives: this.objectives.map((o) => ({ ...o })),
      startIds: [...this.startIds],
      startVehicleIds: [...this.startVehicleIds],
      result: this.result,
      failReason: this.failReason,
    };
  }

  static fromPlain(data: MissionSaveData): MissionState {
    const st = new MissionState(
      data.defId,
      data.playerFaction,
      data.objectives.map((o) => ({ id: o.id, status: o.status, clearTimer: o.clearTimer })),
      [...data.startIds],
      [...data.startVehicleIds],
    );
    st.result = data.result;
    st.failReason = data.failReason ?? '';
    return st;
  }
}

function resolvePackage(force: ForceDef, playerFaction: 'pl' | 'nato'): Package | null {
  const id = force.role ? PLAYER_PKG[force.role][playerFaction] : force.pkg;
  if (!id) return null;
  const pkg = PACKAGES.find((p) => p.id === id);
  if (!pkg) throw new Error(`mission: unknown package ${id}`);
  return pkg;
}

function spawnForce(sim: Sim, force: ForceDef, side: Side, playerFaction: 'pl' | 'nato'): Unit[] {
  const before = sim.unitList.length;
  const pkg = resolvePackage(force, playerFaction);
  const place = force.at;

  if ('entry' in place) {
    if (pkg) {
      sim.spawnPackage(pkg, side, place.entry, place.offset ?? 0);
    } else if (force.units && force.units.length > 0) {
      const synthetic: Package = {
        id: 'custom',
        faction: sim.factions[side],
        label: 'custom',
        cost: 0,
        units: force.units,
        passengers: [],
        grouped: false,
      };
      sim.spawnPackage(synthetic, side, place.entry, place.offset ?? 0);
    }
    return sim.unitList.slice(before);
  }

  let bx: number;
  let bz: number;
  if ('site' in place) {
    const site = sim.map.settlements.find((s) => s.name === place.site);
    if (!site) throw new Error(`mission: unknown site ${place.site}`);
    bx = site.x + place.dx;
    bz = site.z + place.dz;
  } else {
    bx = place.x;
    bz = place.z;
  }

  const heading = force.heading ?? (side === 0 ? Math.PI / 2 : -Math.PI / 2);
  const spacing = force.spacing ?? 25;
  const unitKeys = pkg ? pkg.units : (force.units ?? []);
  const rx = Math.cos(heading);
  const rz = -Math.sin(heading);

  const vehicles: Unit[] = [];
  for (let i = 0; i < unitKeys.length; i++) {
    const key = unitKeys[i]!;
    const spec = SPEC[key];
    const lat = (i - (unitKeys.length - 1) / 2) * spacing;
    const tx = bx + rx * lat;
    const tz = bz + rz * lat;
    let sx = tx;
    let sz = tz;
    if (spec.mobility !== 'air') {
      const navCls = sim.map.navClass(spec.mobility, spec.amphibious);
      const occupied = sim.unitList.filter((u) => u.onMap);
      const spot = findFreeSpot(sim.map, tx, tz, navCls, occupied, spec.cls === 'infantry');
      sx = spot.x;
      sz = spot.z;
    }
    vehicles.push(sim.spawn(key, side, sx, sz, heading));
  }

  if (pkg && pkg.passengers.length > 0) {
    for (const pkey of pkg.passengers) {
      const carrier = vehicles.find((c) => c.passengers.length < c.spec.capacity);
      if (!carrier) throw new Error(`package ${pkg.id}: no room for ${pkey}`);
      const sq = sim.spawn(pkey, side, carrier.x, carrier.z, carrier.heading);
      sq.carrierId = carrier.id;
      carrier.passengers.push(sq.id);
    }
  }

  if (pkg?.grouped) createGroup(sim, vehicles, `${++sim.sides[side].platoons}. pluton czołgów`);
  return sim.unitList.slice(before);
}

/** Spawns mission forces, sets starting command points, mission area and MissionState on `sim`. */
export function setupMission(
  sim: Sim,
  def: MissionDef,
  playerFaction: 'pl' | 'nato',
  difficulty: CampaignDifficulty = 'normal',
): MissionState {
  const playerSide = def.playerSide;
  const enemySide = (1 - playerSide) as Side;

  sim.sides[playerSide].points = def.player.points;
  sim.sides[enemySide].points = def.enemy.points;
  sim.area = { ...def.area };

  // Ensure objectives exist if Sim was constructed without the mission parameter.
  if (sim.objectives.length === 0) {
    const seen = new Set<string>();
    for (const obj of def.objectives) {
      if (obj.kind !== 'capture' && obj.kind !== 'clear') continue;
      if (seen.has(obj.site)) continue;
      seen.add(obj.site);
      const site = sim.map.settlements.find((s) => s.name === obj.site);
      if (site) sim.objectives.push({ site, owner: -1, control: 0, contested: false });
    }
  }

  // Defended sites begin under enemy control.
  for (const o of sim.objectives) {
    if (def.enemy.defendSites.includes(o.site.name)) {
      o.owner = enemySide;
      o.control = enemySide === 0 ? 1 : -1;
    }
  }

  const startIds: number[] = [];
  const startVehicleIds: number[] = [];
  for (const f of def.player.forces) {
    const spawned = spawnForce(sim, f, playerSide, playerFaction);
    for (const u of spawned) {
      startIds.push(u.id);
      if (!u.isInfantry) startVehicleIds.push(u.id);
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

  const state = new MissionState(def.id, playerFaction, objectives, startIds, startVehicleIds);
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
  const def = missionById(state.defId);
  if (!def) return;

  const playerSide = def.playerSide;
  const enemySide = (1 - playerSide) as Side;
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
      if (objDef.kind !== 'preserve') continue;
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
}
