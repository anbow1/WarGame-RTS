// Which downloaded house model stands in for each building of the map, how it is turned (front to the
// street, blank walls hidden) and stretched. Plain sums, shared by the browser and the Godot version.

import { hash2 } from '../../core/rng';
import type { GameMap } from './gameMap';
import type { Building, Polyline } from './mapgen';

export type BuildingSetName = 'rural' | 'brown' | 'down' | 'pl_set' | 'wood';
export type FacadeSide = 'px' | 'nx' | 'pz' | 'nz';

export interface BuildingCatalogEntry {
  name: string;
  w: number;
  d: number;
  h: number;
  tris: number;
  guess: number;
  set?: BuildingSetName;
  sides?: Record<FacadeSide, number>;
  front?: FacadeSide;
  blank?: FacadeSide[];
}

export interface BuildingPlacementContext {
  /** Unit vector in world XZ pointing from the building centre towards the nearest street. */
  streetDir?: { x: number; z: number };
  /** Whether another building stands within 3 m on each building-local OBB side (+X, -X, +Z, -Z in `building.rot` frame). */
  neighbours?: Partial<Record<FacadeSide, boolean>>;
}

export interface BuildingChoice {
  variant: BuildingCatalogEntry;
  yaw: number;
  rotated90: boolean;
  score: number;
}

export const SETS: readonly BuildingSetName[] = ['pl_set', 'rural', 'brown', 'down', 'wood'];

/** What a building is made of: says how it burns and what is left of it. */
export type HouseStuff = 'brick' | 'wood' | 'fuel';

export function houseStuff(model: string | undefined): HouseStuff {
  if (model?.startsWith('wood_')) return 'wood';
  return model?.startsWith('fuel_') ? 'fuel' : 'brick';
}

/** Share of the village houses, and of the farm buildings, that are built of wood. */
const WOODEN_HOUSES = 0.4;
const WOODEN_BARNS = 0.5;

/** The wooden models for this building, or none when it is a brick one. */
function woodenVariants(b: Pick<Building, 'x' | 'z' | 'kind'>, variants: readonly BuildingCatalogEntry[]): BuildingCatalogEntry[] {
  if (b.kind !== 0 && b.kind !== 1) return [];
  if (hash2(Math.round(b.x * 100), Math.round(b.z * 100), 29) >= (b.kind === 0 ? WOODEN_HOUSES : WOODEN_BARNS)) return [];
  return variants.filter((v) => houseStuff(v.name) === 'wood' && v.guess === b.kind);
}

/** One shop of every town stands for its fuel station: out of the centre, long enough, not wedged between houses. */
export function fuelStations(map: Pick<GameMap, 'settlements' | 'buildings'>): Set<number> {
  const out = new Set<number>();
  for (const s of map.settlements) {
    if (s.kind === 'village') continue;
    let best = -1;
    let most = -Infinity;
    map.buildings.forEach((b, bi) => {
      if (b.kind !== 3) return;
      const far = Math.hypot(b.x - s.x, b.z - s.z) / s.r;
      if (far > 1.05) return;
      const crowd = map.buildings.reduce((n, o, oi) => (oi !== bi && Math.hypot(o.x - b.x, o.z - b.z) < 24 ? n + 1 : n), 0);
      const mark = far - crowd * 0.15 - Math.abs(Math.max(b.w, b.d) / Math.min(b.w, b.d) - 2) * 0.4;
      if (mark > most) [most, best] = [mark, bi];
    });
    if (best >= 0) out.add(best);
  }
  return out;
}

/**
 * American-looking buildings removed from placement (diners, US storefronts/signage, US trailers,
 * US suburban/ranch houses, NYC brownstone stoops & fire-escape tenements, and US skyscrapers).
 */
export const EXCLUDED_BUILDINGS: ReadonlySet<string> = new Set([
  'rural_01', 'rural_02', 'rural_03', 'rural_05', 'rural_06', 'rural_07', 'rural_08', 'rural_09',
  'rural_10', 'rural_11', 'rural_12', 'rural_13', 'rural_14', 'rural_15', 'rural_16', 'rural_17',
  'rural_18', 'rural_19', 'rural_20',
  'brown_01', 'brown_02', 'brown_03', 'brown_04', 'brown_05', 'brown_06', 'brown_07', 'brown_08',
  'brown_10', 'brown_11', 'brown_12', 'brown_13', 'brown_14', 'brown_15', 'brown_16', 'brown_18',
  'brown_19', 'brown_20', 'brown_21', 'brown_22', 'brown_23',
  'down_01', 'down_02', 'down_03', 'down_04', 'down_05', 'down_06', 'down_08', 'down_09',
  'down_10', 'down_11', 'down_12', 'down_13', 'down_14', 'down_15', 'down_16', 'down_17', 'down_18',
]);

