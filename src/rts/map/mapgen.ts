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

/** Straight road run (m) in line with a merged deck at each end. */
const BRIDGE_APPROACH_M = 25;
/** Length (m) of the street a bridge gets on a bank no road leads to. */
const FAR_BANK_STREET_M = 90;

/** A bridge spans every stretch of road that crosses the river channel. */
export function findBridges(roads: Polyline[], river: River): Bridge[] {
  const bridges: Bridge[] = [];
  // every road crossing and the bridge it uses: [road, entry vertex, exit vertex, bridge]
  const crossings: Array<[Polyline, number, number, Bridge]> = [];
  const merged = new Set<Bridge>();
  const wetAt = (x: number, z: number) => river.distance(x, z) < river.halfWidth(z) + 9;
  for (const road of roads) {
    let kIn = 0;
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
          kIn = k;
        } else if (!wet && inside) {
          inside = false;
          const len = Math.hypot(x - sx, z - sz);
          const ex = (x - sx) / len;
          const ez = (z - sz) / len;
          // two roads (or one road listed twice) crossing at the same place share one bridge
          const mx = (sx + x) / 2;
          const mz = (sz + z) / 2;
          const twin = bridges.find((b) => Math.hypot((b.ax + b.bx) / 2 - mx, (b.az + b.bz) / 2 - mz) < 12);
          if (twin) {
            crossings.push([road, kIn, k, twin]);
            continue;
          }
          const nb: Bridge = { ax: sx - ex * 6, az: sz - ez * 6, bx: x + ex * 6, bz: z + ez * 6, deckY: 2.6 };
          const fan = bridges.find((b) => fansFrom(b, nb));
          if (fan) {
            // two decks spreading from one bank point (a V): one straight deck between them instead
            mergeFan(fan, nb, wetAt);
            merged.add(fan);
            crossings.push([road, kIn, k, fan]);
          } else {
            bridges.push(nb);
            crossings.push([road, kIn, k, nb]);
          }
        }
      }
    }
  }
  // roads over a merged deck are bent onto it (last crossing of a road first, so indices stay valid)
  for (let i = crossings.length - 1; i >= 0; i--) {
    const [road, k0, k1, b] = crossings[i]!;
    if (!merged.has(b)) continue;
    const [px, pz] = road[k0 - 1] ?? road[k0]!;
    const aFirst = Math.hypot(b.ax - px, b.az - pz) <= Math.hypot(b.bx - px, b.bz - pz);
    const [n0, n1]: [number, number][] = aFirst ? [[b.ax, b.az], [b.bx, b.bz]] : [[b.bx, b.bz], [b.ax, b.az]];
    // straight approaches in line with the deck, so the road does not turn sharply at the bridge ends
    const len = Math.hypot(n1[0] - n0[0], n1[1] - n0[1]);
    const ux = (n1[0] - n0[0]) / len;
    const uz = (n1[1] - n0[1]) / len;
    const before: [number, number] = [n0[0] - ux * BRIDGE_APPROACH_M, n0[1] - uz * BRIDGE_APPROACH_M];
    const after: [number, number] = [n1[0] + ux * BRIDGE_APPROACH_M, n1[1] + uz * BRIDGE_APPROACH_M];
    // drop road vertices that would fold back next to the approaches
    let lo = k0;
    // (and any left out in the river, where the road used to cross before the decks were merged)
    const drop = (q: [number, number], n: [number, number]) =>
      Math.hypot(q[0] - n[0], q[1] - n[1]) < BRIDGE_APPROACH_M * 1.6 || river.distance(q[0], q[1]) < river.halfWidth(q[1]) + 4;
    while (lo > 0 && drop(road[lo - 1]!, n0)) lo--;
    let hi = k1;
    while (hi < road.length && drop(road[hi]!, n1)) hi++;
    // a road that started or ended out in the river (a town centre on the water) now starts at the deck
    const run: [number, number][] = [...(lo > 0 ? [before] : []), n0, n1, ...(hi < road.length ? [after] : [])];
    road.splice(lo, hi - lo, ...run);
  }
  return finishHalves(straightenHalves(bridges), roads, wetAt);
}

/**
 * A town whose centre sits on the river, with every road leaving it to the same bank, has only half a
 * bridge: a pier that ends mid-river. The deck is carried straight on to the other bank, where it gets
 * a short street so that houses stand there too.
 */
