// Battle groups ("zgrupowania"): several units joined into one formation that moves as a whole.
// A virtual anchor follows the path at the speed of the slowest member; members keep their slot
// in a column (following the anchor's track, so a column stays on the road through bends), a line
// or a wedge. The anchor waits for stragglers.

import type { Unit } from './unit';
import type { Sim } from './sim';
import { pathRole } from './threat';
import { coverSpeedFactor, COVER, type NavClass } from '../map/gameMap';
import { isEngaging } from './combat';
import { cannotMove } from './fuel';
import { MARCH_PACE, wrapPi } from './movement';
import { mud } from './weatherRules';

export type Formation = 'column' | 'line' | 'wedge';
export const FORMATION_LABEL: Record<Formation, string> = { column: 'Kolumna', line: 'Linia', wedge: 'Klin' };

const CLASS_ORDER: Record<string, number> = { tank: 0, ifv: 1, aa: 2, infantry: 3, mortar: 4, artillery: 5, truck: 6, supply: 7, ew: 7, heli: 8 };
const TRAIL_STEP_M = 5;
const TRAIL_MAX = 600;
/** The group stops when a member is this far (m) from its place, and waits for it this long (s). */
const LAG_STOP_M = 300;
const LAG_PATIENCE_S = 40;

export class BattleGroup {
  members: number[] = [];
  formation: Formation = 'column';
  ax = 0;
  az = 0;
  heading = 0;
  path: [number, number][] | null = null;
  pathIdx = 0;
  speed = 0;
  aggressive = false;
  /** full speed ("bieg"); false: the march pace */
  fast = true;
  /** metres between members standing in line */
  lineSpacing = 45;
  /** heading to turn to once halted */
  finalHeading: number | null = null;
  /** front to deploy on at the end of the path: line, facing, spacing */
  front: { heading: number; spacing: number } | null = null;
  /** seconds the group has stood waiting for a member left far behind */
  waited = 0;
  /** anchor track, oldest first, one point every TRAIL_STEP_M */
  trail: [number, number][] = [];

  constructor(
    readonly id: number,
    readonly side: number,
    readonly name: string,
  ) {}

  units(sim: Sim): Unit[] {
    const out: Unit[] = [];
    for (const id of this.members) {
      const u = sim.units.get(id);
      if (u && u.onMap) out.push(u);
    }
    return out;
  }
}

/** Members in formation order: tanks lead, then IFVs, AA, infantry, trucks. */
function ordered(units: Unit[]): Unit[] {
  // stable: within a class the members keep their order in the group (see groupMove)
  return [...units].sort((a, b) => CLASS_ORDER[a.spec.cls]! - CLASS_ORDER[b.spec.cls]!);
}

export function groupNavClass(units: Unit[]): NavClass {
  if (units.some((u) => u.spec.mobility === 'wheeled')) return 'wheeled';
  const vehicles = units.filter((u) => !u.isInfantry);
  if (vehicles.length === 0) return 'foot';
  return vehicles.every((u) => u.spec.amphibious) && units.every((u) => !u.isInfantry) ? 'amphib' : 'tracked';
}

export function createGroup(sim: Sim, units: Unit[], name?: string): BattleGroup | null {
  const ground = units.filter((u) => u.onMap && !u.isAir);
  if (ground.length < 2) return null;
  for (const u of ground) if (u.groupId >= 0) leaveGroup(sim, u);
  const side = ground[0]!.side;
  const g = new BattleGroup(sim.nextId++, side, name ?? `Zgrupowanie ${++sim.sides[side as 0 | 1].groupsMade}`);
  const lead = ordered(ground)[0]!;
  g.ax = lead.x;
  g.az = lead.z;
  g.heading = lead.heading;
  for (const u of ground) {
    g.members.push(u.id);
    u.groupId = g.id;
    u.orders = [];
    u.path = null;
  }
  g.trail = [[g.ax, g.az]];
  sim.groups.set(g.id, g);
  return g;
}

export function leaveGroup(sim: Sim, u: Unit): void {
  const g = sim.groups.get(u.groupId);
  u.groupId = -1;
  u.formationTarget = null;
  if (!g) return;
  g.members = g.members.filter((id) => id !== u.id);
  if (g.members.length === 0) sim.groups.delete(g.id);
}

