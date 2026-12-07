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
  kind: 'town' | 'village';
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
  /** 0 = house, 1 = barn/shed, 2 = block of flats */
  kind: number;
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

/** Five objectives (a river town in the middle, two on each bank) plus scattered villages. */
export function placeSettlements(rng: Rng, river: River): Settlement[] {
  const out: Settlement[] = [];
  const names = [...NAMES];
  const takeName = () => names.splice(rng.int(0, names.length - 1), 1)[0] ?? 'Osada';

  const cz = rng.range(-700, 700);
  out.push({ name: 'Mostki', x: river.x(cz), z: cz, r: 330, kind: 'town', objective: true, h: 0 });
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

/** Houses along the streets inside each settlement, then a few farmsteads and blocks of flats. */
export function placeBuildings(rng: Rng, settlements: Settlement[], roads: Polyline[], river: River): Building[] {
  const out: Building[] = [];
  const clearOf = (x: number, z: number, r: number) => {
    if (river.distance(x, z) < river.halfWidth(z) + 18) return false;
    for (const b of out) if (Math.abs(b.x - x) < r + 7 && Math.abs(b.z - z) < r + 7 && Math.hypot(b.x - x, b.z - z) < r + 6) return false;
    return true;
  };
  for (const s of settlements) {
    const target = s.kind === 'town' ? 120 : Math.round(s.r / 5.5);
    let placed = 0;
    for (const road of roads) {
      for (let k = 1; k < road.length && placed < target; k++) {
        const [ax, az] = road[k - 1]!;
        const [bx, bz] = road[k]!;
        const len = Math.hypot(bx - ax, bz - az);
        const dx = (bx - ax) / len;
        const dz = (bz - az) / len;
        for (let t = 0; t < len && placed < target; t += rng.range(17, 26)) {
          const px = ax + dx * t;
          const pz = az + dz * t;
          if (Math.hypot(px - s.x, pz - s.z) > s.r) continue;
          for (const side of [-1, 1]) {
            const off = rng.range(13, 17);
            const x = px - dz * off * side;
            const z = pz + dx * off * side;
            if (!clearOf(x, z, 6) || onAnyRoad(roads, x, z, 9)) continue;
            const flats = s.kind === 'town' && Math.hypot(x - s.x, z - s.z) < s.r * 0.45 && rng.next() < 0.3;
            out.push({
              x, z, rot: Math.atan2(dx, dz), kind: flats ? 2 : 0,
              w: flats ? 12 : rng.range(8, 11), d: flats ? 26 : rng.range(9, 12), h: flats ? 12 : rng.range(5.5, 7.5),
            });
            placed++;
          }
        }
      }
    }
    // farmsteads and sheds on the outskirts
    const extra = Math.round(target * 0.35);
    for (let i = 0, tries = 0; i < extra && tries < 300; tries++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(s.r * 0.3, s.r * 1.05);
      const x = s.x + Math.cos(a) * r;
      const z = s.z + Math.sin(a) * r;
      if (!clearOf(x, z, 8) || onAnyRoad(roads, x, z, 12)) continue;
      const barn = rng.next() < 0.45;
      out.push({ x, z, rot: rng.range(0, Math.PI), kind: barn ? 1 : 0, w: barn ? rng.range(10, 14) : rng.range(8, 10), d: barn ? rng.range(18, 26) : rng.range(9, 11), h: barn ? rng.range(6, 8) : rng.range(5.5, 7) });
      i++;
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
