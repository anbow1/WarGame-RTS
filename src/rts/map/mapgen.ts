// Map layout: one river with fords, settlements (five of them objectives), a road network routed
// over the terrain, bridges where roads meet the river, and houses along the village streets.
// Pure functions of the seed; the heightfield and the rasters are built from this in gameMap.ts.

import { Simplex2 } from '../../core/noise';
import { Rng } from '../../core/rng';
import { MAP_HALF_M, type Side } from '../config';
import type { NavGrid } from './nav';

export type Polyline = [number, number][];

export interface Settlement {
  name: string;
  x: number;
  z: number;
  r: number;
  kind: 'village' | 'smallTown' | 'town';
  objective: boolean;
  /** terrain height the settlement is levelled to (filled in by the heightfield) */
  h: number;
}

export interface Bridge {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  deckY: number;
}

export interface Building {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  rot: number;
  /**
   * 0 = detached house (2 storeys, pitched roof), 1 = barn/shed/garage, 2 = block of flats (4-5 storeys),
   * 3 = shop/commercial (flat roof, 1-2 storeys), 4 = warehouse/industrial hall, 5 = church,
   * 6 = tower block (9-11 storeys), 7 = terraced/town house (3 storeys)
   */
  kind: number;
  /** optional church tower height (m) */
  tower?: number;
}

export interface EntryPoint {
  side: Side;
  x: number;
  z: number;
}

const RIVER_STEP_M = 32;
/** the river is sampled a little beyond both map edges */
const RIVER_LENGTH_M = MAP_HALF_M * 2 + 512;

/** The river runs north → south; centre line x(z), half-width w(z), fords at given z. */
export class River {
  readonly z0 = -MAP_HALF_M - 256;
  readonly xs: Float32Array;
  readonly ws: Float32Array;
  readonly fords: number[] = [];

  constructor(rng: Rng, noise: Simplex2) {
    const count = Math.ceil(RIVER_LENGTH_M / RIVER_STEP_M) + 1;
    this.xs = new Float32Array(count);
    this.ws = new Float32Array(count);
    const x0 = rng.range(-350, 350);
    const p1 = rng.range(0, 6.28);
    const p2 = rng.range(0, 6.28);
    for (let k = 0; k < count; k++) {
      const z = this.z0 + k * RIVER_STEP_M;
      this.xs[k] = x0 + 650 * Math.sin(z / 1350 + p1) + 260 * Math.sin(z / 560 + p2) + noise.fbm(z / 900, 3.3, 3) * 220;
      this.ws[k] = 21 + noise.noise(z / 700, 8.1) * 7;
    }
  }

  private index(z: number): [number, number] {
    const f = Math.min(this.xs.length - 1.001, Math.max(0, (z - this.z0) / RIVER_STEP_M));
    const k = Math.floor(f);
    return [k, f - k];
  }

  x(z: number): number {
    const [k, t] = this.index(z);
    return this.xs[k]! + (this.xs[k + 1]! - this.xs[k]!) * t;
  }

  halfWidth(z: number): number {
    const [k, t] = this.index(z);
    return this.ws[k]! + (this.ws[k + 1]! - this.ws[k]!) * t;
  }

  /** Approximate perpendicular distance from the centre line (exact for straight reaches). */
  distance(x: number, z: number): number {
    const [k] = this.index(z);
    const slope = (this.xs[k + 1]! - this.xs[k]!) / RIVER_STEP_M;
    return Math.abs(x - this.x(z)) / Math.sqrt(1 + slope * slope);
  }

  /** 0 away from fords, 1 at a ford's centre. */
  fordness(z: number): number {
    let best = 0;
    for (const fz of this.fords) best = Math.max(best, 1 - Math.abs(z - fz) / 45);
    return best;
  }
}

const NAMES = ['Brzezina', 'Wólka', 'Dąbrowa', 'Lipnik', 'Zalesie', 'Kamionka', 'Olszyny', 'Grabowo', 'Rudnik', 'Borowa', 'Stara Wieś', 'Jodłówka', 'Sosnowiec Mały', 'Wierzbno', 'Krzywda'];

