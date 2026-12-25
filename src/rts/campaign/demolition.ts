// The defender blows up a bridge: engineers lay charges against the clock once fighting reaches the town.

import type { Side } from '../config';
import { type BridgeSimState, destroyBridge } from '../sim/bridges';
import { orderMove } from '../sim/orders';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';

interface Point {
  x: number;
  z: number;
}

export interface DemolitionState {
  bridge: number;
  /** mission group of the engineers who lay the charges */
  group: string;
  at: Point;
  /** entering this circle, or hitting anyone in it, starts the clock */
  town: Point & { radius: number };
  seconds: number;
  phase: number;
  startedAt: number | null;
  /** seconds of work done */
  work: number;
  working: boolean;
  /** half and last-minute warnings given */
  warned: number;
  /** when the player last heard that the work had stopped */
  toldAt: number;
  /** where each squad started */
  homes: (Point & { id: number })[];
}

/** The engineers drop in and out of cover; the player hears about it only now and then. */
const STOPPED_MESSAGE_S = 120;

const hurt = (u: Unit): boolean => u.hitAt >= 0 || (u.isInfantry ? u.men < u.spec.hp : u.hp < 1);

const WORK_RADIUS_M = 70;
/** Engineers under this much fire keep their heads down instead of working. */
const PINNED = 0.6;

export const cloneDemolition = (d: DemolitionState): DemolitionState => ({ ...d, at: { ...d.at }, town: { ...d.town }, homes: d.homes.map((h) => ({ ...h })) });

/** Seconds of undisturbed work left before the bridge goes up. */
export const demolitionLeft = (d: DemolitionState): number => Math.max(0, d.seconds - d.work);

/** Called once per second while the mission is in the phase of the demolition. */
export function updateDemolition(sim: Sim, d: DemolitionState, bridge: BridgeSimState | undefined, playerSide: Side): void {
  if (!bridge || bridge.state === 'destroyed') return;
  const enemySide = (1 - playerSide) as Side;
  const inTown = (u: Unit) => Math.hypot(u.x - d.town.x, u.z - d.town.z) <= d.town.radius;
  if (d.startedAt === null) {
    const alarm = sim.unitList.some((u) => u.onMap && !u.isAir && inTown(u) && (u.side === playerSide || hurt(u)));
    if (!alarm) return;
    d.startedAt = sim.time;
    sim.message(playerSide, `Saperzy wroga zakładają ładunki na moście! Mamy ${Math.round(d.seconds / 60)} min.`);
  }

  const sappers = sim.unitList.filter((u) => u.side === enemySide && u.onMap && u.alive && u.missionGroup === d.group);
  const atWork = sappers.filter((u) => Math.hypot(u.x - d.at.x, u.z - d.at.z) <= WORK_RADIUS_M);
  if (atWork.length === 0) {
    // the nearest other squad takes over
    const next = sappers.sort((a, b) => Math.hypot(a.x - d.at.x, a.z - d.at.z) - Math.hypot(b.x - d.at.x, b.z - d.at.z))[0];
    if (next && next.orders.length === 0 && !next.path) orderMove(sim, [next], d.at.x, d.at.z, { fast: true });
  }
  const working = atWork.some((u) => u.suppression < PINNED);
  if (d.working && !working && (sappers.length === 0 || sim.time - d.toldAt >= STOPPED_MESSAGE_S)) {
    d.toldAt = sim.time;
    sim.message(playerSide, sappers.length === 0 ? 'Saperzy wroga rozbici. Ładunki na moście czekają bez obsługi.' : 'Saperzy wroga przerwali pracę przy moście.');
  }
  d.working = working;
  if (!working) return;

  d.work += 1;
  const left = demolitionLeft(d);
  const stage = left <= 60 ? 2 : left <= d.seconds / 2 ? 1 : 0;
  if (stage > d.warned) {
    d.warned = stage;
    sim.message(playerSide, stage === 2 ? 'Most wyleci w powietrze za minutę!' : 'Połowa ładunków na moście założona.');
  }
  if (left <= 0) destroyBridge(sim, bridge, enemySide);
}

/** The bridge is in the player's hands: engineers still on their way there go back to where they came from. */
export function endDemolition(sim: Sim, d: DemolitionState, playerSide: Side): void {
  for (const u of sim.unitList) {
    if (u.side === playerSide || !u.alive || !u.onMap || u.missionGroup !== d.group) continue;
    const home = d.homes.find((h) => h.id === u.id);
    if (home) orderMove(sim, [u], home.x, home.z, { fast: true });
  }
}
