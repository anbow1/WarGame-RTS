// Fog of war. Every observer refreshes, in turn, which enemies it has a line of sight to and which
// of them it can actually make out: range scales with the target's signature, its cover, whether
// it moves and whether it has just fired. A side sees what any of its units sees.

import { COVER } from '../map/gameMap';
import type { Sim } from './sim';
import type { Unit } from './unit';

/** Observers are refreshed over this many ticks (about 0.4 s at 30 Hz). */
export const SPOT_SLICES = 12;
/** A sighting counts for this long, so the slices overlap. */
const SIGHTING_HOLD_S = 0.9;
/** Enemies this close are always noticed when in line of sight. */
const POINT_BLANK_M = 120;

export function signatureOf(sim: Sim, t: Unit): number {
  let sig = t.spec.signature;
  if (!t.isAir) {
    const c = sim.map.coverAt(t.x, t.z);
    if (c === COVER.FOREST) sig *= t.isInfantry ? 0.22 : 0.5;
    else if (c === COVER.TOWN) sig *= t.isInfantry ? 0.3 : 0.6;
  }
  if (t.moving) sig *= t.marching ? (t.isInfantry ? 1.25 : 1.12) : t.isInfantry ? 1.6 : 1.3;
  // a muzzle flash and its dust give the shooter away
  if (sim.time - t.firedAt < 5) sig = Math.max(sig, t.isInfantry ? 0.8 : 1.5);
  return sig;
}

export function detectionRange(sim: Sim, o: Unit, t: Unit): number {
  return Math.max(POINT_BLANK_M, o.spec.optics * signatureOf(sim, t));
}

/** Longest distance at which `o` cares about line of sight: its optics or its longest weapon. */
function reachOf(o: Unit): number {
  let r = o.spec.optics * 1.6;
  for (const w of o.weapons) r = Math.max(r, w.spec.range, w.spec.airRange);
  return r;
}

export function updateSpotting(sim: Sim, tick: number): void {
  const slice = tick % SPOT_SLICES;
  for (const o of sim.unitList) {
    if (!o.onMap || o.id % SPOT_SLICES !== slice) continue;
    o.los.clear();
    const reach = reachOf(o);
    const eyeY = o.y + o.eyeHeight;
    for (const t of sim.unitList) {
      if (t.side === o.side || !t.onMap) continue;
      const d = Math.hypot(t.x - o.x, t.z - o.z);
      if (d > reach) continue;
      const topY = t.y + (t.isInfantry ? 1.2 : t.spec.size.h * 0.8);
      if (!sim.clearLine(o.x, eyeY, o.z, t.x, topY, t.z)) continue;
      o.los.add(t.id);
      if (d <= detectionRange(sim, o, t)) t.lastSpotted[o.side] = sim.time;
    }
  }
  for (const u of sim.unitList) {
    if (!u.onMap) continue;
    for (const s of [0, 1] as const) {
      if (s === u.side) {
        u.visibleTo[s] = true;
        continue;
      }
      u.visibleTo[s] = sim.time - u.lastSpotted[s] < SIGHTING_HOLD_S;
      if (u.visibleTo[s]) u.ghost[s] = { x: u.x, z: u.z, time: sim.time };
    }
  }
}
