// Orders from the player and the AI: move (spread into a block so units do not pile up), attack,
// embark into trucks/IFVs, unload, stop, rearm; plus the per-tick upkeep of the orders in progress.

import { isIndirectWeapon, type Side } from '../config';
import { hasLineToDepot } from './combat';
import type { DepotState } from './depots';
import { updateFieldOrder } from './engineers';
import { isOutOfFuel } from './fuel';
import { canGarrison, distToBuildingFootprint, enterBuilding, exitBuilding, nearestDoorPoint } from './garrison';
import { type BattleGroup, createGroup, disband, groupMove, joinGroup, leaveGroup } from './groups';
import type { Sim } from './sim';
import { type Order, type Unit, weaponCanEngageDepot } from './unit';

export interface MoveOptions {
  queue?: boolean;
  aggressive?: boolean;
  /** full speed; false: the march pace (undefined counts as full speed) */
  fast?: boolean;
}

/**
 * Move a selection. Units whose whole battle group is selected move as that group; the rest get
 * individual destinations in ranks around the point (tanks in front, then IFVs, support, infantry),
 * facing the direction of travel.
 */
const AREA_INSET_M = 30;

function clampToArea(sim: Sim, x: number, z: number): [number, number] {
  const a = sim.area;
  if (!a) return [x, z];
  const x0 = a.x0 + AREA_INSET_M;
  const x1 = a.x1 - AREA_INSET_M;
  const z0 = a.z0 + AREA_INSET_M;
  const z1 = a.z1 - AREA_INSET_M;
  return [
    x0 <= x1 ? Math.max(x0, Math.min(x1, x)) : (a.x0 + a.x1) / 2,
    z0 <= z1 ? Math.max(z0, Math.min(z1, z)) : (a.z0 + a.z1) / 2,
  ];
}

export function orderMove(sim: Sim, units: Unit[], x: number, z: number, opts: MoveOptions = {}): void {
  [x, z] = clampToArea(sim, x, z);
  const { groups, loose } = splitByGroup(sim, units);
  for (const g of groups) groupMove(sim, g, x, z, { aggressive: opts.aggressive, fast: opts.fast });
  if (loose.length === 0) return;
  // helicopters keep the plain block; ground units form ranks facing the direction of travel
  const air = loose.filter((u) => u.isAir);
  const ground = loose.filter((u) => !u.isAir && u.carrierId < 0);
  if (air.length > 0) moveBlock(sim, air, x, z, opts);
  if (ground.length === 0) return;
  let cx = 0;
  let cz = 0;
  for (const u of ground) {
    cx += u.x;
    cz += u.z;
  }
  cx /= ground.length;
  cz /= ground.length;
  const dir = Math.atan2(x - cx, z - cz);
  const s = Math.sin(dir);
  const c = Math.cos(dir);
  const placed = rankSlots(ground, (u) => (u.x - cx) * c - (u.z - cz) * s).map((slot) => {
    const [tx, tz] = clampToArea(sim, x + slot.lateral * c - slot.depth * s, z - slot.lateral * s - slot.depth * c);
    return { u: slot.u, x: tx, z: tz };
  });
  spreadSlots(sim, placed);
  for (const p of placed) giveMove(sim, p.u, { kind: 'move', x: p.x, z: p.z, aggressive: opts.aggressive, fast: opts.fast }, opts.queue);
}

/** Least distance between two places, m: vehicles keep a formation gap, squads a loose one. */
export function slotGap(a: Unit, b: Unit): number {
  return a.isInfantry && b.isInfantry ? 15 : 30;
}

/**
 * Pushes places that came out too close (a clamp to the area edge squeezes them) apart again, so
 * no two vehicles are given the same spot to stop on.
 */
function spreadSlots(sim: Sim, slots: { u: Unit; x: number; z: number }[]): void {
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (let i = 0; i < slots.length; i++) {
      for (let j = i + 1; j < slots.length; j++) {
        const a = slots[i]!;
        const b = slots[j]!;
        const gap = slotGap(a.u, b.u);
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        let d = Math.hypot(dx, dz);
        if (d >= gap) continue;
        if (d < 1e-3) {
          dx = 1;
          dz = 0;
          d = 1;
        }
        const k = (gap - d) / 2 / d;
        const pa = clampToArea(sim, a.x - dx * k, a.z - dz * k);
        const pb = clampToArea(sim, b.x + dx * k, b.z + dz * k);
        a.x = pa[0];
        a.z = pa[1];
        b.x = pb[0];
        b.z = pb[1];
        moved = true;
      }
    }
    if (!moved) return;
  }
}

