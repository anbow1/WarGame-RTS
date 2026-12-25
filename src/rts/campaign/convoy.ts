// Autonomous convoy controller: column spacing, speed control, stop/resume, detour switching,
// path-loss/blocked recovery, and destination arrival tracking.

import { cannotMove } from '../sim/fuel';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import { findFreeSpot } from './placement';

export interface ConvoyPoint {
  x: number;
  z: number;
}

export interface ConvoyPlain {
  truckIds: number[];
  wpIndex: Record<number, number>;
  arrivedIds: number[];
  stopped: boolean;
  slow: boolean;
  detour: boolean;
  route: ConvoyPoint[];
  detourRoute: ConvoyPoint[];
  destination: { x: number; z: number; radius: number };
  slowScale: number;
  normalScale: number;
  bonusPerExtra: number;
}

const WAYPOINT_REACH_M = 45;
const COLUMN_HOLD_GAP_M = 26;
const STUCK_REPATH_S = 4;
const STUCK_NUDGE_S = 8;

export class ConvoyState {
  truckIds: number[];
  wpIndex: Record<number, number> = {};
  arrivedIds: number[] = [];
  stopped = false;
  slow = false;
  detour = false;
  readonly route: ConvoyPoint[];
  readonly detourRoute: ConvoyPoint[];
  readonly destination: { x: number; z: number; radius: number };
  readonly slowScale: number;
  readonly normalScale: number;
  readonly bonusPerExtra: number;
  readonly lastPos: Record<number, { x: number; z: number; stuckS: number }> = {};

  constructor(init: {
    truckIds: number[];
    route: ConvoyPoint[];
    detourRoute: ConvoyPoint[];
    destination: { x: number; z: number; radius: number };
    slowScale?: number;
    normalScale?: number;
    bonusPerExtra?: number;
  }) {
    this.truckIds = [...init.truckIds];
    for (const id of this.truckIds) this.wpIndex[id] = 0;
    this.route = init.route.map((p) => ({ ...p }));
    this.detourRoute = init.detourRoute.map((p) => ({ ...p }));
    this.destination = { ...init.destination };
    this.slowScale = init.slowScale ?? 0.45;
    this.normalScale = init.normalScale ?? 0.85;
    this.bonusPerExtra = init.bonusPerExtra ?? 15;
  }

  activeRoute(): ConvoyPoint[] {
    return this.detour && this.detourRoute.length > 0 ? this.detourRoute : this.route;
  }

  toPlain(): ConvoyPlain {
    return {
      truckIds: [...this.truckIds],
      wpIndex: { ...this.wpIndex },
      arrivedIds: [...this.arrivedIds],
      stopped: this.stopped,
      slow: this.slow,
      detour: this.detour,
      route: this.route.map((p) => ({ ...p })),
      detourRoute: this.detourRoute.map((p) => ({ ...p })),
      destination: { ...this.destination },
      slowScale: this.slowScale,
      normalScale: this.normalScale,
      bonusPerExtra: this.bonusPerExtra,
    };
  }

  static fromPlain(p: ConvoyPlain): ConvoyState {
    const st = new ConvoyState({
      truckIds: p.truckIds,
      route: p.route,
      detourRoute: p.detourRoute,
      destination: p.destination,
      slowScale: p.slowScale,
      normalScale: p.normalScale,
      bonusPerExtra: p.bonusPerExtra,
    });
    st.wpIndex = { ...p.wpIndex };
    st.arrivedIds = [...p.arrivedIds];
    st.stopped = Boolean(p.stopped);
    st.slow = Boolean(p.slow);
    st.detour = Boolean(p.detour);
    return st;
  }
}

export function setConvoyStopped(sim: Sim, stopped: boolean): boolean {
  const c = sim.mission?.convoy;
  if (!c) return false;
  c.stopped = stopped;
  const arrived = new Set(c.arrivedIds);
  for (const id of c.truckIds) {
    if (arrived.has(id)) continue;
    const u = sim.units.get(id);
    if (!u || !u.alive || !u.onMap) continue;
    if (stopped) {
      u.orders = [];
      u.path = null;
    }
  }
  if (!stopped) updateConvoy(sim, 0);
  return true;
}

