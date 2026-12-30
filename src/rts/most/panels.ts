// What the Godot version's panels and map signs show, worked out from the battle: the same things in
// the same words as the browser's HUD and overlay, whose pure parts these call.

import type { ConvoyState } from '../campaign/convoy';
import { buildMissionPanel, convoyStatus, getAirSupportPanelState, missionIncome } from '../campaign/missionUi';
import { BASE, ECONOMY, FIELD, type Side, WATER_LEVEL_M } from '../config';
import { CELL, landCells, LAYOUT, partStates, progressOf } from '../map/baseLayout';
import { mineSpots, nestSpots, seesWork, type Spot } from '../map/fieldSpots';
import { type BuildKind, buildTime, isBaseKind } from '../sim/base';
import { incomeOf } from '../sim/battle';
import { reloadTime } from '../sim/combat';
import { fieldCorners } from '../sim/engineers';
import { buildingCapacity, canGarrison } from '../sim/garrison';
import { canTake, HANDS, rounds, signalOf } from '../sim/hands';
import { isJamming } from '../sim/jamming';
import { attackerHolds, siegeTimeLeft } from '../sim/siege';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import { basePanel } from '../ui/basePanel';
import { availableOrders } from '../ui/orderAvailability';
import { placeBuilding, placeWork, type PointMode } from '../ui/playerOrders';
import { aimAngle, unitRanges } from '../ui/rangeDisplay';
import { barEntries } from '../ui/unitBar';
import { barMark, selectionDetail, signMark } from '../ui/unitDetail';
import { type Aim, type Chosen, type Crew, type MissionPanel, type OwnUnit, type Panel, PART_LETTER, type TakeOrder, type Works } from './protocol';

const r1 = (v: number) => Math.round(v * 10) / 10;
const sum = (units: readonly Unit[], f: (u: Unit) => number) => units.reduce((a, u) => a + f(u), 0);
const letters = (states: ReturnType<typeof partStates>) => states.map((s) => PART_LETTER[s]).join('');

function ownUnits(sim: Sim, side: Side): OwnUnit[] {
  const units = sim.unitList.filter((u) => u.side === side && u.alive && !u.aiControlled);
  return barEntries(units.map((u) => ({ id: u.id, key: u.key as string, cls: u.spec.cls, u }))).map(({ unit: { u }, startsType }) => {
    let left = 0;
    for (const w of u.weapons) left += w.ammo / Math.max(1, w.spec.ammo);
    return {
      id: u.id, ammo: u.weapons.length > 0 ? left / u.weapons.length : 1, group: u.groupId, order: u.orders[0]?.kind ?? '',
      on: u.onMap, rank: u.rank, first: startsType, bar: barMark(u, sim.time), sign: signMark(u),
    };
  });
}

function depots(sim: Sim, side: Side): Panel['depots'] {
  const list: Panel['depots'] = sim.depots.filter((d) => d.side === side || d.knownTo[side]).map((d) => {
    const progress = isBaseKind(d.kind) ? progressOf(sim, d) : 1;
    return {
      id: d.id, kind: d.kind, side: d.side, x: d.x, y: d.y, z: d.z, rotation: d.rotation, hp: d.hp / d.maxHp, destroyed: d.destroyed, label: d.label,
      progress, parts: isBaseKind(d.kind) ? letters(partStates(LAYOUT[d.kind], d, progress)) : '',
    };
  });
  for (const n of sim.nests) {
    if (n.side !== side || n.workId >= 0) continue; // a finished one is among the works
    const progress = Math.min(1, (sim.time - n.startedAt) / Math.max(1, n.readyAt - n.startedAt));
    list.push({
      id: `n${n.id}`, kind: 'nest', side, x: n.x, y: sim.map.heightAt(n.x, n.z), z: n.z, rotation: n.heading, hp: 1, destroyed: false, label: '',
      progress, parts: letters(partStates(LAYOUT.nest, { destroyed: false }, progress)),
    });
  }
  return list;
}

