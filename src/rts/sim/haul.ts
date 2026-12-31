// Supply runs in battles with bases (base.ts): what a supply point and an outpost bring in comes by
// road. A truck drives in from the side's edge of the map with what has gathered since the last one,
// unloads at the building and drives out again, while the next one sets out. A truck lost on the way
// in is points lost, and the next one takes a while. The trucks are nobody's to command.

import { BASE, type Side, type UnitKey } from '../config';
import { allyOf } from './armies';
import type { DepotState } from './depots';
import { orderMove } from './orders';
import type { Sim } from './sim';
import type { Unit } from './unit';

const TRUCKS: Record<Sim['factions'][number], UnitKey> = { nato: 'hemtt', pl: 'jelczS', ru: 'kamazS' };

/** Command points every 10 s that come to a building by road. */
export function hauledRate(d: DepotState): number {
  return d.destroyed ? 0 : d.kind === 'supply' ? BASE.supplyIncome : d.kind === 'outpost' ? BASE.outpostIncome : 0;
}

function remove(sim: Sim, u: Unit): void {
  sim.units.delete(u.id);
  sim.unitList = sim.unitList.filter((x) => x !== u);
}

/** The way in nearest to the building. */
function entryFor(sim: Sim, d: DepotState): Sim['map']['entries'][number] {
  const far = (e: { x: number; z: number }) => Math.hypot(e.x - d.x, e.z - d.z);
  return sim.map.entries.filter((e) => e.side === d.side).reduce((a, b) => (far(b) < far(a) ? b : a));
}

function truckFor(sim: Sim, d: DepotState): UnitKey {
  const main = sim.factions[d.side];
  const ally = allyOf(sim, d.side);
  if (!ally) return TRUCKS[main];
  // index among this side's haul buildings stays fixed even if one is destroyed or reloaded
  const idx = sim.depots.filter((k) => k.side === d.side && (k.kind === 'supply' || k.kind === 'outpost')).indexOf(d);
  return TRUCKS[idx % 2 === 0 ? main : ally];
}

function setOut(sim: Sim, d: DepotState): void {
  const at = sim.map.alongEntryRoad(entryFor(sim, d), BASE.haul.startM);
  // the road must be clear there
  if (sim.unitList.some((u) => u.onMap && !u.isAir && Math.hypot(u.x - at.x, u.z - at.z) < 18)) return;
  const u = sim.spawn(truckFor(sim, d), d.side, at.x, at.z, at.heading);
  u.aiControlled = true;
  u.supplyLeft = 0;
  u.haul = { to: d.id, points: d.due ?? 0, back: false, since: sim.time, unloadUntil: 0 };
  d.due = 0;
  d.truckId = u.id;
  orderMove(sim, [u], d.x, d.z, { fast: true });
}

/** Once a second (updateBases): `step` seconds have passed. */
export function updateHauls(sim: Sim, step: number): void {
  for (const d of sim.depots) {
    const rate = hauledRate(d);
    if (rate === 0) continue;
    // (the first truck is loaded beforehand)
    d.due = (d.due ?? rate * BASE.haul.first) + (rate * step) / 10;
    if (d.truckId !== undefined && d.truckId >= 0) {
      if (sim.units.get(d.truckId)?.alive) continue;
      d.truckId = -1;
      d.truckAt = sim.time + BASE.haul.replaceS;
    }
    if (sim.time >= (d.truckAt ?? 0) && d.due >= rate * BASE.haul.least) setOut(sim, d);
  }
  for (const u of sim.unitList) if (u.haul && u.alive) drive(sim, u);
  flushHaulLosses(sim);
}

/** Records cargo lost with a destroyed haul truck and reports it when the side's cooldown allows. */
export function onHaulDestroyed(sim: Sim, u: Unit): void {
  if (!u.haul || u.haul.points <= 0) return;
  if (u.side !== 0 && u.side !== 1) return;
  const st = sim.sides[u.side];
  st.haulLost = (st.haulLost ?? 0) + u.haul.points;
  flushHaulLosses(sim, u.side);
}

/** Sends any accumulated haul-loss message for `only` (or both sides) once its cooldown has passed. */
export function flushHaulLosses(sim: Sim, only?: Side): void {
  const sides: readonly Side[] = only !== undefined ? [only] : [0, 1];
  for (const side of sides) {
    const st = sim.sides[side];
    if (st.haulLost <= 0 || sim.time < st.haulLostReadyAt) continue;
    const n = Math.round(st.haulLost);
    if (n <= 0) continue;
    st.haulLost = 0;
    st.haulLostReadyAt = sim.time + BASE.haul.lostEveryS;
    sim.message(side, `Stracono dowóz: ${n} PD`);
  }
}

function drive(sim: Sim, u: Unit): void {
  const h = u.haul!;
  u.fuel = 1;
  const d = sim.depots.find((k) => k.id === h.to && !k.destroyed);
  if (!h.back && !d) {
    // nowhere to unload any more
    h.back = true;
    h.since = sim.time;
    u.orders = [];
    u.path = null;
  }
  if (!h.back && d) {
    if (h.unloadUntil > 0) {
      if (sim.time < h.unloadUntil) return;
      sim.sides[d.side].points += h.points;
      h.points = 0;
      d.truckId = -1;
      h.back = true;
      h.since = sim.time;
    } else if (Math.hypot(d.x - u.x, d.z - u.z) < d.radius + BASE.haul.reachM && sim.time >= (d.readyAt ?? 0)) {
      h.unloadUntil = sim.time + BASE.haul.unloadS;
      u.orders = [];
      u.path = null;
      return;
    } else if (sim.time - h.since > BASE.haul.limitS) {
      // hopelessly stuck: the next one takes the load
      d.due = (d.due ?? 0) + h.points;
      d.truckId = -1;
      remove(sim, u);
      return;
    }
  }
  const out = entryOf(sim, u);
  if (h.back && (Math.hypot(out.x - u.x, out.z - u.z) < 70 || sim.time - h.since > BASE.haul.limitS)) {
    remove(sim, u);
    return;
  }
  if (u.orders.length > 0 || u.path) return;
  const goal = h.back ? out : d!;
  orderMove(sim, [u], goal.x, goal.z, { fast: true });
}

/** Where it leaves the map: the nearer of its side's two roads. */
function entryOf(sim: Sim, u: Unit): { x: number; z: number } {
  const e = sim.map.entries.filter((k) => k.side === u.side).reduce((a, b) => (Math.hypot(b.x - u.x, b.z - u.z) < Math.hypot(a.x - u.x, a.z - u.z) ? b : a));
  return sim.map.alongEntryRoad(e, BASE.haul.startM);
}