/** Rank of a class in a formation: 0 tanks, 1 IFVs, 2 support (AA, mortars, trucks), 3 infantry. */
function classRank(u: Unit): number {
  switch (u.spec.cls) {
    case 'tank':
      return 0;
    case 'ifv':
      return 1;
    case 'infantry':
      return 3;
    default:
      return 2;
  }
}

const RANK_GAP = 70;
const ROW_GAP = 50;

/**
 * Slots for a mixed force: one rank per class present (heaviest first), each a line across the
 * direction of travel centred on the point. `depth` is metres behind the first rank, `lateral`
 * metres to the right. Within a rank units keep their left-to-right order (`right`) so paths
 * do not cross; a rank that is too long is split into interleaved rows.
 */
function rankSlots(units: Unit[], right: (u: Unit) => number): { u: Unit; lateral: number; depth: number }[] {
  const out: { u: Unit; lateral: number; depth: number }[] = [];
  let depth = 0;
  for (let r = 0; r <= 3; r++) {
    const rank = units.filter((u) => classRank(u) === r).sort((a, b) => right(a) - right(b));
    if (rank.length === 0) continue;
    const spacing = r === 3 ? 55 : 45;
    const cap = Math.max(4, Math.floor(700 / spacing));
    const rows = Math.ceil(rank.length / cap);
    rank.forEach((u, k) => {
      const row = k % rows;
      const col = Math.floor(k / rows);
      out.push({ u, lateral: (col - (rowLen(rank.length, rows, row) - 1) / 2) * spacing, depth: depth + row * ROW_GAP });
    });
    depth += (rows - 1) * ROW_GAP + RANK_GAP;
  }
  return out;
}

/** Number of units in an interleaved row. */
function rowLen(n: number, rows: number, row: number): number {
  return Math.floor((n - row - 1) / rows) + 1;
}

/** Plain block around the point (helicopters). */
function moveBlock(sim: Sim, loose: Unit[], x: number, z: number, opts: MoveOptions): void {
  let cx = 0;
  let cz = 0;
  for (const u of loose) {
    cx += u.x;
    cz += u.z;
  }
  cx /= loose.length;
  cz /= loose.length;
  const dir = Math.atan2(x - cx, z - cz);
  const cols = Math.ceil(Math.sqrt(loose.length * 2));
  const spacing = 40;
  const right = (u: Unit) => (u.x - cx) * Math.cos(dir) - (u.z - cz) * Math.sin(dir);
  const sorted = [...loose].sort((a, b) => right(a) - right(b));
  sorted.forEach((u, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const ox = (col - (Math.min(cols, sorted.length) - 1) / 2) * spacing;
    const oz = -row * spacing;
    const [tx, tz] = clampToArea(sim, x + ox * Math.cos(dir) + oz * Math.sin(dir), z - ox * Math.sin(dir) + oz * Math.cos(dir));
    giveMove(sim, u, { kind: 'move', x: tx, z: tz, aggressive: opts.aggressive, fast: opts.fast }, opts.queue);
  });
}

function giveMove(sim: Sim, u: Unit, order: Order, queue?: boolean): void {
  if (order.kind === 'move' && isOutOfFuel(u)) return;
  u.wantHeading = null;
  if (queue && u.orders.length > 0) {
    u.orders.push(order);
  } else {
    u.orders = [order];
    sim.startOrder(u);
  }
}

/** Least room a unit takes on a front, metres. */
function frontWidth(u: Unit): number {
  return u.isInfantry ? 22 : 34;
}

/**
 * Front order (right-drag, as in Marchland): the selection deploys side by side on the line from
 * (ax, az) to (bx, bz), facing `heading`. A whole battle group takes its share of the line and
 * stands in line formation on it; loose units take one place each. Units keep their order along
 * the line so their paths do not cross. A front shorter than the units need grows about its middle.
 */
