// The enemy's supply column: a scout ahead, trucks and escorts setting out one after another, and what they do
// when they are fired at. Trucks that get to the destination leave the map and are counted.

import type { Side } from '../config';
import type { Sim } from '../sim/sim';
import { orderMove, unloadNow } from '../sim/orders';
import type { Unit } from '../sim/unit';
import { cannotMove } from '../sim/fuel';
import { type ConvoyPlain, ConvoyState, driveColumn } from './convoy';
import type { ColumnRole, ForceDef } from './types';

export interface ColumnMember {
  id: number;
  role: ColumnRole;
  /** the last `hitAt` already acted upon */
  hitSeen: number;
  lost: boolean;
  /** stands still until then: what it followed has just been hit */
  haltUntil: number;
  halted: boolean;
  /** an escort fights the ambush at (fx, fz) until then */
  fightUntil: number;
  fx: number;
  fz: number;
}

export interface QueuedVehicle {
  force: ForceDef;
  role: ColumnRole;
  /** metres to the vehicle behind it */
  gap: number;
}

export interface EnemyColumnPlain {
  queue: QueuedVehicle[];
  nextAt: number;
  trucks: number;
  through: number;
  members: ColumnMember[];
  squadIds: number[];
  convoy: ConvoyPlain;
  cruise: number;
  haltSeconds: number;
  /** when it was first fired at (-1: not yet) */
  alarmedAt: number;
  scouted: boolean;
  /** the trucks wait until then for the escort to clear the ambush at (ax, az) */
  holdUntil: number;
  holdMax: number;
  shellAt: number;
  ax: number;
  az: number;
}

/** An ambush closer than this to an escort is its business (m). */
const ESCORT_REACH_M = 480;
const FIGHT_S = 80;
const DISMOUNT_M = 330;
/** A vehicle hit within this distance ahead stops the ones behind it (m). */
const PILE_UP_M = 240;
const SCOUT_HOLD_S = 60;
/** The trucks do not wait for ever, even if the road is not clear. */
const SCOUT_HOLD_MAX_S = 240;
const SHELL_EVERY_S = 70;
const SCOUT_SIGHT_M = 380;
/** Under fire the trucks drive as fast as the road allows. */
const RUSH_SCALE = 0.95;

export class EnemyColumn {
  queue: QueuedVehicle[];
  nextAt: number;
  trucks: number;
  through = 0;
  members: ColumnMember[] = [];
  /** squads that got off to fight: they are run from here, not by the enemy commander */
  squadIds: number[] = [];
  convoy: ConvoyState;
  cruise: number;
  haltSeconds: number;
  alarmedAt = -1;
  scouted = false;
  holdUntil = -1;
  holdMax = -1;
  shellAt = -1;
  ax = 0;
  az = 0;

  constructor(init: { queue: QueuedVehicle[]; departAt: number; convoy: ConvoyState; cruise: number; haltSeconds: number }) {
    this.queue = init.queue;
    this.nextAt = init.departAt;
    this.trucks = init.queue.filter((v) => v.role === 'truck').length;
    this.convoy = init.convoy;
    this.cruise = init.cruise;
    this.haltSeconds = init.haltSeconds;
  }

  toPlain(): EnemyColumnPlain {
    const { convoy, ...rest } = this;
    return { ...structuredClone(rest), convoy: convoy.toPlain() };
  }

  static fromPlain(p: EnemyColumnPlain): EnemyColumn {
    const c = new EnemyColumn({ queue: [], departAt: p.nextAt, convoy: ConvoyState.fromPlain(p.convoy), cruise: p.cruise, haltSeconds: p.haltSeconds });
    const { convoy: _convoy, ...rest } = p;
    return Object.assign(c, structuredClone(rest));
  }

  has(unitId: number): boolean {
    return this.members.some((m) => m.id === unitId) || this.squadIds.includes(unitId);
  }
}

const running = (sim: Sim, m: ColumnMember): Unit | null => {
  const u = sim.units.get(m.id);
  return u?.alive && u.onMap && !cannotMove(u) ? u : null;
};

/** Trucks that may still get through: on the road, or not set out yet. */
export function columnTrucksLeft(sim: Sim, col: EnemyColumn): number {
  return col.queue.filter((v) => v.role === 'truck').length + col.members.filter((m) => m.role === 'truck' && running(sim, m)).length;
}

/** Seconds until the first vehicle sets out, or 0. */
export const columnDepartsIn = (sim: Sim, col: EnemyColumn): number => (col.members.length > 0 ? 0 : Math.max(0, col.nextAt - sim.time));

