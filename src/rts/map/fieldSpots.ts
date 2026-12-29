// Where the things that engineers and builders leave on the ground lie: mines, breastworks, bags.
// Pure sums, shared by the browser's views and the Godot version.

import { hash2 } from '../../core/rng';
import { FIELD, type Side } from '../config';
import type { MineField, Work } from '../sim/engineers';
import type { Sim } from '../sim/sim';

export interface Spot {
  x: number;
  z: number;
  yaw: number;
}

/** Breastworks of one position and the radius (m) they stand at. */
export const NESTS = 5;
const NEST_R = 9;
/** Our units this close with a clear line of sight see an enemy position (m). */
const SEEN_M = 900;

/** Where the mines of a field lie: three staggered rows, always the same for the same field. */
export function mineSpots(f: MineField): Spot[] {
  const out: Spot[] = [];
  const s = Math.sin(f.heading);
  const c = Math.cos(f.heading);
  const cols = Math.ceil(FIELD.mines / 3);
  for (let i = 0; i < FIELD.mines; i++) {
    const row = i % 3;
    const col = Math.floor(i / 3);
    const across = ((col + 0.5 + (row - 1) * 0.3 + (hash2(f.id, i, 5) - 0.5) * 0.25) / cols - 0.5) * FIELD.mineFront * 0.94;
    const along = ((row - 1) * 0.36 + (hash2(f.id, i, 6) - 0.5) * 0.14) * FIELD.mineDepth;
    out.push({ x: f.x + c * across + s * along, z: f.z - s * across + c * along, yaw: hash2(f.id, i, 7) * 6.28 });
  }
  // lifted and blown mines leave gaps anywhere in the field, not at one end
  return out
    .map((p, i) => ({ p, k: hash2(f.id, i, 8) }))
    .sort((a, b) => a.k - b.k)
    .slice(0, f.mines)
    .map((e) => e.p);
}

/** Breastworks of a position: an arc towards the threat and one covering the rear. */
export function nestSpots(w: Work): Spot[] {
  const out: Spot[] = [];
  for (let i = 0; i < NESTS; i++) {
    const a = w.heading + (i === NESTS - 1 ? Math.PI : (i - (NESTS - 2) / 2) * 0.85) + (hash2(w.id, i, 3) - 0.5) * 0.2;
    const r = NEST_R * (0.92 + hash2(w.id, i, 4) * 0.16);
    out.push({ x: w.x + Math.sin(a) * r, z: w.z + Math.cos(a) * r, yaw: a });
  }
  return out;
}

/** The bags of a breastwork about 4.5 m long, its outside towards +z: place (x, y, z), turn, brightness. */
export function bagWall(rows: number): [number, number, number, number, number][] {
  const out: [number, number, number, number, number][] = [];
  const R = 2.6;
  const step = 0.68 / R;
  for (let row = 0; row < rows; row++) {
    const count = 7 - (row === rows - 1 ? 2 : row % 2);
    for (let k = 0; k < count; k++) {
      const a = (k - (count - 1) / 2) * step + (hash2(row, k, 11) - 0.5) * 0.03;
      const r = R - row * 0.05;
      out.push([Math.sin(a) * r, row * 0.2 - 0.05, Math.cos(a) * r - R, a + (hash2(row, k, 12) - 0.5) * 0.16, (0.72 + 0.1 * row) * (0.9 + hash2(row, k, 13) * 0.2)]);
    }
  }
  return out;
}

/** An enemy position shows once one of ours has had it in plain view; from then on it stays `known`. */
export function seesWork(sim: Sim, side: Side, w: Work, known: Set<number>): boolean {
  if (known.has(w.id)) return true;
  const { map } = sim;
  for (const u of sim.unitList) {
    if (u.side !== side || !u.alive || !u.onMap || Math.hypot(u.x - w.x, u.z - w.z) > SEEN_M) continue;
    const eye = u.isAir ? u.y : map.heightAt(u.x, u.z) + 2.5;
    if (!map.lineOfSight(u.x, eye, u.z, w.x, map.heightAt(w.x, w.z) + 1.2, w.z)) continue;
    known.add(w.id);
    return true;
  }
  return false;
}