export function orderFront(sim: Sim, units: Unit[], ax: number, az: number, bx: number, bz: number, heading: number, opts: MoveOptions = {}): void {
  [ax, az] = clampToArea(sim, ax, az);
  [bx, bz] = clampToArea(sim, bx, bz);
  const { groups, loose } = splitByGroup(sim, units);
  type Part = { g?: BattleGroup; u?: Unit; width: number; n: number; x: number; z: number; rank: number };
  const parts: Part[] = [];
  const looseGround = loose.filter((u) => !u.isAir && u.carrierId < 0);
  // the first rank is the heaviest class present (battle groups stand in it too)
  const ranks = [...new Set(looseGround.map(classRank))].sort((p, q) => p - q);
  for (const g of groups) {
    const us = g.units(sim);
    if (us.length === 0) continue;
    parts.push({ g, width: us.reduce((a, u) => a + frontWidth(u), 0), n: us.length, x: g.ax, z: g.az, rank: 0 });
  }
  for (const u of loose) {
    if (u.isAir) parts.push({ u, width: frontWidth(u), n: 1, x: u.x, z: u.z, rank: 0 });
    else if (u.carrierId < 0) parts.push({ u, width: frontWidth(u), n: 1, x: u.x, z: u.z, rank: ranks.indexOf(classRank(u)) });
  }
  if (parts.length === 0) return;
  let len = Math.hypot(bx - ax, bz - az);
  const lx = len > 1 ? (bx - ax) / len : Math.cos(heading);
  const lz = len > 1 ? (bz - az) / len : -Math.sin(heading);
  const cx = (ax + bx) / 2;
  const cz = (az + bz) / 2;
  // the longest rank sets the least length of the front
  const need = (r: number) => parts.filter((p) => p.rank === r).reduce((a, p) => a + p.width, 0);
  const maxRank = Math.max(...parts.map((p) => p.rank));
  for (let r = 0; r <= maxRank; r++) len = Math.max(len, need(r));
  const sx = cx - (lx * len) / 2;
  const sz = cz - (lz * len) / 2;
  // ranks stand behind the front line, opposite to the facing
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  for (let r = 0; r <= maxRank; r++) {
    const rp = parts.filter((p) => p.rank === r);
    if (rp.length === 0) continue;
    const rneed = need(r);
    // keep the units' order along the line
    rp.sort((p, q) => (p.x - cx) * lx + (p.z - cz) * lz - ((q.x - cx) * lx + (q.z - cz) * lz));
    // a rank shorter than the front is centred on it, not stretched
    const rlen = r === 0 ? len : Math.min(len, rneed * 1.6);
    const rsx = cx - (lx * rlen) / 2;
    const rsz = cz - (lz * rlen) / 2;
    const back = r * RANK_GAP;
    let at = 0;
    for (const p of rp) {
      const share = (p.width / rneed) * rlen;
      const mid = at + share / 2;
      at += share;
      const [px, pz] = clampToArea(sim, (r === 0 ? sx : rsx) + lx * mid - fx * back, (r === 0 ? sz : rsz) + lz * mid - fz * back);
      if (p.g) {
        const spacing = p.n > 1 ? Math.min(90, Math.max(18, share / p.n)) : 45;
        groupMove(sim, p.g, px, pz, { aggressive: opts.aggressive, fast: opts.fast, front: { heading, spacing } });
      } else if (p.u) {
        giveMove(sim, p.u, { kind: 'move', x: px, z: pz, aggressive: opts.aggressive, fast: opts.fast, facing: heading }, opts.queue);
      }
    }
  }
}

export function orderAttack(sim: Sim, units: Unit[], target: Unit): void {
  for (const u of units) {
    if (!u.canFireAt(target)) continue;
    if (u.groupId >= 0) leaveGroup(sim, u);
    u.orders = [{ kind: 'attack', x: target.x, z: target.z, targetId: target.id }];
    u.path = null;
    for (const w of u.weapons) w.retargetIn = 0;
  }
}

/** Orders selected units to attack a depot (fire mission for indirect-only units, attack-ground for direct fire). */
export function orderAttackDepot(sim: Sim, units: Unit[], depot: DepotState): void {
  const indirect = units.filter((u) => u.isIndirectOnly);
  if (indirect.length > 0) orderFireMission(sim, indirect, depot.x, depot.z, false);
  for (const u of units) {
    if (u.isIndirectOnly || !u.canFireAtDepot()) continue;
    if (u.groupId >= 0) leaveGroup(sim, u);
    u.orders = [{ kind: 'attack', x: depot.x, z: depot.z, targetDepotId: depot.id }];
    u.path = null;
    for (const w of u.weapons) w.retargetIn = 0;
  }
}