export function setConvoySlow(sim: Sim, slow: boolean): boolean {
  const c = sim.mission?.convoy;
  if (!c) return false;
  c.slow = slow;
  if (c.stopped) c.stopped = false;
  updateConvoy(sim, 0);
  return true;
}

export function sendConvoyDetour(sim: Sim, detour = true): boolean {
  const c = sim.mission?.convoy;
  if (!c) return false;
  if (detour && c.detourRoute.length === 0) return false;
  c.detour = detour;
  const route = c.activeRoute();
  const arrived = new Set(c.arrivedIds);
  const dest = c.destination;

  for (const id of c.truckIds) {
    if (arrived.has(id)) continue;
    const u = sim.units.get(id);
    if (!u || !u.alive || !u.onMap || cannotMove(u)) continue;

    // Pick the nearest forward waypoint on the chosen route so trucks never backtrack.
    const dToDest = Math.hypot(dest.x - u.x, dest.z - u.z);
    let bestIdx = route.length - 1;
    let bestDist = Infinity;
    for (let k = 0; k < route.length; k++) {
      const wp = route[k]!;
      const wpToDest = Math.hypot(dest.x - wp.x, dest.z - wp.z);
      if (wpToDest > dToDest + 220 && k < route.length - 1) continue;
      const d = Math.hypot(wp.x - u.x, wp.z - u.z);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = k;
      }
    }
    if (bestIdx < route.length - 1 && bestDist < 70) bestIdx++;
    c.wpIndex[id] = bestIdx;
    u.orders = [];
    u.path = null;
  }
  if (!c.stopped) updateConvoy(sim, 0);
  return true;
}

export interface ColumnHooks {
  speedScale: (u: Unit) => number;
  /** 'stop': stands still on the road; 'free': does something else and is not in the way */
  hold?: (u: Unit) => 'stop' | 'free' | null;
  onArrive: (u: Unit) => void;
}

/** Drives the player's convoy. */
export function updateConvoy(sim: Sim, dt: number): void {
  const c = sim.mission?.convoy;
  if (!c || sim.winner >= 0) return;
  driveColumn(sim, c, dt, {
    speedScale: () => (c.slow ? c.slowScale : c.normalScale),
    onArrive: (u) => {
      const slotIdx = c.arrivedIds.length - 1;
      const ang = (slotIdx / 8) * Math.PI * 2;
      const parkR = Math.min(85, c.destination.radius * 0.42);
      const navCls = sim.map.navClass(u.spec.mobility, u.spec.amphibious);
      const occupied = sim.unitList.filter((o) => o.onMap && o.id !== u.id);
      const spot = findFreeSpot(
        sim.map,
        c.destination.x + Math.cos(ang) * parkR,
        c.destination.z + Math.sin(ang) * parkR,
        navCls,
        occupied,
      );
      u.orders = [{ kind: 'move', x: spot.x, z: spot.z, fast: true, aggressive: false, speedScale: c.normalScale }];
      sim.startOrder(u);
      sim.message(u.side, `Ciężarówka dotarła do Grabowa (${c.arrivedIds.length}/${c.truckIds.length})`);
    },
  });
}