/** Called three times per second. `spawn` puts a force on the map, `shell` sends mortar fire on a place. */
export function updateEnemyColumn(
  sim: Sim,
  col: EnemyColumn,
  dt: number,
  playerSide: Side,
  spawn: (f: ForceDef) => Unit[],
  shell: (x: number, z: number) => void,
): void {
  const side = (1 - playerSide) as Side;
  setOut(sim, col, spawn, playerSide);

  // who has been hit, and who is lost, since the last look
  for (let i = 0; i < col.members.length; i++) {
    const m = col.members[i]!;
    const u = sim.units.get(m.id);
    if (m.lost || !u) continue;
    const lost = !u.alive || cannotMove(u);
    const hit = u.hitAt > m.hitSeen;
    if (!lost && !hit) continue;
    m.hitSeen = Math.max(m.hitSeen, u.hitAt);
    m.lost = lost;
    alarm(sim, col, i, u, playerSide, shell);
  }

  // the scout has seen the ambush before it was sprung
  if (!col.scouted && col.alarmedAt < 0) {
    for (let i = 0; i < col.members.length; i++) {
      const m = col.members[i]!;
      const u = m.role === 'scout' ? running(sim, m) : null;
      if (!u) continue;
      const seen = sim.unitList.find(
        (p) => p.side === playerSide && p.onMap && p.alive && !p.isAir && p.visibleTo[side] && Math.hypot(p.x - u.x, p.z - u.z) < SCOUT_SIGHT_M,
      );
      if (!seen) continue;
      stopForScout(sim, col, seen.x, seen.z, playerSide, shell);
      sendEscort(sim, m, u, seen.x, seen.z);
      break;
    }
  }

  // the trucks wait as long as the ambush is still there, and mortars go on working on it
  if (col.holdUntil > sim.time && col.holdUntil - sim.time < 5 && sim.time < col.holdMax) {
    const still = nearestSeen(sim, col.ax, col.az, playerSide, 450);
    const fighters = col.members.filter((m) => isFighting(sim, m));
    if (still && fighters.length > 0) {
      col.holdUntil = Math.min(col.holdMax, sim.time + 20);
      for (const m of fighters) {
        m.fightUntil = Math.max(m.fightUntil, sim.time + 25);
        const u = sim.units.get(m.id)!;
        if (u.orders.length === 0 && Math.hypot(still.x - u.x, still.z - u.z) > 200) orderMove(sim, [u], still.x, still.z, { aggressive: true });
      }
      if (sim.time >= col.shellAt) {
        col.shellAt = sim.time + SHELL_EVERY_S;
        shell(still.x, still.z);
      }
    }
  }

  // squads get off as soon as their vehicle has come close enough
  for (const m of col.members) {
    if (m.role === 'truck' || m.fightUntil <= sim.time) continue;
    const u = sim.units.get(m.id);
    if (!u?.alive || !u.onMap || u.passengers.length === 0) continue;
    if (u.orders.length > 0 && Math.hypot(u.x - m.fx, u.z - m.fz) > DISMOUNT_M) continue;
    const squads = u.passengers.map((id) => sim.units.get(id)!).filter((s) => s.alive);
    for (const s of squads) col.squadIds.push(s.id);
    unloadNow(sim, u);
    orderMove(sim, squads, m.fx, m.fz, { aggressive: true });
  }

  // squads on foot look for the ambush, and stay where they are when there is nothing left to see
  if (Math.floor(sim.time) % 10 === 0 && Math.floor(sim.time - dt) !== Math.floor(sim.time)) {
    for (const id of col.squadIds) {
      const sq = sim.units.get(id);
      if (!sq?.alive || !sq.onMap || sq.orders.length > 0) continue;
      const foe = nearestSeen(sim, sq.x, sq.z, playerSide, 600);
      if (foe && Math.hypot(foe.x - sq.x, foe.z - sq.z) > 120) orderMove(sim, [sq], foe.x, foe.z, { aggressive: true });
    }
  }

  const byId = new Map(col.members.map((m) => [m.id, m]));
  driveColumn(sim, col.convoy, dt, {
    speedScale: (u) => (col.alarmedAt >= 0 ? RUSH_SCALE : Math.min(RUSH_SCALE, col.cruise / u.spec.roadSpeed)),
    hold: (u) => {
      const m = byId.get(u.id)!;
      if (m.fightUntil > sim.time) return 'free';
      if (m.haltUntil > sim.time) return 'stop';
      // the scout never waits: it is already past, or it is what the others are waiting for
      return m.role !== 'scout' && col.holdUntil > sim.time ? 'stop' : null;
    },
    onArrive: (u) => {
      const m = byId.get(u.id)!;
      if (m.role !== 'truck') return;
      col.through++;
      sim.message(playerSide, `Ciężarówka wroga przedarła się do Lipnika (${col.through})`);
      sim.units.delete(u.id);
      sim.unitList = sim.unitList.filter((x) => x.id !== u.id);
    },
  });
}