export function isAllowedBuilding(entry: Pick<BuildingCatalogEntry, 'name'>): boolean {
  return !EXCLUDED_BUILDINGS.has(entry.name);
}

export function setOf(v: BuildingCatalogEntry): BuildingSetName | undefined {
  if (v.set) return v.set;
  if (v.name.startsWith('pl_')) return 'pl_set';
  if (v.name.startsWith('rural_')) return 'rural';
  if (v.name.startsWith('brown_')) return 'brown';
  if (v.name.startsWith('down_')) return 'down';
  if (houseStuff(v.name) !== 'brick') return 'wood';
  return undefined;
}

function isSmallBrown(v: BuildingCatalogEntry): boolean {
  return setOf(v) === 'brown' && v.h <= 14 && Math.max(v.w, v.d) <= 25;
}

function candidateVariants(kind: number, variants: readonly BuildingCatalogEntry[]): BuildingCatalogEntry[] {
  if (kind === 5) return [];
  const active = variants.filter((v) => isAllowedBuilding(v) && houseStuff(v.name) === 'brick');
  const plOnly = active.filter((v) => setOf(v) === 'pl_set');

  switch (kind) {
    case 0: {
      const plHouses = plOnly.filter((v) => v.guess === 0);
      return plHouses.length > 0 ? plHouses : active.filter((v) => v.guess === 0 || isSmallBrown(v));
    }
    case 1: {
      const plRural = plOnly.filter((v) => v.guess === 1 || v.name.startsWith('pl_farm_'));
      if (plRural.length > 0) return plRural;
      return active.filter((v) => {
        const s = setOf(v);
        return (s === 'rural' || s === undefined) && v.guess === 1;
      });
    }
    case 2: {
      const plBlocks = plOnly.filter((v) => v.guess === 2);
      if (plBlocks.length > 0) return plBlocks;
      const brown = active.filter((v) => setOf(v) === 'brown');
      return brown.length > 0 ? brown : active.filter((v) => v.guess === 2);
    }
    case 3: {
      const plTown = plOnly.filter((v) => v.guess === 0 || v.guess === 1 || v.guess === 3);
      if (plTown.length > 0) return plTown;
      return active.filter((v) => {
        const s = setOf(v);
        return ((s === 'rural' || s === 'down' || s === undefined) && v.guess === 3) || (s === 'down' && v.h <= 22);
      });
    }
    case 4:
      return active.filter((v) => {
        const s = setOf(v);
        return ((s === 'rural' || s === undefined) && v.guess === 4) || v.name === 'down_07';
      });
    case 6: {
      const plTowers = plOnly.filter((v) => v.guess === 6);
      if (plTowers.length > 0) return plTowers;
      const primary = active.filter((v) => {
        const s = setOf(v);
        return (s === 'down' || s === undefined) && v.guess === 6;
      });
      if (primary.length > 0) return primary;
      return active.filter((v) => {
        const s = setOf(v);
        return (s === 'down' || s === undefined) && v.guess === 2;
      });
    }
    case 7: {
      const plTown = plOnly.filter((v) => v.guess === 0);
      const brown = active.filter((v) => setOf(v) === 'brown');
      const combined = [...plTown, ...brown];
      return combined.length > 0 ? combined : active.filter((v) => v.guess === 7);
    }
    default:
      return active.filter((v) => v.guess === kind);
  }
}

const SIDE_LOCAL_XZ: Record<FacadeSide, readonly [number, number]> = {
  px: [1, 0],
  nx: [-1, 0],
  pz: [0, 1],
  nz: [0, -1],
};

// Camera's usual viewing side in world XZ (south = +Z, looking north).
const CAMERA_VIEW_DIR = { x: 0, z: 1 } as const;

