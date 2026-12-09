// Where bushes stand. Visual only (the sim never sees them). Deterministic from the map seed:
// dense along forest edges, hedgerows on some field boundaries and roadsides, clumps on river
// banks and in the river valley, scattered in meadows, a few in village gardens. Never on
// water, roads, bridges, buildings or steep ground.

import { hash2 } from '../../core/rng';
import { CELL_M, GRID_N, MAP_HALF_M, WATER_LEVEL_M } from '../config';
import { fieldInfo, hedgeOn, hedgeSnap } from '../render/groundField';
import { COVER, type GameMap } from './gameMap';
import { TreeBlocker } from './treePlacement';

const COVER_N = GRID_N - 1;
/** Bushes keep this far off a road centreline (m): road half width + a margin. */
export const BUSH_ROAD_CLEAR_M = 6.5;
export const BUSH_MAX_SLOPE = 0.35;
/** a cell whose centre is this close to a field border may carry hedge bushes (m) */
const HEDGE_CELL_REACH_M = 6;

export type BushKind = 'edge' | 'hedge' | 'road' | 'bank' | 'meadow' | 'garden';

export interface BushSite {
  x: number;
  z: number;
  y: number;
  kind: BushKind;
  /** 0..3 */
  variant: number;
  /** size multiplier */
  size: number;
  rot: number;
  /** 0..1, colour variation */
  tint: number;
}

/** What is around one 8 m cell; the inputs of the placement rule. */
export interface CellContext {
  cover: number;
  /** a 4-neighbour is forest */
  forestNear: boolean;
  /** a 4-neighbour is a road */
  roadNear: boolean;
  /** a 4-neighbour is water */
  waterNear: boolean;
  /** a field boundary runs through the cell and this stretch of it carries a hedge */
  hedge: boolean;
  /** inside the river valley (meadows) */
  valley: boolean;
  /** a building stands in the cell */
  built: boolean;
}

const MEADOW_VALLEY_RATE = 0.01;
/** hedge bushes per 8 m cell along a hedged border (one every ~13 m, snapped into clumps by the border line) */
export const HEDGE_RATE = 0.6;

/** Expected number of bushes in one 8 m cell for its surroundings (before the quality scale). */
export function bushCellRate(c: CellContext): { kind: BushKind; rate: number } | null {
  if (c.built) return null;
  switch (c.cover) {
    case COVER.OPEN: {
      if (c.hedge) return { kind: 'hedge', rate: HEDGE_RATE };
      if (c.forestNear) return { kind: 'edge', rate: 0.17 };
      if (c.waterNear) return { kind: 'bank', rate: 0.3 };
      if (c.roadNear) return { kind: 'road', rate: 0.12 };
      return { kind: 'meadow', rate: c.valley ? MEADOW_VALLEY_RATE : MEADOW_VALLEY_RATE * 0.25 };
    }
    case COVER.TOWN:
      return { kind: 'garden', rate: 0.12 };
    default:
      return null;
  }
}

/** Forest cells that touch open ground get a lower rate of rim bushes (kept apart from the OPEN rule). */
const FOREST_RIM_RATE = 0.035;

/**
 * Every bush of the map. `density` scales the counts (1 = high preset); a lower value gives a
 * subset of the same sites.
 */