function finishHalves(bridges: Bridge[], roads: Polyline[], wetAt: (x: number, z: number) => boolean): Bridge[] {
  return bridges.flatMap((b, i) => {
    for (const [ix, iz, ox, oz, first] of [[b.ax, b.az, b.bx, b.bz, true], [b.bx, b.bz, b.ax, b.az, false]] as const) {
      if (!wetAt(ix, iz) || wetAt(ox, oz)) continue;
      const met = bridges.filter((o, j) => j !== i && distToSpan(o, ix, iz) < 14);
      // a whole bridge right beside it, from the same landing: the pier is one deck too many
      if (met.some((o) => !wetAt(o.ax, o.az) && !wetAt(o.bx, o.bz) && Math.min(Math.hypot(o.ax - ox, o.az - oz), Math.hypot(o.bx - ox, o.bz - oz)) < 20)) return [];
      if (met.length > 0) continue;
      const len = Math.hypot(ix - ox, iz - oz);
      const ux = (ix - ox) / len;
      const uz = (iz - oz) / len;
      let t = 0;
      while (t < 200 && wetAt(ix + ux * t, iz + uz * t)) t += 3;
      if (t >= 200) continue;
      const end: [number, number] = [ix + ux * (t + 6), iz + uz * (t + 6)];
      const street: Polyline = [];
      for (let d = 0; d <= FAR_BANK_STREET_M; d += 15) {
        const x = end[0] + ux * d;
        const z = end[1] + uz * d;
        if (wetAt(x, z) || Math.max(Math.abs(x), Math.abs(z)) > MAP_HALF_M - 60) break;
        street.push([x, z]);
      }
      if (street.length > 1) roads.push([[ix, iz], ...street]);
      return first ? { ...b, ax: end[0], az: end[1] } : { ...b, bx: end[0], bz: end[1] };
    }
    return b;
  });
}

/** Distance (m) from a point to a bridge's centre line. */
function distToSpan(b: Bridge, x: number, z: number): number {
  return segDist(x, z, b.ax, b.az, b.bx, b.bz);
}

/**
 * Turns `fan` into one straight deck from the shared bank point toward the middle of both far ends,
 * running on until it is 6 m past the far bank (as a found crossing does).
 */
function mergeFan(fan: Bridge, other: Bridge, wetAt: (x: number, z: number) => boolean): void {
  const fe: [number, number][] = [[fan.ax, fan.az], [fan.bx, fan.bz]];
  const oe: [number, number][] = [[other.ax, other.az], [other.bx, other.bz]];
  let best: [number, number, number] = [0, 0, Infinity];
  for (let a = 0; a < 2; a++) {
    for (let c = 0; c < 2; c++) {
      const d = Math.hypot(fe[a]![0] - oe[c]![0], fe[a]![1] - oe[c]![1]);
      if (d < best[2]) best = [a, c, d];
    }
  }
  const [a, c] = best;
  const jx = (fe[a]![0] + oe[c]![0]) / 2;
  const jz = (fe[a]![1] + oe[c]![1]) / 2;
  const mx = (fe[1 - a]![0] + oe[1 - c]![0]) / 2;
  const mz = (fe[1 - a]![1] + oe[1 - c]![1]) / 2;
  const len = Math.hypot(mx - jx, mz - jz);
  const ux = (mx - jx) / len;
  const uz = (mz - jz) / len;
  let t = 0;
  let seenWet = false;
  while (t < len + 200) {
    const wet = wetAt(jx + ux * t, jz + uz * t);
    if (wet) seenWet = true;
    else if (seenWet) break;
    t += 3;
  }
  const far: [number, number] = [jx + ux * (t + 6), jz + uz * (t + 6)];
  const near: [number, number] = [jx, jz];
  const ends: [number, number][] = [];
  ends[a] = near;
  ends[1 - a] = far;
  fan.ax = ends[0]![0];
  fan.az = ends[0]![1];
  fan.bx = ends[1]![0];
  fan.bz = ends[1]![1];
}