function garrisons(sim: Sim, side: Side): Panel['garrisons'] {
  const inside = new Map<number, Panel['garrisons'][number]>();
  for (const u of sim.unitList) {
    if (!u.onMap || u.garrison < 0 || (u.side !== side && !u.visibleTo[side])) continue;
    const known = inside.get(u.garrison);
    if (known) known.count++;
    const b = known ? undefined : sim.map.buildings[u.garrison];
    if (b) inside.set(u.garrison, { x: b.x, y: sim.map.heightAt(b.x, b.z) + Math.max(b.h, b.tower ?? 0), z: b.z, side: u.side, count: 1, cap: buildingCapacity(b.kind) });
  }
  return [...inside.values()];
}

function missionPanel(sim: Sim): MissionPanel | null {
  const p = buildMissionPanel(sim);
  const m = sim.mission;
  if (!p || !m) return null;
  const column = (c: ConvoyState, foe: boolean, label: string): MissionPanel['columns'][number] => ({
    foe, detour: c.detour, way: c.activeRoute().map((w): [number, number] => [w.x, w.z]), x: c.destination.x, z: c.destination.z, r: c.destination.radius, label,
  });
  const { convoy: own, enemyColumn: foe } = m;
  return {
    title: p.title,
    // Godot draws the mark itself
    objectives: p.objectives.map((o) => ({ text: o.text.replace(/^[☐☑☒] /, ''), status: o.status, secondary: o.secondary })),
    notes: [p.timeLeft, p.losses, p.escaped].filter((n): n is string => Boolean(n)),
    convoy: own ? { text: convoyStatus(own), stopped: own.stopped, slow: own.slow, detour: own.detour } : null,
    columns: [
      ...(own ? [column(own, false, `Strefa konwoju (${own.arrivedIds.length}/${own.truckIds.length})`)] : []),
      ...(foe ? [column(foe.convoy, true, `Cel kolumny wroga (${foe.through}/${foe.trucks})`)] : []),
    ],
  };
}

export function panelOf(sim: Sim, side: Side): Panel {
  const st = sim.sides[side];
  const s = sim.siege;
  const air = getAirSupportPanelState(sim, side);
  const jets = !air.offered ? [] : air.kind === 'jets' ? [air.first, ...(air.second ? [air.second] : [])] : [air];
  return {
    time: sim.time, winner: sim.winner, victory: [sim.sides[0].victory, sim.sides[1].victory], victoryGoal: ECONOMY.victoryPoints,
    points: Math.floor(st.points), income: sim.mission ? missionIncome(sim) : incomeOf(sim, side), weather: sim.wx.on ? sim.wx.name : '',
    siege: s && { attacker: s.attacker, defended: s.defended, held: attackerHolds(sim), startsIn: Math.max(0, s.startsAt - sim.time), left: siegeTimeLeft(sim, s) },
    air: jets.map((j) => ({ text: j.text, off: j.disabled })),
    recon: st.reconMissions,
    objectives: sim.objectives.map((o) => ({ name: o.site.name, x: o.site.x, z: o.site.z, r: o.site.r, owner: o.owner, control: o.control, contested: o.contested })),
    own: ownUnits(sim, side),
    hauls: sim.unitList.filter((u) => u.haul && u.side === side && u.alive).map((u) => ({ id: u.id, sign: signMark(u) })),
    ghosts: sim.unitList.flatMap((u) => {
      const g = u.side !== side && u.alive && !u.visibleTo[side] ? u.ghost[side] : null;
      return g ? [{ id: u.id, key: u.key, cls: u.spec.cls, x: g.x, z: g.z, age: sim.time - g.time }] : [];
    }),
    depots: depots(sim, side),
    base: basePanel(sim, side),
    queue: st.queue.map((q) => ({ label: q.pkg.label, eta: Math.max(0, q.eta - sim.time) })),
    garrisons: garrisons(sim, side),
    drones: sim.drones.filter((d) => !d.done && !d.shotDown && d.side === side).map((d) => ({ id: d.id, sight: d.visionRadius, jammed: d.jammed === true })),
    jammers: sim.unitList.flatMap((u) => {
      if (!u.spec.jammer || !u.onMap) return [];
      const on = isJamming(sim, u);
      return u.side === side || (u.visibleTo[side] && on) ? [{ id: u.id, r: u.spec.jammer.radius, on }] : [];
    }),
    rally: st.rally ? [st.rally.x, st.rally.z] : null,
    mission: missionPanel(sim),
    kills: st.kills, losses: st.losses,
  };
}

