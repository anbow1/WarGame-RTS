// Real glTF building models for towns and villages: loads Polish/Central-European pl_set plus
// filtered non-American industrial/town models from rural/brown/down, chooses a deterministic
// size-matched variant per building, and renders each primitive with an InstancedMesh.
// Churches (kind 5) use the downloaded church_pl.glb.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { hash2 } from '../../core/rng';
import type { GameMap } from '../map/gameMap';
import type { Building, Polyline } from '../map/mapgen';
import { normaliseMaterials } from './glbModels';
import {
  applyTextureBudget,
  collectMaterialTextures,
  disposeUnusedTextures,
  type TextureBudget,
} from './textureBudget';

export type BuildingSetName = 'rural' | 'brown' | 'down' | 'pl_set';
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

const SETS: readonly BuildingSetName[] = ['pl_set', 'rural', 'brown', 'down'];
const BASE = `${import.meta.env.BASE_URL}models/rts/buildings/`;
const UP = new THREE.Vector3(0, 1, 0);
const IDENTITY = new THREE.Matrix4();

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

function setOf(v: BuildingCatalogEntry): BuildingSetName | undefined {
  if (v.set) return v.set;
  if (v.name.startsWith('pl_')) return 'pl_set';
  if (v.name.startsWith('rural_')) return 'rural';
  if (v.name.startsWith('brown_')) return 'brown';
  if (v.name.startsWith('down_')) return 'down';
  return undefined;
}

function isSmallBrown(v: BuildingCatalogEntry): boolean {
  return setOf(v) === 'brown' && v.h <= 14 && Math.max(v.w, v.d) <= 25;
}

function candidateVariants(kind: number, variants: readonly BuildingCatalogEntry[]): BuildingCatalogEntry[] {
  if (kind === 5) return [];
  const active = variants.filter(isAllowedBuilding);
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

  const candidates = candidateVariants(building.kind, variants);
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

interface Primitive {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

async function loadBuildingCatalog(prefix: BuildingSetName): Promise<BuildingCatalogEntry[]> {
  const res = await fetch(`${BASE}${prefix}.json`);
  if (!res.ok) throw new Error(`HTTP ${res.status} loading ${prefix}.json`);
  const rawCatalog = (await res.json()) as BuildingCatalogEntry[];
  return rawCatalog.filter(isAllowedBuilding).map((entry) => ({ ...entry, set: prefix }));
}

type LookTable = Record<string, { wall: string; roof: string; flat: boolean; eave: number }>;

/** Average wall and roof colours of every model (looks.json, measured from the textures); empty when missing. */
async function loadBuildingLooks(): Promise<LookTable> {
  try {
    const res = await fetch(`${BASE}looks.json`);
    return res.ok ? ((await res.json()) as LookTable) : {};
  } catch {
    return {};
  }
}

async function loadBuildingSet(
  prefix: BuildingSetName,
  catalog: readonly BuildingCatalogEntry[],
  usedVariants: ReadonlySet<string>,
  loader: GLTFLoader,
  budget?: TextureBudget,
): Promise<{ primitives: Map<string, Primitive[]>; brightness: number }> {
  const gltf = await loader.loadAsync(`${BASE}${prefix}.glb`);

  const keptGroup = new THREE.Group();
  const keptNodes = new Map<string, THREE.Object3D>();
  for (const entry of catalog) {
    if (!usedVariants.has(entry.name)) continue;
    const node = gltf.scene.getObjectByName(entry.name);
    if (!node) continue;
    keptNodes.set(entry.name, node);
    keptGroup.add(node);
  }

  // Normalise brightness and apply texture budget only to placed buildings; dispose excluded assets
  const allTextures = collectMaterialTextures(gltf.scene, `${prefix}.glb`);
  const brightness = normaliseMaterials(keptGroup, { hasEnv: false, dropDetailMaps: budget?.dropDetailMaps });
  disposeUnusedTextures(allTextures, keptGroup);
  const keptGeos = new Set<THREE.BufferGeometry>();
  const keptMats = new Set<THREE.Material>();
  keptGroup.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) keptGeos.add(m.geometry);
    if (m.material) {
      if (Array.isArray(m.material)) for (const mat of m.material) keptMats.add(mat);
      else keptMats.add(m.material);
    }
  });
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && !keptGeos.has(m.geometry)) m.geometry.dispose();
    if (m.material) {
      const ms = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of ms) if (!keptMats.has(mat)) mat.dispose();
    }
  });
  if (budget) {
    await applyTextureBudget(keptGroup, budget, { label: `${prefix}.glb` });
  }

  const primitives = new Map<string, Primitive[]>();
  for (const entry of catalog) {
    const node = keptNodes.get(entry.name);
    if (!node) continue;
    // Node translation only lays buildings out in a row; reset to extract local geometry
    node.position.set(0, 0, 0);
    node.rotation.set(0, 0, 0);
    node.scale.set(1, 1, 1);
    node.updateMatrixWorld(true);

    const prims: Primitive[] = [];
    node.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const mesh = child as THREE.Mesh;
      const mat = Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material;
      let geo = mesh.geometry;
      if (child !== node && !child.matrixWorld.equals(IDENTITY)) {
        geo = geo.clone();
        geo.applyMatrix4(child.matrixWorld);
      }
      prims.push({ geometry: geo, material: mat });
    });
    if (prims.length > 0) primitives.set(entry.name, prims);
  }
  return { primitives, brightness };
}