/** Two crossings that start from the same point on one bank and spread to the other (a V of decks). */
function fansFrom(p: Bridge, q: Bridge): boolean {
  const pe: [number, number][] = [[p.ax, p.az], [p.bx, p.bz]];
  const qe: [number, number][] = [[q.ax, q.az], [q.bx, q.bz]];
  for (let a = 0; a < 2; a++) {
    for (let c = 0; c < 2; c++) {
      if (Math.hypot(pe[a]![0] - qe[c]![0], pe[a]![1] - qe[c]![1]) >= 16) continue;
      const [jx, jz] = pe[a]!;
      const po = pe[1 - a]!;
      const qo = qe[1 - c]!;
      // both other ends on the same side of the shared point: a V, not two halves in a row
      if ((po[0] - jx) * (qo[0] - jx) + (po[1] - jz) * (qo[1] - jz) > 0) return true;
    }
  }
  return false;
}

/**
 * A town whose centre sits on the river sends roads out both ways, so its crossing is found as two
 * half bridges that meet mid-river. They used to meet at an angle and overlap there, an X of decks.
 * Each such pair is laid on one straight line through the meeting point (still two halves, in the
 * same order, so pathing, damage and mission bridge indices work as before) and overlaps by 6 m.
 */
function straightenHalves(bridges: Bridge[]): Bridge[] {
  const out = [...bridges];
  const done = new Set<number>();
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      if (done.has(i) || done.has(j)) continue;
      const p = out[i]!;
      const q = out[j]!;
      const pe: [number, number][] = [[p.ax, p.az], [p.bx, p.bz]];
      const qe: [number, number][] = [[q.ax, q.az], [q.bx, q.bz]];
      let best: [number, number, number] | null = null; // [inner end of p, inner end of q, distance]
      for (let a = 0; a < 2; a++) {
        for (let c = 0; c < 2; c++) {
          const d = Math.hypot(pe[a]![0] - qe[c]![0], pe[a]![1] - qe[c]![1]);
          if (d < 16 && (!best || d < best[2])) best = [a, c, d];
        }
      }
      if (!best) continue;
      const [pi, qi] = best;
      const jx = (pe[pi]![0] + qe[qi]![0]) / 2;
      const jz = (pe[pi]![1] + qe[qi]![1]) / 2;
      const pout = pe[1 - pi]!;
      const qout = qe[1 - qi]!;
      // both halves must point away from the meeting point, to opposite banks
      if ((pout[0] - jx) * (qout[0] - jx) + (pout[1] - jz) * (qout[1] - jz) >= 0) continue;
      // the straight line joins the two bank ends (where the roads land); the halves meet at the
      // point of that line nearest the old meeting point
      const len = Math.hypot(qout[0] - pout[0], qout[1] - pout[1]);
      const ux = (qout[0] - pout[0]) / len;
      const uz = (qout[1] - pout[1]) / len;
      const tj = (jx - pout[0]) * ux + (jz - pout[1]) * uz;
      const at = (t: number): [number, number] => [pout[0] + ux * t, pout[1] + uz * t];
      const pNew: [number, number][] = [];
      pNew[1 - pi] = [pout[0], pout[1]];
      pNew[pi] = at(tj + 3);
      const qNew: [number, number][] = [];
      qNew[1 - qi] = [qout[0], qout[1]];
      qNew[qi] = at(tj - 3);
      out[i] = { ax: pNew[0]![0], az: pNew[0]![1], bx: pNew[1]![0], bz: pNew[1]![1], deckY: p.deckY };
      out[j] = { ax: qNew[0]![0], az: qNew[0]![1], bx: qNew[1]![0], bz: qNew[1]![1], deckY: q.deckY };
      done.add(i);
      done.add(j);
    }
  }
  return out;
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
  /** access street into the industrial zone (towns) */
  indStreet?: Polyline | null;
  /** cul-de-sac of the housing estate (towns) */
  estateStreet?: Polyline | null;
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

function makeSeg(ax: number, az: number, bx: number, bz: number): RoadSeg {
  const len = Math.hypot(bx - ax, bz - az) || 1;
  return {
    ax, az, bx, bz, dx: (bx - ax) / len, dz: (bz - az) / len, len,
    minX: Math.min(ax, bx), maxX: Math.max(ax, bx), minZ: Math.min(az, bz), maxZ: Math.max(az, bz),
  };
}