/** Five objectives (a river medium town in the middle, two small towns and two villages) plus scattered villages. */
export function placeSettlements(rng: Rng, river: River): Settlement[] {
  const out: Settlement[] = [];
  const names = [...NAMES];
  const takeName = () => names.splice(rng.int(0, names.length - 1), 1)[0] ?? 'Osada';

  const cz = rng.range(-700, 700);
  out.push({ name: 'Mostki', x: river.x(cz), z: cz, r: 550, kind: 'town', objective: true, h: 0 });
  for (const [sx, sz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const) {
    const z = sz * rng.range(1500, 2300);
    let x = river.x(z) + sx * rng.range(1500, 2000);
    x = Math.max(-2900, Math.min(2900, x));
    if (Math.abs(x - river.x(z)) < 600) x = river.x(z) + sx * 600;
    out.push({ name: takeName(), x, z, r: rng.range(170, 230), kind: 'village', objective: true, h: 0 });
  }
  let tries = 0;
  while (out.length < 13 && tries++ < 4000) {
    const x = rng.range(-3150, 3150);
    const z = rng.range(-3700, 3700);
    if (river.distance(x, z) < 320) continue;
    if (out.some((s) => Math.hypot(s.x - x, s.z - z) < 1050)) continue;
    out.push({ name: takeName(), x, z, r: rng.range(110, 170), kind: 'village', objective: false, h: 0 });
  }
  // promote one objective on each bank (diagonally opposite) to a small town without shifting the RNG stream
  const westSmall = cz >= 0 ? 1 : 2;
  const eastSmall = westSmall === 1 ? 4 : 3;
  for (const idx of [westSmall, eastSmall]) {
    const s = out[idx]!;
    s.kind = 'smallTown';
    s.r = 280 + ((s.r - 170) / 60) * 40;
  }
  return out;
}

/** Roads enter the map at two points on each side's edge. */
export function placeEntries(rng: Rng): EntryPoint[] {
  const e = MAP_HALF_M - 40;
  return [
    { side: 0, x: -e, z: rng.range(-1800, -900) },
    { side: 0, x: -e, z: rng.range(900, 1800) },
    { side: 1, x: e, z: rng.range(-1800, -900) },
    { side: 1, x: e, z: rng.range(900, 1800) },
  ];
}

/** Minimum spanning tree over all nodes plus each node's second-nearest link, for loops. */
export function planRoadEdges(nodes: { x: number; z: number }[]): [number, number][] {
  const n = nodes.length;
  const dist = (a: number, b: number) => Math.hypot(nodes[a]!.x - nodes[b]!.x, nodes[a]!.z - nodes[b]!.z);
  const inTree = new Array<boolean>(n).fill(false);
  inTree[0] = true;
  const edges: [number, number][] = [];
  for (let added = 1; added < n; added++) {
    let best: [number, number] = [-1, -1];
    let bestD = Infinity;
    for (let a = 0; a < n; a++) {
      if (!inTree[a]) continue;
      for (let b = 0; b < n; b++) {
        if (inTree[b]) continue;
        const d = dist(a, b);
        if (d < bestD) {
          bestD = d;
          best = [a, b];
        }
      }
    }
    inTree[best[1]] = true;
    edges.push(best);
  }
  const has = (a: number, b: number) => edges.some(([p, q]) => (p === a && q === b) || (p === b && q === a));
  for (let a = 0; a < n; a++) {
    const order = [...Array(n).keys()].filter((b) => b !== a).sort((p, q) => dist(a, p) - dist(a, q));
    const second = order[1];
    if (second !== undefined && !has(a, second) && dist(a, second) < 2800) edges.push([a, second]);
  }
  return edges;
}

/** Routes every edge over `cost`, smooths it, and pins the ends to the nodes. */
export function routeRoads(nav: NavGrid, cost: Float32Array, nodes: { x: number; z: number }[], edges: [number, number][], onRoute: (road: Polyline) => void): Polyline[] {
  const roads: Polyline[] = [];
  for (const [a, b] of edges) {
    const A = nodes[a]!;
    const B = nodes[b]!;
    const path = nav.find(cost, A.x, A.z, B.x, B.z);
    if (!path) continue;
    let line: Polyline = [[A.x, A.z], ...path];
    line[line.length - 1] = [B.x, B.z];
    line = chaikin(chaikin(densify(line, 90)));
    line[0] = [A.x, A.z];
    line[line.length - 1] = [B.x, B.z];
    roads.push(line);
    onRoute(line);
  }
  return roads;
}

function densify(line: Polyline, maxSeg: number): Polyline {
  const out: Polyline = [line[0]!];
  for (let k = 1; k < line.length; k++) {
    const [ax, az] = line[k - 1]!;
    const [bx, bz] = line[k]!;
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / maxSeg);
    for (let s = 1; s <= steps; s++) out.push([ax + ((bx - ax) * s) / steps, az + ((bz - az) * s) / steps]);
  }
  return out;
}

function chaikin(line: Polyline): Polyline {
  const out: Polyline = [line[0]!];
  for (let k = 0; k < line.length - 1; k++) {
    const [ax, az] = line[k]!;
    const [bx, bz] = line[k + 1]!;
    out.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
  }
  out.push(line[line.length - 1]!);
  return out;
}

