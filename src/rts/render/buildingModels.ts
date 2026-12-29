// Real glTF building models for towns and villages: loads Polish/Central-European pl_set plus
// filtered non-American industrial/town models from rural/brown/down, chooses a deterministic
// size-matched variant per building, and renders each primitive with an InstancedMesh.
// Churches (kind 5) use the downloaded church_pl.glb.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GameMap } from '../map/gameMap';
import {
  type BuildingCatalogEntry, type BuildingSetName, type HousePlacement, houseStuff, isAllowedBuilding, placeHouses, SETS, setOf,
} from '../map/housePlacement';
import { normaliseMaterials } from './glbModels';
import {
  applyTextureBudget,
  collectMaterialTextures,
  disposeUnusedTextures,
  type TextureBudget,
} from './textureBudget';

const BASE = `${import.meta.env.BASE_URL}models/rts/buildings/`;
const UP = new THREE.Vector3(0, 1, 0);
const IDENTITY = new THREE.Matrix4();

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
      // wood burns, a filling station blows up: houseDamage.ts and ruinView.ts ask the material
      mat.userData.stuff = houseStuff(entry.name);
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

// Church model (Old Church in Poland, LukaszKmak, CC BY 4.0): metres, origin at footprint centre on
// the ground, length along +Z with the tower towards +Z.
const CHURCH_URL = `${BASE}church_pl.glb`;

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
  churches: readonly HousePlacement[],
  shadows: boolean,
  loader: GLTFLoader,
  budget?: TextureBudget,
  refsOut?: BuildingInstanceRef[][],
): Promise<THREE.Group | null> {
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
  const entries = churches.map((p) => {
    q.setFromAxisAngle(UP, p.yaw);
    return { p, mat: new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(p.sx, p.sy, p.sz)) };
  });
  const group = new THREE.Group();
  for (const prim of prims) {
    const inst = new THREE.InstancedMesh(prim.geometry, prim.material, entries.length);
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]!;
      inst.setMatrixAt(i, e.mat);
      inst.setColorAt(i, WHITE);
      if (refsOut) refsOut[e.p.bi]?.push({ mesh: inst, index: i, x: e.p.x, y: e.p.y, z: e.p.z, yaw: e.p.yaw, sx: e.p.sx, sy: e.p.sy, sz: e.p.sz });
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

  const placed = placeHouses(map, catalog);
  for (const { bi, variant, x, y, z, yaw, sx, sy, sz } of placed) {
    if (!variant) continue;
    const set = variant.set ?? setOf(variant);
    if (set) usedSets.add(set);
    usedVariants.add(variant.name);

    pos.set(x, y, z);
    q.setFromAxisAngle(UP, yaw);
    scale.set(sx, sy, sz);

    const mat = new THREE.Matrix4().compose(pos, q, scale);
    let list = instancesByVariant.get(variant.name);
    if (!list) {
      list = [];
      instancesByVariant.set(variant.name, list);
    }
    list.push({ mat, bi, x, y, z, yaw, sx, sy, sz });

    const psx = variant.w * sx;
    const psz = variant.d * sz;
    const look = looks[variant.name];
    if (looksOut && look) {
      looksOut[bi] = {
        wall: new THREE.Color(look.wall), roof: new THREE.Color(look.roof), flat: look.flat, eave: look.eave,
        w: psx, d: psz, h: variant.h * sy, yaw,
      };
      lookSets[bi] = set;
    }
    const plinthScale = new THREE.Vector3(psx, 1, psz);
    plinthPlacements.push({
      mat: new THREE.Matrix4().compose(pos, q, plinthScale),
      bi, x, y, z, yaw, sx: psx, sy: 1, sz: psz,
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

  const churches = await buildChurches(placed.filter((p) => !p.variant), shadows, loader, budget, refsOut);
  if (churches) group.add(churches);

  return group;
}
