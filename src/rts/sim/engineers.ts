// Engineers: anti-tank minefields, prepared positions with sandbags, lifting enemy mines and
// mending halted vehicles. Fields and positions are plain records on the Sim (saved with the
// battle). Own vehicles use the marked lanes of their own fields; an enemy field is known to a side
// once somebody has seen its mines or driven onto one.

import { FIELD, NAV_CELL_M, type Side } from '../config';
import { isOutOfFuel } from './fuel';
import { groupNavClass, leaveGroup } from './groups';
import type { Sim } from './sim';
import { pathRole } from './threat';
import type { Order, Unit } from './unit';

export interface MineField {
  id: number;
  side: Side;
  x: number;
  z: number;
  /** direction it faces; the front lies across it */
  heading: number;
  mines: number;
  knownTo: [boolean, boolean];
}

/** A prepared position: a ring of sandbags open to the rear. */
export interface Work {
  id: number;
  side: Side;
  x: number;
  z: number;
  heading: number;
}

/** Position of (x, z) in a field's own axes: `a` along the front, `d` in depth. */
function inField(f: MineField, x: number, z: number): { a: number; d: number } {
  const s = Math.sin(f.heading);
  const c = Math.cos(f.heading);
  const dx = x - f.x;
  const dz = z - f.z;
  return { a: dx * c - dz * s, d: dx * s + dz * c };
}

export function insideField(f: MineField, x: number, z: number, margin = 0): boolean {
  const p = inField(f, x, z);
  return Math.abs(p.a) <= FIELD.mineFront / 2 + margin && Math.abs(p.d) <= FIELD.mineDepth / 2 + margin;
}

/** The four corners of a field on the ground, for drawing. */
export function fieldCorners(f: Pick<MineField, 'x' | 'z' | 'heading'>): [number, number][] {
  const s = Math.sin(f.heading);
  const c = Math.cos(f.heading);
  const w = FIELD.mineFront / 2;
  const h = FIELD.mineDepth / 2;
  return ([[-w, -h], [w, -h], [w, h], [-w, h]] as const).map(([a, d]) => [f.x + a * c + d * s, f.z - a * s + d * c]);
}

/** Extra cost (s per metre) of a nav cell with known enemy mines: worth a detour of about half a kilometre. */
const MINE_COST = 1.5;
/** mined version of a cost grid, kept until the side learns of another field or one is lifted */
const mined = new WeakMap<Float32Array, { key: string; cost: Float32Array }[]>();

/** `cost` with the enemy minefields `side` knows of made dear, so routes lead around them. */
export function avoidMines(sim: Sim, side: number, cost: Float32Array): Float32Array {
  const known = sim.mineFields.filter((f) => f.side !== side && f.mines > 0 && f.knownTo[side as Side]);
  if (known.length === 0) return cost;
  const key = known.map((f) => f.id).join();
  let slots = mined.get(cost);
  if (!slots) mined.set(cost, (slots = []));
  const hit = slots.find((s) => s.key === key);
  if (hit) return hit.cost;
  const out = new Float32Array(cost);
  for (const f of known) {
    const cells = new Set<number>();
    const s = Math.sin(f.heading);
    const c = Math.cos(f.heading);
    for (let a = -FIELD.mineFront / 2 - 6; a <= FIELD.mineFront / 2 + 6; a += 6) {
      for (let d = -FIELD.mineDepth / 2 - 6; d <= FIELD.mineDepth / 2 + 6; d += 6) {
        cells.add(sim.map.nav.cellOf(f.x + a * c + d * s, f.z - a * s + d * c));
      }
    }
    for (const k of cells) out[k] = out[k]! + MINE_COST;
  }
  slots.unshift({ key, cost: out });
  if (slots.length > 3) slots.pop();
  return out;
}

/** The side learns of the field; its vehicles already bound across it look for another way. */
function reveal(sim: Sim, f: MineField, side: Side): void {
  if (f.knownTo[side]) return;
  f.knownTo[side] = true;
  for (const u of sim.unitList) {
    if (u.side !== side || !u.onMap || u.isAir || u.isInfantry || !u.path || !crosses(f, u.x, u.z, u.path, u.pathIdx)) continue;
    const [gx, gz] = u.path[u.path.length - 1]!;
    sim.setPath(u, gx, gz);
  }
  for (const g of sim.groups.values()) {
    if (g.side !== side || !g.path || !crosses(f, g.ax, g.az, g.path, g.pathIdx)) continue;
    const units = g.units(sim);
    if (units.length === 0) continue;
    const [gx, gz] = g.path[g.path.length - 1]!;
    g.path = sim.findPath(groupNavClass(units), side, pathRole(units), g.ax, g.az, gx, gz, g.fast);
    g.pathIdx = 0;
  }
}

function crosses(f: MineField, x: number, z: number, path: [number, number][], from: number): boolean {
  for (let k = from; k < path.length; k++) {
    const [qx, qz] = path[k]!;
    const n = Math.max(1, Math.ceil(Math.hypot(qx - x, qz - z) / (NAV_CELL_M / 4)));
    for (let i = 0; i <= n; i++) if (insideField(f, x + ((qx - x) * i) / n, z + ((qz - z) * i) / n, 3)) return true;
    x = qx;
    z = qz;
  }
  return false;
}