function setOut(sim: Sim, col: EnemyColumn, spawn: (f: ForceDef) => Unit[], playerSide: Side): void {
  const next = col.queue[0];
  if (!next || sim.time < col.nextAt) return;
  const start = col.convoy.route[0]!;
  // the one before it must be out of the way
  if (sim.unitList.some((u) => u.onMap && u.alive && !u.isAir && Math.hypot(u.x - start.x, u.z - start.z) < 16)) return;
  col.queue.shift();
  const spawned = spawn(next.force);
  const v = spawned.find((u) => !u.isInfantry)!;
  col.members.push({ id: v.id, role: next.role, hitSeen: v.hitAt, lost: false, haltUntil: -1, halted: false, fightUntil: -1, fx: 0, fz: 0 });
  if (next.role === 'truck') v.cargo = col.queue.filter((q) => q.role === 'truck').length % 2 === 0 ? 'fuel' : 'ammo';
  col.convoy.truckIds.push(v.id);
  col.convoy.wpIndex[v.id] = 1;
  col.nextAt = sim.time + next.gap / col.cruise;
  if (col.members.length === 1) sim.message(playerSide, 'Kolumna wroga wyjechała ze Starej Wsi. Na czele jedzie zwiad.');
}

/** Vehicle `i` of the column has been hit or lost: escorts close by fight, those behind it stop for a while, the rest hurry on. */
function alarm(sim: Sim, col: EnemyColumn, i: number, u: Unit, playerSide: Side, shell: (x: number, z: number) => void): void {
  const m = col.members[i]!;
  const known = sim.time - u.threatAt < 5;
  const x = known ? u.threatX : u.x;
  const z = known ? u.threatZ : u.z;
  const lead = col.members.map((o) => (o.role === 'truck' ? running(sim, o) : null)).find(Boolean) ?? null;
  if (m.role === 'scout' && !col.scouted && col.alarmedAt < 0 && (!lead || Math.hypot(lead.x - u.x, lead.z - u.z) > 150)) {
    stopForScout(sim, col, x, z, playerSide, shell);
  } else if (m.role !== 'scout' && col.alarmedAt < 0) {
    col.alarmedAt = sim.time;
    sim.message(playerSide, 'Kolumna pod ogniem! Eskorta wysiada z wozów, ciężarówki przyspieszają.');
  }
  if (m.lost) {
    for (const o of col.members.slice(i + 1)) {
      const b = running(sim, o);
      if (!b || o.halted || o.role !== 'truck' || Math.hypot(b.x - u.x, b.z - u.z) > PILE_UP_M) continue;
      o.halted = true;
      o.haltUntil = sim.time + col.haltSeconds;
    }
  }
  for (const o of col.members) {
    const e = isFighting(sim, o) ? running(sim, o) : null;
    if (e && Math.hypot(e.x - u.x, e.z - u.z) < ESCORT_REACH_M) sendEscort(sim, o, e, x, z);
  }
}

/** Escorts that go and fight: everything but trucks and the air defence, which stays with the trucks. */
function isFighting(sim: Sim, m: ColumnMember): boolean {
  return m.role !== 'truck' && running(sim, m)?.spec.cls !== 'aa' && running(sim, m) !== null;
}

/** The scout has run into the ambush: the column stops out of reach, the escorts go ahead under mortar fire. */
function stopForScout(sim: Sim, col: EnemyColumn, x: number, z: number, playerSide: Side, shell: (x: number, z: number) => void): void {
  col.scouted = true;
  col.holdUntil = sim.time + SCOUT_HOLD_S;
  col.holdMax = sim.time + SCOUT_HOLD_MAX_S;
  col.shellAt = sim.time + SHELL_EVERY_S;
  col.ax = x;
  col.az = z;
  sim.message(playerSide, 'Zwiad wroga wykrył zasadzkę! Kolumna staje, eskorta idzie naprzód.');
  shell(x, z);
  for (const o of col.members) if (isFighting(sim, o)) sendEscort(sim, o, sim.units.get(o.id)!, x, z);
}

function sendEscort(sim: Sim, m: ColumnMember, u: Unit, x: number, z: number): void {
  // once per vehicle, not for every bullet
  if (m.fightUntil > sim.time - 60) return;
  m.fightUntil = sim.time + FIGHT_S;
  m.fx = x;
  m.fz = z;
  const far = Math.hypot(x - u.x, z - u.z);
  // vehicles stay 250 m away from the ambush, their squads walk up to it
  const k = far > 250 ? (far - 250) / far : 0;
  if (k > 0) orderMove(sim, [u], u.x + (x - u.x) * k, u.z + (z - u.z) * k, { aggressive: true });
  else {
    u.orders = [];
    u.path = null;
  }
}

function nearestSeen(sim: Sim, x: number, z: number, playerSide: Side, reach: number): Unit | null {
  let best: Unit | null = null;
  let bestD = reach;
  for (const p of sim.unitList) {
    if (p.side !== playerSide || !p.onMap || !p.alive || p.isAir || !p.visibleTo[1 - playerSide]) continue;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}
