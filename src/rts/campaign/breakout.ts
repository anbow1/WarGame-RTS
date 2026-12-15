// Pocket breakout behaviour for encircled enemy forces in campaign missions.

import { EDGE_MARGIN_M, MAP_HALF_M, type Side } from '../config';
import type { NavClass } from '../map/gameMap';
import { isOutOfFuel } from '../sim/fuel';
import { leaveGroup } from '../sim/groups';
import { orderMove } from '../sim/orders';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import { type MissionState, resolvePlace } from './mission';
import { findFreeSpot } from './placement';
import type { MissionDef } from './types';

export const RING_BAND_HALF_M = 400;
export const MAX_SECTOR_DEV_RAD = (100 * Math.PI) / 180 + 1e-9;
export const BREACH_OFFSET_M = 300;
export const BREACH_ARRIVE_M = 120;
export const BREACH_TIMEOUT_S = 240;
export const EXIT_ARRIVE_M = 250;
export const ESCAPE_FAR_EXTRA_M = 600;

const COMPASS_PL = [
  'północ',
  'północny wschód',
  'wschód',
  'południowy wschód',
  'południe',
  'południowy zachód',
  'zachód',
  'północny zachód',
] as const;

export interface BreakoutUnitState {
  unitId: number;
  phase: 'breach' | 'exit';
  breachX: number;
  breachZ: number;
  startedAt: number;
}

export interface RingUnit {
  x: number;
  z: number;
  alive: boolean;
  isAir: boolean;
  isInfantry: boolean;
  carrierId?: number;
  strength(): number;
}

export interface WeakestSectorResult {
  index: number;
  angle: number;
  dx: number;
  dz: number;
  strength: number;
  compass: string;
}

function normAngle(angle: number): number {
  const tau = Math.PI * 2;
  return ((angle % tau) + tau) % tau;
}

function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

/** Polish compass name for a direction angle using game convention (`atan2(dx, dz)`: 0 = +z north, pi/2 = +x east). */
export function compassDirection(angle: number): string {
  const idx = Math.round(normAngle(angle) / (Math.PI / 4)) % 8;
  return COMPASS_PL[idx]!;
}

/**
 * Splits the ring around `centre` into `sectors` angular sectors and picks the weakest sector
 * within ±100° of the direction toward `exit` (ties broken by closeness to the exit direction).
 */