export function workAt(sim: Sim, x: number, z: number): Work | null {
  for (const w of sim.works) if (Math.hypot(w.x - x, w.z - z) < FIELD.workRadius) return w;
  return null;
}

export type FieldOrder = 'mine' | 'dig';

/** Sends the nearest able engineer squad of `units` to lay mines or dig in at (x, z), facing `heading`. */
export function orderFieldWork(sim: Sim, units: Unit[], kind: FieldOrder, x: number, z: number, heading: number, queue = false): Unit | null {
  const left = (u: Unit) => (kind === 'mine' ? u.minesLeft : u.worksLeft) - u.orders.filter((o) => o.kind === kind).length;
  const able = units.filter((u) => u.onMap && u.spec.engineer && left(u) > 0);
  if (able.length === 0) return null;
  const busy = (u: Unit) => (u.orders.some((o) => o.kind === 'mine' || o.kind === 'dig') ? 5000 : 0);
  able.sort((a, b) => Math.hypot(a.x - x, a.z - z) + busy(a) - Math.hypot(b.x - x, b.z - z) - busy(b));
  const u = able[0]!;
  if (u.groupId >= 0) leaveGroup(sim, u);
  const o: Order = { kind, x, z, facing: heading };
  if (queue && u.orders.length > 0) u.orders.push(o);
  else {
    u.orders = [o];
    u.workT = 0;
    sim.startOrder(u);
  }
  return u;
}

/** Whether mines or a position can go here: open, dry ground, clear of houses and of other fields. */
export function groundForWork(sim: Sim, kind: FieldOrder, x: number, z: number): boolean {
  if (sim.map.heightAt(x, z) < 0.3 || sim.map.slopeAt(x, z) > 0.45) return false;
  if (sim.map.pushOutOfBuildings(x, z, kind === 'dig' ? 9 : 14)) return false;
  if (kind === 'mine') return !sim.mineFields.some((f) => f.mines > 0 && Math.hypot(f.x - x, f.z - z) < FIELD.mineDepth);
  return !sim.works.some((w) => Math.hypot(w.x - x, w.z - z) < FIELD.workRadius * 1.6);
}

/** An engineer squad's `mine` or `dig` order: walk there, work, done. */
export function updateFieldOrder(sim: Sim, u: Unit, dt: number): void {
  const o = u.orders[0]!;
  const finish = () => {
    u.workT = 0;
    u.orders.shift();
    u.path = null;
    sim.startOrder(u);
  };
  if (Math.hypot(o.x - u.x, o.z - u.z) > 8) {
    if (!u.path && !sim.setPath(u, o.x, o.z)) finish();
    return;
  }
  u.path = null;
  // nobody lays mines with his face in the dirt
  if (u.suppression > 0.5) return;
  if (u.workT === 0 && !groundForWork(sim, o.kind as FieldOrder, o.x, o.z)) {
    sim.message(u.side, 'Saperzy: tu nie da się pracować');
    finish();
    return;
  }
  u.workT += dt * Math.max(0.4, u.strength());
  if (u.workT < (o.kind === 'mine' ? FIELD.layS : FIELD.digS)) return;
  const side = u.side as Side;
  if (o.kind === 'mine') {
    u.minesLeft--;
    sim.mineFields.push({ id: sim.nextId++, side, x: o.x, z: o.z, heading: o.facing ?? u.heading, mines: FIELD.mines, knownTo: [side === 0, side === 1] });
    sim.message(side, 'Saperzy: pole minowe gotowe');
  } else {
    u.worksLeft--;
    sim.works.push({ id: sim.nextId++, side, x: o.x, z: o.z, heading: o.facing ?? u.heading });
    sim.message(side, 'Saperzy: stanowisko z worków gotowe');
  }
  finish();
}

const TICKS = 15;

/** Mines under tracks, mines found and lifted, and vehicles mended by engineers standing next to them. */
export function updateEngineers(sim: Sim, dt: number): void {
  if (sim.mineFields.length > 0) for (const f of sim.mineFields) if (f.mines > 0) drivenOver(sim, f, dt);
  if (sim.tick % TICKS !== 0) return;
  const step = dt * TICKS;
  if (sim.mineFields.length > 0) {
    for (const f of sim.mineFields) if (f.mines > 0) foundAndLifted(sim, f, step);
    if (sim.tick % 300 === 0) sim.mineFields = sim.mineFields.filter((f) => f.mines > 0);
  }
  for (const u of sim.unitList) {
    if (!u.spec.engineer || !u.onMap || u.moving || u.garrison >= 0 || u.orders.length > 0 || u.suppression > 0.5) continue;
    mendAround(sim, { x: u.x, z: u.z, side: u.side, power: Math.max(0.4, u.strength()), reach: FIELD.repairM }, step);
  }
}

