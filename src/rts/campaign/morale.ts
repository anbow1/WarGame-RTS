// Enemy morale, retreat, surrender, and prisoner accounting for campaign missions.

import { EDGE_MARGIN_M, MAP_HALF_M, type Side } from '../config';
import { isOutOfFuel } from '../sim/fuel';
import { leaveGroup } from '../sim/groups';
import { orderMove } from '../sim/orders';
import type { Sim } from '../sim/sim';
import { isVisuallySpotted } from '../sim/spotting';
import type { Unit } from '../sim/unit';
import type { MissionState } from './mission';
import { findFreeSpot } from './placement';
import type { MissionDef } from './types';

export const DEFAULT_START_MORALE = 0.8;

export const MORALE_CUT_OFF_DELTA = -0.0015;
export const MORALE_SUPPRESSION_THRESHOLD = 0.5;
export const MORALE_SUPPRESSION_DELTA = -0.01;
export const MORALE_OUT_OF_FUEL_DELTA = -0.002;
export const MORALE_EMPTY_WEAPON_DELTA = -0.003;
export const MORALE_FINITE_AMMO_LIMIT = 9999;
export const MORALE_FRIENDLY_DEATH_RADIUS_M = 250;
export const MORALE_FRIENDLY_DEATH_DELTA = -0.08;
export const MORALE_RECOVERY_SAFE_RADIUS_M = 600;
export const MORALE_RECOVERY_DELTA = 0.002;

export const RETREAT_MORALE = 0.35;
export const RETREAT_RELEASE_MORALE = 0.5;
export const RETREAT_DISTANCE_M = 250;
export const RETREAT_THREAT_RADIUS_M = 800;

export const SURRENDER_MORALE = 0.15;
export const SURRENDER_RADIUS_M = 300;
export const VEHICLE_CREW = 3;

export function clampMorale(morale: number): number {
  return Math.max(0, Math.min(1, morale));
}

function countPrisoners(sim: Sim, u: Unit): number {
  if (u.isInfantry) return u.men;
  let total = VEHICLE_CREW;
  for (const pid of u.passengers) {
    const sq = sim.units.get(pid);
    if (sq && sq.alive) total += sq.men;
  }
  return total;
}

function clampToMapAndArea(sim: Sim, x: number, z: number): { x: number; z: number } {
  const lim = MAP_HALF_M - EDGE_MARGIN_M;
  let cx = Math.max(-lim, Math.min(lim, x));
  let cz = Math.max(-lim, Math.min(lim, z));
  if (sim.area) {
    const inset = 30;
    const x0 = sim.area.x0 + inset;
    const x1 = sim.area.x1 - inset;
    const z0 = sim.area.z0 + inset;
    const z1 = sim.area.z1 - inset;
    cx = x0 <= x1 ? Math.max(x0, Math.min(x1, cx)) : (sim.area.x0 + sim.area.x1) / 2;
    cz = z0 <= z1 ? Math.max(z0, Math.min(z1, cz)) : (sim.area.z0 + sim.area.z1) / 2;
  }
  return { x: cx, z: cz };
}

function pickRetreatPoint(sim: Sim, u: Unit, threatX: number, threatZ: number, enemySide: Side): { x: number; z: number } {
  let dx = u.x - threatX;
  let dz = u.z - threatZ;
  let len = Math.hypot(dx, dz);
  if (len < 1e-3) {
    dx = enemySide === 1 ? 1 : -1;
    dz = 0;
    len = 1;
  }
  const rawX = u.x + (dx / len) * RETREAT_DISTANCE_M;
  const rawZ = u.z + (dz / len) * RETREAT_DISTANCE_M;
  const clamped = clampToMapAndArea(sim, rawX, rawZ);
  const navCls = sim.map.navClass(u.spec.mobility, u.spec.amphibious);
  const spot = findFreeSpot(sim.map, clamped.x, clamped.z, navCls, [], false);
  return clampToMapAndArea(sim, spot.x, spot.z);
}