export function disband(sim: Sim, g: BattleGroup): void {
  for (const u of g.units(sim)) {
    u.groupId = -1;
    u.formationTarget = null;
  }
  sim.groups.delete(g.id);
}

export function joinGroup(sim: Sim, g: BattleGroup, u: Unit): void {
  if (u.groupId === g.id) return;
  if (u.groupId >= 0) leaveGroup(sim, u);
  g.members.push(u.id);
  u.groupId = g.id;
  u.orders = [];
  u.path = null;
}

export interface GroupMoveOptions {
  aggressive?: boolean;
  fast?: boolean;
  /** keep out of reach of the enemies known about, as supply columns do */
  avoid?: boolean;
  /** deploy in line on arrival, facing `heading`, members `spacing` m apart */
  front?: { heading: number; spacing: number };
}

export function groupMove(sim: Sim, g: BattleGroup, x: number, z: number, opts: GroupMoveOptions = {}): void {
  const units = g.units(sim);
  if (units.length === 0) return;
  const path = sim.findPath(groupNavClass(units), g.side, opts.avoid ? 'logistic' : pathRole(units), g.ax, g.az, x, z, opts.fast === true);
  if (!path) {
    sim.message(g.side, `${g.name}: brak przejazdu`);
    return;
  }
  if (!g.path && path.length > 0) {
    // setting off from a halt: within a class the member nearest the way out leads, so the
    // members do not cross each other on their way to their places
    const [fx, fz] = path[Math.min(1, path.length - 1)]!;
    const bx = fx - g.ax;
    const bz = fz - g.az;
    const along = (u: Unit) => (u.x - g.ax) * bx + (u.z - g.az) * bz;
    const byId = new Map(units.map((u) => [u.id, u]));
    g.members.sort((p, q) => {
      const a = byId.get(p);
      const b = byId.get(q);
      if (!a || !b) return 0;
      return CLASS_ORDER[a.spec.cls]! - CLASS_ORDER[b.spec.cls]! || along(b) - along(a);
    });
  }
  g.path = path;
  g.pathIdx = 0;
  g.aggressive = opts.aggressive ?? false;
  g.fast = opts.fast ?? true;
  g.front = opts.front ?? null;
  g.finalHeading = null;
}