/** Mortars and artillery fire `salvos` salvos on a point (smoke or high explosive), driving into range first. */
/** Distance (m) a gun or mortar drives off sideways after a fire mission with `scoot`. */
export const SCOOT_DISTANCE_M = 220;

export function orderFireMission(
  sim: Sim,
  units: Unit[],
  x: number,
  z: number,
  smoke: boolean,
  salvos?: number,
  opts: { scoot?: boolean; light?: boolean } = {},
): number {
  let n = 0;
  for (const u of units) {
    const w = u.weapons.find((ws) => (smoke || opts.light ? ws.spec.kind === 'mortar' || ws.spec.kind === 'howitzer' : isIndirectWeapon(ws.spec.kind)));
    if (!w || !u.onMap) continue;
    if (u.groupId >= 0) leaveGroup(sim, u);
    const count = salvos ?? (w.spec.kind === 'mlrs' ? 1 : 3);
    u.orders = [{ kind: 'fire', x, z, smoke, rounds: count * w.spec.burst, ...(opts.scoot ? { scoot: true } : {}), ...(opts.light ? { light: true } : {}) }];
    u.path = null;
    n++;
  }
  return n;
}

export function orderStop(sim: Sim, units: Unit[]): void {
  const { groups, loose } = splitByGroup(sim, units);
  for (const g of groups) g.path = null;
  for (const u of loose) {
    u.orders = [];
    u.path = null;
  }
}

/** Squads in the selection board the nearest carrier with room (the target first). */
export function orderEmbark(sim: Sim, squads: Unit[], carrier: Unit): void {
  const carriers = [carrier, ...sim.sideUnits(carrier.side).filter((c) => c !== carrier && c.onMap && c.spec.capacity > 0)];
  const reserved = new Map<number, number>();
  for (const sq of squads) {
    if (!sq.isInfantry || !sq.onMap) continue;
    const free = carriers
      .filter((c) => c.passengers.length + (reserved.get(c.id) ?? 0) < c.spec.capacity)
      .sort((a, b) => (a === carrier ? -1 : b === carrier ? 1 : Math.hypot(a.x - sq.x, a.z - sq.z) - Math.hypot(b.x - sq.x, b.z - sq.z)))[0];
    if (!free) {
      sim.message(sq.side, 'Brak miejsca w pojazdach');
      return;
    }
    reserved.set(free.id, (reserved.get(free.id) ?? 0) + 1);
    if (sq.groupId >= 0) leaveGroup(sim, sq);
    if (sq.garrison >= 0) exitBuilding(sim, sq, free.x, free.z);
    sq.orders = [{ kind: 'embark', x: free.x, z: free.z, targetId: free.id }];
    sq.path = null;
  }
}

/** Foot infantry walk to the building's nearest door and enter if there is room. */
/** Squads go to a house and occupy it; `fast: false` walks there at the march pace, otherwise they run. */
export function orderGarrison(sim: Sim, units: Unit[], buildingIndex: number, queue = false, fast?: boolean): void {
  const b = sim.map.buildings[buildingIndex];
  if (!b || sim.isBuildingWrecked(buildingIndex)) return;
  for (const sq of units) {
    if (!sq.alive || sq.carrierId >= 0 || !canGarrison(sq)) continue;
    if (sq.garrison === buildingIndex && !queue) continue;
    if (sq.groupId >= 0) leaveGroup(sim, sq);
    const [dx, dz] = nearestDoorPoint(sim.map, buildingIndex, sq.x, sq.z);
    giveMove(sim, sq, { kind: 'garrison', x: dx, z: dz, targetId: buildingIndex, ...(fast === undefined ? {} : { fast }) }, queue);
  }
}

/** Exits any garrisoned squads out to the nearest door point. */
export function orderExitBuilding(sim: Sim, units: Unit[]): void {
  for (const u of units) {
    if (!u.alive || u.garrison < 0) continue;
    exitBuilding(sim, u);
    u.orders = [];
    u.path = null;
  }
}