/** Updates enemy ground unit morale, retreat orders, and surrenders once per second when `def.morale` is set. */
export function updateMorale(sim: Sim, def: MissionDef, state: MissionState, playerSide: Side, enemySide: Side): void {
  if (!def.morale) return;

  for (const id of state.moraleProcessedDeaths) {
    if (!sim.units.has(id)) state.moraleProcessedDeaths.delete(id);
  }
  const newDeaths: { x: number; z: number }[] = [];
  for (const u of sim.unitList) {
    if (u.side !== enemySide || u.isAir || u.alive || u.surrendered || u.escaped) continue;
    if (state.moraleProcessedDeaths.has(u.id)) continue;
    state.moraleProcessedDeaths.add(u.id);
    newDeaths.push({ x: u.x, z: u.z });
  }

  const playerAny = sim.unitList.filter((p) => p.onMap && p.side === playerSide);
  const playerGround = playerAny.filter((p) => !p.isAir);

  for (const u of sim.unitList) {
    if (u.side !== enemySide || !u.alive || u.isAir || u.carrierId >= 0) continue;

    let delta = 0;
    if (u.cutOff) delta += MORALE_CUT_OFF_DELTA * (def.morale.cutOffScale ?? 1);
    if (u.suppression > MORALE_SUPPRESSION_THRESHOLD) delta += MORALE_SUPPRESSION_DELTA;
    if (isOutOfFuel(u)) delta += MORALE_OUT_OF_FUEL_DELTA;
    for (const w of u.weapons) {
      if (w.spec.ammo < MORALE_FINITE_AMMO_LIMIT && w.ammo <= 0) {
        delta += MORALE_EMPTY_WEAPON_DELTA;
      }
    }
    for (const d of newDeaths) {
      if (Math.hypot(u.x - d.x, u.z - d.z) <= MORALE_FRIENDLY_DEATH_RADIUS_M) {
        delta += MORALE_FRIENDLY_DEATH_DELTA;
      }
    }
    if (!u.cutOff) {
      const enemyNear = playerAny.some((p) => Math.hypot(p.x - u.x, p.z - u.z) <= MORALE_RECOVERY_SAFE_RADIUS_M);
      if (!enemyNear) delta += MORALE_RECOVERY_DELTA;
    }

    u.morale = clampMorale(u.morale + delta);
    for (const pid of u.passengers) {
      const sq = sim.units.get(pid);
      if (sq && sq.alive) sq.morale = u.morale;
    }
  }

  for (const id of [...state.retreatingUnitIds]) {
    const u = sim.units.get(id);
    if (!u || !u.alive || u.morale > RETREAT_RELEASE_MORALE) {
      state.retreatingUnitIds.delete(id);
    }
  }

  for (const u of sim.unitList) {
    if (u.side !== enemySide || !u.alive || u.isAir || u.carrierId >= 0) continue;

    if (u.morale < SURRENDER_MORALE) {
      const playerClose = playerGround.some((p) => Math.hypot(p.x - u.x, p.z - u.z) <= SURRENDER_RADIUS_M);
      if (playerClose && isVisuallySpotted(sim, u, playerSide)) {
        const gained = countPrisoners(sim, u);
        state.retreatingUnitIds.delete(u.id);
        for (const pid of u.passengers) state.retreatingUnitIds.delete(pid);
        sim.surrender(u, playerSide);
        state.prisoners += gained;
        sim.message(playerSide, `Wróg się poddaje: +${gained} jeńców (razem ${state.prisoners})`);
        continue;
      }
    }

    if (u.morale < RETREAT_MORALE && !state.retreatingUnitIds.has(u.id)) {
      let nearest: Unit | null = null;
      let bestD = RETREAT_THREAT_RADIUS_M;
      for (const p of playerGround) {
        const d = Math.hypot(p.x - u.x, p.z - u.z);
        if (d <= bestD) {
          bestD = d;
          nearest = p;
        }
      }
      if (nearest) {
        const target = pickRetreatPoint(sim, u, nearest.x, nearest.z, enemySide);
        if (u.groupId >= 0) leaveGroup(sim, u);
        orderMove(sim, [u], target.x, target.z, { fast: true, aggressive: false });
        state.retreatingUnitIds.add(u.id);
      }
    }
  }
}