export function updateGroup(sim: Sim, g: BattleGroup, dt: number): void {
  g.members = g.members.filter((id) => {
    const u = sim.units.get(id);
    return u !== undefined && u.alive && (u.onMap || u.carrierId >= 0) && u.groupId === g.id;
  });
  const units = ordered(g.units(sim));
  if (g.members.length === 0) {
    sim.groups.delete(g.id);
    return;
  }
  if (units.length === 0) return;

  // speed of the slowest member on the ground the anchor is crossing
  const cover = sim.map.coverAt(g.ax, g.az);
  const road = cover === COVER.ROAD || cover === COVER.BRIDGE;
  const slope = sim.map.slopeAt(g.ax, g.az);
  let v = Infinity;
  for (const u of units) {
    if (cannotMove(u)) continue;
    const f = road ? 1 : coverSpeedFactor(u.spec.mobility, u.spec.amphibious, cover, slope);
    v = Math.min(v, road ? u.spec.roadSpeed : u.spec.offSpeed * mud(sim, u) * Math.max(0.2, f));
  }
  if (!Number.isFinite(v)) v = 0;
  // wait for stragglers
  let lag = 0;
  let left = 0;
  for (let i = 0; i < units.length; i++) {
    const s = slot(g, i, units);
    if (cannotMove(units[i]!)) continue;
    const d = Math.hypot(s[0] - units[i]!.x, s[1] - units[i]!.z);
    // after a long wait the group goes on; the one left behind follows by its own way
    if (d > LAG_STOP_M && g.waited > LAG_PATIENCE_S && units.length > 1) left++;
    else lag = Math.max(lag, d);
  }
  if (left === units.length) lag = Infinity;
  if (g.path && lag > LAG_STOP_M) g.waited += dt;
  else if (left === 0) g.waited = Math.max(0, g.waited - dt * 2);
  // an attack-moving group stops while any member is fighting
  if (g.aggressive && units.some((u) => isEngaging(sim, u))) v = 0;
  if (!g.fast) v *= MARCH_PACE;
  if (lag > LAG_STOP_M) v = 0;
  else if (lag > 120) v *= 0.3;
  v *= 0.92;

  if (g.path) {
    const [tx, tz] = g.path[g.pathIdx]!;
    const d = Math.hypot(tx - g.ax, tz - g.az);
    const final = g.pathIdx === g.path.length - 1;
    if (d < 6) {
      if (final) {
        g.path = null;
        if (g.front) {
          g.formation = 'line';
          g.lineSpacing = g.front.spacing;
          g.finalHeading = g.front.heading;
          g.front = null;
        }
      } else g.pathIdx++;
    } else {
      const want = Math.atan2(tx - g.ax, tz - g.az);
      g.heading = wrapPi(g.heading + Math.max(-0.6 * dt, Math.min(0.6 * dt, wrapPi(want - g.heading))));
      g.speed = Math.min(v, final ? Math.sqrt(4 * d) : v);
      // the anchor moves straight at the waypoint; its heading only turns the formation
      const step = Math.min(d, g.speed * dt);
      g.ax += ((tx - g.ax) / d) * step;
      g.az += ((tz - g.az) / d) * step;
      const last = g.trail[g.trail.length - 1]!;
      if (Math.hypot(g.ax - last[0], g.az - last[1]) >= TRAIL_STEP_M) {
        g.trail.push([g.ax, g.az]);
        if (g.trail.length > TRAIL_MAX) g.trail.shift();
      }
    }
  }
  if (!g.path) {
    g.speed = 0;
    if (g.finalHeading !== null) {
      const err = wrapPi(g.finalHeading - g.heading);
      if (Math.abs(err) < 0.01) g.finalHeading = null;
      else g.heading = wrapPi(g.heading + Math.max(-0.8 * dt, Math.min(0.8 * dt, err)));
    }
  }

  const taken: [number, number][] = [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    let [sx, sz] = slot(g, i, units);
    const c = sim.map.coverAt(sx, sz);
    const roadSlot = c === COVER.ROAD || c === COVER.BRIDGE;
    if (!roadSlot && coverSpeedFactor(u.spec.mobility, u.spec.amphibious, c, sim.map.slopeAt(sx, sz)) === 0) {
      [sx, sz] = trailPoint(g, i * 30);
    }
    if (!u.isInfantry) {
      const free = sim.map.pushOutOfBuildings(sx, sz, Math.max(u.spec.size.l, u.spec.size.w) * 0.45 + 2);
      if (free) [sx, sz] = [free.x, free.z];
      // two vehicles moved to the same free spot would shove each other for ever: spread them back along the track
      for (let k = 1; k <= 5 && taken.some((t) => Math.hypot(t[0] - sx, t[1] - sz) < 9); k++) {
        [sx, sz] = trailPoint(g, i * 30 + k * 14);
        const f2 = sim.map.pushOutOfBuildings(sx, sz, Math.max(u.spec.size.l, u.spec.size.w) * 0.45 + 2);
        if (f2) [sx, sz] = [f2.x, f2.z];
      }
      taken.push([sx, sz]);
      [sx, sz] = detourSlot(sim, u, sx, sz);
    }
    u.formationTarget = { x: sx, z: sz, speed: g.speed };
    u.marching = !g.fast;
    // halted in place: face the way the group faces
    u.wantHeading = !g.path && g.finalHeading === null && g.formation !== 'column' ? g.heading : null;
  }
}

/** True when a straight drive from a to b would cross a house or, for a longer one, ground the vehicle cannot pass. */
function blockedBetween(sim: Sim, u: Unit, bx: number, bz: number): boolean {
  if (houseBetween(sim, u.x, u.z, bx, bz)) return true;
  const d = Math.hypot(bx - u.x, bz - u.z);
  if (d < 60) return false;
  const n = Math.ceil(d / 8);
  for (let k = 1; k < n; k++) {
    const x = u.x + ((bx - u.x) * k) / n;
    const z = u.z + ((bz - u.z) * k) / n;
    const c = sim.effectiveCoverAt(x, z);
    if (c === COVER.ROAD || c === COVER.BRIDGE) continue;
    if (coverSpeedFactor(u.spec.mobility, u.spec.amphibious, c, sim.map.slopeAt(x, z)) === 0) return true;
  }
  return false;
}

