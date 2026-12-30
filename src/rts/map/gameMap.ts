// The battlefield: heightfield, land cover raster, settlements, roads, bridges and the navigation
// costs derived from them. Single source of truth for movement, line of sight and rendering.

import { Simplex2 } from '../../core/noise';
import { Rng } from '../../core/rng';
import type { MapLayout } from '../campaign/types';
import { CELL_M, FOREST_HEIGHT_M, GRID_N, MAP_HALF_M, type Mobility, NAV_CELL_M, NAV_N, WATER_LEVEL_M } from '../config';
import {
  type Bridge, type Building, type EntryPoint, findBridges, placeBuildings, placeEntries, pruneEmptyStreets, placeFords,
  placeSettlements, placeTownStreets, planRoadEdges, type Polyline, River, routeRoads, type Settlement,
} from './mapgen';
import { NavGrid } from './nav';

export const COVER = { OPEN: 0, FOREST: 1, ROAD: 2, TOWN: 3, WATER: 4, SHALLOW: 5, BRIDGE: 6 } as const;
export type CoverCode = (typeof COVER)[keyof typeof COVER];

/** Path-finding classes: tracked vehicles that can or cannot swim, wheeled, on foot. */
export type NavClass = 'tracked' | 'amphib' | 'wheeled' | 'foot';

const COVER_N = GRID_N - 1;
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Length (m) of the road before a bridge that has to join it for the path finder. */
const BRIDGE_APPROACH_M = 20;
/** Half the width (m) of a bridge deck. */
export const DECK_HALF_M = 5;

/** Reference speeds (m/s) behind the navigation costs: road, cross-country. */
const NAV_SPEED: Record<NavClass, [number, number]> = {
  tracked: [17, 11],
  amphib: [17, 11],
  wheeled: [16, 6],
  foot: [1.9, 1.6],
};

/**
 * Speed multiplier for a mobility class on a cover type and slope (rise/run), applied to the
 * unit's cross-country speed (roads use the road speed instead). 0 = impassable.
 */
export function coverSpeedFactor(mobility: Mobility, amphibious: boolean, cover: number, slope: number): number {
  if (mobility === 'air') return 1;
  const maxSlope = mobility === 'wheeled' ? 0.45 : mobility === 'tracked' ? 0.62 : 1.1;
  if (slope > maxSlope) return 0;
  const slopeF = Math.max(0.3, 1 - (slope / maxSlope) * 0.7);
  let f: number;
  switch (cover) {
    case COVER.FOREST: f = mobility === 'foot' ? 0.8 : mobility === 'tracked' ? 0.38 : 0.22; break;
    case COVER.TOWN: f = mobility === 'foot' ? 0.9 : 0.65; break;
    case COVER.SHALLOW: f = mobility === 'foot' ? 0.4 : 0.35; break;
    // swimming IFVs make about 2 m/s of their ~11 m/s cross-country speed
    case COVER.WATER: f = amphibious && mobility === 'tracked' ? 0.2 : 0; break;
    default: f = 1;
  }
  return f * slopeF;
}

export class GameMap {
  readonly seed: number;
  readonly layout: MapLayout | null;
  readonly heights = new Float32Array(GRID_N * GRID_N);
  /** land cover per 8 m cell (COVER codes) */
  readonly cover = new Uint8Array(COVER_N * COVER_N);
  /** max building height (m) per 8 m cover cell */
  readonly buildingH = new Float32Array(COVER_N * COVER_N);
  readonly river: River;
  readonly settlements: Settlement[];
  readonly entries: EntryPoint[];
  readonly roads: Polyline[];
  /** index in `roads` where the town streets start (the polylines before it are country roads); render only */
  readonly streetStart: number;
  readonly bridges: Bridge[];
  readonly buildings: Building[];
  readonly nav: NavGrid;
  readonly navCost: Record<NavClass, Float32Array>;
  /** nav costs with the road discount removed (tactical movement under threat); built on first use */
  private readonly tacticalCost: Partial<Record<NavClass, Float32Array>> = {};
  private readonly noise: Simplex2;
  private readonly noise2: Simplex2;