function wayOf(sim: Sim, u: Unit): Chosen['paths'][number] | null {
  let pts: [number, number][] = [];
  if (u.groupId >= 0) {
    const g = sim.groups.get(u.groupId);
    if (g?.path) pts = [[g.ax, g.az], ...g.path.slice(g.pathIdx)];
  } else if (u.path) pts = [[u.x, u.z], ...u.path.slice(u.pathIdx)];
  const o = u.currentOrder;
  const attack = o?.kind === 'attack';
  const depot = attack && o.targetDepotId ? sim.depots.find((d) => d.id === o.targetDepotId) : undefined;
  if (depot && pts.length < 2) pts = [[u.x, u.z], [depot.x, depot.z]];
  const foe = attack && !depot ? o.targetId ?? -1 : -1;
  if (pts.length < 2 && foe < 0) return null;
  return { id: u.id, way: pts.map(([x, z]) => [r1(x), r1(z)]), attack: attack || o?.aggressive === true, foe };
}

/** `sel`: the player's own living units; `enemy`: one he looks at instead. */
export function takeOrders(sim: Sim, here: readonly Unit[]): TakeOrder[] {
  const out: TakeOrder[] = [];
  if (here.some((u) => canTake(sim, u))) out.push('take');
  if (here.some((u) => canTake(sim, u, 'recon'))) out.push('take-recon');
  if (here.some((u) => canTake(sim, u, 'fpv'))) out.push('take-fpv');
  return out;
}

export function chosenOf(sim: Sim, side: Side, sel: readonly Unit[], enemy: Unit | undefined, training = false): Chosen {
  const here = sel.filter((u) => u.onMap);
  const smokers = here.filter((u) => u.hasSmoke);
  const kinds = new Map(here.filter((u) => !u.isAir).map((u) => [u.key, u]));
  const shapes = new Set(here.map((u) => sim.groups.get(u.groupId)?.formation ?? ''));
  return {
    ids: sel.map((u) => u.id),
    detail: selectionDetail(sim, side, sel, enemy),
    orders: [...availableOrders(here, sim.wx.night), ...(training ? [] : takeOrders(sim, here))],
    smoke: smokers.length > 0 ? Math.min(...smokers.map((u) => u.smokeLeft)) : 0,
    autoSmoke: smokers.some((u) => u.autoSmoke),
    jam: here.some((u) => u.spec.jammer && u.jamOn),
    mines: sum(here, (u) => u.minesLeft),
    works: sum(here, (u) => u.worksLeft),
    hold: here.length > 0 && here.every((u) => u.holdFire),
    shape: shapes.size === 1 ? [...shapes][0]! : '',
    paths: here.flatMap((u) => wayOf(sim, u) ?? []),
    ranges: [...kinds.values()].slice(0, 6).map((u) => {
      const r = unitRanges(u);
      return { id: u.id, direct: r.direct, aim: aimAngle(u, sim), far: r.indirectMax, near: r.indirectMin };
    }),
    jobs: here.flatMap((u) => u.orders.flatMap((o) => {
      if (o.kind !== 'mine' && o.kind !== 'dig') return [];
      const mine = o.kind === 'mine';
      return [{ mine, x: o.x, z: o.z, corners: mine ? fieldCorners({ x: o.x, z: o.z, heading: o.facing ?? 0 }) : [] }];
    })),
  };
}

/** What would happen at the ground under the cursor (`x`, `z`), or at the house there (`house`, -1 none). */
export function aimOf(sim: Sim, side: Side, sel: readonly Unit[], q: number, mode: PointMode | '', build: BuildKind | undefined, x: number, z: number, house: number): Aim {
  const out: Aim = { q, x, z, heading: 0, ok: true, text: '', corners: [], r: 0 };
  if (mode === 'layMines' || mode === 'digIn') {
    const p = placeWork(sim, side, sel, mode === 'layMines' ? 'mine' : 'dig', x, z);
    if (!p) return out;
    return { ...out, ...p, text: p.ok ? '' : 'Tu nie da się pracować', corners: mode === 'layMines' ? fieldCorners(p) : [], r: mode === 'digIn' ? FIELD.workRadius : 0 };
  }
  if (mode === 'build' && build) {
    const p = placeBuilding(sim, side, build, x, z);
    return { ...out, ...p, text: p.ok ? `Budowa z dowozem: ${buildTime(sim, side, build, x, z)} s` : 'Tu nie można budować', r: BASE.buildings[build].radius };
  }
  if (mode === '' && house >= 0 && sel.some(canGarrison)) {
    const cap = buildingCapacity(sim.map.buildings[house]!.kind);
    const count = sim.buildingOccupants(house).length;
    return { ...out, ok: count < cap, text: count < cap ? `Obsadź budynek (${count}/${cap})` : `Budynek pełny (${count}/${cap})` };
  }
  return out;
}

