// Bases in a skirmish: each side starts with a tented camp near its edge of the map and builds from
// there; in a siege the defender has had time to raise his and to set up stores and barracks. Buildings are DepotState entries (depots.ts), so spotting, fire, blast and
// saving work for them as for a mission's depots. Command points pay for everything.
//
// - camp (hq): three stages; a higher one brings income, more land and, at the third, a workshop
// - supply point: income, ammunition and fuel for units standing by it
// - barracks: brings squads nearby back to strength
// - outpost: at a held place; sees far and opens land around it for building
// - breastworks (nest): the engineers' sandbag position, without engineers

import { BASE, type Side } from '../config';
import { COVER } from '../map/gameMap';
import type { DepotState } from './depots';
import { groundForWork, mendAround } from './engineers';
import { hauledRate, updateHauls } from './haul';
import { isDefender, onCampLost } from './siege';
import type { Sim } from './sim';
import { giveSupplies } from './support';

export type BaseKind = 'hq' | 'supply' | 'barracks' | 'outpost';
export type BuildKind = 'supply' | 'barracks' | 'outpost' | 'nest';

/** A sandbag position ordered from the base; `workId` once it stands (-1 before). */
export interface NestSite {
  id: number;
  side: Side;
  x: number;
  z: number;
  heading: number;
  startedAt: number;
  readyAt: number;
  workId: number;
}

export const BUILD_KINDS: readonly BuildKind[] = ['supply', 'barracks', 'outpost', 'nest'];

const LABEL: Record<BaseKind, string> = { hq: 'Baza główna', supply: 'Punkt zaopatrzenia', barracks: 'Koszary', outpost: 'Posterunek' };
export const STAGE_NAMES = ['', 'obóz', 'baza ogniowa', 'twierdza'] as const;

export function isBaseKind(kind: string): kind is BaseKind {
  return kind in LABEL;
}

export function buildLabel(kind: BuildKind): string {
  return kind === 'nest' ? 'Stanowisko z worków' : LABEL[kind];
}

/** Standing buildings of a side, those still going up included. */
export function baseOf(sim: Sim, side: Side, kind?: BaseKind): DepotState[] {
  return sim.depots.filter((d) => d.side === side && !d.destroyed && (kind ? d.kind === kind : isBaseKind(d.kind)));
}

/** The side's camp, standing or in ruins (null in battles without bases). */
export function hqOf(sim: Sim, side: Side): DepotState | null {
  return sim.depots.find((d) => d.side === side && d.kind === 'hq') ?? null;
}

export function isReady(sim: Sim, d: DepotState): boolean {
  return !d.destroyed && sim.time >= (d.readyAt ?? 0);
}

/** How far the building is, 0..1. */
export function buildProgress(sim: Sim, d: DepotState): number {
  const end = d.readyAt ?? 0;
  const start = d.startedAt ?? 0;
  return sim.time >= end ? 1 : Math.max(0, (sim.time - start) / Math.max(1, end - start));
}

function addBuilding(sim: Sim, side: Side, kind: BaseKind, x: number, z: number, rotation: number, buildS: number): DepotState {
  const spec = BASE.buildings[kind];
  const hp = kind === 'hq' ? BASE.stages[1]!.hp : spec.hp;
  const d: DepotState = {
    id: `b${sim.nextId++}`,
    kind,
    side,
    x,
    y: sim.map.groundY(x, z),
    z,
    rotation,
    hp: buildS > 0 ? hp * BASE.siteHp : hp,
    maxHp: hp,
    destroyed: false,
    radius: spec.radius,
    label: LABEL[kind],
    knownTo: [side === 0, side === 1],
    destroyedAt: -1,
    level: 1,
    startedAt: sim.time,
    readyAt: sim.time + buildS,
  };
  sim.depots.push(d);
  return d;
}