/** Moves the vehicles of `c` along its route, one behind the other, and finds a way round what blocks them. */
export function driveColumn(sim: Sim, c: ConvoyState, dt: number, hooks: ColumnHooks): void {
  const arrived = new Set(c.arrivedIds);
  const route = c.activeRoute();
  if (route.length === 0) return;

  // 1) Check destination arrivals and move arrived trucks slightly clear of the entry point.
  for (const id of c.truckIds) {
    if (arrived.has(id)) continue;
    const u = sim.units.get(id);
    if (!u || !u.alive || !u.onMap) continue;
    if (Math.hypot(u.x - c.destination.x, u.z - c.destination.z) <= c.destination.radius) {
      arrived.add(id);
      c.arrivedIds.push(id);
      hooks.onArrive(u);
    }
  }

  // 2) Active trucks still en route.
  const active: Unit[] = [];
  for (const id of c.truckIds) {
    if (arrived.has(id)) continue;
    const u = sim.units.get(id);
    if (!u || !u.alive || !u.onMap || cannotMove(u) || hooks.hold?.(u) === 'free') continue;
    active.push(u);
  }

  for (const u of active) {
    const speedScale = hooks.speedScale(u);
    if (c.stopped || hooks.hold?.(u) === 'stop') {
      if (u.orders.length > 0 || u.path) {
        u.orders = [];
        u.path = null;
      }
      c.lastPos[u.id] = { x: u.x, z: u.z, stuckS: 0 };
      continue;
    }

    let wpIdx = Math.min(route.length - 1, Math.max(0, c.wpIndex[u.id] ?? 0));
    while (wpIdx < route.length - 1) {
      const wp = route[wpIdx]!;
      if (Math.hypot(wp.x - u.x, wp.z - u.z) > WAYPOINT_REACH_M) break;
      wpIdx++;
    }
    c.wpIndex[u.id] = wpIdx;
    const wp = route[wpIdx]!;

    // Column spacing: yield if another moving convoy truck ahead on the route is within COLUMN_HOLD_GAP_M.
    const distSelfToWp = Math.hypot(wp.x - u.x, wp.z - u.z);
    let tooCloseAhead = false;
    for (const other of active) {
      if (other.id === u.id) continue;
      const otherWp = c.wpIndex[other.id] ?? 0;
      const otherAhead =
        otherWp > wpIdx ||
        (otherWp === wpIdx && Math.hypot(wp.x - other.x, wp.z - other.z) < distSelfToWp - 4);
      if (!otherAhead) continue;
      const otherStuck = (c.lastPos[other.id]?.stuckS ?? 0) >= STUCK_REPATH_S;
      if (otherStuck) continue;
      if (Math.hypot(other.x - u.x, other.z - u.z) < COLUMN_HOLD_GAP_M) {
        tooCloseAhead = true;
        break;
      }
    }

    if (tooCloseAhead) {
      if (u.orders.length > 0 || u.path) {
        u.orders = [];
        u.path = null;
      }
      c.lastPos[u.id] = { x: u.x, z: u.z, stuckS: 0 };
      continue;
    }

    // Track progress and recover if path was lost or unit is wedged/blocked.
    const prev = c.lastPos[u.id];
    let stuckS = 0;
    if (prev && dt > 0) {
      const moved = Math.hypot(u.x - prev.x, u.z - prev.z);
      stuckS = moved < Math.max(0.4, 1.0 * dt) ? prev.stuckS + dt : 0;
    }
    c.lastPos[u.id] = { x: stuckS > 0 && prev ? prev.x : u.x, z: stuckS > 0 && prev ? prev.z : u.z, stuckS };

    const cur = u.orders[0];
    const onSameTarget = cur?.kind === 'move' && Math.hypot(cur.x - wp.x, cur.z - wp.z) < 6;
    if (!onSameTarget || !u.path) {
      u.orders = [{ kind: 'move', x: wp.x, z: wp.z, fast: true, aggressive: false, speedScale }];
      sim.startOrder(u);
    } else if (cur) {
      cur.speedScale = speedScale;
    }

    if (stuckS >= STUCK_REPATH_S && stuckS < STUCK_REPATH_S + Math.max(0.4, dt * 1.5)) {
      sim.setPath(u, wp.x, wp.z);
    } else if (stuckS >= STUCK_NUDGE_S) {
      if (wpIdx < route.length - 1 && distSelfToWp < 100) {
        wpIdx++;
        c.wpIndex[u.id] = wpIdx;
      } else {
        const dx = wp.x - u.x;
        const dz = wp.z - u.z;
        const len = Math.hypot(dx, dz) || 1;
        const step = Math.min(55, len);
        const navCls = sim.map.navClass(u.spec.mobility, u.spec.amphibious);
        const occupied = sim.unitList.filter((o) => o.onMap && o.id !== u.id);
        const sideSign = u.id % 2 === 0 ? 1 : -1;
        const nudge = findFreeSpot(
          sim.map,
          u.x + (dx / len) * step - (dz / len) * 28 * sideSign,
          u.z + (dz / len) * step + (dx / len) * 28 * sideSign,
          navCls,
          occupied,
        );
        u.orders = [
          { kind: 'move', x: nudge.x, z: nudge.z, fast: true, aggressive: false, speedScale },
          { kind: 'move', x: wp.x, z: wp.z, fast: true, aggressive: false, speedScale },
        ];
        sim.startOrder(u);
      }
      c.lastPos[u.id] = { x: u.x, z: u.z, stuckS: 0 };
    }
  }
}