/** Carriers stop and let their squads out; `at` drives there first. */
export function orderUnload(sim: Sim, units: Unit[], at?: { x: number; z: number }): void {
  for (const u of units) {
    if (u.passengers.length === 0) continue;
    if (at) {
      if (u.groupId >= 0) leaveGroup(sim, u);
      u.orders = [{ kind: 'unload', x: at.x, z: at.z }];
      sim.startOrder(u);
    } else {
      u.orders = [{ kind: 'unload', x: u.x, z: u.z }];
      u.path = null;
    }
  }
}

export function orderRearm(sim: Sim, heli: Unit): void {
  const pad = sim.pads[heli.side as Side];
  heli.orders = [{ kind: 'rearm', x: pad.x, z: pad.z }];
  sim.startOrder(heli);
}

export function formGroup(sim: Sim, units: Unit[]): BattleGroup | null {
  return createGroup(sim, units);
}

export function disbandSelection(sim: Sim, units: Unit[]): void {
  const ids = new Set(units.map((u) => u.groupId).filter((id) => id >= 0));
  for (const id of ids) {
    const g = sim.groups.get(id);
    if (g) disband(sim, g);
  }
}

function splitByGroup(sim: Sim, units: Unit[]): { groups: BattleGroup[]; loose: Unit[] } {
  const groups: BattleGroup[] = [];
  const loose: Unit[] = [];
  const selected = new Set(units.map((u) => u.id));
  const seen = new Set<number>();
  for (const u of units) {
    if (!u.onMap) continue;
    const g = u.groupId >= 0 ? sim.groups.get(u.groupId) : undefined;
    if (g && g.members.every((id) => selected.has(id) || !sim.units.get(id)?.onMap)) {
      if (!seen.has(g.id)) {
        seen.add(g.id);
        groups.push(g);
      }
      continue;
    }
    if (g) leaveGroup(sim, u);
    loose.push(u);
  }
  return { groups, loose };
}

// --- per-tick upkeep ----------------------------------------------------------------------------

export function updateOrders(sim: Sim, dt: number): void {
  for (const u of sim.unitList) {
    if (!u.onMap) continue;
    const o = u.orders[0];
    if (u.isAir && !u.aiControlled) updateHeliSupply(sim, u, dt);
    if (!o) continue;
    if (o.kind === 'attack') updateAttack(sim, u);
    else if (o.kind === 'fire') updateFireMission(sim, u);
    else if (o.kind === 'embark') updateEmbark(sim, u);
    else if (o.kind === 'unload') updateUnload(sim, u);
    else if (o.kind === 'garrison') updateGarrison(sim, u);
    else if (o.kind === 'mine' || o.kind === 'dig') updateFieldOrder(sim, u, dt);
  }
}

function updateGarrison(sim: Sim, u: Unit): void {
  const o = u.orders[0]!;
  const bi = o.targetId ?? -1;
  const b = sim.map.buildings[bi];
  if (!b || sim.isBuildingWrecked(bi) || !canGarrison(u)) {
    u.orders.shift();
    u.path = null;
    sim.startOrder(u);
    return;
  }
  if (u.garrison === bi) {
    u.orders.shift();
    u.path = null;
    sim.startOrder(u);
    return;
  }
  const nearDoor = Math.hypot(o.x - u.x, o.z - u.z) < 6;
  const nearFoot = distToBuildingFootprint(b, u.x, u.z) < 4.5;
  if (!nearDoor && !nearFoot) {
    if (!u.path && !sim.setPath(u, o.x, o.z)) {
      u.orders.shift();
      sim.startOrder(u);
    }
    return;
  }
  const queued = u.orders.slice(1);
  if (enterBuilding(sim, u, bi)) {
    if (queued.length > 0) {
      u.orders = queued;
      sim.startOrder(u);
    }
    return;
  }
  u.orders.shift();
  u.path = null;
  u.speed = 0;
  if (u.side === sim.playerSide) sim.message(u.side, 'Budynek jest pełny');
  sim.startOrder(u);
}