/** Both sides' camps, on the first good ground inland of their helipads. */
export function setupBases(sim: Sim): void {
  sim.bases = true;
  for (const side of [0, 1] as const) {
    const inland = side === 0 ? 1 : -1;
    const from = { x: sim.pads[side].x + inland * 250, z: sim.pads[side].z };
    let best = from;
    let found = false;
    for (let r = 0; r <= 1400 && !found; r += 40) {
      const n = Math.max(1, Math.round((r * 6.28) / 80));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + 0.3;
        const x = from.x + Math.cos(a) * r;
        const z = from.z + Math.sin(a) * r;
        if (Math.abs(x) > 3950 || Math.abs(z) > 3950 || Math.hypot(x - sim.pads[side].x, z - sim.pads[side].z) < 90) continue;
        if (!groundForBuilding(sim, x, z, BASE.buildings.hq.radius)) continue;
        best = { x, z };
        found = true;
        break;
      }
    }
    const hq = addBuilding(sim, side, 'hq', best.x, best.z, side === 0 ? Math.PI / 2 : -Math.PI / 2, 0);
    if (!isDefender(sim, side)) continue;
    hq.level = 2;
    hq.maxHp = hq.hp = BASE.stages[2]!.hp;
    for (const kind of ['supply', 'barracks'] as const) {
      const spot = findSpot(sim, side, kind);
      if (spot) addBuilding(sim, side, kind, spot.x, spot.z, spot.heading, 0);
    }
  }
}

/** Whether an enemy the side can see is this close. */
function danger(sim: Sim, side: Side, x: number, z: number, r: number): boolean {
  return sim.unitList.some((e) => e.onMap && e.side !== side && !e.isAir && e.visibleTo[side] && Math.hypot(e.x - x, e.z - z) < r);
}

/** Behind the camp for stores and barracks, on the side's own side of a held place for an outpost, towards the enemy for sandbags. */
export function findSpot(sim: Sim, side: Side, what: BuildKind): { x: number; z: number; heading: number } | null {
  const out = side === 0 ? 1 : -1;
  const heading = out * (Math.PI / 2);
  const tries: { x: number; z: number; from: number; to: number; dir: number }[] = [];
  if (what === 'outpost') {
    const safe = sim.objectives.filter((o) => o.owner === side && !o.contested && !danger(sim, side, o.site.x, o.site.z, 900));
    for (const o of safe.sort((a, b) => (b.site.x - a.site.x) * out)) tries.push({ x: o.site.x, z: o.site.z, from: 60, to: BASE.outpostLand, dir: Math.PI + (out < 0 ? Math.PI : 0) });
  } else if (what === 'nest') {
    for (const d of baseOf(sim, side, 'outpost')) {
      if (sim.time >= (d.readyAt ?? 0) && !danger(sim, side, d.x, d.z, 700)) tries.push({ x: d.x, z: d.z, from: 40, to: BASE.outpostBuildLand, dir: out > 0 ? 0 : Math.PI });
    }
  } else {
    const hq = hqOf(sim, side)!;
    tries.push({ x: hq.x, z: hq.z, from: 40, to: BASE.stages[hq.level ?? 1]!.land, dir: out > 0 ? Math.PI : 0 });
  }
  for (const t of tries) {
    for (let r = t.from; r < t.to; r += 22) {
      for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5]) {
        const a = t.dir + k * 0.55;
        const x = t.x + Math.cos(a) * r;
        const z = t.z + Math.sin(a) * r;
        if (canPlace(sim, side, what, x, z)) return { x, z, heading };
      }
    }
  }
  return null;
}