/** Gable roof geometry with ridge along local Z. */
export function gableRoof(w: number, d: number, h: number): THREE.BufferGeometry {
  const x = w / 2;
  const z = d / 2;
  // counter-clockwise seen from outside
  const v = [
    -x, 0, -z, 0, h, z, 0, h, -z, -x, 0, -z, -x, 0, z, 0, h, z,
    x, 0, -z, 0, h, z, x, 0, z, x, 0, -z, 0, h, -z, 0, h, z,
    -x, 0, -z, 0, h, -z, x, 0, -z,
    -x, 0, z, x, 0, z, 0, h, z,
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}

/** Paints a non-indexed BufferGeometry with a uniform linear vertex colour and strips extra attributes. */
export function paintGeometry(g: THREE.BufferGeometry, c: THREE.Color): void {
  // THREE.Color already holds linear values
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a[i * 3] = c.r;
    a[i * 3 + 1] = c.g;
    a[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  }
}

function minCornerTerrainY(map: GameMap, b: Pick<Building, 'x' | 'z' | 'w' | 'd' | 'rot'>): number {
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

// Church model (Old Church in Poland, LukaszKmak, CC BY 4.0): metres, origin at footprint centre on
// the ground, length along +Z with the tower towards +Z.
const CHURCH_URL = `${BASE}church_pl.glb`;
const CHURCH_W = 13.82;
const CHURCH_D = 18.85;

/** Colours and shape of a building model, for the simple house drawn in its place far away. */
export interface BuildingLook {
  wall: THREE.Color;
  roof: THREE.Color;
  flat: boolean;
  /** height of the eaves as a share of the full height */
  eave: number;
  /** size on the map (m) and rotation of the placed model */
  w: number;
  d: number;
  h: number;
  yaw: number;
}

export interface BuildingInstanceRef {
  mesh: THREE.InstancedMesh;
  index: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx: number;
  sy: number;
  sz: number;
}

/** side of the map cells building instances are grouped by, for frustum culling (m) */
const BUILDING_CELL_M = 220;

/** Key of the map cell a building at (x, z) belongs to; also set as `userData.cell` on its meshes. */
export function buildingCell(x: number, z: number): string {
  return `${Math.floor(x / BUILDING_CELL_M)},${Math.floor(z / BUILDING_CELL_M)}`;
}

const WHITE = new THREE.Color(0xffffff);

async function buildChurches(
  map: GameMap,
  shadows: boolean,
  loader: GLTFLoader,
  budget?: TextureBudget,
  refsOut?: BuildingInstanceRef[][],
): Promise<THREE.Group | null> {
  const churches = map.buildings.map((b, bi) => ({ b, bi })).filter(({ b }) => b.kind === 5);
  if (churches.length === 0) return null;
  let gltf;
  try {
    gltf = await loader.loadAsync(CHURCH_URL);
  } catch (err) {
    console.warn('Church model failed to load; churches not shown', err);
    return null;
  }
  const before = budget?.dropDetailMaps ? collectMaterialTextures(gltf.scene, 'church_pl.glb') : null;
  normaliseMaterials(gltf.scene, { hasEnv: false, dropDetailMaps: budget?.dropDetailMaps });
  if (before) disposeUnusedTextures(before, gltf.scene);
  if (budget) {
    await applyTextureBudget(gltf.scene, budget, { label: 'church_pl.glb' });
  }
  gltf.scene.updateMatrixWorld(true);
  const prims: Primitive[] = [];
  gltf.scene.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return;
    const mesh = child as THREE.Mesh;
    const mat = Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material;
    let geo = mesh.geometry;
    if (!child.matrixWorld.equals(IDENTITY)) {
      geo = geo.clone();
      geo.applyMatrix4(child.matrixWorld);
    }
    prims.push({ geometry: geo, material: mat });
  });

  const q = new THREE.Quaternion();
  const entries = churches.map(({ b, bi }) => {
    const s = Math.min(1.3, Math.max(0.6, Math.min(b.w / CHURCH_W, b.d / CHURCH_D)));
    const y = minCornerTerrainY(map, b) - 0.3;
    q.setFromAxisAngle(UP, b.rot);
    const mat = new THREE.Matrix4().compose(
      new THREE.Vector3(b.x, y, b.z),
      q,
      new THREE.Vector3(s, s, s),
    );
    return { b, bi, y, s, mat };
  });
  const group = new THREE.Group();
  for (const prim of prims) {
    const inst = new THREE.InstancedMesh(prim.geometry, prim.material, entries.length);
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]!;
      inst.setMatrixAt(i, e.mat);
      inst.setColorAt(i, WHITE);
      if (refsOut) refsOut[e.bi]?.push({ mesh: inst, index: i, x: e.b.x, y: e.y, z: e.b.z, yaw: e.b.rot, sx: e.s, sy: e.s, sz: e.s });
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.castShadow = shadows;
    inst.receiveShadow = shadows;
    group.add(inst);
  }
  return group;
}