/** True when a straight drive from a to b would cross a house (cover grid check). */
function houseBetween(sim: Sim, ax: number, az: number, bx: number, bz: number): boolean {
  const d = Math.hypot(bx - ax, bz - az);
  const n = Math.ceil(d / 6);
  for (let k = 1; k < n; k++) {
    const t = k / n;
    if (sim.map.buildingHeightAt(ax + (bx - ax) * t, az + (bz - az) * t) > 0) return true;
  }
  return false;
}

/**
 * A vehicle far from its slot with a house, a river or a steep bank in the way steers along a path
 * round it (waypoint by waypoint) instead of driving into it and stopping the whole group.
 */
function detourSlot(sim: Sim, u: Unit, sx: number, sz: number): [number, number] {
  const d = Math.hypot(sx - u.x, sz - u.z);
  if (d < 20 || !blockedBetween(sim, u, sx, sz)) {
    u.slotPath = null;
    return [sx, sz];
  }
  if (!u.slotPath || sim.time - u.slotPathAt > 6) {
    const path = sim.findPath(sim.map.navClass(u.spec.mobility, u.spec.amphibious), u.side, pathRole([u]), u.x, u.z, sx, sz, true);
    if (!path) return [sx, sz];
    u.slotPath = path;
    u.slotPathIdx = 0;
    u.slotPathAt = sim.time;
  }
  const sp = u.slotPath;
  while (u.slotPathIdx < sp.length - 1 && Math.hypot(sp[u.slotPathIdx]![0] - u.x, sp[u.slotPathIdx]![1] - u.z) < 14) u.slotPathIdx++;
  const [wx, wz] = sp[u.slotPathIdx]!;
  return [wx, wz];
}

/** World position of member i's slot. */
function slot(g: BattleGroup, i: number, units: Unit[]): [number, number] {
  if (g.formation === 'column') {
    let back = 0;
    for (let k = 1; k <= i; k++) back += units[k]!.isInfantry && units[k - 1]!.isInfantry ? 20 : 35;
    return trailPoint(g, back);
  }
  let x: number;
  let z: number;
  if (g.formation === 'line') {
    x = (i - (units.length - 1) / 2) * g.lineSpacing;
    z = 0;
  } else {
    const k = Math.ceil(i / 2);
    x = (i % 2 === 1 ? 1 : -1) * k * 40;
    z = -k * 32;
  }
  const s = Math.sin(g.heading);
  const c = Math.cos(g.heading);
  // right = (cos h, -sin h), forward = (sin h, cos h)
  return [g.ax + x * c + z * s, g.az - x * s + z * c];
}

/** Point on the anchor's track `back` metres behind it (the track's start if it is shorter). */
function trailPoint(g: BattleGroup, back: number): [number, number] {
  let remaining = back;
  let px = g.ax;
  let pz = g.az;
  for (let k = g.trail.length - 1; k >= 0; k--) {
    const [x, z] = g.trail[k]!;
    const d = Math.hypot(px - x, pz - z);
    if (d >= remaining && d > 0) {
      const t = remaining / d;
      return [px + (x - px) * t, pz + (z - pz) * t];
    }
    remaining -= d;
    px = x;
    pz = z;
  }
  // track too short: line up behind its start along the group's heading
  return [px - Math.sin(g.heading) * remaining, pz - Math.cos(g.heading) * remaining];
}

/** Members' order of march as labels, for the HUD. */
export function composition(sim: Sim, g: BattleGroup): string {
  const counts = new Map<string, number>();
  for (const u of g.units(sim)) counts.set(u.spec.short, (counts.get(u.spec.short) ?? 0) + 1);
  return [...counts].map(([k, n]) => `${n}× ${k}`).join(', ');
}