/** Open, dry, fairly level ground off the roads, clear of houses and of other buildings. */
export function groundForBuilding(sim: Sim, x: number, z: number, r: number): boolean {
  if (Math.abs(x) > 4030 || Math.abs(z) > 4030) return false;
  const h = sim.map.heightAt(x, z);
  if (h < 0.4 || sim.map.slopeAt(x, z) > BASE.maxSlope) return false;
  for (const d of sim.depots) if (Math.hypot(d.x - x, d.z - z) < d.radius + r + 5) return false;
  for (let k = 0; k <= 8; k++) {
    const a = (k * Math.PI) / 4;
    const px = k === 8 ? x : x + Math.cos(a) * r;
    const pz = k === 8 ? z : z + Math.sin(a) * r;
    const c = sim.map.coverAt(px, pz);
    if (c === COVER.WATER || c === COVER.SHALLOW || c === COVER.BRIDGE || c === COVER.ROAD || c === COVER.FOREST) return false;
    const ph = sim.map.heightAt(px, pz);
    if (ph < 0.3 || Math.abs(ph - h) > BASE.maxStep) return false;
  }
  return !sim.map.pushOutOfBuildings(x, z, r + 2);
}

/** Whether (x, z) lies on the side's land for `kind`: round the camp and outposts, or round held places for an outpost. */
export function onLand(sim: Sim, side: Side, kind: BuildKind, x: number, z: number): boolean {
  if (kind === 'outpost') {
    if (baseOf(sim, side, 'outpost').some((d) => Math.hypot(d.x - x, d.z - z) < BASE.outpostApart)) return false;
    return sim.objectives.some((o) => o.owner === side && !o.contested && Math.hypot(o.site.x - x, o.site.z - z) < BASE.outpostLand);
  }
  return sim.depots.some((d) => {
    if (d.side !== side || !isReady(sim, d)) return false;
    const r = d.kind === 'hq' ? BASE.stages[d.level ?? 1]!.land : d.kind === 'outpost' ? BASE.outpostBuildLand : 0;
    return Math.hypot(d.x - x, d.z - z) < r;
  });
}

/** Whether `kind` can stand exactly here (the price and the limits aside). */
export function canPlace(sim: Sim, side: Side, kind: BuildKind, x: number, z: number): boolean {
  if (!onLand(sim, side, kind, x, z)) return false;
  if (kind === 'nest') {
    return groundForWork(sim, 'dig', x, z) && sim.map.coverAt(x, z) !== COVER.ROAD && !sim.depots.some((d) => Math.hypot(d.x - x, d.z - z) < d.radius + BASE.buildings.nest.radius);
  }
  return groundForBuilding(sim, x, z, BASE.buildings[kind].radius);
}

export function limitOf(sim: Sim, side: Side, kind: BuildKind): number {
  const stage = hqOf(sim, side);
  const level = stage && !stage.destroyed ? stage.level ?? 1 : 0;
  return BASE.buildings[kind].limit[level]!;
}

export function countOf(sim: Sim, side: Side, kind: BuildKind): number {
  if (kind === 'nest') return sim.nests.filter((n) => n.side === side).length;
  return baseOf(sim, side, kind).length;
}

/** Why `kind` cannot be ordered now, or '' when it can. */
export function whyNot(sim: Sim, side: Side, kind: BuildKind): string {
  const hq = hqOf(sim, side);
  if (!hq || hq.destroyed) return 'najpierw odbuduj bazę';
  const limit = limitOf(sim, side, kind);
  if (countOf(sim, side, kind) >= limit) {
    if (BASE.buildings[kind].limit.at(-1)! <= limit) return 'limit';
    // the first stage that allows one more
    const next = BASE.buildings[kind].limit.findIndex((n) => n > limit);
    return `od: ${STAGE_NAMES[next]}`;
  }
  if (kind === 'outpost' && !sim.objectives.some((o) => o.owner === side)) return 'zajmij punkt';
  if (sim.sides[side].points < BASE.buildings[kind].cost) return 'za mało punktów';
  return '';
}

/** Seconds until a building ordered at (x, z) stands: the trucks' way from the camp and the work. */
export function buildTime(sim: Sim, side: Side, kind: BuildKind, x: number, z: number): number {
  const hq = hqOf(sim, side);
  const way = hq ? Math.hypot(hq.x - x, hq.z - z) / BASE.truckMps : 0;
  return Math.round(BASE.buildings[kind].buildS + Math.min(way, BASE.maxWayS));
}