/** A bridge spans every stretch of road that crosses the river channel. */
export function findBridges(roads: Polyline[], river: River): Bridge[] {
  const bridges: Bridge[] = [];
  for (const road of roads) {
    let inside = false;
    let sx = 0;
    let sz = 0;
    for (let k = 1; k < road.length; k++) {
      const [ax, az] = road[k - 1]!;
      const [bx, bz] = road[k]!;
      const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 3);
      for (let s = 0; s <= steps; s++) {
        const x = ax + ((bx - ax) * s) / steps;
        const z = az + ((bz - az) * s) / steps;
        const wet = river.distance(x, z) < river.halfWidth(z) + 9;
        if (wet && !inside) {
          inside = true;
          sx = x;
          sz = z;
        } else if (!wet && inside) {
          inside = false;
          const len = Math.hypot(x - sx, z - sz);
          const ex = (x - sx) / len;
          const ez = (z - sz) / len;
          bridges.push({ ax: sx - ex * 6, az: sz - ez * 6, bx: x + ex * 6, bz: z + ez * 6, deckY: 2.6 });
        }
      }
    }
  }
  return bridges;
}

/** Fords where no bridge is close, so armour has more than the bridges to choose from. */
export function placeFords(rng: Rng, river: River, bridges: Bridge[]): void {
  for (let tries = 0; tries < 200 && river.fords.length < 2; tries++) {
    const z = rng.range(-3000, 3000);
    const x = river.x(z);
    if (bridges.some((b) => Math.hypot((b.ax + b.bx) / 2 - x, (b.az + b.bz) / 2 - z) < 900)) continue;
    if (river.fords.some((f) => Math.abs(f - z) < 1500)) continue;
    river.fords.push(z);
  }
}

export interface TownPlan {
  settlement: Settlement;
  ux: number;
  uz: number;
  px: number;
  pz: number;
  sqX: number;
  sqZ: number;
  sqHalf: number;
  indX: number;
  indZ: number;
  indR: number;
}

interface RoadSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  dx: number;
  dz: number;
  len: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function toRoadSegs(roads: Polyline[]): RoadSeg[] {
  const segs: RoadSeg[] = [];
  for (const road of roads) {
    for (let k = 1; k < road.length; k++) {
      const [ax, az] = road[k - 1]!;
      const [bx, bz] = road[k]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.5) continue;
      segs.push({
        ax, az, bx, bz, dx: (bx - ax) / len, dz: (bz - az) / len, len,
        minX: Math.min(ax, bx), maxX: Math.max(ax, bx),
        minZ: Math.min(az, bz), maxZ: Math.max(az, bz),
      });
    }
  }
  return segs;
}

function mainRoadDir(segs: RoadSeg[], x: number, z: number, preferAcrossRiver: boolean): [number, number] {
  let best = Infinity;
  let ux = 1;
  let uz = 0;
  for (const s of segs) {
    const d = segDist(x, z, s.ax, s.az, s.bx, s.bz);
    if (d > 110) continue;
    const score = preferAcrossRiver ? d - Math.abs(s.dx) * 45 : d;
    if (score < best) {
      best = score;
      ux = s.dx;
      uz = s.dz;
    }
  }
  if (ux < 0 || (ux === 0 && uz < 0)) {
    ux = -ux;
    uz = -uz;
  }
  return [ux, uz];
}

function overlapsParallelRoad(segs: RoadSeg[], ax: number, az: number, bx: number, bz: number): boolean {
  const len = Math.hypot(bx - ax, bz - az);
  if (len < 1) return true;
  const dx = (bx - ax) / len;
  const dz = (bz - az) / len;
  const mx = (ax + bx) * 0.5;
  const mz = (az + bz) * 0.5;
  for (const s of segs) {
    if (Math.abs(s.dx * dx + s.dz * dz) < 0.85) continue;
    if (segDist(mx, mz, s.ax, s.az, s.bx, s.bz) < 18) return true;
  }
  return false;
}

function clipStreetToLand(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, maxR: number, river: River, existing: RoadSeg[],
): Polyline[] {
  const out: Polyline[] = [];
  const len = Math.hypot(bx - ax, bz - az);
  const steps = Math.max(2, Math.ceil(len / 12));
  let runStart: [number, number] | null = null;
  let runEnd: [number, number] | null = null;
  const flush = () => {
    if (runStart && runEnd && Math.hypot(runEnd[0] - runStart[0], runEnd[1] - runStart[1]) >= 28) {
      if (!overlapsParallelRoad(existing, runStart[0], runStart[1], runEnd[0], runEnd[1])) {
        out.push([runStart, runEnd]);
      }
    }
    runStart = null;
    runEnd = null;
  };
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t;
    const ok = Math.hypot(x - cx, z - cz) <= maxR && river.distance(x, z) >= river.halfWidth(z) + 22 && Math.abs(x) < MAP_HALF_M - 40 && Math.abs(z) < MAP_HALF_M - 40;
    if (ok) {
      if (!runStart) runStart = [x, z];
      runEnd = [x, z];
    } else {
      flush();
    }
  }
  flush();
  return out;
}

