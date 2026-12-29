// The battlefield as Godot needs it: heights, land cover and trees as raw numbers, the rest as JSON.
// The ground picture and the road distances (render/groundColor.ts, groundRoads.ts) are plain numbers too.
// Trees stand exactly where the browser version draws them, because they hide units.

import { hash2 } from '../../core/rng';
import { CELL_M, GRID_N, MAP_SIZE_M, WATER_LEVEL_M } from '../config';
import { bushSites } from '../map/bushPlacement';
import { CAR_MODELS, placeParkedCars } from '../map/carPlacement';
import { placeFarmProps } from '../map/farmPlacement';
import type { GameMap } from '../map/gameMap';
import { type BuildingCatalogEntry, type HousePlacement, isAllowedBuilding, placeHouses, SETS } from '../map/housePlacement';
import { placeRoadside, ROADSIDE_MODELS } from '../map/roadsidePlacement';
import { TreeBlocker, treeSitesInCell } from '../map/treePlacement';
import { GROUND_TEX, paintGround } from '../render/groundColor';
import { makeAuxData } from '../render/groundRoads';
import brown from '../../../public/models/rts/buildings/brown.json';
import down from '../../../public/models/rts/buildings/down.json';
import plSet from '../../../public/models/rts/buildings/pl_set.json';
import wood from '../../../public/models/rts/buildings/wood.json';
import rural from '../../../public/models/rts/buildings/rural.json';

/** Numbers per tree: x, y, z, turn, width, height, colour (3). */
export const TREE = 9;
/** Tree lists by kind, as in the forest view: two conifers and a broadleaf. */
export const TREE_KINDS = ['spruce1', 'spruce2', 'broadleaf'] as const;

/** The downloaded house models that may stand on a map, as the browser version loads them. */
export const HOUSE_CATALOG: BuildingCatalogEntry[] = SETS.flatMap((set) =>
  (({ pl_set: plSet, rural, brown, down, wood })[set] as BuildingCatalogEntry[]).map((v) => ({ ...v, set })),
).filter(isAllowedBuilding);

/** Small things standing about, as files under public/models/rts; numbers per thing: model, x, y, z, turn. */
export const PROP_MODELS = [
  'farm/tractor_red', 'farm/tractor_blue', 'farm/fence_picket', 'farm/fence_rail', 'farm/fence_concrete', 'farm/bale',
  ...CAR_MODELS.map((m) => `cars/${m}`),
];
export const PROP = 5;
/** share of the kerb-side spots that get a car */
const CARS = 0.32;
/** Numbers per bush: x, y, z, turn, size, tint 0..1. */
export const BUSH = 6;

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
  /** building, x, y, z, turn, stretch (3) and the name of its model */
  houses: [number, number, number, number, number, number, number, number, string][];
  propModels: string[];
  /** models of the `roadside` list; `wires` holds two places in that list and 1 for high voltage */
  roadsideModels: string[];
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

/** Metres from a road's centre line that `roadLane` still tells apart. */
const LANE_M = 8;
/** the side is written this far out, so that the edge of the road never mixes with empty texels */
const LANE_REACH_M = 15;

/**
 * Two bytes a texel. First how far to the left or right of the nearest road's centre line it lies, 128
 * on the line and LANE_M away at the ends of a byte: unlike a plain distance it stays true between two
 * texels, so that ruts and edges come out as clean lines. Then how clear that road is of others, 0 where
 * several run into one another and their ruts would tangle.
 */
