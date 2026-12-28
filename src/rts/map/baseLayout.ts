// What the buildings of a base are put together from, which pieces stand at each stage, and the land
// open for building. Pure sums, shared by the browser's view and the Godot version.

import { BASE, type Side } from '../config';
import { type BaseKind, type BuildKind, baseOf, buildProgress, canPlace, hqOf } from '../sim/base';
import type { DepotState } from '../sim/depots';
import type { Sim } from '../sim/sim';

/** the downloaded models, under public/models/rts */
export const FILES = {
  tent: 'base/tent.glb', barrack: 'base/barrack.glb', tarp: 'base/tarp.glb', tower: 'base/tower.glb', pillbox: 'base/pillbox.glb',
  nest: 'base/nest.glb', hesco: 'base/hesco.glb', crates: 'depot_ammo.glb', bags: 'field/sandbag.glb',
} as const;
export type PartModel = keyof typeof FILES;

/** One model of a building: place (m, +z towards the enemy), turn, size, the stages it stands in. */
export interface Part {
  model: PartModel;
  x: number;
  z: number;
  yaw: number;
  scale: number;
  from: number;
  to: number;
}

const part = (model: PartModel, x: number, z: number, yaw = 0, scale = 1, from = 1, to = 3): Part => ({ model, x, z, yaw, scale, from, to });

/** Earth-filled boxes along a line; every box touches the next. */
function wall(ax: number, az: number, bx: number, bz: number, from: number): Part[] {
  const len = Math.hypot(bx - ax, bz - az);
  const n = Math.max(1, Math.round(len / 1.5));
  const yaw = Math.atan2(bx - ax, bz - az);
  return Array.from({ length: n }, (_, i) => part('hesco', ax + ((bx - ax) * (i + 0.5)) / n, az + ((bz - az) * (i + 0.5)) / n, yaw, 1, from));
}

export const LAYOUT: Record<BaseKind | 'nest', Part[]> = {
  hq: [
    part('pillbox', 3.5, -2.5, 0, 1.25, 3),
    part('tent', 3, -2.5, Math.PI / 2, 0.8, 1, 2),
    part('crates', -8.5, -5, 0.3, 0.55),
    part('bags', -7, 9.5, -0.35),
    part('bags', 0.5, 10.5, 0.05),
    part('bags', 8.5, 8.5, 0.5),
    part('tower', -10.2, 4.5, Math.PI, 1, 2),
    part('tarp', -3.5, 5.2, 0.2, 1, 2),
    ...wall(-12.5, -11, 12.5, -11, 2),
    ...wall(12.5, -11, 12.5, 3.5, 2),
    ...wall(-12.5, -11, -12.5, -1, 2),
    part('tower', 9.8, 5.2, Math.PI, 1, 3),
    ...wall(12.5, 3.5, 12.5, 12, 3),
    ...wall(-12.5, -1, -12.5, 12, 3),
    ...wall(-12.5, 12.4, -3, 12.4, 3),
    ...wall(3, 12.4, 12.5, 12.4, 3),
  ],
  supply: [part('crates', 0, -1, 0, 0.95), part('tarp', 0.5, -5.2, Math.PI / 2, 0.9), part('bags', -4, 6, -0.3), part('bags', 4, 6, 0.3)],
  barracks: [part('barrack', -4.3, 0, 0, 0.95), part('barrack', 4.3, 0, 0, 0.95), part('bags', 0, 9, 0), part('crates', 0, -9, 0, 0.35)],
  outpost: [part('nest', 0.8, 0.5, 0), part('tower', -4.6, -2, Math.PI, 0.9), part('bags', -4.5, 5.6, -0.6), part('bags', 1, 6.6, 0), part('bags', 6, 4.2, 0.8)],
  nest: [part('bags', -5.5, 6, -0.7), part('bags', 0, 8.5, 0), part('bags', 5.5, 6, 0.7), part('bags', 0, -8.5, Math.PI)],
};

/** Soft things that burn down to a heap; bags and earth only turn black. */
export const BURNS: ReadonlySet<PartModel> = new Set(['tent', 'barrack', 'tarp', 'tower', 'crates']);

export type State = 'real' | 'ghost' | 'burnt' | 'hidden';

/** What each part of a building looks like now. */
export function partStates(parts: readonly Part[], d: { destroyed: boolean; level?: number; upgradeAt?: number }, progress: number): State[] {
  const level = d.level ?? 1;
  const raising = !d.destroyed && (d.upgradeAt ?? 0) > 0;
  const fresh = parts.map((p) => (raising ? p.from === level + 1 : p.from <= level && p.to >= level));
  const total = fresh.filter(Boolean).length;
  let k = 0;
  const begun = Math.floor(progress * total + 1e-6) > 0;
  return parts.map((p, i) => {
    const stands = p.from <= level && p.to >= level;
    if (d.destroyed) return stands ? 'burnt' : 'hidden';
    // what the next stage replaces goes as soon as its first piece is up
    if (!fresh[i]) return stands && !(raising && begun && p.to === level) ? 'real' : 'hidden';
    k++;
    return k <= Math.floor(progress * total + 1e-6) ? 'real' : 'ghost';
  });
}

/** How far the building, or its next stage, is built (0..1). */
export function progressOf(sim: Sim, d: DepotState): number {
  if (d.upgradeAt) return Math.max(0, 1 - (d.upgradeAt - sim.time) / Math.max(1, d.upgradeAt - (d.startedAt ?? 0)));
  return buildProgress(sim, d);
}

export const CELL = 9;

/** Grid cells (`i,j` of CELL metres) whose middle can take `kind`. */
export function landCells(sim: Sim, side: Side, kind: BuildKind): Set<string> {
  const out = new Set<string>();
  const discs: { x: number; z: number; r: number }[] = [];
  if (kind === 'outpost') for (const o of sim.objectives) discs.push({ x: o.site.x, z: o.site.z, r: o.owner === side ? BASE.outpostLand : 0 });
  else {
    const hq = hqOf(sim, side);
    if (hq && !hq.destroyed) discs.push({ x: hq.x, z: hq.z, r: BASE.stages[hq.level ?? 1]!.land });
    for (const d of baseOf(sim, side, 'outpost')) discs.push({ x: d.x, z: d.z, r: BASE.outpostBuildLand });
  }
  for (const d of discs) {
    for (let i = Math.floor((d.x - d.r) / CELL); i * CELL < d.x + d.r; i++) {
      for (let j = Math.floor((d.z - d.r) / CELL); j * CELL < d.z + d.r; j++) {
        const x = (i + 0.5) * CELL;
        const z = (j + 0.5) * CELL;
        const k = `${i},${j}`;
        if (Math.hypot(x - d.x, z - d.z) < d.r && !out.has(k) && canPlace(sim, side, kind, x, z)) out.add(k);
      }
    }
  }
  return out;
}