/** Generates side streets for small towns and a street grid for medium towns. */
export function placeTownStreets(
  rng: Rng, settlements: Settlement[], roads: Polyline[], river: River,
): { streets: Polyline[]; plans: Map<Settlement, TownPlan> } {
  const segs = toRoadSegs(roads);
  const streets: Polyline[] = [];
  const plans = new Map<Settlement, TownPlan>();

  for (const s of settlements) {
    if (s.kind === 'village') continue;
    const [ux, uz] = mainRoadDir(segs, s.x, s.z, s.kind === 'town');
    const px = -uz;
    const pz = ux;
    const pt = (ox: number, oy: number, u: number, v: number): [number, number] => [ox + ux * u + px * v, oy + uz * u + pz * v];

    if (s.kind === 'smallTown') {
      const sqHalf = rng.range(22, 28);
      const sqSide = rng.next() < 0.5 ? 1 : -1;
      const sqX = s.x + px * sqSide * (sqHalf + 5);
      const sqZ = s.z + pz * sqSide * (sqHalf + 5);
      plans.set(s, { settlement: s, ux, uz, px, pz, sqX, sqZ, sqHalf, indX: s.x, indZ: s.z, indR: 0 });

      const crossU = sqHalf + 5;
      const lines: [[number, number], [number, number]][] = [
        [pt(s.x, s.z, -crossU, -115), pt(s.x, s.z, -crossU, 145)],
        [pt(s.x, s.z, crossU, -115), pt(s.x, s.z, crossU, 145)],
        [pt(s.x, s.z, -125, sqSide * (sqHalf * 2 + 10)), pt(s.x, s.z, 125, sqSide * (sqHalf * 2 + 10))],
        [pt(s.x, s.z, -110, -sqSide * 75), pt(s.x, s.z, 110, -sqSide * 75)],
      ];
      for (const [a, b] of lines) streets.push(...clipStreetToLand(a[0], a[1], b[0], b[1], s.x, s.z, s.r * 0.9, river, segs));
      continue;
    }

    // medium town: 70-90 m block street grid aligned to the main road, square on one bank, industrial zone at an edge
    const block = rng.range(72, 88);
    const sqHalf = rng.range(24, 29);
    const bank = rng.next() < 0.5 ? -1 : 1;
    let [bxDir, bzDir] = Math.abs(ux) >= Math.abs(px) ? [ux, uz] : [px, pz];
    if (bxDir * bank < 0) { bxDir = -bxDir; bzDir = -bzDir; }
    let sqX = s.x;
    let sqZ = s.z;
    for (let mult = 1.5; mult <= 3.5; mult += 0.5) {
      const tx = s.x + bxDir * block * mult + px * block * 0.5;
      const tz = s.z + bzDir * block * mult + pz * block * 0.5;
      if (river.distance(tx, tz) >= river.halfWidth(tz) + block * 0.9) {
        sqX = tx;
        sqZ = tz;
        break;
      }
    }

    const baseAng = Math.atan2(s.z - sqZ, s.x - sqX);
    let indX = s.x - bxDir * s.r * 0.65;
    let indZ = s.z - bzDir * s.r * 0.65;
    for (const off of [0, 0.35, -0.35, 0.7, -0.7, 2.2, -2.2]) {
      const ix = s.x + Math.cos(baseAng + off) * s.r * 0.65;
      const iz = s.z + Math.sin(baseAng + off) * s.r * 0.65;
      if (river.distance(ix, iz) >= river.halfWidth(iz) + 185 && Math.hypot(ix - sqX, iz - sqZ) >= 310) {
        indX = ix;
        indZ = iz;
        break;
      }
    }
    plans.set(s, { settlement: s, ux, uz, px, pz, sqX, sqZ, sqHalf, indX, indZ, indR: 165 });

    const maxSpan = s.r * 0.88;
    for (let k = -7; k <= 7; k++) {
      const u = (k + 0.5) * block;
      const a = pt(sqX, sqZ, u, -maxSpan);
      const b = pt(sqX, sqZ, u, maxSpan);
      streets.push(...clipStreetToLand(a[0], a[1], b[0], b[1], s.x, s.z, maxSpan, river, segs));
    }
    for (let m = -6; m <= 6; m++) {
      const v = (m + 0.5) * block;
      const a = pt(sqX, sqZ, -maxSpan, v);
      const b = pt(sqX, sqZ, maxSpan, v);
      streets.push(...clipStreetToLand(a[0], a[1], b[0], b[1], s.x, s.z, maxSpan, river, segs));
    }
  }
  return { streets, plans };
}