/** An indirect-fire unit out of range of its fire mission drives towards the ring of valid ranges. */
function updateFireMission(sim: Sim, u: Unit): void {
  const o = u.orders[0]!;
  // all rounds away (a `scoot` mission is kept until then): drive off sideways to a new position
  if (o.rounds !== undefined && o.rounds <= 0) {
    if (u.weapons.some((ws) => ws.burstLeft > 0)) return;
    u.orders.shift();
    u.path = null;
    if (u.orders.length > 0) {
      sim.startOrder(u);
      return;
    }
    scoot(sim, u, o.x, o.z);
    return;
  }
  const w = u.weapons.find((ws) => (o.smoke || o.light ? ws.spec.kind === 'mortar' || ws.spec.kind === 'howitzer' : isIndirectWeapon(ws.spec.kind)));
  const minAmmo = w?.spec.kind === 'mlrs' ? w.spec.burst : 1;
  if (!w || w.ammo < minAmmo) {
    u.orders.shift();
    sim.message(u.side, `${u.spec.short}: brak amunicji`);
    return;
  }
  const d = Math.hypot(o.x - u.x, o.z - u.z);
  if (d <= w.spec.range * 0.95 && d >= (w.spec.minRange ?? 0)) {
    u.path = null;
    return;
  }
  // the nearest point of the ring of ranges around the target
  const want = d > w.spec.range ? w.spec.range * 0.85 : (w.spec.minRange ?? 0) * 1.3;
  const ux = d > 1 ? (u.x - o.x) / d : 1;
  const uz = d > 1 ? (u.z - o.z) / d : 0;
  headFor(sim, u, o.x + ux * want, o.z + uz * want, 120);
}

/** Moves a gun that has just fired off to the side of its line of fire, so return fire lands on an empty spot. */
function scoot(sim: Sim, u: Unit, tx: number, tz: number): void {
  const d = Math.hypot(tx - u.x, tz - u.z) || 1;
  // across the line of fire keeps the range to the target about the same
  const px = -(tz - u.z) / d;
  const pz = (tx - u.x) / d;
  const first = sim.rng.next() < 0.5 ? 1 : -1;
  for (const side of [first, -first]) {
    const x = u.x + px * SCOOT_DISTANCE_M * side;
    const z = u.z + pz * SCOOT_DISTANCE_M * side;
    giveMove(sim, u, { kind: 'move', x, z, fast: true }, false);
    if (u.path) return;
  }
  u.orders = [];
  u.path = null;
}

/** A way that was not found is looked for again after this long (s), one that led nowhere new after the shorter time. */
const NO_WAY_RETRY_S = 3;
const ARRIVED_RETRY_S = 0.5;

/**
 * Drives after a target, planning again every `every` ticks. A search that finds no way goes over the
 * whole map: repeated on every tick (a vehicle sent at a house it cannot reach) it would stall the game.
 */
function headFor(sim: Sim, u: Unit, x: number, z: number, every = 90): void {
  const o = u.orders[0]!;
  if (u.path ? sim.tick % every !== u.id % every : sim.time < (o.retryAt ?? 0)) return;
  o.retryAt = sim.time + (sim.setPath(u, x, z) ? ARRIVED_RETRY_S : NO_WAY_RETRY_S);
}

function updateAttack(sim: Sim, u: Unit): void {
  const o = u.orders[0]!;
  if (o.targetDepotId) {
    const depot = sim.depots.find((d) => d.id === o.targetDepotId);
    if (!depot || depot.destroyed) {
      u.orders.shift();
      u.path = null;
      sim.startOrder(u);
      return;
    }
    const reach = Math.max(
      ...u.weapons.filter((w) => w.ammo > 0 && weaponCanEngageDepot(w.spec)).map((w) => w.spec.range),
      0,
    );
    const d = Math.hypot(depot.x - u.x, depot.z - u.z);
    const hasLos = depot.knownTo[u.side] && hasLineToDepot(sim, u, depot);
    if (hasLos && d < reach * 0.95) {
      u.path = null;
      return;
    }
    if (u.garrison >= 0) {
      u.path = null;
      return;
    }
    headFor(sim, u, depot.x, depot.z);
    return;
  }
  const t = sim.units.get(o.targetId ?? -1);
  if (!t || !t.onMap) {
    u.orders.shift();
    u.path = null;
    sim.startOrder(u);
    return;
  }
  const indirectW = u.weapons.find((w) => isIndirectWeapon(w.spec.kind) && w.ammo > 0);
  const indirect = indirectW !== undefined;
  const seen = t.visibleTo[u.side] && (indirect || u.los.has(t.id));
  const d = Math.hypot(t.x - u.x, t.z - u.z);
  const reach = Math.max(...u.weapons.filter((w) => w.ammo > 0).map((w) => (t.isAir ? w.spec.airRange : w.spec.range)), 0);
  const minR = indirectW?.spec.minRange ?? 0;
  if (seen && d < reach * 0.95 && (!indirect || d >= minR)) {
    u.path = null;
    return;
  }
  if (u.garrison >= 0) {
    u.path = null;
    return;
  }
  if (indirect && d < minR) {
    const ux = d > 1 ? (u.x - t.x) / d : 1;
    const uz = d > 1 ? (u.z - t.z) / d : 0;
    headFor(sim, u, t.x + ux * minR * 1.25, t.z + uz * minR * 1.25);
    return;
  }
  // close in on the last known position, re-planning every few seconds
  const g = t.ghost[u.side as Side];
  const gx = seen || !g ? t.x : g.x;
  const gz = seen || !g ? t.z : g.z;
  headFor(sim, u, gx, gz);
}

