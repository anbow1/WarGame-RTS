// The battlefield as Godot needs it: heights, land cover and trees as raw numbers, the rest as JSON.
// The ground picture and the road distances (render/groundColor.ts, groundRoads.ts) are plain numbers too.
// Trees stand exactly where the browser version draws them, because they hide units.

import { hash2 } from '../../core/rng';
import { CELL_M, GRID_N, MAP_SIZE_M, WATER_LEVEL_M } from '../config';
import type { GameMap } from '../map/gameMap';
import { TreeBlocker, treeSitesInCell } from '../map/treePlacement';
import { GROUND_TEX, paintGround } from '../render/groundColor';
import { makeAuxData } from '../render/groundRoads';

/** Numbers per tree: x, y, z, turn, width, height, colour (3). */
export const TREE = 9;
/** Tree lists by kind, as in the forest view: two conifers and a broadleaf. */
export const TREE_KINDS = ['spruce1', 'spruce2', 'broadleaf'] as const;

export interface MapPart {
  /** 'f32' or 'u8' */
  type: 'f32' | 'u8';
  /** bytes from the start of the data */
  at: number;
  bytes: number;
}

export interface MapHeader {
  seed: number;
  size: number;
  cell: number;
  gridN: number;
  coverN: number;
  water: number;
  /** side of the two ground pictures, RGBA */
  groundN: number;
  parts: Record<string, MapPart>;
  roads: [number, number][][];
  /** roads from this index on are town streets */
  streetStart: number;
  bridges: { ax: number; az: number; bx: number; bz: number; deckY: number }[];
  /** x, ground y, z, width, depth, height, turn, kind (map/mapgen.ts), church tower height */
  buildings: number[][];
  settlements: { name: string; x: number; z: number; r: number; objective: boolean }[];
}

export function treeLists(map: GameMap): Float32Array[] {
  const blocker = new TreeBlocker(map);
  const n = Math.round(MAP_SIZE_M / CELL_M);
  const lists: number[][] = TREE_KINDS.map(() => []);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      for (const { x, y, z, k, hx, hz, coniferous } of treeSitesInCell(map, i, j, blocker)) {
        const size = 0.9 + hash2(i + k, j - k, map.seed + 7) * 0.5;
        const tint = hash2(i - k, j + k, map.seed + 8);
        const colour = coniferous ? [1.2 + tint * 0.4, 1.25 + tint * 0.3, 1.1 + tint * 0.15] : [1.1 + tint * 0.45, 1.15 + tint * 0.3, 0.95 + tint * 0.15];
        lists[coniferous ? (hz < 0.5 ? 0 : 1) : 2]!.push(x, y - 0.3, z, hx * 6.28, size, size * (0.92 + hz * 0.25), ...colour);
      }
    }
  }
  return lists.map((l) => Float32Array.from(l));
}

export function encodeMap(map: GameMap): Uint8Array {
  const ground = new Uint8Array(GROUND_TEX * GROUND_TEX * 4);
  const field = new Uint8Array(GROUND_TEX * GROUND_TEX);
  paintGround(map, ground, field);
  const data: [string, MapPart['type'], Float32Array | Uint8Array][] = [
    ['heights', 'f32', map.heights],
    ['cover', 'u8', map.cover],
    ['ground', 'u8', ground],
    ['aux', 'u8', makeAuxData(map, field, GROUND_TEX)],
    ...treeLists(map).map((l, i): [string, 'f32', Float32Array] => [`trees_${TREE_KINDS[i]}`, 'f32', l]),
  ];
  const parts: Record<string, MapPart> = {};
  let at = 0;
  for (const [name, type, a] of data) {
    parts[name] = { type, at, bytes: a.byteLength };
    at += a.byteLength;
  }
  const r = (v: number) => Math.round(v * 100) / 100;
  const header: MapHeader = {
    seed: map.seed, size: MAP_SIZE_M, cell: CELL_M, gridN: GRID_N, coverN: Math.round(MAP_SIZE_M / CELL_M), water: WATER_LEVEL_M, groundN: GROUND_TEX, parts,
    roads: map.roads.map((road) => road.map(([x, z]): [number, number] => [r(x), r(z)])),
    streetStart: map.streetStart,
    bridges: map.bridges.map((b) => ({ ax: b.ax, az: b.az, bx: b.bx, bz: b.bz, deckY: b.deckY })),
    buildings: map.buildings.map((b) => [r(b.x), r(map.heightAt(b.x, b.z)), r(b.z), r(b.w), r(b.d), r(b.h), Math.round(b.rot * 1e4) / 1e4, b.kind, b.tower ?? 0]),
    settlements: map.settlements.map((s) => ({ name: s.name, x: s.x, z: s.z, r: s.r, objective: s.objective })),
  };
  const head = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + head.length + at);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  let o = 4 + head.length;
  for (const [, , a] of data) {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), o);
    o += a.byteLength;
  }
  return out;
}