/** Pays for and starts a building. False when it is not allowed. */
export function startBuilding(sim: Sim, side: Side, kind: BuildKind, x: number, z: number, heading?: number): boolean {
  if (!sim.bases || sim.winner >= 0 || whyNot(sim, side, kind) !== '' || !canPlace(sim, side, kind, x, z)) return false;
  sim.sides[side].points -= BASE.buildings[kind].cost;
  const s = buildTime(sim, side, kind, x, z);
  const facing = heading ?? (side === 0 ? Math.PI / 2 : -Math.PI / 2);
  if (kind === 'nest') sim.nests.push({ id: sim.nextId++, side, x, z, heading: facing, startedAt: sim.time, readyAt: sim.time + s, workId: -1 });
  else addBuilding(sim, side, kind, x, z, facing, s);
  sim.message(side, `Budowa: ${buildLabel(kind)}, ${s} s`);
  return true;
}

/** The camp's next step: a higher stage, or putting it up again from ruins. Null at the top or while one is under way. */
export function nextStage(sim: Sim, side: Side): { level: number; cost: number; buildS: number; blocked: string } | null {
  const hq = hqOf(sim, side);
  if (!hq || (hq.upgradeAt ?? 0) > 0 || (!hq.destroyed && !isReady(sim, hq))) return null;
  const level = hq.destroyed ? 1 : (hq.level ?? 1) + 1;
  const stage = BASE.stages[level];
  if (!stage) return null;
  const cost = hq.destroyed ? BASE.rebuildCost : stage.cost;
  let blocked = '';
  if (hq.destroyed && sim.time < hq.destroyedAt + BASE.rebuildAfterS) blocked = 'gruzy jeszcze płoną';
  else if (level === 2 && !baseOf(sim, side).some((d) => d.kind !== 'hq' && isReady(sim, d))) blocked = 'najpierw zaopatrzenie lub koszary';
  else if (level === 3 && !baseOf(sim, side, 'outpost').some((d) => isReady(sim, d))) blocked = 'najpierw posterunek';
  else if (sim.sides[side].points < cost) blocked = 'za mało punktów';
  return { level, cost, buildS: hq.destroyed ? BASE.rebuildS : stage.buildS, blocked };
}

export function startStage(sim: Sim, side: Side): boolean {
  const n = nextStage(sim, side);
  const hq = hqOf(sim, side);
  if (!n || !hq || n.blocked !== '' || sim.winner >= 0) return false;
  sim.sides[side].points -= n.cost;
  if (hq.destroyed) {
    hq.destroyed = false;
    hq.destroyedAt = -1;
    hq.level = 1;
    hq.maxHp = BASE.stages[1]!.hp;
    hq.hp = hq.maxHp * BASE.siteHp;
    hq.startedAt = sim.time;
    hq.readyAt = sim.time + n.buildS;
    hq.announced = false;
  } else {
    hq.startedAt = sim.time;
    hq.upgradeAt = sim.time + n.buildS;
  }
  sim.message(side, `${hq.label}: ${n.level === 1 ? 'odbudowa' : `rozbudowa, ${STAGE_NAMES[n.level]}`}, ${n.buildS} s`);
  return true;
}

/** Command points the base adds every 10 s, on the whole: most of it comes by road (hauledIncome). */
export function baseIncome(sim: Sim, side: Side): number {
  if (!sim.bases) return 0;
  let n = 0;
  for (const d of sim.depots) {
    if (d.side !== side || !isReady(sim, d)) continue;
    n += d.kind === 'hq' ? BASE.stages[d.level ?? 1]!.income : hauledRate(d);
  }
  return n;
}