  constructor(seed: number, layout?: MapLayout) {
    this.seed = seed;
    this.layout = layout ?? null;
    const rng = new Rng(seed);
    this.noise = new Simplex2(seed);
    this.noise2 = new Simplex2(seed * 13 + 7);
    this.river = new River(rng, this.noise2);
    if (layout) {
      this.settlements = layout.settlements.map((s) => {
        let x = Math.max(-3150, Math.min(3150, this.river.x(s.z) + s.dxRiver));
        if (s.name !== 'Mostki') {
          const dir = s.dxRiver < 0 ? -1 : 1;
          while (this.river.distance(x, s.z) < 320) {
            const next = Math.max(-3150, Math.min(3150, x + dir * 20));
            if (next === x) break;
            x = next;
          }
        }
        return { name: s.name, x, z: s.z, r: s.r, kind: s.kind, objective: false, h: 0 };
      });
      const edge = MAP_HALF_M - 40;
      this.entries = layout.entries.map((en) => ({
        side: en.side,
        x: en.side === 0 ? -edge : edge,
        z: en.z,
      }));
    } else {
      this.settlements = placeSettlements(rng, this.river);
      this.entries = placeEntries(rng);
    }
    this.nav = new NavGrid(NAV_N, NAV_CELL_M);

    // Roads are routed on the bare hills (before fords and villages are cut in), then fords are
    // placed away from the bridges and the final heightfield is built.
    this.buildHeights();
    const nodes = [...this.settlements, ...this.entries];
    const edges = planRoadEdges(nodes);
    const roadCost = this.roadRoutingCost();
    this.roads = routeRoads(this.nav, roadCost, nodes, edges, (road) => {
      // later roads prefer to merge into earlier ones instead of running alongside
      for (const [x, z] of road) {
        const c = this.nav.cellOf(x, z);
        roadCost[c] = Math.min(roadCost[c]!, 0.45);
      }
    });
    // layout-only extra roads are routed now (same cost surface) but added to the network last
    const extraRoads = this.routeLayoutRoads(layout, roadCost);
    this.bridges = findBridges(this.roads, this.river);
    placeFords(rng, this.river, this.bridges);
    this.buildHeights();
    const { streets, plans } = placeTownStreets(rng, this.settlements, this.roads, this.river, layout ? 5 : 11);
    this.streetStart = this.roads.length;
    this.roads.push(...streets);
    this.buildings = placeBuildings(rng, this.settlements, this.roads, this.river, plans);
    // drop or trim town streets that no house fronts
    const keptStreets = pruneEmptyStreets(streets, this.buildings, this.roads.slice(0, this.streetStart));
    this.roads.length = this.streetStart;
    this.roads.push(...keptStreets);
    if (extraRoads.length > 0) {
      // first in the list: the entry roads other missions look up (the last one starting at an entry) stay the same
      this.roads.unshift(...extraRoads);
      this.streetStart += extraRoads.length;
    }
    this.rasteriseCover();
    this.navCost = {
      tracked: this.buildNavCost('tracked'),
      amphib: this.buildNavCost('amphib'),
      wheeled: this.buildNavCost('wheeled'),
      foot: this.buildNavCost('foot'),
    };
  }

  /** Routes the layout's extra roads: an entry to the edge of a settlement (stopping short of its houses). */
  private routeLayoutRoads(layout: MapLayout | undefined, roadCost: Float32Array): Polyline[] {
    const out: Polyline[] = [];
    for (const er of layout?.extraRoads ?? []) {
      const from = this.entries[er.fromEntry];
      const site = this.settlements.find((s) => s.name === er.toSite);
      if (!from || !site) throw new Error(`layout: bad extra road ${er.fromEntry} -> ${er.toSite}`);
      const d = Math.hypot(from.x - site.x, from.z - site.z) || 1;
      const stop = site.r * 1.05;
      const to = { x: site.x + ((from.x - site.x) / d) * stop, z: site.z + ((from.z - site.z) / d) * stop };
      const roads = routeRoads(this.nav, roadCost, [from, to], [[0, 1]], (road) => {
        for (const [x, z] of road) {
          const c = this.nav.cellOf(x, z);
          roadCost[c] = Math.min(roadCost[c]!, 0.45);
        }
      });
      out.push(...roads);
    }
    return out;
  }

  // --- queries --------------------------------------------------------------------------------

  /** Navigation cost for a class with roads priced like open ground (bridges keep their price). */
  tacticalNavCost(cls: NavClass): Float32Array {
    return (this.tacticalCost[cls] ??= this.buildNavCost(cls, true));
  }

