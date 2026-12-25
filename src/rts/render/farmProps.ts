// Farmyard scenery from downloaded models (authors in public/models/rts/CREDITS.md): fences around
// house plots and along country roads near villages, concrete fences around works and warehouses,
// tractors by the barns, round bales on stubble fields. Placed deterministically from the map.

import { hash2 } from '../../core/rng';
import { MAP_HALF_M } from '../config';
import { COVER, type GameMap } from '../map/gameMap';
import { fieldInfo } from './groundField';
import { type Prop, PropField, type PropModel } from './propField';
import type { QualityPreset } from './textureBudget';

export const FARM = { tractorRed: 0, tractorBlue: 1, picket: 2, rail: 3, concrete: 4, bale: 5 } as const;

const MODELS: PropModel[] = [
  { url: 'farm/tractor_red.glb', crushRadius: 2.6, blob: [2.1, 3.8], wreck: 'burnt' },
  { url: 'farm/tractor_blue.glb', crushRadius: 2.6, blob: [2.1, 3.8], wreck: 'burnt' },
  { url: 'farm/fence_picket.glb', crushRadius: 2.8, wreck: 'flat' },
  { url: 'farm/fence_rail.glb', crushRadius: 2.6, wreck: 'flat' },
  { url: 'farm/fence_concrete.glb', crushRadius: 2.6, wreck: 'flat' },
  { url: 'farm/bale.glb', crushRadius: 2.2, blob: [1.4, 1.3], wreck: 'flat' },
];
/** length (m) of one panel of each fence model */
const PANEL_M: Record<number, number> = { [FARM.picket]: 4.0, [FARM.rail]: 3.3, [FARM.concrete]: 3.16 };

/** crops that are cut stubble (indices into CROPS) */
const STUBBLE = new Set([1, 5]);
/** a fence keeps this far (m) from the centre line of any road */
export const FENCE_ROAD_M = 5.7;

type Seg = [number, number, number, number];

/** Share of the possible spots that get something, and the draw distance (m), per preset. */
export function farmQuality(preset: QualityPreset): { density: number; distance: number } {
  if (preset === 'ultra') return { density: 1, distance: 1500 };
  if (preset === 'high') return { density: 1, distance: 700 };
  if (preset === 'low') return { density: 0.7, distance: 450 };
  return { density: 0.35, distance: 260 };
}

/** Cells of `size` metres holding whatever touches them. */
class Grid<T> {
  private readonly m = new Map<number, T[]>();
  constructor(private readonly size: number) {}
  private k(x: number, z: number): number {
    return Math.floor((x + 2 * MAP_HALF_M) / this.size) * 4096 + Math.floor((z + 2 * MAP_HALF_M) / this.size);
  }
  add(x: number, z: number, v: T): void {
    const k = this.k(x, z);
    const l = this.m.get(k);
    if (!l) this.m.set(k, [v]);
    else if (l[l.length - 1] !== v) l.push(v);
  }
  /** Everything in the 3 x 3 cells around a point. */
  *around(x: number, z: number): Iterable<T> {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) yield* this.m.get(this.k(x + i * this.size, z + j * this.size)) ?? [];
  }
}

function segDistance(x: number, z: number, [ax, az, bx, bz]: Seg): number {
  const vx = bx - ax;
  const vz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1)));
  return Math.hypot(x - ax - vx * t, z - az - vz * t);
}