/** The part of it that trucks bring (haul.ts), so it is not paid out by the clock. */
export function hauledIncome(sim: Sim, side: Side): number {
  if (!sim.bases) return 0;
  return sim.depots.reduce((a, d) => a + (d.side === side && isReady(sim, d) ? hauledRate(d) : 0), 0);
}

/** Called by depots.ts when a base building falls. */
export function onBaseDestroyed(sim: Sim, d: DepotState): void {
  if (!sim.bases || !isBaseKind(d.kind)) return;
  sim.message(d.side, `Utracono: ${d.label}`);
  if (d.kind !== 'hq') return;
  d.upgradeAt = 0;
  if (sim.siege) onCampLost(sim, d.side);
  else sim.sides[(1 - d.side) as Side].victory += BASE.hqVictory;
}

const TICKS = 30;

/** Tells a side of enemies it can see closing in on its base. */
function alarms(sim: Sim): void {
  for (const side of [0, 1] as const) {
    const mine = sim.depots.filter((d) => d.side === side && !d.destroyed && isBaseKind(d.kind));
    if (mine.some((d) => sim.time - (d.warnedAt ?? -1e6) < BASE.alarmEveryS)) continue;
    for (const d of mine) {
      // an outpost stands by the front anyway: only shells on it are news
      const near = d.kind !== 'outpost' && sim.unitList.some((u) => u.onMap && u.side !== side && u.visibleTo[side] && Math.hypot(u.x - d.x, u.z - d.z) < BASE.alarmM);
      if (!near && sim.time - (d.hitAt ?? -1e6) > 2) continue;
      d.warnedAt = sim.time;
      sim.message(side, near ? `Uwaga, wróg blisko: ${d.label}` : `Pod ostrzałem: ${d.label}`);
      break;
    }
  }
}

/** Vehicles go round the buildings; once a second the buildings do their work. */
export function updateBases(sim: Sim, dt: number): void {
  if (!sim.bases) return;
  for (const d of sim.depots) if (!d.destroyed && isBaseKind(d.kind)) keepOut(sim, d);
  if (sim.tick % TICKS !== 0) return;
  const step = dt * TICKS;
  for (const n of sim.nests) {
    if (n.workId >= 0 || sim.time < n.readyAt) continue;
    n.workId = sim.nextId++;
    sim.works.push({ id: n.workId, side: n.side, x: n.x, z: n.z, heading: n.heading });
    sim.message(n.side, 'Stanowisko z worków gotowe');
  }
  for (const d of sim.depots) {
    if (d.destroyed || !isBaseKind(d.kind)) continue;
    raise(sim, d, step);
    if (isReady(sim, d)) work(sim, d, step);
  }
  updateHauls(sim, step);
  alarms(sim);
  // ruins are cleared after a while, the camp's stay where it can be put up again
  if (sim.depots.some((d) => cleared(sim, d))) sim.depots = sim.depots.filter((d) => !cleared(sim, d));
}

function cleared(sim: Sim, d: DepotState): boolean {
  return d.destroyed && d.kind !== 'hq' && isBaseKind(d.kind) && sim.time > d.destroyedAt + BASE.ruinS;
}

/** Work in progress, higher stages, and mending what has been left alone for a while. */
function raise(sim: Sim, d: DepotState, step: number): void {
  const building = !isReady(sim, d);
  if (!d.announced) {
    // the last second's share as well: the site stands at full strength unless it was hit
    d.hp = Math.min(d.maxHp, d.hp + (d.maxHp * (1 - BASE.siteHp) * step) / Math.max(1, (d.readyAt ?? 0) - (d.startedAt ?? 0)));
  }
  if (!building && !d.announced) {
    d.announced = true;
    if ((d.readyAt ?? 0) > (d.startedAt ?? 0)) sim.message(d.side, `Gotowe: ${d.label}`);
  }
  if (d.upgradeAt && sim.time >= d.upgradeAt) {
    d.upgradeAt = 0;
    d.level = (d.level ?? 1) + 1;
    const hp = BASE.stages[d.level]!.hp;
    d.hp += hp - d.maxHp;
    d.maxHp = hp;
    sim.message(d.side, `${d.label}: ${STAGE_NAMES[d.level]} gotowa`);
  }
  if (!building && d.hp < d.maxHp && sim.time - (d.hitAt ?? -1e6) > BASE.mendAfterS) d.hp = Math.min(d.maxHp, d.hp + d.maxHp * BASE.mendPerS * step);
}