/** Changes whenever the land open for `kind` may have changed. */
export function landKey(sim: Sim, kind: BuildKind): string {
  const d = sim.depots.map((o) => `${o.id}${o.destroyed ? 'x' : ''}${o.level ?? ''}${sim.time >= (o.readyAt ?? 0) ? 'r' : ''}`);
  return `${kind}|${d.join()}|${sim.objectives.map((o) => `${o.owner}${o.contested ? 'c' : ''}`).join()}|${sim.nests.length}|${sim.works.length}`;
}

export function landOf(sim: Sim, side: Side, kind: BuildKind): NonNullable<Aim['land']> {
  return { cell: CELL, cells: [...landCells(sim, side, kind)].flatMap((k) => k.split(',').map(Number)) };
}

/** Mines and positions the player knows of; `known`: positions of the enemy seen before. */
export function worksOf(sim: Sim, side: Side, known: Set<number>): Works {
  const lay = (list: Spot[]) => list.map((p): [number, number, number] => [r1(p.x), r1(p.z), Math.round(p.yaw * 100) / 100]);
  return {
    fields: sim.mineFields.filter((f) => f.mines > 0 && f.knownTo[side]).map((f) => ({ id: f.id, own: f.side === side, corners: fieldCorners(f), mines: lay(mineSpots(f)) })),
    posts: sim.works.filter((w) => w.side === side || seesWork(sim, side, w, known)).map((w) => ({ id: w.id, nests: lay(nestSpots(w)) })),
  };
}

/** Changes whenever worksOf would tell something new. */
export function worksKey(sim: Sim, side: Side, known: Set<number>): string {
  const fields = sim.mineFields.filter((f) => f.mines > 0 && f.knownTo[side]).map((f) => `${f.id}:${f.mines}`);
  return `${fields.join()}|${sim.works.filter((w) => w.side === side || seesWork(sim, side, w, known)).map((w) => w.id).join()}`;
}

/** The machine in the player's hands, null when there is none. */
export function crewOf(sim: Sim): Crew | null {
  const h = sim.hands;
  if (!h) return null;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const sight = { kind: h.kind, laid: h.laid, range: h.range < HANDS.sightM ? Math.round(h.range) : 0, under: h.under, lock: h.lock, aimed: h.aimed, note: h.note };
  const u = sim.units.get(h.id);
  if (u) {
    const list = rounds(u);
    const w = list[Math.min(h.weapon, list.length - 1)]?.w;
    return {
      ...sight, id: u.id, squad: -1, name: u.spec.name, weapons: list.map((r) => [r.name, r.w.ammo, r.round.guided]), weapon: h.weapon,
      reload: w ? r2(Math.max(0, w.cooldown)) : 0, reloadOf: w ? r2(reloadTime(u, w)) : 1,
      alt: r1(u.y - Math.max(sim.map.heightAt(u.x, u.z), WATER_LEVEL_M)), speed: r1(u.speed), battery: 1, signal: 1, jammed: false, fuel: r2(u.fuel), smoke: u.smokeLeft,
    };
  }
  const d = sim.drones.find((k) => k.id === h.id);
  if (!d) return null;
  return {
    ...sight, id: d.id, squad: d.ownerId, name: d.name, weapons: [], weapon: 0, reload: 0, reloadOf: 1,
    alt: r1(d.y - Math.max(sim.map.heightAt(d.x, d.z), WATER_LEVEL_M)), speed: r1(Math.hypot(d.vx, d.vy, d.vz)),
    battery: r2(Math.max(0, h.left / h.full)), signal: r2(signalOf(sim, d)), jammed: d.jammed === true, fuel: 1, smoke: 0,
  };
}