export function roadLane(map: GameMap, n: number): Uint8Array {
  const texel = MAP_SIZE_M / n;
  const best = new Float32Array(n * n).fill(LANE_REACH_M);
  const next = new Float32Array(n * n).fill(LANE_REACH_M);
  const owner = new Int16Array(n * n).fill(-1);
  const out = new Uint8Array(n * n * 2).fill(255);
  const cell = (v: number) => Math.max(0, Math.min(n - 1, Math.floor((v + MAP_SIZE_M / 2) / texel)));
  map.roads.forEach((road, ri) => {
    for (let q = 1; q < road.length; q++) {
      const [ax, az] = road[q - 1]!;
      const [bx, bz] = road[q]!;
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz || 1;
      for (let j = cell(Math.min(az, bz) - LANE_REACH_M); j <= cell(Math.max(az, bz) + LANE_REACH_M); j++) {
        const z = (j + 0.5) * texel - MAP_SIZE_M / 2 - az;
        for (let i = cell(Math.min(ax, bx) - LANE_REACH_M); i <= cell(Math.max(ax, bx) + LANE_REACH_M); i++) {
          const x = (i + 0.5) * texel - MAP_SIZE_M / 2 - ax;
          const t = Math.max(0, Math.min(1, (x * dx + z * dz) / l2));
          const d = Math.hypot(x - dx * t, z - dz * t);
          const k = j * n + i;
          // roads that share one track count as one, whichever way they are drawn
          if (d < best[k]! - 0.05) {
            if (owner[k] !== ri) next[k] = best[k]!;
            best[k] = d;
            owner[k] = ri;
            const side = Math.min(1, d / LANE_M) * 127;
            out[k * 2] = Math.round(128 + (x * dz - z * dx > 0 ? side : -side));
          } else if (owner[k] !== ri && d < next[k]!) next[k] = d;
        }
      }
    }
  });
  for (let k = 0; k < n * n; k++) {
    const gap = next[k]! - best[k]!;
    if (owner[k]! >= 0 && gap > 0.6) out[k * 2 + 1] = Math.round(255 * Math.min(1, gap / 10));
  }
  return out;
}

function props(map: GameMap): Float32Array {
  const farm = placeFarmProps(map, 1);
  const first = PROP_MODELS.length - CAR_MODELS.length;
  const cars = placeParkedCars(map, CARS).map((c) => ({ ...c, model: first + c.model }));
  return Float32Array.from([...farm, ...cars].flatMap((p) => [p.model, p.x, map.heightAt(p.x, p.z), p.z, p.yaw]));
}

export function encodeMap(map: GameMap, houses: HousePlacement[] = placeHouses(map, HOUSE_CATALOG)): Uint8Array {
  const ground = new Uint8Array(GROUND_TEX * GROUND_TEX * 4);
  const field = new Uint8Array(GROUND_TEX * GROUND_TEX);
  paintGround(map, ground, field);
  const roadside = placeRoadside(map);
  const data: [string, MapPart['type'], Float32Array | Uint8Array][] = [
    ['heights', 'f32', map.heights],
    ['cover', 'u8', map.cover],
    ['ground', 'u8', ground],
    ['aux', 'u8', makeAuxData(map, field, GROUND_TEX)],
    ['lane', 'u8', roadLane(map, GROUND_TEX)],
    ['props', 'f32', props(map)],
    ['roadside', 'f32', Float32Array.from(roadside.things.flatMap((p) => [p.model, p.x, map.heightAt(p.x, p.z), p.z, p.yaw]))],
    ['wires', 'f32', Float32Array.from(roadside.spans.flatMap((s) => [s.a, s.b, s.high ? 1 : 0]))],
    ['bushes', 'f32', Float32Array.from(bushSites(map).flatMap((b) => [b.x, b.y, b.z, b.rot, b.size, b.tint]))],
    ...treeLists(map).map((l, i): [string, 'f32', Float32Array] => [`trees_${TREE_KINDS[i]}`, 'f32', l]),
  ];
  const parts: Record<string, MapPart> = {};
  let at = 0;
  for (const [name, type, a] of data) {
    parts[name] = { type, at, bytes: a.byteLength };
    at += a.byteLength;
  }
  const r = (v: number) => Math.round(v * 100) / 100;
  const k = (v: number) => Math.round(v * 1000) / 1000;
  const header: MapHeader = {
    seed: map.seed, size: MAP_SIZE_M, cell: CELL_M, gridN: GRID_N, coverN: Math.round(MAP_SIZE_M / CELL_M), water: WATER_LEVEL_M, groundN: GROUND_TEX, parts,
    roads: map.roads.map((road) => road.map(([x, z]): [number, number] => [r(x), r(z)])),
    streetStart: map.streetStart,
    bridges: map.bridges.map((b) => ({ ax: b.ax, az: b.az, bx: b.bx, bz: b.bz, deckY: b.deckY })),
    buildings: map.buildings.map((b) => [r(b.x), r(map.heightAt(b.x, b.z)), r(b.z), r(b.w), r(b.d), r(b.h), Math.round(b.rot * 1e4) / 1e4, b.kind, b.tower ?? 0]),
    houses: houses.map((h) => [h.bi, r(h.x), r(h.y), r(h.z), Math.round(h.yaw * 1e4) / 1e4, k(h.sx), k(h.sy), k(h.sz), h.variant?.name ?? 'church_pl']),
    propModels: PROP_MODELS,
    roadsideModels: [...ROADSIDE_MODELS],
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