export function placeFarmProps(map: GameMap, density: number): Prop[] {
  const out: Prop[] = [];
  if (density <= 0) return out;
  const segs = new Grid<Seg>(40);
  for (const road of map.roads) {
    for (let k = 1; k < road.length; k++) {
      const s: Seg = [road[k - 1]![0], road[k - 1]![1], road[k]![0], road[k]![1]];
      const n = Math.ceil(Math.hypot(s[2] - s[0], s[3] - s[1]) / 20) || 1;
      for (let i = 0; i <= n; i++) segs.add(s[0] + ((s[2] - s[0]) * i) / n, s[1] + ((s[3] - s[1]) * i) / n, s);
    }
  }
  const placed = new Grid<Prop>(12);

  const roadDist = (x: number, z: number): number => {
    let d = Infinity;
    for (const s of segs.around(x, z)) d = Math.min(d, segDistance(x, z, s));
    return d;
  };
  /** open dry ground, clear of roads, houses (by `margin`) and other props (by `gap`) */
  const free = (x: number, z: number, margin: number, gap: number, road = FENCE_ROAD_M): boolean => {
    if (Math.abs(x) > MAP_HALF_M - 20 || Math.abs(z) > MAP_HALF_M - 20) return false;
    const cover = map.coverAt(x, z);
    if (cover !== COVER.OPEN && cover !== COVER.TOWN) return false;
    if (map.heightAt(x, z) < 0.8 || map.slopeAt(x, z) > 0.25) return false;
    for (const p of placed.around(x, z)) if (Math.hypot(p.x - x, p.z - z) < gap) return false;
    if (map.buildingAt(x, z, margin) >= 0) return false;
    return roadDist(x, z) > road;
  };
  const put = (x: number, z: number, yaw: number, model: number): void => {
    const p: Prop = { x, z, yaw, model };
    out.push(p);
    placed.add(x, z, p);
  };
  /** panels of one fence from a to b; `gate` leaves a gap of that width around the middle */
  const fence = (ax: number, az: number, bx: number, bz: number, model: number, gate = 0): void => {
    const len = Math.hypot(bx - ax, bz - az);
    const step = PANEL_M[model]!;
    const n = Math.floor(len / step);
    if (n < 1) return;
    const fx = (bx - ax) / len;
    const fz = (bz - az) / len;
    // the model runs along its x axis
    const yaw = Math.atan2(-fz, fx);
    for (let i = 0; i < n; i++) {
      const d = len / 2 + (i - (n - 1) / 2) * step;
      if (Math.abs(d - len / 2) < gate / 2) continue;
      const x = ax + fx * d;
      const z = az + fz * d;
      const half = step * 0.45;
      if (!free(x, z, 0.9, step * 0.6)) continue;
      if (roadDist(x + fx * half, z + fz * half) < FENCE_ROAD_M - 0.4 || roadDist(x - fx * half, z - fz * half) < FENCE_ROAD_M - 0.4) continue;
      put(x, z, yaw, model);
    }
  };

  // tractors first, so a fence leaves room for them
  map.buildings.forEach((b, bi) => {
    const p = b.kind === 1 ? 0.3 : b.kind === 0 ? 0.05 : 0;
    if (p === 0 || hash2(bi, 71, map.seed) >= p * density) return;
    const c = Math.cos(b.rot);
    const s = Math.sin(b.rot);
    for (const side of [1, -1]) {
      const d = side * (b.w / 2 + 2.4);
      const x = b.x + c * d;
      const z = b.z - s * d;
      if (!free(x, z, 1.4, 4, 5)) continue;
      put(x, z, b.rot + (hash2(bi, 72, map.seed) - 0.5) * 0.5, hash2(bi, 73, map.seed) < 0.72 ? FARM.tractorRed : FARM.tractorBlue);
      break;
    }
  });

  // plots
  map.buildings.forEach((b, bi) => {
    const works = b.kind === 4;
    const p = works ? 0.7 : b.kind === 0 ? 0.6 : b.kind === 1 ? 0.35 : 0;
    if (p === 0 || hash2(bi, 61, map.seed) >= p * density) return;
    const m = works ? 9 : 5 + hash2(bi, 62, map.seed) * 4;
    const hx = b.w / 2 + m;
    const hz = b.d / 2 + m;
    const c = Math.cos(b.rot);
    const s = Math.sin(b.rot);
    const at = (lx: number, lz: number): [number, number] => [b.x + c * lx + s * lz, b.z - s * lx + c * lz];
    const corners = [at(-hx, -hz), at(hx, -hz), at(hx, hz), at(-hx, hz)];
    // the side nearest a road is the front: it has the gate and the better fence
    let front = 0;
    let best = Infinity;
    for (let k = 0; k < 4; k++) {
      const q = corners[(k + 1) % 4]!;
      const d = roadDist((corners[k]![0] + q[0]) / 2, (corners[k]![1] + q[1]) / 2);
      if (d < best) {
        best = d;
        front = k;
      }
    }
    const picket = hash2(bi, 63, map.seed) < 0.5;
    for (let k = 0; k < 4; k++) {
      const q = corners[(k + 1) % 4]!;
      const model = works ? FARM.concrete : k === front && picket ? FARM.picket : FARM.rail;
      fence(corners[k]![0], corners[k]![1], q[0], q[1], model, k === front ? (works ? 9 : 4.5) : 0);
    }
  });

  // stretches of rail fence along the country roads near settlements
  for (let ri = 0; ri < map.streetStart; ri++) {
    const road = map.roads[ri]!;
    for (let k = 1; k < road.length; k++) {
      const [ax, az] = road[k - 1]!;
      const [bx, bz] = road[k]!;
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      // whole stretches of about 90 m share one decision
      const h = hash2(Math.floor(mx / 90), Math.floor(mz / 90), map.seed + 64);
      if (h >= 0.22 * density) continue;
      if (!map.settlements.some((t) => Math.hypot(t.x - mx, t.z - mz) < t.r + 700)) continue;
      const len = Math.hypot(bx - ax, bz - az) || 1;
      const side = h * 1000 % 2 < 1 ? 1 : -1;
      const ox = (-(bz - az) / len) * side * (FENCE_ROAD_M + 0.4);
      const oz = ((bx - ax) / len) * side * (FENCE_ROAD_M + 0.4);
      fence(ax + ox, az + oz, bx + ox, bz + oz, FARM.rail);
    }
  }

  // round bales on some of the stubble fields, now and then a tractor among them
  const STEP = 21;
  const PATCH = 320;
  for (let z = -MAP_HALF_M + 30; z < MAP_HALF_M - 30; z += STEP) {
    for (let x = -MAP_HALF_M + 30; x < MAP_HALF_M - 30; x += STEP) {
      const pi = Math.floor(x / PATCH);
      const pj = Math.floor(z / PATCH);
      if (hash2(pi, pj, map.seed + 65) >= 0.3 * density) continue;
      const h = hash2(Math.round(x), Math.round(z), map.seed + 66);
      const px = x + (h - 0.5) * 7;
      const pz = z + (hash2(Math.round(z), Math.round(x), map.seed + 67) - 0.5) * 7;
      if (map.coverAt(px, pz) !== COVER.OPEN || map.river.distance(px, pz) < 330 || map.slopeAt(px, pz) > 0.14) continue;
      const f = fieldInfo(px, pz, map.seed);
      if (!STUBBLE.has(f.crop) || f.dist < 5 || !free(px, pz, 3, 6, 8)) continue;
      put(px, pz, h * 6.28, h > 0.985 ? FARM.tractorRed : FARM.bale);
    }
  }
  return out;
}

export class FarmProps extends PropField {
  constructor(map: GameMap, preset: QualityPreset, shadows: boolean) {
    const q = farmQuality(preset);
    super(map, placeFarmProps(map, q.density), MODELS, shadows, q.distance);
  }
}