function updateEmbark(sim: Sim, u: Unit): void {
  const o = u.orders[0]!;
  const c = sim.units.get(o.targetId ?? -1);
  if (!c || !c.onMap || c.passengers.length >= c.spec.capacity) {
    u.orders.shift();
    u.path = null;
    return;
  }
  const d = Math.hypot(c.x - u.x, c.z - u.z);
  if (d < 20 && Math.abs(c.speed) < 2) {
    // aboard: off the map until unloaded
    u.carrierId = c.id;
    u.orders = [];
    u.path = null;
    u.formationTarget = null;
    if (u.groupId >= 0) leaveGroup(sim, u);
    c.passengers.push(u.id);
    return;
  }
  headFor(sim, u, c.x, c.z, 60);
}

function updateUnload(sim: Sim, u: Unit): void {
  if (u.path || Math.abs(u.speed) > 1) return;
  u.orders.shift();
  unloadNow(sim, u);
  sim.startOrder(u);
}

/** Squads leave by the rear door and spread out behind the vehicle. */
export function unloadNow(sim: Sim, carrier: Unit): void {
  const g = carrier.groupId >= 0 ? sim.groups.get(carrier.groupId) : undefined;
  const s = Math.sin(carrier.heading);
  const c = Math.cos(carrier.heading);
  carrier.passengers.forEach((pid, i) => {
    const sq = sim.units.get(pid);
    if (!sq || !sq.alive) return;
    const back = carrier.spec.size.l / 2 + 10;
    const lateral = (i - (carrier.passengers.length - 1) / 2) * 14;
    sq.carrierId = -1;
    sq.x = sq.prevX = carrier.x - s * back + c * lateral;
    sq.z = sq.prevZ = carrier.z - c * back - s * lateral;
    sq.y = sq.prevY = sim.map.groundY(sq.x, sq.z);
    sq.heading = sq.prevHeading = carrier.heading;
    sq.speed = 0;
    sq.orders = [];
    sq.path = null;
    if (g) joinGroup(sim, g, sq);
  });
  carrier.passengers = [];
}

/** Helicopters out of missiles or badly hit fly back to the pad, land and rearm. */
function updateHeliSupply(sim: Sim, u: Unit, dt: number): void {
  const pad = sim.pads[u.side as Side];
  if (u.rearmLeft > 0) {
    u.rearmLeft -= dt;
    if (u.rearmLeft <= 0) {
      for (const w of u.weapons) w.ammo = w.spec.ammo;
      if (u.pods) u.pods.ammo = u.pods.spec.ammo;
      u.hp = Math.min(u.spec.hp, u.hp + 0.5);
      u.gunDamaged = false;
      sim.message(u.side, `${u.spec.short}: uzbrojony, gotowy`);
    }
    return;
  }
  // flown by hand it goes back when the player says so
  if (sim.hands?.id === u.id) return;
  const o = u.orders[0];
  if (o?.kind === 'rearm') {
    if (!u.path && Math.hypot(pad.x - u.x, pad.z - u.z) < 40) {
      u.orders.shift();
      u.rearmLeft = 40;
    }
    return;
  }
  const missiles = u.weapons.find((w) => w.spec.kind === 'atgm');
  if ((missiles && missiles.ammo === 0) || u.hp < 0.5) {
    sim.message(u.side, `${u.spec.short}: wraca do uzbrojenia`);
    orderRearm(sim, u);
  }
}