export function weakestSector(
  centre: { x: number; z: number },
  exit: { x: number; z: number },
  ringRadius: number,
  playerUnits: readonly RingUnit[],
  sectors = 8,
): WeakestSectorResult {
  const count = Math.max(1, Math.floor(sectors));
  const tau = Math.PI * 2;
  const step = tau / count;
  const sums = new Array<number>(count).fill(0);
  const minR = Math.max(0, ringRadius - RING_BAND_HALF_M);
  const maxR = ringRadius + RING_BAND_HALF_M;

  for (const u of playerUnits) {
    if (!u.alive || u.isAir || (u.carrierId !== undefined && u.carrierId >= 0)) continue;
    const ux = u.x - centre.x;
    const uz = u.z - centre.z;
    const dist = Math.hypot(ux, uz);
    if (dist < minR || dist > maxR) continue;
    const ang = normAngle(Math.atan2(ux, uz));
    const idx = Math.floor(((ang + step / 2) % tau) / step) % count;
    const weight = u.isInfantry ? 0.5 : 1.0;
    sums[idx]! += Math.max(0, u.strength()) * weight;
  }

  const exitAngle = Math.atan2(exit.x - centre.x, exit.z - centre.z);
  let bestIdx = -1;
  let bestStrength = Infinity;
  let bestDiff = Infinity;
  let bestAngle = 0;

  for (let i = 0; i < count; i++) {
    const angle = i * step;
    const diff = angleDiff(angle, exitAngle);
    if (diff > MAX_SECTOR_DEV_RAD) continue;
    const s = sums[i]!;
    if (bestIdx === -1 || s < bestStrength - 1e-9 || (Math.abs(s - bestStrength) <= 1e-9 && diff < bestDiff)) {
      bestIdx = i;
      bestStrength = s;
      bestDiff = diff;
      bestAngle = angle;
    }
  }

  // Fallback for very coarse sector counts where no sector centre falls within ±100°.
  if (bestIdx === -1) {
    for (let i = 0; i < count; i++) {
      const angle = i * step;
      const diff = angleDiff(angle, exitAngle);
      if (bestIdx === -1 || diff < bestDiff) {
        bestIdx = i;
        bestStrength = sums[i]!;
        bestDiff = diff;
        bestAngle = angle;
      }
    }
  }

  return {
    index: bestIdx,
    angle: bestAngle,
    dx: Math.sin(bestAngle),
    dz: Math.cos(bestAngle),
    strength: bestStrength,
    compass: compassDirection(bestAngle),
  };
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

function resolveBreachPoint(
  sim: Sim,
  centre: { x: number; z: number },
  sector: WeakestSectorResult,
  ringRadius: number,
  units: readonly Unit[],
): { x: number; z: number } {
  const rawX = centre.x + sector.dx * (ringRadius + BREACH_OFFSET_M);
  const rawZ = centre.z + sector.dz * (ringRadius + BREACH_OFFSET_M);
  const clamped = clampToMapAndArea(sim, rawX, rawZ);
  let navCls: NavClass = 'foot';
  if (units.some((u) => u.spec.mobility === 'wheeled')) navCls = 'wheeled';
  else if (units.some((u) => u.spec.mobility !== 'foot')) navCls = 'tracked';
  const spot = findFreeSpot(sim.map, clamped.x, clamped.z, navCls, [], false);
  return clampToMapAndArea(sim, spot.x, spot.z);
}

/** Updates pocket breakout attempts, unit phases, and escaped-unit accounting once per second. */
export function updateBreakout(
  sim: Sim,
  def: MissionDef,
  state: MissionState,
  playerSide: Side,
  enemySide: Side,
): void {
  const breakout = def.breakout;
  if (!breakout || !def.pocket) return;

  const centre = resolvePlace(sim, def.pocket.at, enemySide);
  const exit = resolvePlace(sim, breakout.exit, enemySide);

  // 1. Check escapes for all living on-map ground units of the breakout group.
  for (const u of sim.unitList) {
    if (u.side !== enemySide || !u.onMap || u.isAir || u.missionGroup !== breakout.group) continue;
    const distCentre = Math.hypot(u.x - centre.x, u.z - centre.z);
    const distExit = Math.hypot(u.x - exit.x, u.z - exit.z);
    const escaped =
      (distCentre > breakout.escapeRadius && distExit <= EXIT_ARRIVE_M) ||
      distCentre > breakout.escapeRadius + ESCAPE_FAR_EXTRA_M;
    if (!escaped) continue;

    state.retreatingUnitIds.delete(u.id);
    for (const pid of u.passengers) state.retreatingUnitIds.delete(pid);
    const count = sim.escape(u);
    if (count > 0) {
      state.escaped += count;
      sim.message(playerSide, `Wróg wyrwał się z kotła (${state.escaped})`);
    }
  }

  // 2. Trigger breakout attempts at configured sim times.
  const times = state.difficulty === 'hard' && breakout.hardTimes ? breakout.hardTimes : breakout.times;
  const firedSet = new Set(state.breakoutFired);
  for (let i = 0; i < times.length; i++) {
    if (firedSet.has(i) || sim.time < times[i]!) continue;
    state.breakoutFired.push(i);
    firedSet.add(i);

    const eligible = sim.unitList.filter(
      (u) =>
        u.side === enemySide &&
        u.onMap &&
        !u.isAir &&
        u.missionGroup === breakout.group &&
        !state.retreatingUnitIds.has(u.id) &&
        !isOutOfFuel(u),
    );
    const byId = new Map(state.breakoutUnits.map((b) => [b.unitId, b]));
    const toBreach = eligible.filter((u) => byId.get(u.id)?.phase !== 'exit');
    if (toBreach.length === 0) continue;

    const playerGround = sim.unitList.filter((u) => u.side === playerSide && u.onMap && !u.isAir);
    const sector = weakestSector(centre, exit, breakout.ringRadius, playerGround, breakout.sectors ?? 8);
    const breachPt = resolveBreachPoint(sim, centre, sector, breakout.ringRadius, toBreach);

    for (const u of toBreach) {
      if (u.groupId >= 0) leaveGroup(sim, u);
      const existing = byId.get(u.id);
      if (existing) {
        existing.phase = 'breach';
        existing.breachX = breachPt.x;
        existing.breachZ = breachPt.z;
        existing.startedAt = sim.time;
      } else {
        const entry: BreakoutUnitState = {
          unitId: u.id,
          phase: 'breach',
          breachX: breachPt.x,
          breachZ: breachPt.z,
          startedAt: sim.time,
        };
        state.breakoutUnits.push(entry);
        byId.set(u.id, entry);
      }
    }

    orderMove(sim, toBreach, breachPt.x, breachPt.z, { fast: true, aggressive: true });
    sim.message(playerSide, `Wróg próbuje przebić się z kotła na kierunku ${sector.compass}!`);
  }

  // 3. Advance per-unit breakout phases and re-order stalled units.
  const kept: BreakoutUnitState[] = [];
  for (const bu of state.breakoutUnits) {
    const u = sim.units.get(bu.unitId);
    if (!u || !u.alive || !u.onMap || state.retreatingUnitIds.has(u.id)) continue;

    if (bu.phase === 'breach') {
      const nearBreach = Math.hypot(u.x - bu.breachX, u.z - bu.breachZ) <= BREACH_ARRIVE_M;
      const timedOut = sim.time - bu.startedAt >= BREACH_TIMEOUT_S;
      if (nearBreach || timedOut) {
        bu.phase = 'exit';
        if (!isOutOfFuel(u)) {
          orderMove(sim, [u], exit.x, exit.z, { fast: true, aggressive: false });
        }
      } else if (u.orders.length === 0 && !u.path && !isOutOfFuel(u)) {
        orderMove(sim, [u], bu.breachX, bu.breachZ, { fast: true, aggressive: true });
      }
    } else if (u.orders.length === 0 && !u.path && !isOutOfFuel(u)) {
      orderMove(sim, [u], exit.x, exit.z, { fast: true, aggressive: false });
    }

    kept.push(bu);
  }
  state.breakoutUnits = kept;
}