interface Obb {
  x: number;
  z: number;
  hw: number;
  hd: number;
  fx: number;
  fz: number;
  gx: number;
  gz: number;
  rad: number;
}

function makeObb(x: number, z: number, w: number, d: number, rot: number): Obb {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return { x, z, hw: w * 0.5, hd: d * 0.5, fx: c, fz: -s, gx: s, gz: c, rad: Math.hypot(w, d) * 0.5 };
}

function obbsOverlap(a: Obb, b: Obb, margin: number): boolean {
  if (Math.hypot(a.x - b.x, a.z - b.z) >= a.rad + b.rad + margin) return false;
  const tx = b.x - a.x;
  const tz = b.z - a.z;
  const axes: [number, number][] = [[a.fx, a.fz], [a.gx, a.gz], [b.fx, b.fz], [b.gx, b.gz]];
  for (const [ux, uz] of axes) {
    const dist = Math.abs(tx * ux + tz * uz);
    const rA = a.hw * Math.abs(a.fx * ux + a.fz * uz) + a.hd * Math.abs(a.gx * ux + a.gz * uz);
    const rB = b.hw * Math.abs(b.fx * ux + b.fz * uz) + b.hd * Math.abs(b.gx * ux + b.gz * uz);
    if (dist >= rA + rB + margin) return false;
  }
  return true;
}

function segIntersectsBox(ax: number, az: number, bx: number, bz: number, rx: number, rz: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  return clip(-dx, ax + rx) && clip(dx, rx - ax) && clip(-dz, az + rz) && clip(dz, rz - az) && t0 <= t1;
}

function obbHitsRoad(o: Obb, segs: RoadSeg[], clear: number): boolean {
  const reach = o.rad + clear;
  const rx = o.hw + clear;
  const rz = o.hd + clear;
  for (const s of segs) {
    if (s.maxX + reach < o.x || s.minX - reach > o.x || s.maxZ + reach < o.z || s.minZ - reach > o.z) continue;
    const axL = (s.ax - o.x) * o.fx + (s.az - o.z) * o.fz;
    const azL = (s.ax - o.x) * o.gx + (s.az - o.z) * o.gz;
    const bxL = (s.bx - o.x) * o.fx + (s.bz - o.z) * o.fz;
    const bzL = (s.bx - o.x) * o.gx + (s.bz - o.z) * o.gz;
    if (segIntersectsBox(axL, azL, bxL, bzL, rx, rz)) return true;
  }
  return false;
}

function nearestRoadRot(segs: RoadSeg[], x: number, z: number, fallback: number): number {
  let best = Infinity;
  let rot = fallback;
  for (const s of segs) {
    const d = segDist(x, z, s.ax, s.az, s.bx, s.bz);
    if (d < best) {
      best = d;
      rot = Math.atan2(s.dx, s.dz);
    }
  }
  return rot;
}