  /**
   * How well a man at (x, z) is covered, 0..1: houses and their yards 0.65, woods 0.45, open
   * ground along a tree line 0.25 (the same ordering as the hit-chance cover in combat).
   */
  infantryCoverAt(x: number, z: number): number {
    const i = Math.min(COVER_N - 1, Math.max(0, Math.floor((x + MAP_HALF_M) / CELL_M)));
    const j = Math.min(COVER_N - 1, Math.max(0, Math.floor((z + MAP_HALF_M) / CELL_M)));
    const c = this.cover[j * COVER_N + i]!;
    if (c === COVER.TOWN) return 0.65;
    if (c === COVER.FOREST) return 0.45;
    if (c !== COVER.OPEN) return 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const ii = i + di;
        const jj = j + dj;
        if (ii >= 0 && jj >= 0 && ii < COVER_N && jj < COVER_N && this.cover[jj * COVER_N + ii] === COVER.FOREST) return 0.25;
      }
    }
    return 0;
  }

  /** Bilinear terrain height (riverbed included, bridges excluded). */
  heightAt(x: number, z: number): number {
    const fx = Math.min(GRID_N - 1.001, Math.max(0, (x + MAP_HALF_M) / CELL_M));
    const fz = Math.min(GRID_N - 1.001, Math.max(0, (z + MAP_HALF_M) / CELL_M));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const k = j * GRID_N + i;
    const h = this.heights;
    const a = h[k]! + (h[k + 1]! - h[k]!) * tx;
    const b = h[k + GRID_N]! + (h[k + GRID_N + 1]! - h[k + GRID_N]!) * tx;
    return a + (b - a) * tz;
  }

  /** Height a ground vehicle stands on: the bridge deck on bridges, else the terrain. */
  groundY(x: number, z: number): number {
    const h = this.heightAt(x, z);
    return this.onDeck(x, z) ? Math.max(h, WATER_LEVEL_M + 2.6) : h;
  }

  /** On a bridge: the 8 m cells of a slanting deck leave notches at its sides, which belong to it too. */
  onDeck(x: number, z: number): boolean {
    const c = this.coverAt(x, z);
    if (c === COVER.BRIDGE) return true;
    if (c !== COVER.WATER && c !== COVER.SHALLOW) return false;
    for (const b of this.bridges) {
      const dx = b.bx - b.ax;
      const dz = b.bz - b.az;
      const t = Math.max(0, Math.min(1, ((x - b.ax) * dx + (z - b.az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(x - b.ax - dx * t, z - b.az - dz * t) < DECK_HALF_M) return true;
    }
    return false;
  }

  coverAt(x: number, z: number): number {
    const i = Math.min(COVER_N - 1, Math.max(0, Math.floor((x + MAP_HALF_M) / CELL_M)));
    const j = Math.min(COVER_N - 1, Math.max(0, Math.floor((z + MAP_HALF_M) / CELL_M)));
    return this.cover[j * COVER_N + i]!;
  }

  /** True when (x, z) falls inside building `bi`'s footprint grown by `pad` metres. */
  pointInBuilding(bi: number, x: number, z: number, pad = 0): boolean {
    const b = this.buildings[bi];
    if (!b) return false;
    const cos = Math.cos(b.rot);
    const sin = Math.sin(b.rot);
    const dx = x - b.x;
    const dz = z - b.z;
    const px = dx * cos - dz * sin;
    const pz = dx * sin + dz * cos;
    return Math.abs(px) < b.w * 0.5 + pad && Math.abs(pz) < b.d * 0.5 + pad;
  }

  /** Unique building indices from spatial buckets overlapping the box `(x ± r, z ± r)`. */
  buildingsNear(x: number, z: number, r = 0): number[] {
    const m = this.bucketsOf();
    const out: number[] = [];
    const i0 = Math.floor((x - r) / 64);
    const i1 = Math.floor((x + r) / 64);
    const j0 = Math.floor((z - r) / 64);
    const j1 = Math.floor((z + r) / 64);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const list = m.get(j * 4096 + i);
        if (!list) continue;
        for (const idx of list) if (!out.includes(idx)) out.push(idx);
      }
    }
    return out;
  }

  /** Index of a building whose footprint grown by `pad` covers (x, z), or -1. */
  buildingAt(x: number, z: number, pad = 0, skipIdx = -1): number {
    const list = this.bucketsOf().get(Math.floor(z / 64) * 4096 + Math.floor(x / 64));
    if (!list) return -1;
    for (const idx of list) {
      if (idx !== skipIdx && this.pointInBuilding(idx, x, z, pad)) return idx;
    }
    return -1;
  }

  /** Max building height (m) covering (x, z), or 0. */
  buildingHeightAt(x: number, z: number): number {
    const i = Math.min(COVER_N - 1, Math.max(0, Math.floor((x + MAP_HALF_M) / CELL_M)));
    const j = Math.min(COVER_N - 1, Math.max(0, Math.floor((z + MAP_HALF_M) / CELL_M)));
    return this.buildingH[j * COVER_N + i]!;
  }

  private buildingBuckets: Map<number, number[]> | null = null;

  private bucketsOf(): Map<number, number[]> {
    if (this.buildingBuckets) return this.buildingBuckets;
    const m = new Map<number, number[]>();
    const B = 64;
    this.buildings.forEach((b, idx) => {
      const r = Math.hypot(b.w, b.d) * 0.5 + 12;
      for (let j = Math.floor((b.z - r) / B); j <= Math.floor((b.z + r) / B); j++) {
        for (let i = Math.floor((b.x - r) / B); i <= Math.floor((b.x + r) / B); i++) {
          const k = j * 4096 + i;
          const l = m.get(k);
          if (l) l.push(idx);
          else m.set(k, [idx]);
        }
      }
    });
    this.buildingBuckets = m;
    return m;
  }

  /**
   * Moves (x, z) out of any building footprint grown by `r` metres (sliding along the nearest wall).
   * Returns the new point, or null when (x, z) was already clear.
   */
  pushOutOfBuildings(x: number, z: number, r: number): { x: number; z: number } | null {
    // cheap reject: building cells are marked on the 8 m cover grid (footprint plus half a cell)
    const rc = Math.ceil(r / CELL_M) + 1;
    let near = false;
    for (let dj = -rc; dj <= rc && !near; dj++) {
      for (let di = -rc; di <= rc; di++) {
        if (this.buildingHeightAt(x + di * CELL_M, z + dj * CELL_M) > 0) {
          near = true;
          break;
        }
      }
    }
    if (!near) return null;
    const m = this.bucketsOf();
    let moved = false;
    for (let pass = 0; pass < 4; pass++) {
      const list = m.get(Math.floor(z / 64) * 4096 + Math.floor(x / 64));
      if (!list) break;
      let changed = false;
      for (const idx of list) {
        const b = this.buildings[idx]!;
        const cos = Math.cos(b.rot);
        const sin = Math.sin(b.rot);
        const dx = x - b.x;
        const dz = z - b.z;
        const px = dx * cos - dz * sin;
        const pz = dx * sin + dz * cos;
        const ex = b.w * 0.5 + r;
        const ez = b.d * 0.5 + r;
        if (Math.abs(px) >= ex || Math.abs(pz) >= ez) continue;
        let qx = px;
        let qz = pz;
        if (ex - Math.abs(px) < ez - Math.abs(pz)) qx = (px < 0 ? -1 : 1) * (ex + 0.05);
        else qz = (pz < 0 ? -1 : 1) * (ez + 0.05);
        x = b.x + qx * cos + qz * sin;
        z = b.z - qx * sin + qz * cos;
        changed = moved = true;
      }
      if (!changed) break;
    }
    return moved ? { x, z } : null;
  }

  private houseCellNear(x: number, z: number): boolean {
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (this.buildingHeightAt(x + di * CELL_M, z + dj * CELL_M) > 0) return true;
    return false;
  }

  /** True when a straight drive from a to b keeps `r` metres clear of every house footprint. */
  segmentClearOfBuildings(ax: number, az: number, bx: number, bz: number, r: number): boolean {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(d / 4));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      // cheap reject first: no house cell within one grid cell means nothing within 8 m
      if (r <= CELL_M && !this.houseCellNear(x, z)) continue;
      if (this.pushOutOfBuildings(x, z, r)) return false;
    }
    return true;
  }

  /**
   * Short exact route (3 m grid, houses only) for a vehicle that is wedged among houses. Heads for
   * the goal, or for a point 100 m towards it when it is farther. When that spot is walled in the
   * answer is null, or with `nearest` the way to the closest place to it that can be reached.
   */
  routeAroundBuildings(ax: number, az: number, gx: number, gz: number, r: number, nearest = false): [number, number][] | null {
    const STEP = 3;
    const R = 40;
    const d = Math.hypot(gx - ax, gz - az);
    if (d < 1) return null;
    const reach = Math.min(d, 100);
    let tx = ax + ((gx - ax) / d) * reach;
    let tz = az + ((gz - az) / d) * reach;
    const free = this.pushOutOfBuildings(tx, tz, r);
    if (free) {
      tx = free.x;
      tz = free.z;
    }
    const x0 = Math.min(ax, tx) - R;
    const z0 = Math.min(az, tz) - R;
    const w = Math.ceil((Math.max(ax, tx) + R - x0) / STEP) + 1;
    const h = Math.ceil((Math.max(az, tz) + R - z0) / STEP) + 1;
    if (w * h > 12000) return null;
    const idx = (x: number, z: number) => Math.round((z - z0) / STEP) * w + Math.round((x - x0) / STEP);
    const start = idx(ax, az);
    const goal = idx(tx, tz);
    const open = new Uint8Array(w * h); // 0 unknown, 1 free, 2 blocked
    const isFree = (c: number): boolean => {
      if (open[c] === 0) {
        const x = x0 + (c % w) * STEP;
        const z = z0 + Math.floor(c / w) * STEP;
        open[c] = this.pushOutOfBuildings(x, z, r) ? 2 : 1;
      }
      return open[c] === 1;
    };
    const g = new Float32Array(w * h).fill(Infinity);
    const from = new Int32Array(w * h).fill(-1);
    const done = new Uint8Array(w * h);
    const heap: [number, number][] = [];
    const push = (c: number, f: number) => {
      heap.push([f, c]);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p]![0] <= heap[i]![0]) break;
        [heap[p], heap[i]] = [heap[i]!, heap[p]!];
        i = p;
      }
    };
    const pop = (): number => {
      const top = heap[0]![1];
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1;
          const rr = l + 1;
          let m = i;
          if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
          if (rr < heap.length && heap[rr]![0] < heap[m]![0]) m = rr;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i]!, heap[m]!];
          i = m;
        }
      }
      return top;
    };
    const hx = (c: number) => Math.hypot((c % w) - (goal % w), Math.floor(c / w) - Math.floor(goal / w));
    g[start] = 0;
    push(start, hx(start));
    let end = start;
    let endD = hx(start);
    while (heap.length > 0) {
      const c = pop();
      if (done[c]) continue;
      done[c] = 1;
      const toGoal = hx(c);
      if (toGoal < endD) {
        end = c;
        endD = toGoal;
      }
      if (c === goal) break;
      const ci = c % w;
      const cj = Math.floor(c / w);
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (di === 0 && dj === 0) continue;
          const ni = ci + di;
          const nj = cj + dj;
          if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue;
          const nc = nj * w + ni;
          if (done[nc] || !isFree(nc)) continue;
          const t = g[c]! + (di !== 0 && dj !== 0 ? 1.414 : 1);
          if (t < g[nc]!) {
            g[nc] = t;
            from[nc] = c;
            push(nc, t + hx(nc));
          }
        }
      }
    }
    // no way to the very spot: only worth the trip when it ends clearly nearer to it
    if (end !== goal && (!nearest || endD > hx(start) * 0.6)) return null;
    const pts: [number, number][] = [];
    for (let c = end; c >= 0 && c !== start; c = from[c]!) pts.push([x0 + (c % w) * STEP, z0 + Math.floor(c / w) * STEP]);
    pts.reverse();
    // pull the route straight where the line is clear
    const out: [number, number][] = [];
    let px = ax;
    let pz = az;
    let i = 0;
    while (i < pts.length) {
      let best = i;
      for (let j = pts.length - 1; j > i; j--) {
        if (this.segmentClearOfBuildings(px, pz, pts[j]![0], pts[j]![1], r)) {
          best = j;
          break;
        }
      }
      out.push(pts[best]!);
      px = pts[best]![0];
      pz = pts[best]![1];
      i = best + 1;
    }
    return out;
  }

  /** Steepest rise over run around (x, z). */
  slopeAt(x: number, z: number): number {
    const e = CELL_M;
    const dx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    const dz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return Math.sqrt(dx * dx + dz * dz);
  }

  /** Unit normal of the terrain into `out` (x, y, z). */
  normalAt(x: number, z: number, out: { x: number; y: number; z: number }): void {
    const e = 3;
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    const len = Math.sqrt(dx * dx + 4 * e * e + dz * dz);
    out.x = -dx / len;
    out.y = (2 * e) / len;
    out.z = -dz / len;
  }

  /**
   * Line of sight between two eye points over terrain, forest canopy and buildings. Vegetation
   * and houses within 30 m of either end do not block, so a unit at a wood's edge sees out.
   */
  lineOfSight(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    buildingH?: (x: number, z: number) => number,
    buildingPadA = 30,
    buildingPadB = 30,
  ): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.sqrt(dx * dx + dz * dz);
    const steps = Math.ceil(len / 12);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const x = ax + dx * t;
      const z = az + dz * t;
      const y = ay + (by - ay) * t;
      let top = this.heightAt(x, z);
      const along = t * len;
      const c = this.coverAt(x, z);
      if (c === COVER.FOREST && along > 30 && len - along > 30) top += FOREST_HEIGHT_M;
      else if (along > buildingPadA && len - along > buildingPadB) {
        top += buildingH ? buildingH(x, z) : this.buildingHeightAt(x, z);
      }
      if (y < top) return false;
    }
    return true;
  }

  /** First terrain intersection of a ray (for mouse picking); null when it leaves the map. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist = 40000): [number, number, number] | null {
    let prevT = 0;
    let t = 0;
    let step = 4;
    while (t < maxDist) {
      t += step;
      const x = ox + dx * t;
      const z = oz + dz * t;
      const y = oy + dy * t;
      if (Math.abs(x) > MAP_HALF_M * 1.5 || Math.abs(z) > MAP_HALF_M * 1.5) return null;
      if (y <= Math.max(this.heightAt(x, z), WATER_LEVEL_M)) {
        let lo = prevT;
        let hi = t;
        for (let i = 0; i < 18; i++) {
          const m = (lo + hi) / 2;
          if (oy + dy * m <= Math.max(this.heightAt(ox + dx * m, oz + dz * m), WATER_LEVEL_M)) hi = m;
          else lo = m;
        }
        return [ox + dx * hi, oy + dy * hi, oz + dz * hi];
      }
      prevT = t;
      step = Math.min(40, step * 1.08);
    }
    return null;
  }

  /**
   * Point `distM` metres in from a map entry along the road that starts there, with the road's
   * heading (pointing inland). Negative distances continue straight back towards the edge.
   */
  alongEntryRoad(entry: EntryPoint, distM: number): { x: number; z: number; heading: number } {
    let road: Polyline | undefined;
    for (const r of this.roads) {
      const [ax, az] = r[0]!;
      const [bx, bz] = r[r.length - 1]!;
      if (Math.hypot(ax - entry.x, az - entry.z) < 1) road = r;
      else if (Math.hypot(bx - entry.x, bz - entry.z) < 1) road = [...r].reverse();
    }
    const inland = entry.x < 0 ? Math.PI / 2 : -Math.PI / 2;
    if (!road) return { x: entry.x + Math.sin(inland) * Math.max(60, distM), z: entry.z, heading: inland };
    let left = Math.max(40, distM);
    for (let k = 1; k < road.length; k++) {
      const [ax, az] = road[k - 1]!;
      const [bx, bz] = road[k]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (left <= len) {
        const t = left / len;
        return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, heading: Math.atan2(bx - ax, bz - az) };
      }
      left -= len;
    }
    const [x, z] = road[road.length - 1]!;
    return { x, z, heading: inland };
  }

  navClass(mobility: Mobility, amphibious: boolean): NavClass {
    if (mobility === 'foot') return 'foot';
    if (mobility === 'wheeled') return 'wheeled';
    return amphibious ? 'amphib' : 'tracked';
  }

  // --- generation -----------------------------------------------------------------------------

  /** Hills on a 32 m grid, upsampled; river valley, channel, fords and level villages per sample. */
  private buildHeights(): void {
    const step = 4;
    const cn = (GRID_N - 1) / step + 1;
    const coarse = new Float32Array(cn * cn);
    for (let j = 0; j < cn; j++) {
      for (let i = 0; i < cn; i++) {
        coarse[j * cn + i] = this.hills(-MAP_HALF_M + i * step * CELL_M, -MAP_HALF_M + j * step * CELL_M);
      }
    }
    for (const s of this.settlements) s.h = Math.max(6, this.hills(s.x, s.z) * 0.6 + 4);
    for (let j = 0; j < GRID_N; j++) {
      const cj = Math.min(cn - 2, Math.floor(j / step));
      const tj = j / step - cj;
      const z = -MAP_HALF_M + j * CELL_M;
      for (let i = 0; i < GRID_N; i++) {
        const ci = Math.min(cn - 2, Math.floor(i / step));
        const ti = i / step - ci;
        const a = coarse[cj * cn + ci]!;
        const b = coarse[cj * cn + ci + 1]!;
        const c = coarse[(cj + 1) * cn + ci]!;
        const d = coarse[(cj + 1) * cn + ci + 1]!;
        const x = -MAP_HALF_M + i * CELL_M;
        let h = (a * (1 - ti) + b * ti) * (1 - tj) + (c * (1 - ti) + d * ti) * tj;
        h += this.noise.noise(x / 70, z / 70) * 1.1;
        h = this.carve(x, z, h);
        this.heights[j * GRID_N + i] = h;
      }
    }
  }

  private hills(x: number, z: number): number {
    const s = this.noise;
    let h = 38 + s.fbm(x / 1700, z / 1700, 4) * 46;
    const ridgeMask = smoothstep(-0.1, 0.5, this.noise2.fbm(x / 2400 + 3.1, z / 2400 - 1.7, 2));
    h += s.ridged(x / 760, z / 760, 4) * 34 * ridgeMask;
    h += s.fbm(x / 260, z / 260, 2) * 5;
    return 5 + Math.log1p(Math.exp((h - 5) * 0.4)) / 0.4;
  }

  private carve(x: number, z: number, hillH: number): number {
    let h = hillH;
    for (const s of this.settlements) {
      const d = Math.hypot(x - s.x, z - s.z);
      if (d < s.r * 1.6) h += (s.h - h) * smoothstep(s.r * 1.6, s.r * 0.7, d);
    }
    const river = this.river;
    const d = river.distance(x, z);
    const w = river.halfWidth(z);
    const floor = 4 + Math.max(0, d - w) * 0.012;
    h += (floor - h) * smoothstep(1100, w + 60, d);
    if (d < w) {
      const depth = 3.4 + (0.65 - 3.4) * river.fordness(z);
      return WATER_LEVEL_M - 0.2 - depth * (1 - (d / w) ** 2);
    }
    if (d < w + 16) return WATER_LEVEL_M - 0.2 + (h - WATER_LEVEL_M + 0.2) * smoothstep(w, w + 16, d);
    return h;
  }

  /** Road routing cost: slope, a heavy (bridge) price on the river, softer valley floors. */
  private roadRoutingCost(): Float32Array {
    const n = NAV_N;
    const cost = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = this.nav.centreX(j * n + i);
        const z = this.nav.centreZ(j * n + i);
        const slope = this.slopeAt(x, z);
        const wet = this.river.distance(x, z) < this.river.halfWidth(z) + 12;
        cost[j * n + i] = 1 + slope * slope * 120 + (wet ? 25 : 0);
      }
    }
    return cost;
  }

  private rasteriseCover(): void {
    const n = COVER_N;
    const cover = this.cover;
    const half = MAP_HALF_M;
    // water from the carved channel
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = -half + (i + 0.5) * CELL_M;
        const z = -half + (j + 0.5) * CELL_M;
        const h = this.heightAt(x, z);
        cover[j * n + i] = h < WATER_LEVEL_M - 1.0 ? COVER.WATER : h < WATER_LEVEL_M - 0.15 ? COVER.SHALLOW : COVER.OPEN;
      }
    }
    // buildings make town cells and record their max height per cell
    for (const b of this.buildings) this.stampBuilding(b);
    // roads, then bridges over the water
    for (const road of this.roads) this.stampLine(road, 5, (c) => (c === COVER.WATER || c === COVER.SHALLOW ? c : COVER.ROAD));
    for (const b of this.bridges) this.stampLine([[b.ax, b.az], [b.bx, b.bz]], DECK_HALF_M, () => COVER.BRIDGE);
    // forest on what is left, never on a road's shoulder, at the river or in a village
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        if (cover[j * n + i] !== COVER.OPEN) continue;
        const x = -half + (i + 0.5) * CELL_M;
        const z = -half + (j + 0.5) * CELL_M;
        if (this.forestDensity(x, z) < 0.5) continue;
        if (this.river.distance(x, z) < this.river.halfWidth(z) + 45) continue;
        if (this.nearCover(i, j, 2, COVER.ROAD) || this.nearCover(i, j, 2, COVER.TOWN)) continue;
        cover[j * n + i] = COVER.FOREST;
      }
    }
  }

  /** 0..1, above 0.5 is woodland. Woods favour hilltops and avoid the villages' fields. */
  forestDensity(x: number, z: number): number {
    let f = this.noise2.fbm(x / 1500, z / 1500, 4) * 0.9 + this.noise.fbm(x / 340 + 9.2, z / 340 - 4.4, 2) * 0.3;
    f += (this.heightAt(x, z) - 45) * 0.004;
    for (const s of this.settlements) {
      const d = Math.hypot(x - s.x, z - s.z);
      if (d < s.r * 2.2) f -= 0.5 * smoothstep(s.r * 2.2, s.r * 1.1, d);
    }
    return f + 0.38;
  }

  private nearCover(i: number, j: number, r: number, code: number): boolean {
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        const ii = i + di;
        const jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= COVER_N || jj >= COVER_N) continue;
        if (this.cover[jj * COVER_N + ii] === code) return true;
      }
    }
    return false;
  }

  private stampBuilding(b: Building): void {
    const half = MAP_HALF_M;
    const cos = Math.cos(b.rot);
    const sin = Math.sin(b.rot);
    const hw = b.w * 0.5;
    const hd = b.d * 0.5;
    const margin = 8;
    const hPad = CELL_M * 0.5;
    const ex = (hw + margin) * Math.abs(cos) + (hd + margin) * Math.abs(sin);
    const ez = (hw + margin) * Math.abs(sin) + (hd + margin) * Math.abs(cos);
    const i0 = Math.max(0, Math.floor((b.x - ex + half) / CELL_M));
    const i1 = Math.min(COVER_N - 1, Math.floor((b.x + ex + half) / CELL_M));
    const j0 = Math.max(0, Math.floor((b.z - ez + half) / CELL_M));
    const j1 = Math.min(COVER_N - 1, Math.floor((b.z + ez + half) / CELL_M));
    const bh = Math.max(b.h, b.tower ?? 0);
    for (let j = j0; j <= j1; j++) {
      const cz = -half + (j + 0.5) * CELL_M;
      const dz = cz - b.z;
      for (let i = i0; i <= i1; i++) {
        const cx = -half + (i + 0.5) * CELL_M;
        const dx = cx - b.x;
        const lx = Math.abs(dx * cos - dz * sin);
        const lz = Math.abs(dx * sin + dz * cos);
        if (lx > hw + margin || lz > hd + margin) continue;
        const idx = j * COVER_N + i;
        if (this.cover[idx] === COVER.OPEN) this.cover[idx] = COVER.TOWN;
        if (lx <= hw + hPad && lz <= hd + hPad && bh > this.buildingH[idx]!) this.buildingH[idx] = bh;
      }
    }
  }

  private stamp(x: number, z: number, r: number, f: (c: number) => number): void {
    const i0 = Math.max(0, Math.floor((x - r + MAP_HALF_M) / CELL_M));
    const i1 = Math.min(COVER_N - 1, Math.floor((x + r + MAP_HALF_M) / CELL_M));
    const j0 = Math.max(0, Math.floor((z - r + MAP_HALF_M) / CELL_M));
    const j1 = Math.min(COVER_N - 1, Math.floor((z + r + MAP_HALF_M) / CELL_M));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const cx = -MAP_HALF_M + (i + 0.5) * CELL_M;
        const cz = -MAP_HALF_M + (j + 0.5) * CELL_M;
        if (Math.hypot(cx - x, cz - z) <= r) this.cover[j * COVER_N + i] = f(this.cover[j * COVER_N + i]!);
      }
    }
  }

  private stampLine(line: Polyline, r: number, f: (c: number) => number): void {
    for (let k = 1; k < line.length; k++) {
      const [ax, az] = line[k - 1]!;
      const [bx, bz] = line[k]!;
      const len = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, Math.ceil(len / (CELL_M * 0.5)));
      for (let s = 0; s <= steps; s++) this.stamp(ax + ((bx - ax) * s) / steps, az + ((bz - az) * s) / steps, r, f);
    }
  }

  private buildNavCost(cls: NavClass, tactical = false): Float32Array {
    const n = NAV_N;
    const per = NAV_CELL_M / CELL_M;
    const out = new Float32Array(n * n);
    const mobility: Mobility = cls === 'foot' ? 'foot' : cls === 'wheeled' ? 'wheeled' : 'tracked';
    const [roadV, offV] = NAV_SPEED[cls];
    const counts = new Uint8Array(7);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        counts.fill(0);
        for (let b = 0; b < per; b++) for (let a = 0; a < per; a++) counts[this.cover[(j * per + b) * COVER_N + i * per + a]!]!++;
        const x = this.nav.centreX(j * n + i);
        const z = this.nav.centreZ(j * n + i);
        let houses = 0;
        if (cls !== 'foot') {
          for (let b = 0; b < per; b++) for (let a = 0; a < per; a++) if (this.buildingH[(j * per + b) * COVER_N + i * per + a]! > 0) houses++;
        }
        const onRoad = counts[COVER.ROAD]! + counts[COVER.BRIDGE]! >= 2;
        // tactical: a road cell costs what the ground beside it does (bridges and impassable ground keep the road price)
        if (onRoad && (!tactical || counts[COVER.BRIDGE]! > 0)) {
          out[j * n + i] = 1 / roadV;
          continue;
        }
        // vehicles keep out of built-up cells that are not streets
        if (houses >= 2) {
          out[j * n + i] = Infinity;
          continue;
        }
        let dominant = 0;
        for (let c = 1; c < 7; c++) if (counts[c]! > counts[dominant]!) dominant = c;
        // any deep water in the cell decides it: half a river is still a river
        if (counts[COVER.WATER]! >= 3) dominant = COVER.WATER;
        const f = coverSpeedFactor(mobility, cls === 'amphib', dominant, this.slopeAt(x, z));
        out[j * n + i] = f > 0 ? 1 / (offV * f) : onRoad ? 1 / roadV : Infinity;
      }
    }
    for (const b of this.bridges) this.linkBridge(out, b, 1 / roadV);
    return out;
  }

  /**
   * A slanting bridge can leave cells that touch at their corners only, with water on both sides, and
   * the path finder does not cut such corners: the river would be closed to everything that cannot
   * swim. Then every cell under the deck is opened.
   */
  private linkBridge(cost: Float32Array, b: Bridge, price: number): void {
    const n = NAV_N;
    const len = Math.hypot(b.bx - b.ax, b.bz - b.az);
    const cells: number[] = [];
    // a little of the approach on both banks belongs to it
    for (let s = -BRIDGE_APPROACH_M; s <= len + BRIDGE_APPROACH_M; s += 0.5) {
      const c = this.nav.cellOf(b.ax + ((b.bx - b.ax) * s) / len, b.az + ((b.bz - b.az) * s) / len);
      if (cells[cells.length - 1] !== c) cells.push(c);
    }
    const open = cells.filter((c) => Number.isFinite(cost[c]!));
    const linked = open.every((c, k) => {
      if (k === 0) return true;
      const p = open[k - 1]!;
      const di = (c % n) - (p % n);
      const dj = Math.floor(c / n) - Math.floor(p / n);
      if (Math.abs(di) > 1 || Math.abs(dj) > 1) return false;
      return di === 0 || dj === 0 || (Number.isFinite(cost[p + di]!) && Number.isFinite(cost[p + dj * n]!));
    });
    if (linked && open.length > 1) return;
    for (const c of cells) if (!Number.isFinite(cost[c]!)) cost[c] = price;
  }
}