// Maps a model-space side under k * 90-degree CCW yaw around +Y to the resulting building-local face.
const TURN_SIDE_MAP: readonly Record<FacadeSide, FacadeSide>[] = [
  { px: 'px', nx: 'nx', pz: 'pz', nz: 'nz' },
  { px: 'nz', nx: 'pz', pz: 'px', nz: 'nx' },
  { px: 'nx', nx: 'px', pz: 'nz', nz: 'pz' },
  { px: 'pz', nx: 'nz', pz: 'nx', nz: 'px' },
];

/** Rotates a model-space horizontal side normal by `yaw` (radians around +Y) into world XZ. */
export function rotateSideXZ(side: FacadeSide, yaw: number): { x: number; z: number } {
  const [lx, lz] = SIDE_LOCAL_XZ[side];
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: lx * c + lz * s, z: -lx * s + lz * c };
}

/** Computes the unit world-XZ vector from a building's centre towards the nearest point on `roads`. */
export function nearestStreetDir(
  building: Pick<Building, 'x' | 'z' | 'rot'>,
  roads: readonly Polyline[],
): { x: number; z: number } {
  let bestDistSq = Infinity;
  let bestX = building.x;
  let bestZ = building.z;
  for (const road of roads) {
    for (let k = 1; k < road.length; k++) {
      const [ax, az] = road[k - 1]!;
      const [bx, bz] = road[k]!;
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((building.x - ax) * dx + (building.z - az) * dz) / l2)) : 0;
      const qx = ax + dx * t;
      const qz = az + dz * t;
      const dSq = (building.x - qx) * (building.x - qx) + (building.z - qz) * (building.z - qz);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestX = qx;
        bestZ = qz;
      }
    }
  }
  const vx = bestX - building.x;
  const vz = bestZ - building.z;
  const len = Math.hypot(vx, vz);
  if (len > 1e-4) return { x: vx / len, z: vz / len };
  return { x: Math.cos(building.rot), z: -Math.sin(building.rot) };
}

/**
 * Checks whether another building stands within `maxGapM` metres of each OBB face
 * (`px`, `nx`, `pz`, `nz` in `building.rot` local frame).
 */
export function findBuildingNeighbours(
  building: Building,
  buildings: readonly Building[],
  maxGapM = 3,
): Record<FacadeSide, boolean> {
  const out: Record<FacadeSide, boolean> = { px: false, nx: false, pz: false, nz: false };
  const c = Math.cos(building.rot);
  const s = Math.sin(building.rot);
  const fx = c;
  const fz = -s;
  const gx = s;
  const gz = c;
  const hw = building.w * 0.5;
  const hd = building.d * 0.5;
  const bRad = Math.hypot(hw, hd);

  for (const other of buildings) {
    if (other === building) continue;
    const ohw = other.w * 0.5;
    const ohd = other.d * 0.5;
    const maxReach = bRad + Math.hypot(ohw, ohd) + maxGapM;
    const dx = other.x - building.x;
    const dz = other.z - building.z;
    if (Math.abs(dx) > maxReach || Math.abs(dz) > maxReach) continue;

    const lx = dx * fx + dz * fz;
    const lz = dx * gx + dz * gz;
    const oc = Math.cos(other.rot);
    const os = Math.sin(other.rot);
    const ofx = oc;
    const ofz = -os;
    const ogx = os;
    const ogz = oc;
    const otherHalfX = ohw * Math.abs(ofx * fx + ofz * fz) + ohd * Math.abs(ogx * fx + ogz * fz);
    const otherHalfZ = ohw * Math.abs(ofx * gx + ofz * gz) + ohd * Math.abs(ogx * gx + ogz * gz);

    if (Math.min(hd, lz + otherHalfZ) - Math.max(-hd, lz - otherHalfZ) >= 0.5) {
      if (lx > 0 && lx - otherHalfX - hw <= maxGapM && lx - otherHalfX - hw >= -2) out.px = true;
      if (lx < 0 && -lx - otherHalfX - hw <= maxGapM && -lx - otherHalfX - hw >= -2) out.nx = true;
    }
    if (Math.min(hw, lx + otherHalfX) - Math.max(-hw, lx - otherHalfX) >= 0.5) {
      if (lz > 0 && lz - otherHalfZ - hd <= maxGapM && lz - otherHalfZ - hd >= -2) out.pz = true;
      if (lz < 0 && -lz - otherHalfZ - hd <= maxGapM && -lz - otherHalfZ - hd >= -2) out.nz = true;
    }
  }
  return out;
}