/** Parameter t along a->b where it crosses c->d (both as 0..1 segments), or -1. */
function segCross(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): number {
  const rx = bx - ax;
  const rz = bz - az;
  const sx = dx - cx;
  const sz = dz - cz;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return -1;
  const t = ((cx - ax) * sz - (cz - az) * sx) / den;
  const u = ((cx - ax) * rz - (cz - az) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : -1;
}

function nearestOnSegs(segs: RoadSeg[], x: number, z: number): { x: number; z: number; d: number } | null {
  let best: { x: number; z: number; d: number } | null = null;
  for (const g of segs) {
    const t = Math.max(0, Math.min(1, ((x - g.ax) * g.dx + (z - g.az) * g.dz) / g.len));
    const qx = g.ax + g.dx * t * g.len;
    const qz = g.az + g.dz * t * g.len;
    const d = Math.hypot(x - qx, z - qz);
    if (!best || d < best.d) best = { x: qx, z: qz, d };
  }
  return best;
}

const STREET_STEP = 22;

/**
 * Grows one street from (x0, z0): a gentle random bend per step, stopping at water, the town edge, a
 * crossing (joins the street it meets) or when it would run alongside another street.
 */
function growStreet(
  rng: Rng, river: River, cx: number, cz: number, maxR: number, all: RoadSeg[],
  x0: number, z0: number, heading: number, maxLen: number, bendy: number,
): Polyline | null {
  const pts: Polyline = [[x0, z0]];
  let x = x0;
  let z = z0;
  let h = heading;
  const drift = rng.range(-0.06, 0.06) * bendy;
  let trav = 0;
  while (trav < maxLen) {
    h += drift + rng.range(-0.05, 0.05) * bendy;
    const hx = Math.cos(h);
    const hz = Math.sin(h);
    const nx = x + hx * STREET_STEP;
    const nz = z + hz * STREET_STEP;
    if (Math.hypot(nx - cx, nz - cz) > maxR || river.distance(nx, nz) < river.halfWidth(nz) + 22 || Math.abs(nx) > MAP_HALF_M - 40 || Math.abs(nz) > MAP_HALF_M - 40) break;
    let joinT = -1;
    let stop = false;
    if (trav >= 30) {
      for (const g of all) {
        if (g.maxX + 24 < Math.min(x, nx) || g.minX - 24 > Math.max(x, nx) || g.maxZ + 24 < Math.min(z, nz) || g.minZ - 24 > Math.max(z, nz)) continue;
        const t = segCross(x, z, nx, nz, g.ax, g.az, g.bx, g.bz);
        if (t >= 0 && (joinT < 0 || t < joinT)) joinT = t;
        if (joinT < 0) {
          const d = segDist(nx, nz, g.ax, g.az, g.bx, g.bz);
          if (d < 20 && Math.abs(g.dx * hx + g.dz * hz) > 0.8) { stop = true; break; }
        }
      }
    }
    if (stop && joinT < 0) break;
    if (joinT >= 0) {
      pts.push([x + (nx - x) * joinT, z + (nz - z) * joinT]);
      trav += STREET_STEP * joinT;
      break;
    }
    pts.push([nx, nz]);
    x = nx;
    z = nz;
    trav += STREET_STEP;
  }
  return trav >= 50 ? pts : null;
}

/**
 * Generates the streets of small and medium towns: a ring round the market square, 2-4 gently bent
 * streets radiating from it, then short side streets (dead ends or links, one quarter laid out as a
 * small grid). Streets nobody built along are cut away later by pruneEmptyStreets.
 */
export function placeTownStreets(
  rng: Rng, settlements: Settlement[], roads: Polyline[], river: River, variant = 0,
): { streets: Polyline[]; plans: Map<Settlement, TownPlan> } {
  const segs = toRoadSegs(roads);
  const streets: Polyline[] = [];
  const plans = new Map<Settlement, TownPlan>();
  // `variant` skips that many draws first: a different (equally valid) layout for the same seed
  for (let skip = variant; skip > 0; skip--) rng.next();

  for (const s of settlements) {
    if (s.kind === 'village') continue;
    const town = s.kind === 'town';
    const [ux, uz] = mainRoadDir(segs, s.x, s.z, town);
    const px = -uz;
    const pz = ux;
    let sqX: number;
    let sqZ: number;
    let sqHalf: number;
    let indX = s.x;
    let indZ = s.z;
    let indR = 0;

    if (!town) {
      sqHalf = rng.range(22, 28);
      const sqSide = rng.next() < 0.5 ? 1 : -1;
      sqX = s.x + px * sqSide * (sqHalf + 5);
      sqZ = s.z + pz * sqSide * (sqHalf + 5);
    } else {
      const block = rng.range(72, 88);
      sqHalf = rng.range(24, 29);
      const bank = rng.next() < 0.5 ? -1 : 1;
      let [bxDir, bzDir] = Math.abs(ux) >= Math.abs(px) ? [ux, uz] : [px, pz];
      if (bxDir * bank < 0) { bxDir = -bxDir; bzDir = -bzDir; }
      sqX = s.x;
      sqZ = s.z;
      for (let mult = 1.5; mult <= 3.5; mult += 0.5) {
        let tx = s.x + bxDir * block * mult;
        let tz = s.z + bzDir * block * mult;
        // pull the square onto the main road: it sits on the road's side nearest the target
        const n = nearestOnSegs(segs, tx, tz);
        if (n && n.d < 140) {
          const nx = n.d > 1 ? (tx - n.x) / n.d : px;
          const nz = n.d > 1 ? (tz - n.z) / n.d : pz;
          tx = n.x + nx * (sqHalf + 8);
          tz = n.z + nz * (sqHalf + 8);
        }
        if (river.distance(tx, tz) >= river.halfWidth(tz) + block * 0.9) {
          sqX = tx;
          sqZ = tz;
          break;
        }
      }
      const baseAng = Math.atan2(s.z - sqZ, s.x - sqX);
      indX = s.x - bxDir * s.r * 0.65;
      indZ = s.z - bzDir * s.r * 0.65;
      for (const off of [0, 0.35, -0.35, 0.7, -0.7, 2.2, -2.2]) {
        const ix = s.x + Math.cos(baseAng + off) * s.r * 0.65;
        const iz = s.z + Math.sin(baseAng + off) * s.r * 0.65;
        if (river.distance(ix, iz) >= river.halfWidth(iz) + 185 && Math.hypot(ix - sqX, iz - sqZ) >= 310) {
          indX = ix;
          indZ = iz;
          break;
        }
      }
      indR = 165;
    }
    const plan: TownPlan = { settlement: s, ux, uz, px, pz, sqX, sqZ, sqHalf, indX, indZ, indR };
    plans.set(s, plan);

    const maxR = s.r * 0.88;
    const all = segs.filter((g) => g.maxX >= s.x - s.r - 120 && g.minX <= s.x + s.r + 120 && g.maxZ >= s.z - s.r - 120 && g.minZ <= s.z + s.r + 120);
    const junctions: [number, number][] = [];
    const add = (pl: Polyline): void => {
      streets.push(pl);
      for (let k = 1; k < pl.length; k++) all.push(makeSeg(pl[k - 1]![0], pl[k - 1]![1], pl[k]![0], pl[k]![1]));
    };

    // ring round the market square
    const ringH = sqHalf + 5;
    const corner = (a: number, b: number): [number, number] => [sqX + ux * a + px * b, sqZ + uz * a + pz * b];
    const ringPts = [corner(-ringH, -ringH), corner(ringH, -ringH), corner(ringH, ringH), corner(-ringH, ringH)];
    for (let k = 0; k < 4; k++) {
      const a = ringPts[k]!;
      const b = ringPts[(k + 1) % 4]!;
      for (const run of clipStreetToLand(a[0], a[1], b[0], b[1], s.x, s.z, maxR, river, segs)) add(run);
    }

    // radial streets from the square, bending gently
    const radialCount = town ? rng.int(3, 4) : rng.int(2, 3);
    const baseAng = Math.atan2(uz, ux) + (rng.next() < 0.5 ? 0 : Math.PI);
    const radials: Polyline[] = [];
    const slots = [0, 1, 2, 3].map((k) => ({ k, r: rng.next() })).sort((p, q) => p.r - q.r).slice(0, radialCount);
    for (const { k } of slots) {
      const ang = baseAng + (k * Math.PI) / 2 + rng.range(-0.45, 0.45);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      // exit the ring box along the heading
      const lx = ca * ux + sa * uz;
      const lz = ca * px + sa * pz;
      const edge = ringH / Math.max(Math.abs(lx), Math.abs(lz), 0.2);
      const pl = growStreet(rng, river, s.x, s.z, maxR, all, sqX + ca * edge, sqZ + sa * edge, ang, town ? rng.range(230, 400) : rng.range(130, 230), 1);
      if (pl) { add(pl); radials.push(pl); junctions.push(pl[0]!); }
    }

    // side streets: from the through roads, then from the radials, then short lanes off those
    const gridAng = rng.range(0, Math.PI * 2);
    const inGrid = (x: number, z: number): boolean => {
      if (!town || Math.hypot(x - s.x, z - s.z) > s.r * 0.8) return false;
      let d = Math.atan2(z - s.z, x - s.x) - gridAng;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      return Math.abs(d) < Math.PI / 4;
    };
    const created: Polyline[] = [];
    const branchFrom = (parents: Polyline[], total: number, lenMin: number, lenMax: number, spaceMin: number, spaceMax: number, perParent: number): Polyline[] => {
      const made: Polyline[] = [];
      const order = parents.map((pl) => ({ pl, r: rng.next() })).sort((p, q) => p.r - q.r).map((o) => o.pl);
      for (const pl of order) {
        let produced = 0;
        let acc = rng.range(15, spaceMax);
        for (let k = 1; k < pl.length && made.length < total && produced < perParent; k++) {
          const [ax, az] = pl[k - 1]!;
          const [bx, bz] = pl[k]!;
          const len = Math.hypot(bx - ax, bz - az);
          if (len < 1) continue;
          const tx = (bx - ax) / len;
          const tz = (bz - az) / len;
          while (acc < len && made.length < total && produced < perParent) {
            const x = ax + tx * acc;
            const z = az + tz * acc;
            const grid = inGrid(x, z);
            acc += grid ? rng.range(70, 90) : rng.range(spaceMin, spaceMax);
            if (Math.hypot(x - s.x, z - s.z) > maxR * 0.95) continue;
            if (junctions.some((j) => Math.hypot(j[0] - x, j[1] - z) < 40)) continue;
            if (Math.hypot(x - sqX, z - sqZ) < sqHalf + 30) continue;
            const both = rng.next() < 0.35;
            const first = rng.next() < 0.5 ? 1 : -1;
            for (const side of both ? [first, -first] : [first]) {
              const turn = grid ? 0 : rng.range(-0.4, 0.4);
              const heading = Math.atan2(tz, tx) + side * (Math.PI / 2 + turn);
              const sl = grid ? rng.range(90, 150) : rng.range(lenMin, lenMax);
              const pl2 = growStreet(rng, river, s.x, s.z, maxR, all, x, z, heading, sl, grid ? 0 : 1);
              if (pl2) {
                add(pl2);
                made.push(pl2);
                junctions.push([x, z]);
                produced++;
              }
            }
          }
          acc -= len;
        }
      }
      return made;
    };
    const through: Polyline[] = segs
      .filter((g) => g.maxX >= s.x - maxR && g.minX <= s.x + maxR && g.maxZ >= s.z - maxR && g.minZ <= s.z + maxR && Math.hypot((g.ax + g.bx) * 0.5 - s.x, (g.az + g.bz) * 0.5 - s.z) < maxR)
      .map((g) => [[g.ax, g.az], [g.bx, g.bz]] as Polyline);
    created.push(...branchFrom(through, town ? 7 : 3, 70, 200, 70, 140, 3));
    const lvl1 = branchFrom(radials, town ? 12 : 4, 60, 190, 55, 120, 4);
    created.push(...lvl1);
    if (town) created.push(...branchFrom([...created], 9, 50, 120, 50, 110, 2));

    if (town) {
      // industrial zone: a spur from the nearest road or street, running on into the hall cluster
      let nr: { x: number; z: number; d: number } | null = null;
      for (const g of all) {
        const q = nearestOnSegs([g], indX, indZ)!;
        if (nr && q.d >= nr.d) continue;
        let dry = river.distance(q.x, q.z) >= river.halfWidth(q.z) + 45;
        for (let k = 1; k <= 12 && dry; k++) {
          const x = q.x + ((indX - q.x) * k) / 12;
          const z = q.z + ((indZ - q.z) * k) / 12;
          if (river.distance(x, z) < river.halfWidth(z) + 22) dry = false;
        }
        if (dry) nr = q;
      }
      if (nr) {
        const toZone = Math.hypot(indX - nr.x, indZ - nr.z);
        const spur = growStreet(rng, river, s.x, s.z, s.r * 1.02, all, nr.x, nr.z, Math.atan2(indZ - nr.z, indX - nr.x), Math.max(70, toZone + indR * 0.7), 0.5);
        if (spur) { add(spur); plan.indStreet = spur; }
      }
      // housing estate: a cul-de-sac off a street near the town edge, away from the zone and the square
      const cands: [number, number, number][] = [];
      for (const pl of created) {
        for (const [x, z] of pl) {
          const d = Math.hypot(x - s.x, z - s.z);
          if (d < s.r * 0.4 || d > s.r * 0.8) continue;
          if (Math.hypot(x - indX, z - indZ) < indR + 60 || Math.hypot(x - sqX, z - sqZ) < 200) continue;
          cands.push([x, z, Math.atan2(z - s.z, x - s.x)]);
        }
      }
      for (let t = 0; t < 14 && cands.length > 0 && !plan.estateStreet; t++) {
        const [x, z, out] = cands[rng.int(0, cands.length - 1)]!;
        const lane = growStreet(rng, river, s.x, s.z, s.r * 0.98, all, x, z, out + rng.range(-0.5, 0.5), rng.range(150, 230), 0.6);
        if (lane) { add(lane); plan.estateStreet = lane; }
      }
    }
  }
  return { streets, plans };
}

/**
 * Cuts away town streets nobody built along: a street with building frontage (a building centre
 * within 25 m) along too little of its length is dropped, and dead-end tails are cut back to the last house.
 */
export function pruneEmptyStreets(streets: Polyline[], buildings: Building[], countryRoads: Polyline[]): Polyline[] {
  const CELL = 30;
  const grid = new Map<string, Building[]>();
  for (const b of buildings) {
    const key = `${Math.floor(b.x / CELL)},${Math.floor(b.z / CELL)}`;
    const list = grid.get(key);
    if (list) list.push(b);
    else grid.set(key, [b]);
  }
  const served = (x: number, z: number): boolean => {
    const ci = Math.floor(x / CELL);
    const cj = Math.floor(z / CELL);
    for (let j = cj - 1; j <= cj + 1; j++) {
      for (let i = ci - 1; i <= ci + 1; i++) {
        for (const b of grid.get(`${i},${j}`) ?? []) if (Math.hypot(b.x - x, b.z - z) <= 25 + 0.25 * Math.max(b.w, b.d)) return true;
      }
    }
    return false;
  };
  const SAMPLE = 8;
  interface Info { pl: Polyline; flags: boolean[]; keep: boolean; cum: number[] }
  const infos: Info[] = streets.map((pl) => {
    const cum = [0];
    for (let k = 1; k < pl.length; k++) cum.push(cum[k - 1]! + Math.hypot(pl[k]![0] - pl[k - 1]![0], pl[k]![1] - pl[k - 1]![1]));
    const total = cum[cum.length - 1]!;
    const flags: boolean[] = [];
    for (let d = 0; d <= total; d += SAMPLE) {
      const p = pointAtLength(pl, cum, d);
      flags.push(served(p[0], p[1]));
    }
    const frac = flags.filter(Boolean).length / Math.max(1, flags.length);
    return { pl, flags, keep: frac >= 0.45, cum };
  });
  const others = toRoadSegs([...countryRoads, ...infos.filter((i) => i.keep).map((i) => i.pl)]);
  const out: Polyline[] = [];
  for (const info of infos) {
    if (!info.keep) continue;
    const { pl, flags, cum } = info;
    const total = cum[cum.length - 1]!;
    // does an end join another street? then it stays (a junction is not a dead end)
    const first = flags.indexOf(true);
    const last = flags.lastIndexOf(true);
    let from = 0;
    let to = total;
    const s0 = pl[0]!;
    const s1 = pl[pl.length - 1]!;
    // an end counts as joined when another kept street (not this one) passes within 3 m
    const joined = (pt: [number, number]): boolean => {
      for (const g of others) {
        if (segDist(pt[0], pt[1], g.ax, g.az, g.bx, g.bz) < 3) {
          let own = false;
          for (let k = 1; k < pl.length; k++) {
            if (Math.abs(pl[k - 1]![0] - g.ax) < 1e-6 && Math.abs(pl[k - 1]![1] - g.az) < 1e-6 && Math.abs(pl[k]![0] - g.bx) < 1e-6 && Math.abs(pl[k]![1] - g.bz) < 1e-6) own = true;
          }
          if (!own) return true;
        }
      }
      return false;
    };
    if (!joined(s0)) from = Math.max(0, first * SAMPLE - 10);
    if (!joined(s1)) to = Math.min(total, (last + 1) * SAMPLE + 10);
    if (to - from < 40) continue;
    out.push(sliceByLength(pl, cum, from, to));
  }
  return out;
}

function pointAtLength(pl: Polyline, cum: number[], d: number): [number, number] {
  for (let k = 1; k < pl.length; k++) {
    if (d <= cum[k]! || k === pl.length - 1) {
      const seg = cum[k]! - cum[k - 1]!;
      const t = seg > 0 ? Math.min(1, Math.max(0, (d - cum[k - 1]!) / seg)) : 0;
      return [pl[k - 1]![0] + (pl[k]![0] - pl[k - 1]![0]) * t, pl[k - 1]![1] + (pl[k]![1] - pl[k - 1]![1]) * t];
    }
  }
  return pl[0]!;
}

function sliceByLength(pl: Polyline, cum: number[], from: number, to: number): Polyline {
  const out: Polyline = [pointAtLength(pl, cum, from)];
  for (let k = 1; k < pl.length - 1; k++) if (cum[k]! > from && cum[k]! < to) out.push(pl[k]!);
  out.push(pointAtLength(pl, cum, to));
  return out;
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
    const nearRoad = (x: number, z: number): boolean => localSegs.some((g) => segDist(x, z, g.ax, g.az, g.bx, g.bz) < 30);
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
        if (!nearRoad(x, z)) continue;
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
        if (!nearRoad(x, z)) continue;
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
      if (plan.indStreet) {
        const spurSegs = toRoadSegs([plan.indStreet]).filter((g) => Math.hypot((g.ax + g.bx) * 0.5 - plan.indX, (g.az + g.bz) * 0.5 - plan.indZ) < plan.indR * 1.2);
        whPlaced += walkSegs(spurSegs.length > 0 ? spurSegs : toRoadSegs([plan.indStreet]), 42, 58, whTarget, () => 4, 3.5, 5.0);
      }
      for (let tries = 0; whPlaced < whTarget && tries < 400; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(0, plan.indR * 0.92);
        const x = plan.indX + Math.cos(a) * r;
        const z = plan.indZ + Math.sin(a) * r;
        if (!nearRoad(x, z)) continue;
        const [w, d, h] = spec(4);
        if (tryAdd(x, z, w, d, h, nearestRoadRot(localSegs, x, z, fallbackRot), 4, undefined, 4.5, 2.0)) whPlaced++;
      }
      placed += whPlaced;
      for (let i = 0, tries = 0; i < 3 && tries < 120; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(15, plan.indR * 0.9);
        const x = plan.indX + Math.cos(a) * r;
        const z = plan.indZ + Math.sin(a) * r;
        if (!nearRoad(x, z)) continue;
        const [w, d, h] = spec(1);
        if (tryAdd(x, z, w, d, h, nearestRoadRot(localSegs, x, z, fallbackRot), 1, undefined, 4.0, 1.5)) {
          i++;
          placed++;
        }
      }

      // 4-8 tower blocks (6) in the mid-outer ring
      const towerTarget = rng.int(5, 7);
      let towers = 0;
      const estateSegs = plan.estateStreet ? toRoadSegs([plan.estateStreet]) : [];
      if (estateSegs.length > 0) towers += walkSegs(estateSegs, 52, 70, towerTarget, () => 6, 6, 9);
      for (let tries = 0; towers < towerTarget && tries < 500; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(180, 410);
        const x = s.x + Math.cos(a) * r;
        const z = s.z + Math.sin(a) * r;
        if (inIndustrial(x, z) || Math.hypot(x - plan.sqX, z - plan.sqZ) < 110 || !nearRoad(x, z)) continue;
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
      let flats = estateSegs.length > 0 ? walkSegs(estateSegs, 36, 50, Math.floor(flatTarget * 0.3), () => 2, 5, 7) : 0;
      flats += walkSegs(byCenter, 36, 52, Math.floor(flatTarget * 0.65), (x, z) => {
        if (inIndustrial(x, z)) return null;
        const dist = Math.hypot(x - s.x, z - s.z);
        return dist > 220 && dist < 430 ? 2 : null;
      }, 4.5, 6.0);
      for (let tries = 0; flats < flatTarget && tries < 450; tries++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(220, 440);
        const x = s.x + Math.cos(a) * r;
        const z = s.z + Math.sin(a) * r;
        if (inIndustrial(x, z) || Math.hypot(x - plan.sqX, z - plan.sqZ) < 130 || !nearRoad(x, z)) continue;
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
        if (inIndustrial(x, z) || !nearRoad(x, z)) continue;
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