/**
 * Loads the three glTF building sets and builds InstancedMeshes for all non-church buildings,
 * plus the downloaded church model (kind 5). Throws if a building set fails to load so callers can
 * keep their fallback; a missing church model just shows no churches.
 */
export async function buildGlbBuildings(
  map: GameMap,
  shadows: boolean,
  budget?: TextureBudget,
  refsOut?: BuildingInstanceRef[][],
  looksOut?: (BuildingLook | undefined)[],
): Promise<THREE.Group> {
  const loader = new GLTFLoader();
  const looks = looksOut ? await loadBuildingLooks() : {};
  const catalogEntries = await Promise.all(SETS.map((s) => loadBuildingCatalog(s)));
  const catalogBySet = new Map<BuildingSetName, BuildingCatalogEntry[]>();
  const catalog: BuildingCatalogEntry[] = [];
  SETS.forEach((s, i) => {
    const list = catalogEntries[i]!;
    catalogBySet.set(s, list);
    catalog.push(...list);
  });

  interface Placement {
    mat: THREE.Matrix4;
    bi: number;
    x: number;
    y: number;
    z: number;
    yaw: number;
    sx: number;
    sy: number;
    sz: number;
  }
  const instancesByVariant = new Map<string, Placement[]>();
  const usedSets = new Set<BuildingSetName>();
  const usedVariants = new Set<string>();
  const plinthPlacements: Placement[] = [];
  const lookSets: (BuildingSetName | undefined)[] = [];
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();

  for (let bi = 0; bi < map.buildings.length; bi++) {
    const b = map.buildings[bi]!;
    if (b.kind === 5) continue;
    const streetDir = nearestStreetDir(b, map.roads);
    const neighbours = findBuildingNeighbours(b, map.buildings, 3);
    const choice = chooseBuildingVariant(b, catalog, { streetDir, neighbours });
    if (!choice) continue;

    const set = choice.variant.set ?? setOf(choice.variant);
    if (set) usedSets.add(set);
    usedVariants.add(choice.variant.name);

    const [sx, sy, sz] = fitBuildingScale(b, choice.variant, choice.rotated90);
    const y = minCornerTerrainY(map, b) - 0.3;

    pos.set(b.x, y, b.z);
    q.setFromAxisAngle(UP, choice.yaw);
    scale.set(sx, sy, sz);

    const mat = new THREE.Matrix4().compose(pos, q, scale);
    let list = instancesByVariant.get(choice.variant.name);
    if (!list) {
      list = [];
      instancesByVariant.set(choice.variant.name, list);
    }
    list.push({ mat, bi, x: b.x, y, z: b.z, yaw: choice.yaw, sx, sy, sz });

    const psx = choice.variant.w * sx;
    const psz = choice.variant.d * sz;
    const look = looks[choice.variant.name];
    if (looksOut && look) {
      looksOut[bi] = {
        wall: new THREE.Color(look.wall), roof: new THREE.Color(look.roof), flat: look.flat, eave: look.eave,
        w: psx, d: psz, h: choice.variant.h * sy, yaw: choice.yaw,
      };
      lookSets[bi] = set;
    }
    const plinthScale = new THREE.Vector3(psx, 1, psz);
    plinthPlacements.push({
      mat: new THREE.Matrix4().compose(pos, q, plinthScale),
      bi, x: b.x, y, z: b.z, yaw: choice.yaw, sx: psx, sy: 1, sz: psz,
    });
  }

  const loadedSets = await Promise.all(
    [...usedSets].map((s) => loadBuildingSet(s, catalogBySet.get(s)!, usedVariants, loader, budget)),
  );
  const primitivesByVariant = new Map<string, Primitive[]>();
  const brightness = new Map<BuildingSetName, number>();
  [...usedSets].forEach((s, i) => {
    brightness.set(s, loadedSets[i]!.brightness);
    for (const [name, prims] of loadedSets[i]!.primitives) primitivesByVariant.set(name, prims);
  });
  // the models are brightened when loaded: the far houses have to match
  looksOut?.forEach((look, bi) => {
    const k = brightness.get(lookSets[bi]!) ?? 1;
    look?.wall.multiplyScalar(k);
    look?.roof.multiplyScalar(k);
  });

  const group = new THREE.Group();

  // One instanced mesh per variant and map cell, not per variant over the whole map: a map-wide mesh
  // has a bounding sphere the size of the map, so it was drawn (and shadow-cast) even when off screen.
  const byCell = <T extends { x: number; z: number }>(list: T[]): T[][] => {
    const cells = new Map<string, T[]>();
    for (const p of list) {
      const key = buildingCell(p.x, p.z);
      let c = cells.get(key);
      if (!c) cells.set(key, (c = []));
      c.push(p);
    }
    return [...cells.values()];
  };

  for (const [name, all] of instancesByVariant) {
    const prims = primitivesByVariant.get(name);
    if (!prims || all.length === 0) continue;
    for (const placements of byCell(all))
    for (const prim of prims) {
      const inst = new THREE.InstancedMesh(prim.geometry, prim.material, placements.length);
      for (let i = 0; i < placements.length; i++) {
        const p = placements[i]!;
        inst.setMatrixAt(i, p.mat);
        inst.setColorAt(i, WHITE);
        if (refsOut) refsOut[p.bi]?.push({ mesh: inst, index: i, x: p.x, y: p.y, z: p.z, yaw: p.yaw, sx: p.sx, sy: p.sy, sz: p.sz });
      }
      inst.userData.cell = buildingCell(placements[0]!.x, placements[0]!.z);
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.castShadow = shadows;
      inst.receiveShadow = shadows;
      group.add(inst);
    }
  }

  const plinthGeo = new THREE.BoxGeometry(1, 0.5, 1).translate(0, -0.25, 0);
  const plinthMat = new THREE.MeshStandardMaterial({ color: 0x56534c, roughness: 0.95, metalness: 0 });
  for (const plinthCell of plinthPlacements.length > 0 ? byCell(plinthPlacements) : []) {
    const plinthPlacements = plinthCell;
    const plinths = new THREE.InstancedMesh(plinthGeo, plinthMat, plinthPlacements.length);
    for (let i = 0; i < plinthPlacements.length; i++) {
      const p = plinthPlacements[i]!;
      plinths.setMatrixAt(i, p.mat);
      plinths.setColorAt(i, WHITE);
      if (refsOut) refsOut[p.bi]?.push({ mesh: plinths, index: i, x: p.x, y: p.y, z: p.z, yaw: p.yaw, sx: p.sx, sy: p.sy, sz: p.sz });
    }
    plinths.userData.plinth = true;
    plinths.userData.cell = buildingCell(plinthPlacements[0]!.x, plinthPlacements[0]!.z);
    plinths.instanceMatrix.needsUpdate = true;
    if (plinths.instanceColor) plinths.instanceColor.needsUpdate = true;
    plinths.computeBoundingSphere();
    plinths.castShadow = shadows;
    plinths.receiveShadow = shadows;
    group.add(plinths);
  }

  const churches = await buildChurches(map, shadows, loader, budget, refsOut);
  if (churches) group.add(churches);

  return group;
}