interface EvaluatedTurn {
  variant: BuildingCatalogEntry;
  yaw: number;
  rotated90: boolean;
  score: number;
  exposedCount: number;
  exposurePenalty: number;
}

function normaliseDir(dir?: { x: number; z: number }): { x: number; z: number } | undefined {
  if (!dir) return undefined;
  const len = Math.hypot(dir.x, dir.z);
  return len > 1e-6 ? { x: dir.x / len, z: dir.z / len } : undefined;
}

function evaluateVariantTurn(
  building: Pick<Building, 'w' | 'd' | 'h' | 'kind'> & { rot?: number },
  variant: BuildingCatalogEntry,
  streetDir: { x: number; z: number } | undefined,
  neighbours: Partial<Record<FacadeSide, boolean>> | undefined,
): EvaluatedTurn {
  const rot = building.rot ?? 0;
  const bw = Math.max(1e-3, building.w);
  const bd = Math.max(1e-3, building.d);
  const bh = Math.max(1e-3, building.h);
  const vw = Math.max(1e-3, variant.w);
  const vd = Math.max(1e-3, variant.d);
  const vh = Math.max(1e-3, variant.h);
  const hTerm = 0.5 * Math.abs(Math.log(bh / vh));
  const hasRowNeighbour = Boolean(neighbours && (neighbours.px || neighbours.nx || neighbours.pz || neighbours.nz));
  const blanks = variant.blank ?? [];

  const turnDots = [0, 1, 2, 3].map((k) => {
    if (!variant.front || !streetDir) return 0;
    const fw = rotateSideXZ(variant.front, rot + k * (Math.PI / 2));
    return fw.x * streetDir.x + fw.z * streetDir.z;
  });
  const maxFrontDot = Math.max(...turnDots);

  let best: EvaluatedTurn | null = null;
  for (let k = 0; k < 4; k++) {
    if (turnDots[k]! < maxFrontDot - 1e-3) continue;
    const yaw = rot + k * (Math.PI / 2);
    const rotated90 = k % 2 === 1;
    const targetW = rotated90 ? bd : bw;
    const targetD = rotated90 ? bw : bd;
    const sizeScore = Math.abs(Math.log(targetW / vw)) + Math.abs(Math.log(targetD / vd)) + hTerm;

    let exposedCount = 0;
    let exposurePenalty = 0;
    const mapTurn = TURN_SIDE_MAP[k]!;
    for (const bSide of blanks) {
      const localFace = mapTurn[bSide];
      if (neighbours?.[localFace]) continue;
      const wDir = rotateSideXZ(bSide, yaw);
      const streetDot = streetDir ? wDir.x * streetDir.x + wDir.z * streetDir.z : 0;
      if (building.kind === 7 && hasRowNeighbour && streetDir && streetDot < -0.5) continue;
      exposedCount += 1;
      const camDot = wDir.x * CAMERA_VIEW_DIR.x + wDir.z * CAMERA_VIEW_DIR.z;
      exposurePenalty += (streetDot + 1) * 2 + (camDot + 1) * 0.5;
    }

    const cand: EvaluatedTurn = {
      variant,
      yaw,
      rotated90,
      score: sizeScore,
      exposedCount,
      exposurePenalty,
    };
    if (
      best === null ||
      cand.exposedCount < best.exposedCount ||
      (cand.exposedCount === best.exposedCount &&
        (cand.exposurePenalty < best.exposurePenalty - 1e-6 ||
          (Math.abs(cand.exposurePenalty - best.exposurePenalty) <= 1e-6 && cand.score < best.score - 1e-9)))
    ) {
      best = cand;
    }
  }
  return best!;
}

/**
 * Picks a deterministic building variant and 90-degree-step yaw rotation for a map building
 * from the available catalog entries so `front` faces the street and blank sides are not exposed.
 * Returns null for churches (kind 5) or an empty catalog.
 */