function drivenOver(sim: Sim, f: MineField, dt: number): void {
  sim.hash.query(f.x, f.z, FIELD.mineFront / 2 + 15, (u) => {
    if (u.side === f.side || !u.onMap || u.isInfantry || u.isAir || Math.abs(u.speed) < 0.3 || f.mines <= 0) return;
    if (!insideField(f, u.x, u.z, 1)) return;
    const p = FIELD.hitPerM * Math.abs(u.speed) * dt * (f.mines / FIELD.mines);
    if (sim.rng.next() < p) blowUnder(sim, f, u);
  });
}

function blowUnder(sim: Sim, f: MineField, u: Unit): void {
  f.mines--;
  const enemy = (1 - f.side) as Side;
  if (!f.knownTo[enemy]) {
    reveal(sim, f, enemy);
    sim.message(enemy, `${u.spec.short}: najechano na minę! Pole minowe zaznaczone na mapie`);
  }
  sim.emit({ t: 'impact', x: u.x, y: u.y, z: u.z, size: 1.3, water: false });
  sim.emit({ t: 'hit', x: u.x, y: u.y + 0.4, z: u.z, pen: true });
  u.hitAt = sim.time;
  u.speed = 0;
  u.immobilized = true;
  const cls = u.spec.cls;
  const armoured = u.spec.armour.hullSide >= 10;
  u.hp -= (cls === 'tank' ? 0.25 : armoured ? 0.55 : 0.95) * (0.75 + sim.rng.next() * 0.5);
  if (u.hp <= 0) sim.destroy(u, !armoured && sim.rng.next() < 0.4, f.side);
  else if (sim.rng.next() < 0.15) u.burning = Math.max(u.burning, 15);
}

function foundAndLifted(sim: Sim, f: MineField, step: number): void {
  const enemy = (1 - f.side) as Side;
  const reach = FIELD.mineFront / 2 + FIELD.spotEngineerM;
  sim.hash.query(f.x, f.z, reach, (u) => {
    if (u.side !== enemy || !u.isInfantry || !u.onMap || f.mines <= 0) return;
    const p = inField(f, u.x, u.z);
    const gap = Math.hypot(Math.max(0, Math.abs(p.a) - FIELD.mineFront / 2), Math.max(0, Math.abs(p.d) - FIELD.mineDepth / 2));
    if (!f.knownTo[enemy] && gap < (u.spec.engineer ? FIELD.spotEngineerM : FIELD.spotInfantryM)) {
      reveal(sim, f, enemy);
      sim.message(enemy, `${u.spec.short}: wykryto pole minowe`);
    }
    if (!u.spec.engineer || !f.knownTo[enemy] || gap > FIELD.liftM || u.moving || u.suppression > 0.5) return;
    if (u.orders.some((o) => o.kind === 'mine' || o.kind === 'dig')) return;
    u.workT += step;
    while (u.workT >= FIELD.liftS && f.mines > 0) {
      u.workT -= FIELD.liftS;
      f.mines--;
    }
    if (f.mines === 0) {
      u.workT = 0;
      sim.message(enemy, 'Saperzy: przejście rozminowane');
    }
  });
}

/** What a vehicle needs mended, most urgent first; null when it is fit. */
export function needsRepair(u: Unit): 'track' | 'gun' | 'hull' | null {
  if (u.isAir || u.isInfantry || !u.onMap || u.burning > 0) return null;
  return u.immobilized ? 'track' : u.gunDamaged ? 'gun' : u.hp < u.spec.hp * FIELD.hpMax - 0.01 ? 'hull' : null;
}

/** Mends the neediest halted vehicle within `reach` of a place: engineers, or a base's workshop. */
export function mendAround(sim: Sim, e: { x: number; z: number; side: number; power: number; reach: number }, step: number): void {
  let best: Unit | null = null;
  let bestScore = Infinity;
  sim.hash.query(e.x, e.z, e.reach + 6, (v) => {
    if (v.side !== e.side || v.moving) return;
    const need = needsRepair(v);
    const d = Math.hypot(v.x - e.x, v.z - e.z);
    // stay off a vehicle that is still being shot at
    if (!need || d > e.reach + v.spec.size.l / 2 || sim.time - v.hitAt < 8) return;
    const score = d + (need === 'track' ? 0 : need === 'gun' ? 100 : 200);
    if (score < bestScore) {
      bestScore = score;
      best = v;
    }
  });
  const v = best as Unit | null;
  if (!v) return;
  v.repairT += step * e.power;
  v.hp = Math.min(Math.max(v.hp, v.spec.hp * FIELD.hpMax), v.hp + FIELD.hpPerS * step);
  if (v.immobilized && v.repairT >= FIELD.trackS) {
    v.immobilized = false;
    v.repairT = 0;
    sim.message(v.side, `${v.spec.short}: naprawiony, może jechać`);
    if (v.orders[0] && !v.path && !isOutOfFuel(v)) sim.startOrder(v);
  } else if (!v.immobilized && v.gunDamaged && v.repairT >= FIELD.gunS) {
    v.gunDamaged = false;
    v.repairT = 0;
    sim.message(v.side, `${v.spec.short}: uzbrojenie naprawione`);
  }
}
