// What the player's orders do, apart from the right click (sim/contextOrder.ts): those that wait for a
// place on the map, and the switches. The browser's controls and the Godot version only find out what
// lies under the cursor and call these, so both play by the same rules and say the same things.

import { callMissionAirSupport, callMissionJet } from '../campaign/mission';
import { DRONE, type Side } from '../config';
import { callAirstrike } from '../sim/air';
import { type BuildKind, canPlace, startBuilding } from '../sim/base';
import type { DepotState } from '../sim/depots';
import { callReconMission, launchFpvDrone, launchReconDrone } from '../sim/drones';
import { type FieldOrder, groundForWork, orderFieldWork } from '../sim/engineers';
import { toggleJamming } from '../sim/jamming';
import { orderFireMission, orderMove, orderUnload } from '../sim/orders';
import type { Sim } from '../sim/sim';
import { popSmoke } from '../sim/support';
import type { Unit } from '../sim/unit';

export const POINT_MODES = [
  'attackMove', 'unloadAt', 'airstrike', 'airstrike2', 'reconMission', 'droneRecon', 'droneFpv', 'rally',
  'fireMission', 'fireSmoke', 'fireLight', 'layMines', 'digIn', 'build',
] as const;
/** An order that waits for a place on the map. */
export type PointMode = (typeof POINT_MODES)[number];

export interface PointMark {
  x: number;
  z: number;
  kind: 'move' | 'attack' | 'strike' | 'rally' | 'smoke' | 'drone';
}

/** The place pointed at. Unit and depot are looked up only for the orders that want them. */
export interface PointTarget {
  x: number;
  z: number;
  unit(): Unit | null;
  depot(): DepotState | null;
}

/** A place for a minefield, a position or a building, which way it would face and whether it can be there. */
export interface Placing {
  x: number;
  z: number;
  heading: number;
  ok: boolean;
}

/** The front dragged from a to b: the units face to the left of it. Null when it is too short to mean one. */
export function frontHeading(ax: number, az: number, bx: number, bz: number): number | null {
  const dx = bx - ax;
  const dz = bz - az;
  return Math.hypot(dx, dz) < 5 ? null : Math.atan2(dz, -dx);
}

/** Where the mines or the position would go, facing away from the squad; null when nobody can do it. */
export function placeWork(sim: Sim, side: Side, sel: readonly Unit[], kind: FieldOrder, x: number, z: number): Placing | null {
  const squads = sel.filter((u) => (kind === 'mine' ? u.minesLeft : u.worksLeft) > 0);
  if (squads.length === 0) return null;
  const near = squads.reduce((a, b) => (Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a));
  // close to the squad its direction says little: then face away from home
  const from = Math.hypot(x - near.x, z - near.z) > 40 ? near : sim.pads[side];
  return { x, z, heading: Math.atan2(x - from.x, z - from.z), ok: groundForWork(sim, kind, x, z) };
}

/** A building of the base at (x, z), facing away from home. */
export function placeBuilding(sim: Sim, side: Side, kind: BuildKind, x: number, z: number): Placing {
  return { x, z, heading: side === 0 ? Math.PI / 2 : -Math.PI / 2, ok: canPlace(sim, side, kind, x, z) };
}

const inReach = (w: { range: number; minRange?: number }, d: number) => d <= w.range && d >= (w.minRange ?? 0);

/** One gun is enough for one flare: the first of the selection that has a shell and the range. */
function lightGun(sel: readonly Unit[], x: number, z: number): Unit[] {
  return sel.filter((u) =>
    u.weapons.some((w) => (w.spec.kind === 'mortar' || w.spec.kind === 'howitzer') && w.ammo > 0 && inReach(w.spec, Math.hypot(u.x - x, u.z - z))),
  ).slice(0, 1);
}

/** The squads with a drone of that kind left, and those of them that reach (x, z), the nearest first. */
function droneSquads(sel: readonly Unit[], has: (u: Unit) => number, x: number, z: number, range: number): { any: boolean; near: Unit | undefined } {
  const far = (u: Unit) => Math.hypot(x - u.x, z - u.z);
  const squads = sel.filter((u) => u.isInfantry && u.onMap && has(u) > 0);
  return { any: squads.length > 0, near: squads.filter((u) => far(u) <= range).sort((a, b) => far(a) - far(b))[0] };
}

/**
 * Carries out an order that waited for a place. Returns the mark to show, null when there is none (the
 * player has been told why), false when it cannot be there and the order still waits.
 */