function work(sim: Sim, d: DepotState, step: number): void {
  if (d.kind === 'supply') {
    // the point itself is refilled by road, so it never runs dry
    const store = { supplyLeft: 1e6 };
    sim.hash.query(d.x, d.z, BASE.supplyReach, (u) => {
      if (u.side !== d.side || !u.onMap || u.isAir || u.moving || u.cutOff || Math.hypot(u.x - d.x, u.z - d.z) > BASE.supplyReach) return;
      giveSupplies(sim, store, 1, u, step);
    });
  }
  const heal = d.kind === 'barracks' ? BASE.manS : d.kind === 'hq' ? BASE.manS * 2 : 0;
  if (heal > 0) {
    sim.hash.query(d.x, d.z, BASE.manReach, (u) => {
      if (u.side !== d.side || !u.isInfantry || !u.onMap || u.moving || u.surrendered || sim.time - u.hitAt < 20) return;
      if (u.men >= u.spec.hp || Math.hypot(u.x - d.x, u.z - d.z) > BASE.manReach) return;
      if (Math.floor(sim.time / heal) === Math.floor((sim.time - step) / heal)) return;
      const s = u.soldiers.find((k) => !k.alive);
      if (s) s.alive = true;
    });
  }
  if (d.kind === 'hq' && (d.level ?? 1) >= 3) mendAround(sim, { x: d.x, z: d.z, side: d.side, power: 1.2, reach: BASE.workshopReach }, step);
}

/** Pushes vehicles out of a building's footprint, to the side they are already on, so they slide round it. */
function keepOut(sim: Sim, d: DepotState): void {
  sim.hash.query(d.x, d.z, d.radius + 12, (u) => {
    if (!u.onMap || u.isInfantry || u.isAir) return;
    const r = d.radius + u.spec.size.w * 0.5;
    let dx = u.x - d.x;
    let dz = u.z - d.z;
    let dist = Math.hypot(dx, dz);
    if (dist >= r) return;
    if (dist < 0.1) {
      dx = Math.cos(u.id);
      dz = Math.sin(u.id);
      dist = 1;
    }
    // head on, a push straight back would stop it: turn the push a little to one side
    const turn = Math.abs(u.speed) > 0.3 ? (u.id % 2 === 0 ? 0.03 : -0.03) : 0;
    const px = (dx * Math.cos(turn) - dz * Math.sin(turn)) / dist;
    const pz = (dx * Math.sin(turn) + dz * Math.cos(turn)) / dist;
    const x = d.x + px * r;
    const z = d.z + pz * r;
    if (sim.map.pushOutOfBuildings(x, z, u.spec.size.w * 0.5)) return;
    u.x = x;
    u.z = z;
    u.y = sim.map.groundY(x, z);
  });
}

/** The nearest spot beside a base building for a vehicle sent into it, or null when (x, z) is clear. */
export function besideBase(sim: Sim, x: number, z: number, r: number): { x: number; z: number } | null {
  if (!sim.bases) return null;
  for (const d of sim.depots) {
    if (d.destroyed || !isBaseKind(d.kind)) continue;
    const dist = Math.hypot(x - d.x, z - d.z);
    const min = d.radius + r + 1;
    if (dist >= min) continue;
    const k = dist < 0.5 ? null : min / dist;
    return k === null ? { x: d.x + min, z: d.z } : { x: d.x + (x - d.x) * k, z: d.z + (z - d.z) * k };
  }
  return null;
}
