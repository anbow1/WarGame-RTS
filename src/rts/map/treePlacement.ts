// Where trees may stand. Every tree the game draws (woods, lone field trees, village and garden
// trees, and through them the far impostors) comes from treeSitesInCell, which drops candidates
// inside a building's rotated footprint plus a margin or on a road/street (centreline plus half
// the road width). The test uses a coarse grid of building and road-segment indices.

import { hash2 } from '../../core/rng';
import { CELL_M, MAP_HALF_M, WATER_LEVEL_M } from '../config';
import { COVER, type GameMap } from './gameMap';
import { type Building, segDist } from './mapgen';

/** Clear distance from a building's footprint edge (m). */
export const TREE_BUILDING_MARGIN_M = 3;
/** Half width of a road or street as stamped on the cover grid (m); trees keep this off a centreline. */
export const ROAD_HALF_WIDTH_M = 5;

const GRID_M = 32;

export interface TreeSite {
  x: number;
  z: number;
  y: number;
  /** cell and index within the cell, and the cell's hash values (variety, rotation, size, tint) */
  i: number;
  j: number;
  k: number;
  hx: number;
  hz: number;
  coniferous: boolean;
}

/** Fast "is this point too close to a building or a road" test over a coarse grid. */
export class TreeBlocker {
  private readonly n: number;
  private readonly buildings: Building[][];
  private readonly roads: number[][];
  private readonly segs: number[] = [];

  constructor(map: GameMap, private readonly buildingMargin = TREE_BUILDING_MARGIN_M, private readonly roadHalf = ROAD_HALF_WIDTH_M) {
    this.n = Math.ceil((MAP_HALF_M * 2) / GRID_M);
    this.buildings = Array.from({ length: this.n * this.n }, () => []);
    this.roads = Array.from({ length: this.n * this.n }, () => []);
    for (const b of map.buildings) {
      const r = Math.hypot(b.w, b.d) * 0.5 + buildingMargin;
      this.forCells(b.x - r, b.z - r, b.x + r, b.z + r, (c) => this.buildings[c]!.push(b));
    }
    for (const road of map.roads) {
      for (let k = 1; k < road.length; k++) {
        const [ax, az] = road[k - 1]!;
        const [bx, bz] = road[k]!;
        const s = this.segs.length / 4;
        this.segs.push(ax, az, bx, bz);
        this.forCells(Math.min(ax, bx) - roadHalf, Math.min(az, bz) - roadHalf, Math.max(ax, bx) + roadHalf, Math.max(az, bz) + roadHalf, (c) => this.roads[c]!.push(s));
      }
    }
  }

  private cellOf(v: number): number {
    return Math.min(this.n - 1, Math.max(0, Math.floor((v + MAP_HALF_M) / GRID_M)));
  }

  private forCells(x0: number, z0: number, x1: number, z1: number, f: (c: number) => void): void {
    const i0 = this.cellOf(x0);
    const i1 = this.cellOf(x1);
    const j0 = this.cellOf(z0);
    const j1 = this.cellOf(z1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) f(j * this.n + i);
  }

  /** Inside the rotated footprint of `b` plus the margin (same rotation convention as the cover stamp). */
  private inBuilding(b: Building, x: number, z: number): boolean {
    const dx = x - b.x;
    const dz = z - b.z;
    const c = Math.cos(b.rot);
    const s = Math.sin(b.rot);
    const lx = Math.abs(dx * c - dz * s);
    const lz = Math.abs(dx * s + dz * c);
    return lx <= b.w * 0.5 + this.buildingMargin && lz <= b.d * 0.5 + this.buildingMargin;
  }

  blocked(x: number, z: number): boolean {
    const cell = this.cellOf(z) * this.n + this.cellOf(x);
    for (const b of this.buildings[cell]!) if (this.inBuilding(b, x, z)) return true;
    const segs = this.segs;
    for (const s of this.roads[cell]!) {
      if (segDist(x, z, segs[s * 4]!, segs[s * 4 + 1]!, segs[s * 4 + 2]!, segs[s * 4 + 3]!) < this.roadHalf) return true;
    }
    return false;
  }
}

/** The trees of one cover cell (i, j): woods, village trees and rare lone trees, minus blocked spots. */
export function treeSitesInCell(map: GameMap, i: number, j: number, blocker: TreeBlocker): TreeSite[] {
  const coverN = Math.round((MAP_HALF_M * 2) / CELL_M);
  const seed = map.seed;
  const cover = map.cover[j * coverN + i]!;
  const h = hash2(i, j, seed + 17);
  const count = cover === COVER.FOREST ? (h < 0.22 ? 0 : 1) : cover === COVER.TOWN ? (h < 0.12 ? 1 : 0) : cover === COVER.OPEN ? (h < 0.006 ? 1 : 0) : 0;
  const out: TreeSite[] = [];
  for (let k = 0; k < count; k++) {
    const hx = hash2(i * 3 + k, j, seed + 5);
    const hz = hash2(i, j * 3 + k, seed + 6);
    const x = -MAP_HALF_M + (i + hx) * CELL_M;
    const z = -MAP_HALF_M + (j + hz) * CELL_M;
    const y = map.heightAt(x, z);
    if (y < WATER_LEVEL_M + 0.5) continue;
    if (blocker.blocked(x, z)) continue;
    const coniferous = cover === COVER.FOREST && map.forestDensity(x, z) + (hx - 0.5) * 0.3 > 0.62;
    out.push({ x, z, y, i, j, k, hx, hz, coniferous });
  }
  return out;
}

/**
 * A young tree between the big ones, in about `share` of the forest cells: denser woods for the eye
 * on the ultra preset. Cover, sight and the other presets know nothing of it.
 */
export function youngTreeInCell(map: GameMap, i: number, j: number, blocker: TreeBlocker, share: number): TreeSite | null {
  const coverN = Math.round((MAP_HALF_M * 2) / CELL_M);
  if (map.cover[j * coverN + i] !== COVER.FOREST || hash2(i, j, map.seed + 23) >= share) return null;
  const hx = hash2(i, j, map.seed + 24);
  const hz = hash2(i, j, map.seed + 25);
  const x = -MAP_HALF_M + (i + hx) * CELL_M;
  const z = -MAP_HALF_M + (j + hz) * CELL_M;
  const y = map.heightAt(x, z);
  if (y < WATER_LEVEL_M + 0.5 || blocker.blocked(x, z)) return null;
  return { x, z, y, i, j, k: 1, hx, hz, coniferous: map.forestDensity(x, z) + (hx - 0.5) * 0.3 > 0.62 };
}

/** Every tree of the map (tests; the renderer walks the cells chunk by chunk). */
export function allTreeSites(map: GameMap): TreeSite[] {
  const blocker = new TreeBlocker(map);
  const coverN = Math.round((MAP_HALF_M * 2) / CELL_M);
  const out: TreeSite[] = [];
  for (let j = 0; j < coverN; j++) for (let i = 0; i < coverN; i++) out.push(...treeSitesInCell(map, i, j, blocker));
  return out;
}