export function pointOrder(sim: Sim, side: Side, sel: Unit[], mode: PointMode, at: PointTarget, opts: { fast?: boolean; queue?: boolean; build?: BuildKind } = {}): PointMark | null | false {
  const { x, z } = at;
  const say = (text: string): null => {
    sim.message(side, text);
    return null;
  };
  const mark = (kind: PointMark['kind']): PointMark => ({ x, z, kind });
  const jet = (slot: 0 | 1) => {
    const j = sim.mission?.airSupport?.aircraft?.[slot];
    return j && callMissionJet(sim, side, j.id, x, z) ? mark('strike') : say('Lotnictwo niedostępne');
  };
  switch (mode) {
    case 'attackMove':
      orderMove(sim, sel, x, z, { aggressive: true, fast: opts.fast });
      return mark('attack');
    case 'unloadAt':
      orderUnload(sim, sel.filter((u) => u.passengers.length > 0), { x, z });
      return mark('move');
    case 'airstrike':
      if (!sim.mission) return callAirstrike(sim, side, x, z) ? mark('strike') : say('Lotnictwo niedostępne');
      if (sim.mission.airSupport?.kind === 'jets') return jet(0);
      return callMissionAirSupport(sim, side, x, z) ? mark('strike') : say('Wsparcie niedostępne');
    case 'airstrike2':
      return jet(1);
    case 'reconMission':
      return callReconMission(sim, side, x, z) ? mark('drone') : say('Brak misji rozpoznania dronem');
    case 'droneRecon': {
      const { any, near } = droneSquads(sel, (u) => u.reconDrones, x, z, DRONE.reconRange);
      if (near && launchReconDrone(sim, near, x, z)) return mark('drone');
      return say(any ? 'Poza zasięgiem drona rozpoznawczego (3 km)' : 'Brak drona rozpoznawczego');
    }
    case 'droneFpv': {
      const target = at.unit();
      const lock = target && target.side !== side && target.visibleTo[side] ? target : null;
      const to = lock ?? at.depot() ?? at;
      const { any, near } = droneSquads(sel, (u) => u.fpvDrones, to.x, to.z, DRONE.fpvRange);
      if (near && launchFpvDrone(sim, near, to.x, to.z, lock?.id ?? -1)) return { x: to.x, z: to.z, kind: 'attack' };
      return say(any ? 'Poza zasięgiem drona FPV (5 km)' : 'Brak drona FPV');
    }
    case 'fireMission':
    case 'fireSmoke': {
      const smoke = mode === 'fireSmoke';
      return orderFireMission(sim, sel, x, z, smoke, undefined, { scoot: true }) > 0 ? mark(smoke ? 'smoke' : 'attack') : null;
    }
    case 'fireLight':
      return orderFireMission(sim, lightGun(sel, x, z), x, z, false, 1, { light: true }) > 0 ? mark('smoke') : say('Cel poza zasięgiem pocisków oświetlających');
    case 'layMines':
    case 'digIn': {
      const kind: FieldOrder = mode === 'layMines' ? 'mine' : 'dig';
      const p = placeWork(sim, side, sel, kind, x, z);
      if (p && !p.ok) {
        say('Tu nie da się pracować: woda, stromizna, dom albo inne pole');
        return false;
      }
      return p && orderFieldWork(sim, sel, kind, x, z, p.heading, opts.queue) ? mark('move') : null;
    }
    case 'build': {
      const p = opts.build ? placeBuilding(sim, side, opts.build, x, z) : null;
      if (!p?.ok) {
        say('Tu nie można budować: wybierz podświetlony teren');
        return false;
      }
      return startBuilding(sim, side, opts.build!, x, z, p.heading) ? mark('move') : false;
    }
    case 'rally':
      sim.sides[side].rally = { x, z };
      say('Ustalono punkt zbiórki posiłków');
      return mark('rally');
  }
}

/** Smoke grenades: every one of the vehicles that has a salvo left. */
export function smokeGrenades(sim: Sim, side: Side, sel: readonly Unit[]): void {
  let n = 0;
  for (const u of sel) if (popSmoke(sim, u)) n++;
  if (n === 0) sim.message(side, 'Brak granatów dymnych');
}

/** Automatic smoke on or off for the vehicles with grenades: any on, all off, else all on. */
export function switchAutoSmoke(sim: Sim, side: Side, sel: readonly Unit[]): void {
  const cars = sel.filter((u) => u.hasSmoke);
  if (cars.length === 0) return;
  const on = !cars.some((u) => u.autoSmoke);
  for (const u of cars) u.autoSmoke = on;
  sim.message(side, on ? 'Dym automatyczny: włączony' : 'Dym automatyczny: wyłączony');
}

export function switchJamming(sim: Sim, side: Side, sel: readonly Unit[]): void {
  const cars = sel.filter((u) => u.spec.jammer);
  if (cars.length === 0) return;
  sim.message(side, toggleJamming(cars) ? 'Zakłócanie: włączone (działa na postoju)' : 'Zakłócanie: wyłączone');
}

/** Pace of the moves under way: full speed or the march. */
export function setPace(sim: Sim, side: Side, sel: readonly Unit[], run: boolean): void {
  for (const u of sel) {
    for (const o of u.orders) if (o.kind === 'move' || o.kind === 'garrison') o.fast = run;
    const g = sim.groups.get(u.groupId);
    if (g) g.fast = run;
  }
  sim.message(side, run ? 'Tempo: bieg (pełna prędkość)' : 'Tempo: marsz');
}