export function chooseBuildingVariant(
  building: Pick<Building, 'x' | 'z' | 'w' | 'd' | 'h' | 'kind'> & { rot?: number },
  variants: readonly BuildingCatalogEntry[],
  context?: BuildingPlacementContext,
): BuildingChoice | null {
  if (building.kind === 5 || variants.length === 0) return null;

  const wooden = woodenVariants(building, variants);
  const candidates = wooden.length > 0 ? wooden : candidateVariants(building.kind, variants);
  const pool = candidates.length > 0 ? candidates : variants;
  const topCount = candidates.length > 0 ? Math.min(3, pool.length) : 1;
  const streetDir = normaliseDir(context?.streetDir);
  const neighbours = context?.neighbours;

  const evaluated = pool.map((variant) => evaluateVariantTurn(building, variant, streetDir, neighbours));
  const minExposed = Math.min(...evaluated.map((e) => e.exposedCount));
  const eligible = evaluated.filter((e) => e.exposedCount === minExposed);

  eligible.sort(
    (a, b) =>
      a.exposurePenalty - b.exposurePenalty ||
      a.score - b.score ||
      a.variant.name.localeCompare(b.variant.name),
  );
  const top = eligible.slice(0, topCount);
  const h = hash2(Math.round(building.x * 100), Math.round(building.z * 100), 17);
  const picked = top[Math.min(top.length - 1, Math.floor(h * top.length))]!;
  return {
    variant: picked.variant,
    yaw: picked.yaw,
    rotated90: picked.rotated90,
    score: picked.score,
  };
}

/**
 * Computes local [sx, sy, sz] scale for a chosen variant: x and z fit the footprint clamped to
 * [0.75, 1.33] relative to uniform footprint scale, and y uses the mean of sx and sz.
 */
export function fitBuildingScale(
  building: Pick<Building, 'w' | 'd'>,
  variant: Pick<BuildingCatalogEntry, 'w' | 'd'>,
  rotated90: boolean,
): [number, number, number] {
  const vw = Math.max(1e-3, variant.w);
  const vd = Math.max(1e-3, variant.d);
  const targetX = rotated90 ? building.d : building.w;
  const targetZ = rotated90 ? building.w : building.d;
  const rawX = targetX / vw;
  const rawZ = targetZ / vd;
  const u = Math.sqrt(rawX * rawZ);
  const sx = Math.min(1.33 * u, Math.max(0.75 * u, rawX));
  const sz = Math.min(1.33 * u, Math.max(0.75 * u, rawZ));
  const sy = (sx + sz) * 0.5;
  return [sx, sy, sz];
}

export function minCornerTerrainY(map: GameMap, b: Pick<Building, 'x' | 'z' | 'w' | 'd' | 'rot'>): number {
  const c = Math.cos(b.rot);
  const s = Math.sin(b.rot);
  const hw = b.w * 0.5;
  const hd = b.d * 0.5;
  let minY = Infinity;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cx = b.x + c * hw * sx + s * hd * sz;
      const cz = b.z - s * hw * sx + c * hd * sz;
      const h = map.heightAt(cx, cz);
      if (h < minY) minY = h;
    }
  }
  return minY;
}

/** Size (m) of the church model: across, and along +Z with the tower towards +Z. */
export const CHURCH_W = 13.82;
export const CHURCH_D = 18.85;
export const CHURCH_H = 19.34;
/** How deep the models stand in the ground (m). */
const SUNK_M = 0.3;

export interface HousePlacement {
  /** index of the building on the map */
  bi: number;
  /** null for the church model */
  variant: BuildingCatalogEntry | null;
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx: number;
  sy: number;
  sz: number;
}

/** The model of every building of the map; buildings nothing in the catalogue fits are left out. */
export function placeHouses(map: GameMap, catalog: readonly BuildingCatalogEntry[]): HousePlacement[] {
  const out: HousePlacement[] = [];
  const station = catalog.filter((v) => houseStuff(v.name) === 'fuel');
  const stations = station.length > 0 ? fuelStations(map) : new Set<number>();
  map.buildings.forEach((b, bi) => {
    const y = minCornerTerrainY(map, b) - SUNK_M;
    if (b.kind === 5) {
      const s = Math.min(1.3, Math.max(0.6, Math.min(b.w / CHURCH_W, b.d / CHURCH_D)));
      out.push({ bi, variant: null, x: b.x, y, z: b.z, yaw: b.rot, sx: s, sy: s, sz: s });
      return;
    }
    const choice = chooseBuildingVariant(b, stations.has(bi) ? station : catalog, { streetDir: nearestStreetDir(b, map.roads), neighbours: findBuildingNeighbours(b, map.buildings, 3) });
    if (!choice) return;
    const [sx, sy, sz] = fitBuildingScale(b, choice.variant, choice.rotated90);
    out.push({ bi, variant: choice.variant, x: b.x, y, z: b.z, yaw: choice.yaw, sx, sy, sz });
  });
  return out;
}