export function bushSites(map: GameMap, density = 1): BushSite[] {
  const seed = map.seed;
  const cover = map.cover;
  const blocker = new TreeBlocker(map, 2.5, BUSH_ROAD_CLEAR_M);
  const out: BushSite[] = [];
  const at = (i: number, j: number): number => (i < 0 || j < 0 || i >= COVER_N || j >= COVER_N ? COVER.OPEN : cover[j * COVER_N + i]!);
  for (let j = 0; j < COVER_N; j++) {
    for (let i = 0; i < COVER_N; i++) {
      const cv = cover[j * COVER_N + i]!;
      if (cv !== COVER.OPEN && cv !== COVER.TOWN && cv !== COVER.FOREST) continue;
      const n = [at(i - 1, j), at(i + 1, j), at(i, j - 1), at(i, j + 1)];
      const forestNear = n.includes(COVER.FOREST);
      const x0 = -MAP_HALF_M + i * CELL_M;
      const z0 = -MAP_HALF_M + j * CELL_M;
      let rate: { kind: BushKind; rate: number } | null;
      if (cv === COVER.FOREST) {
        // rim of a wood: a forest cell that touches open ground
        if (!n.includes(COVER.OPEN)) continue;
        rate = { kind: 'edge', rate: FOREST_RIM_RATE };
      } else {
        const ctx: CellContext = {
          cover: cv,
          forestNear,
          roadNear: n.includes(COVER.ROAD),
          waterNear: n.includes(COVER.WATER) || n.includes(COVER.SHALLOW),
          hedge: false,
          valley: false,
          built: map.buildingH[j * COVER_N + i]! > 0,
        };
        if (cv === COVER.OPEN) {
          // field border: strip and piece borders carry a hedge on some stretches (runs of 40..150 m);
          // its bushes are snapped onto the border line below
          const cx = x0 + CELL_M / 2;
          const cz = z0 + CELL_M / 2;
          if (!forestNear && !ctx.waterNear) {
            const fi = fieldInfo(cx, cz, seed);
            if (fi.borderKind !== 2 && fi.dist < HEDGE_CELL_REACH_M && hedgeOn(fi, seed)) ctx.hedge = map.river.distance(cx, cz) >= 320;
          }
          // only meadow cells that roll at least one bush need the (slower) valley test
          if (!ctx.hedge && !forestNear && !ctx.waterNear && !ctx.roadNear && hash2(i, j, seed + 63) < MEADOW_VALLEY_RATE * density) {
            ctx.valley = map.river.distance(cx, cz) < 320;
          }
        }
        rate = bushCellRate(ctx);
      }
      if (!rate || rate.rate <= 0) continue;
      // the meadow rate above is the valley rate; outside the valley only a quarter of those rolls stay
      const want = rate.rate * density;
      const count = Math.floor(want) + (hash2(i, j, seed + 63) < want - Math.floor(want) ? 1 : 0);
      for (let k = 0; k < count; k++) {
        const hx = hash2(i * 5 + k, j, seed + 64);
        const hz = hash2(i, j * 5 + k, seed + 65);
        let x = x0 + hx * CELL_M;
        let z = z0 + hz * CELL_M;
        if (rate.kind === 'hedge') {
          // exactly on the border line (the middle of the headland), a hand's breadth of wobble
          const on = hedgeSnap(x, z, seed, HEDGE_CELL_REACH_M, (hash2(i + k * 11, j, seed + 70) - 0.5) * 0.8);
          if (!on) continue;
          x = on.x;
          z = on.z;
        }
        const y = map.heightAt(x, z);
        if (y < WATER_LEVEL_M + 0.4) continue;
        const cvHere = map.coverAt(x, z);
        if (cvHere === COVER.WATER || cvHere === COVER.SHALLOW || cvHere === COVER.ROAD || cvHere === COVER.BRIDGE) continue;
        if (rate.kind === 'hedge' && cvHere !== COVER.OPEN) continue;
        if (blocker.blocked(x, z)) continue;
        if (map.slopeAt(x, z) > BUSH_MAX_SLOPE) continue;
        out.push({
          x,
          z,
          y,
          kind: rate.kind,
          variant: Math.floor(hash2(i + k * 7, j, seed + 66) * 4) % 4,
          size: 0.8 + hash2(i, j + k * 7, seed + 67) * 0.5,
          rot: hash2(i * 3 + k, j * 3, seed + 68) * Math.PI * 2,
          tint: hash2(i, j * 3 + k, seed + 69),
        });
      }
    }
  }
  return out;
}