/** Places modern buildings by settlement tier along streets, plazas, perimeter estates and industrial edges. */
export function placeBuildings(
  rng: Rng, settlements: Settlement[], roads: Polyline[], river: River, plans?: Map<Settlement, TownPlan>,
): Building[] {
  const allSegs = toRoadSegs(roads);
  const townPlans = plans ?? placeTownStreets(rng, settlements, roads, river).plans;
  const out: Building[] = [];

  for (const s of settlements) {
    const pad = s.r + 80;
    const localSegs = allSegs.filter(
      (g) => g.maxX >= s.x - pad && g.minX <= s.x + pad && g.maxZ >= s.z - pad && g.minZ <= s.z + pad,
    );
    const localObbs: Obb[] = [];
    const plan = townPlans.get(s);
    const sqObb = plan ? makeObb(plan.sqX, plan.sqZ, plan.sqHalf * 2, plan.sqHalf * 2, Math.atan2(plan.ux, plan.uz)) : null;

    const tryAdd = (
      x: number, z: number, w: number, d: number, h: number, rot: number, kind: number,
      tower?: number, roadClear = 3.5, gap = 1.2, maxDist = s.r * 1.02,
    ): boolean => {
      if (Math.hypot(x - s.x, z - s.z) > maxDist) return false;
      if (Math.abs(x) > MAP_HALF_M - 80 || Math.abs(z) > MAP_HALF_M - 80) return false;
      const obb = makeObb(x, z, w, d, rot);
      if (river.distance(x, z) < river.halfWidth(z) + obb.rad + 10) return false;
      if (sqObb && obbsOverlap(obb, sqObb, 0)) return false;
      if (obbHitsRoad(obb, localSegs, roadClear)) return false;
      for (const other of localObbs) if (obbsOverlap(obb, other, gap)) return false;
      localObbs.push(obb);
      out.push(tower !== undefined ? { x, z, w, d, h, rot, kind, tower } : { x, z, w, d, h, rot, kind });
      return true;
    };

    const spec = (kind: number): [number, number, number] => {
      switch (kind) {
        case 1: return [rng.range(8, 12), rng.range(12, 22), rng.range(5, 7.5)];
        case 2: return [rng.range(11, 14), rng.range(24, 36), rng.range(13, 16)];
        case 3: return [rng.range(10, 15), rng.range(14, 22), rng.range(4.5, 7.5)];
        case 4: return [rng.range(30, 40), rng.range(36, 56), rng.range(7, 10)];
        case 5: return [rng.range(13, 15), rng.range(24, 30), 14];
        case 6: return [rng.range(14, 18), rng.range(22, 30), rng.range(27, 33)];
        case 7: return [rng.range(9, 12), rng.range(14, 20), rng.range(9.5, 10.5)];
        default: return [rng.range(8, 11), rng.range(9, 12), rng.range(6.5, 8.5)];
      }
    };

    const placeChurch = (p: TownPlan): boolean => {
      const [w, d, h] = spec(5);
      const rotU = Math.atan2(p.ux, p.uz);
      const rotP = Math.atan2(p.px, p.pz);
      const sides: [number, number, number][] = [
        [p.sqX + p.px * (p.sqHalf + w * 0.5 + 9), p.sqZ + p.pz * (p.sqHalf + w * 0.5 + 9), rotU],
        [p.sqX - p.px * (p.sqHalf + w * 0.5 + 9), p.sqZ - p.pz * (p.sqHalf + w * 0.5 + 9), rotU],
        [p.sqX + p.ux * (p.sqHalf + w * 0.5 + 9), p.sqZ + p.uz * (p.sqHalf + w * 0.5 + 9), rotP],
        [p.sqX - p.ux * (p.sqHalf + w * 0.5 + 9), p.sqZ - p.uz * (p.sqHalf + w * 0.5 + 9), rotP],
      ];
      for (const [cx, cz, r] of sides) {
        if (tryAdd(cx, cz, w, d, h, r, 5, 30, 3.5, 1.2)) return true;
      }
      for (let t = 0; t < 200; t++) {
        const a = rng.range(0, Math.PI * 2);
        const rad = rng.range(p.sqHalf + 15, p.sqHalf + 90);
        const cx = p.sqX + Math.cos(a) * rad;
        const cz = p.sqZ + Math.sin(a) * rad;
        if (tryAdd(cx, cz, w, d, h, nearestRoadRot(localSegs, cx, cz, rotU), 5, 30, 3.5, 1.2)) return true;
      }
      return false;
    };

    const walkSegs = (
      segs: RoadSeg[], stepMin: number, stepMax: number, maxCount: number,
      pickKind: (x: number, z: number) => number | null,
      edgeMin = 4.0, edgeMax = 5.8,
    ): number => {
      let added = 0;
      for (const g of segs) {
        if (added >= maxCount) break;
        for (let t = rng.range(4, 12); t < g.len && added < maxCount; t += rng.range(stepMin, stepMax)) {
          const px = g.ax + g.dx * t;
          const pz = g.az + g.dz * t;
          if (Math.hypot(px - s.x, pz - s.z) > s.r) continue;
          const rot = Math.atan2(g.dx, g.dz);
          for (const side of [-1, 1]) {
            if (added >= maxCount) break;
            const kind = pickKind(px, pz);
            if (kind === null) continue;
            const [w, d, h] = spec(kind);
            const off = w * 0.5 + rng.range(edgeMin, edgeMax);
            const x = px - g.dz * off * side;
            const z = pz + g.dx * off * side;
            if (tryAdd(x, z, w, d, h, rot, kind)) added++;
          }
        }
      }
      return added;
    };

    if (s.kind === 'village') {
      const target = rng.int(20, 32);
      const streetCap = Math.floor(target * 0.72);
      let placed = walkSegs(localSegs, 16, 24, streetCap, () => (rng.next() < 0.84 ? 0 : 1), 4.2, 6.0);
      for (let tries = 0; placed < target && tries < 400; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(s.r * 0.25, s.r * 0.96);
        const x = s.x + Math.cos(a) * r;
        const z = s.z + Math.sin(a) * r;
        const kind = rng.next() < 0.45 ? 1 : 0;
        const [w, d, h] = spec(kind);
        if (tryAdd(x, z, w, d, h, nearestRoadRot(localSegs, x, z, rng.range(0, Math.PI)), kind, undefined, 4.0, 1.5)) placed++;
      }
      for (let tries = 0; placed < 18 && tries < 400; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(s.r * 0.15, s.r * 0.98);
        const x = s.x + Math.cos(a) * r;
        const z = s.z + Math.sin(a) * r;
        const [w, d, h] = spec(0);
        if (tryAdd(x, z, w, d, h, nearestRoadRot(localSegs, x, z, 0), 0, undefined, 3.5, 1.0)) placed++;
      }
      continue;
    }

    if (s.kind === 'smallTown' && plan) {
      const target = rng.int(82, 100);
      let placed = placeChurch(plan) ? 1 : 0;
      const byCenter = [...localSegs].sort((a, b) => {
        const da = Math.hypot((a.ax + a.bx) * 0.5 - plan.sqX, (a.az + a.bz) * 0.5 - plan.sqZ);
        const db = Math.hypot((b.ax + b.bx) * 0.5 - plan.sqX, (b.az + b.bz) * 0.5 - plan.sqZ);
        return da - db;
      });
      // central square & main streets: terraced houses (7) and shops (3)
      placed += walkSegs(byCenter, 16, 22, Math.floor(target * 0.42), (x, z) => {
        if (Math.hypot(x - plan.sqX, z - plan.sqZ) > s.r * 0.56) return null;
        return rng.next() < 0.6 ? 7 : 3;
      }, 4.0, 5.8);
      // a few blocks of flats (2)
      const flatTarget = rng.int(4, 7);
      let flats = 0;
      flats += walkSegs(byCenter, 34, 48, flatTarget, (x, z) => {
        const d = Math.hypot(x - s.x, z - s.z);
        return d > s.r * 0.35 && d < s.r * 0.8 ? 2 : null;
      }, 4.5, 6.0);
      for (let tries = 0; flats < flatTarget && tries < 200; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(s.r * 0.35, s.r * 0.78);
        const x = s.x + Math.cos(a) * r;
        const z = s.z + Math.sin(a) * r;
        const [w, d, h] = spec(2);
        if (tryAdd(x, z, w, d, h, nearestRoadRot(localSegs, x, z, 0), 2, undefined, 4.0, 1.5)) flats++;
      }
      placed += flats;
      // outer streets: detached houses (0), occasional shops (3) and sheds (1)
      placed += walkSegs(byCenter, 15, 22, target - placed, (x, z) => {
        const d = Math.hypot(x - s.x, z - s.z);
        if (d < s.r * 0.55 && rng.next() < 0.2) return 3;
        return d > s.r * 0.55 && rng.next() < 0.14 ? 1 : 0;
      }, 4.0, 6.0);
      // infill lots if street length fell short
      for (let tries = 0; placed < Math.max(78, target) && tries < 900; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(s.r * 0.18, s.r * 0.95);
        const x = s.x + Math.cos(a) * r;
        const z = s.z + Math.sin(a) * r;
        const kind = r < s.r * 0.45 ? (rng.next() < 0.6 ? 7 : 3) : (rng.next() < 0.85 ? 0 : 1);
        const [w, d, h] = spec(kind);
        if (tryAdd(x, z, w, d, h, nearestRoadRot(localSegs, x, z, 0), kind, undefined, 3.8, 1.2)) placed++;
      }
      continue;
    }

    if (s.kind === 'town' && plan) {
      const target = rng.int(205, 235);
      let placed = placeChurch(plan) ? 1 : 0;
      const inIndustrial = (x: number, z: number) => Math.hypot(x - plan.indX, z - plan.indZ) < plan.indR;
      const fallbackRot = Math.atan2(plan.ux, plan.uz);

      // industrial area at one edge: warehouses (4) + sheds/garages (1)
      const whTarget = rng.int(5, 8);
      let whPlaced = 0;
      for (let tries = 0; whPlaced < whTarget && tries < 400; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(0, plan.indR * 0.92);
        const x = plan.indX + Math.cos(a) * r;
        const z = plan.indZ + Math.sin(a) * r;
        const [w, d, h] = spec(4);
        if (tryAdd(x, z, w, d, h, nearestRoadRot(localSegs, x, z, fallbackRot), 4, undefined, 4.5, 2.0)) whPlaced++;
      }
      placed += whPlaced;
      for (let i = 0, tries = 0; i < 3 && tries < 120; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(15, plan.indR * 0.9);
        const x = plan.indX + Math.cos(a) * r;
        const z = plan.indZ + Math.sin(a) * r;
        const [w, d, h] = spec(1);
        if (tryAdd(x, z, w, d, h, nearestRoadRot(localSegs, x, z, fallbackRot), 1, undefined, 4.0, 1.5)) {
          i++;
          placed++;
        }
      }

      // 4-8 tower blocks (6) in the mid-outer ring
      const towerTarget = rng.int(5, 7);
      let towers = 0;
      for (let tries = 0; towers < towerTarget && tries < 500; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(180, 410);
        const x = s.x + Math.cos(a) * r;
        const z = s.z + Math.sin(a) * r;
        if (inIndustrial(x, z) || Math.hypot(x - plan.sqX, z - plan.sqZ) < 110) continue;
        const [w, d, h] = spec(6);
        if (tryAdd(x, z, w, d, h, nearestRoadRot(localSegs, x, z, fallbackRot), 6, undefined, 4.5, 2.5)) towers++;
      }
      placed += towers;

      // perimeter ring of blocks of flats (2)
      const byCenter = [...localSegs].sort((a, b) => {
        const da = Math.hypot((a.ax + a.bx) * 0.5 - plan.sqX, (a.az + a.bz) * 0.5 - plan.sqZ);
        const db = Math.hypot((b.ax + b.bx) * 0.5 - plan.sqX, (b.az + b.bz) * 0.5 - plan.sqZ);
        return da - db;
      });
      const flatTarget = rng.int(18, 26);
      let flats = walkSegs(byCenter, 36, 52, Math.floor(flatTarget * 0.65), (x, z) => {
        if (inIndustrial(x, z)) return null;
        const dist = Math.hypot(x - s.x, z - s.z);
        return dist > 220 && dist < 430 ? 2 : null;
      }, 4.5, 6.0);
      for (let tries = 0; flats < flatTarget && tries < 450; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(220, 440);
        const x = s.x + Math.cos(a) * r;
        const z = s.z + Math.sin(a) * r;
        if (inIndustrial(x, z) || Math.hypot(x - plan.sqX, z - plan.sqZ) < 130) continue;
        const [w, d, h] = spec(2);
        if (tryAdd(x, z, w, d, h, nearestRoadRot(localSegs, x, z, fallbackRot), 2, undefined, 4.2, 2.0)) flats++;
      }
      placed += flats;

      // dense town centre along streets: terraced houses (7) and shops (3)
      const centreCap = Math.floor(target * 0.45);
      placed += walkSegs(byCenter, 15, 21, centreCap, (x, z) => {
        if (inIndustrial(x, z)) return null;
        const nearSq = Math.hypot(x - plan.sqX, z - plan.sqZ) < 235;
        const nearRiverHub = Math.hypot(x - s.x, z - s.z) < 210;
        if (!nearSq && !nearRiverHub) return null;
        return rng.next() < 0.6 ? 7 : 3;
      }, 3.8, 5.6);

      // outer residential edges along streets: detached houses (0) and occasional sheds (1)
      placed += walkSegs(byCenter, 15, 22, target - placed, (x, z) => {
        if (inIndustrial(x, z)) return null;
        return rng.next() < 0.88 ? 0 : 1;
      }, 4.0, 6.0);

      // infill inner-block and outer residential plots up to target
      for (let tries = 0; placed < target && tries < 1800; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(60, s.r * 0.96);
        const x = s.x + Math.cos(a) * r;
        const z = s.z + Math.sin(a) * r;
        if (inIndustrial(x, z)) continue;
        const nearCentre = Math.hypot(x - plan.sqX, z - plan.sqZ) < 210;
        const kind = nearCentre ? (rng.next() < 0.6 ? 7 : 3) : (rng.next() < 0.88 ? 0 : 1);
        const [w, d, h] = spec(kind);
        if (tryAdd(x, z, w, d, h, nearestRoadRot(localSegs, x, z, fallbackRot), kind, undefined, 3.8, 1.2)) placed++;
      }
    }
  }
  return out;
}

export function onAnyRoad(roads: Polyline[], x: number, z: number, radius: number): boolean {
  for (const road of roads) {
    for (let k = 1; k < road.length; k++) {
      const [ax, az] = road[k - 1]!;
      const [bx, bz] = road[k]!;
      if (Math.min(ax, bx) - radius > x || Math.max(ax, bx) + radius < x) continue;
      if (Math.min(az, bz) - radius > z || Math.max(az, bz) + radius < z) continue;
      if (segDist(x, z, ax, az, bx, bz) < radius) return true;
    }
  }
  return false;
}

export function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}
