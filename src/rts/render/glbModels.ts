// Unit models from glTF files. Put them in public/models/rts/ and list them in
// public/models/rts/models.json, keyed by unit key:
//
//   { "m2a4": { "file": "ifv_west.glb" },
//     "mi28": { "file": "heli_bulat.glb", "rotY": 180, "scale": 1 } }
//
// file:   the .glb (or .gltf) in that folder
// scale:  optional; without it the model is scaled to the length of the built-in box model
// length: optional; fit the model to this length in metres instead (ignored with scale)
// rotY:   optional turn in degrees, for models that do not face +z
// y:      optional lift in metres
// bright: optional brightness multiplier overriding the automatic albedo normalisation
// nodes:  optional node names overriding the search by name: turret, gun, rotor, tailRotor,
//         plus tailAxis ("x" | "y" | "z", the tail rotor's axle, default "x")
// pivots: optional pivot points {turret, rotor, tailRotor} for a file whose parts are in place but
//         not centred on their own axes (the turn then goes about that point)
// trackAxis:   optional UV axis ("u" | "v", default "v") for scrolling track materials
// trackScroll: optional UV scroll per metre of travel (default 0.25)
// A sidecar "<file name>.json" next to a model (written by the model tools) lists the pivots of parts
// whose vertices are centred on them: turretPivot, gunPivot, hub, tailHub, hinges; the loader puts
// those parts in place and turns them about those points.
// Nodes named "turret", "gun", "rotor" and "tail_rotor" (any case, the name may also just contain
// the word) are turned with the unit. Units without a file keep the box model, and so does the
// whole game when models.json is missing. Keys the game does not know are skipped; the extra keys
// "jet_west" and "jet_east" replace the air strike jets of that side.
// Textures may be KTX2 (KHR_texture_basisu) and meshes meshopt-compressed.

import * as THREE from 'three';
import { soak } from './wetLook';
import { warmTree } from './heat';
import { type GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { SUPPORT_HELI } from '../campaign/mission';
import { factionOnSide, PLAYER_PKG, resolveForceSpec } from '../campaign/roles';
import type { DepotKind, ForceDef, MissionDef, WestFaction } from '../campaign/types';
import { AIRSTRIKE, type Faction, factionSide, type MissionJetId, PACKAGES, packagesFor, type Side, START_FORCE } from '../config';
import {
  applyTextureBudget,
  collectMaterialTextures,
  disposeUnusedTextures,
  dropMaterialDetailMaps,
  type TextureBudget,
} from './textureBudget';
import { type AnimUniforms, createAnimUniforms, patchAnimMaterials } from './vehicleAnim';
import { addWear, PAINTED, readWear, type Soil, wearPatch } from './vehicleWear';
import { addPatch } from '../../render/shaderPatch';
import { weather } from './weather';

type Vec3 = [number, number, number];
type Axis = 'x' | 'y' | 'z';

export interface GlbEntry {
  file: string;
  scale?: number;
  length?: number;
  rotY?: number;
  y?: number;
  bright?: number;
  nodes?: { turret?: string; gun?: string; rotor?: string; tailRotor?: string; tailAxis?: Axis };
  pivots?: { turret?: Vec3; rotor?: Vec3; tailRotor?: Vec3 };
  trackAxis?: 'u' | 'v';
  trackScroll?: number;
}

export interface GlbTemplate {
  scene: THREE.Group;
}

export interface GlbInstance {
  root: THREE.Group;
  turret: THREE.Object3D | null;
  gun: THREE.Object3D | null;
  rotor: THREE.Object3D | null;
  /** lower rotor of a coaxial pair, turns the other way */
  rotorLower: THREE.Object3D | null;
  tailRotor: THREE.Object3D | null;
  /** axis the tail rotor turns about */
  tailAxis: Axis;
  /** telescopic antenna mast of a jammer, its foot at the node's origin */
  mast: THREE.Object3D | null;
  /** cloned track map textures for per-unit UV scrolling */
  tracks: THREE.Texture[];
  trackAxis: 'u' | 'v';
  trackScroll: number;
  /** group the gun elevates in (inside the turret pivot), and the gun node's rest slide position */
  elevPivot: THREE.Object3D | null;
  gunRestZ: number;
  /** wheels, ramp and belts driven by the `_anim` vertex attribute: the unit's uniforms and the kinds present (bit mask) */
  anim: { uni: AnimUniforms; kinds: number; unit: number } | null;
  /** how dirty this one is (vehicleWear.ts) */
  soil: Soil;
}

interface Template {
  root: THREE.Group;
  entry: GlbEntry;
  side: Sidecar;
}

/** Strike jets have no unit key: models.json lists them as jet_west / jet_east (and optional jet_f35). */
const JET_KEYS: Record<string, Side> = { jet_west: 0, jet_east: 1 };
const JET_LENGTH: Record<string, number> = { jet_west: 16, jet_east: 20, jet_f35: 16 };

/** Drone models have no unit key: models.json lists them as drone_fpv / drone_orlan / drone_lancet. */
export type DroneModelKey = 'drone_fpv' | 'drone_orlan' | 'drone_lancet';
const DRONE_LENGTH: Record<DroneModelKey, number> = {
  drone_fpv: 1.25,
  drone_orlan: 2.3,
  drone_lancet: 1.65,
};

/** Depot models have no unit key: models.json lists them as depot_ammo / depot_fuel. */
const DEPOT_KEYS: Record<string, DepotKind> = { depot_ammo: 'ammo', depot_fuel: 'fuel' };

const BASE = `${import.meta.env.BASE_URL}models/rts/`;
const templates = new Map<string, Template>();
const jetTemplates = new Map<Side, THREE.Group>();
let f35JetTemplate: THREE.Group | null = null;
const droneTemplates = new Map<DroneModelKey, THREE.Group>();
const depotTemplates = new Map<DepotKind, THREE.Group>();

/** Fit, turn and lift a loaded scene: the result faces +z with its base on y = 0. */
export function fitModel(scene: THREE.Object3D, entry: GlbEntry, length: number): THREE.Group {
  const holder = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(scene);
  inner.rotation.y = ((entry.rotY ?? 0) * Math.PI) / 180;
  holder.add(inner);
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder);
  const size = box.getSize(new THREE.Vector3());
  const s = entry.scale ?? (size.z > 1e-6 ? length / size.z : 1);
  inner.scale.setScalar(s);
  holder.updateMatrixWorld(true);
  box.setFromObject(holder);
  const c = box.getCenter(new THREE.Vector3());
  inner.position.set(-c.x, -box.min.y + (entry.y ?? 0), -c.z);
  return holder;
}

interface Sidecar {
  albedo?: number;
  turretPivot?: Vec3;
  /** gun pivot: relative to the turret pivot on a tank, in model space on a helicopter */
  gunPivot?: Vec3;
  hub?: Vec3;
  tailHub?: Vec3;
  /** jet control surfaces: each sits at its hinge point `a` */
  hinges?: { name: string; a: Vec3 }[];
  /** parts driven by the `_ANIM` vertex attribute; `axis` "z" when the lateral axis is local Z */
  anim?: { wheels?: unknown; ramp?: unknown; tracks?: unknown; axis?: 'x'; groups?: number[][]; /** metres in one unit of the hull mesh, 1 if left out */ unit?: number };
}

const has = (side: Sidecar) => Object.keys(side).length > 0;

/** Optional "<file>.json" next to a model: pivot points written by the model tools. */
async function readSidecar(file: string): Promise<Sidecar> {
  try {
    const res = await fetch(BASE + file.replace(/\.(glb|gltf)$/i, '.json'));
    if (!res.ok) return {};
    return (await res.json()) as Sidecar;
  } catch {
    return {};
  }
}

/** Where dirt gathers and what is field paint, for the vehicles that have it (vehicleWear.ts). */
async function loadWear(gltf: GLTF, file: string, entry: GlbEntry, side: Sidecar): Promise<void> {
  let bytes: Uint8Array[];
  try {
    const res = await fetch(`${BASE}wear/${file.replace(/\.(glb|gltf)$/i, '.bin')}`);
    if (!res.ok) return;
    bytes = readWear(new Uint8Array(await res.arrayBuffer()));
  } catch {
    return;
  }
  // the primitives of the file in order, and the place each mesh has once turret and gun are put on
  const starts: number[] = [];
  let n = 0;
  for (const m of (gltf.parser.json as { meshes: { primitives: unknown[] }[] }).meshes) {
    starts.push(n);
    n += m.primitives.length;
  }
  const meshes: THREE.Mesh[] = [];
  gltf.scene.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
  const posed = gltf.scene.clone(true);
  const twins: THREE.Mesh[] = [];
  posed.traverse((o) => (o as THREE.Mesh).isMesh && twins.push(o as THREE.Mesh));
  rig(posed, entry, side);
  posed.updateMatrixWorld(true);
  meshes.forEach((mesh, i) => {
    const at = gltf.parser.associations.get(mesh) as { meshes?: number; primitives?: number } | undefined;
    if (at?.meshes === undefined) return;
    if (!addWear(twins[i]!, bytes[starts[at.meshes]! + (at.primitives ?? 0)])) console.warn(`wear/${file}: made for another version of this model, run tools/godot/brud.py and brud_www.py`);
  });
}

function byName(root: THREE.Object3D, name: string): THREE.Object3D | null {
  return root.getObjectByName(name) ?? null;
}

function lower(root: THREE.Object3D, words: string[], not: string[] = []): THREE.Object3D | null {
  let hit: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (hit || o === root) return;
    const n = o.name.toLowerCase();
    if (n && words.some((w) => n.includes(w)) && !not.some((w) => n.includes(w))) hit = o;
  });
  return hit;
}

/** Every node (not nested in another hit) whose name contains one of the words. */
function every(root: THREE.Object3D, words: string[], not: string[]): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const walk = (o: THREE.Object3D) => {
    const n = o.name.toLowerCase();
    if (o !== root && n && words.some((w) => n.includes(w)) && !not.some((w) => n.includes(w))) {
      out.push(o);
      return;
    }
    o.children.forEach(walk);
  };
  walk(root);
  return out;
}

/**
 * Parts of a prepared file sit at the file's origin with their vertices already in place, so a turn
 * about the node origin would swing them about the wrong point. Put the given nodes under a group at
 * the pivot (world pose unchanged); the group is what gets turned.
 */
function repivot(scene: THREE.Object3D, name: string, pivot: Vec3, nodes: (THREE.Object3D | null)[]): THREE.Object3D | null {
  const parts = nodes.filter((n): n is THREE.Object3D => !!n);
  if (parts.length === 0) return null;
  const g = new THREE.Group();
  g.name = name;
  g.position.set(...pivot);
  scene.add(g);
  scene.updateMatrixWorld(true);
  for (const n of parts) g.attach(n);
  return g;
}

/**
 * The tools that prepare the models write each moving part with its vertices around its own pivot
 * and leave the node at the origin, the pivot point being in the sidecar. Put such nodes in place.
 */
function place(scene: THREE.Object3D, side: Sidecar, entry: GlbEntry): void {
  const nodes = entry.nodes ?? {};
  const at = (node: THREE.Object3D | null | undefined, p: Vec3 | undefined) => {
    if (node && p) node.position.set(...p);
  };
  const turret = (nodes.turret && byName(scene, nodes.turret)) || lower(scene, ['turret', 'wieza', 'wieża', 'bashnya']);
  const gun = (nodes.gun && byName(scene, nodes.gun)) || lower(scene, ['gun', 'barrel', 'cannon', 'lufa'], ['gunner']);
  if (side.turretPivot) {
    at(turret, side.turretPivot);
    if (side.gunPivot) at(gun, [side.turretPivot[0] + side.gunPivot[0], side.turretPivot[1] + side.gunPivot[1], side.turretPivot[2] + side.gunPivot[2]]);
  } else if (side.gunPivot) {
    at(gun, side.gunPivot);
  }
  for (const n of every(scene, ['rotor_blades', 'rotor_hub'], ['tail'])) at(n, side.hub);
  for (const n of every(scene, ['tail_blades', 'tail_hub'], [])) at(n, side.tailHub);
  for (const h of side.hinges ?? []) at(byName(scene, h.name), h.a);
}

/** Put the gun under a group at its pivot (world pose unchanged); that group is what elevates. */
function repivotGun(scene: THREE.Object3D, gun: THREE.Object3D, pivot: Vec3): void {
  const parent = gun.parent;
  if (!parent) return;
  scene.updateMatrixWorld(true);
  const g = new THREE.Group();
  g.name = 'elev_pivot'; // no "gun" in the name: the gun is found by name
  parent.add(g);
  g.position.copy(parent.worldToLocal(scene.localToWorld(new THREE.Vector3(...pivot))));
  g.updateMatrixWorld(true);
  g.attach(gun);
}

/** Turret (with its gun), main rotor and tail rotor rigged about their pivots. */
function rig(scene: THREE.Object3D, entry: GlbEntry, side: Sidecar): void {
  const nodes = entry.nodes ?? {};
  const piv = entry.pivots ?? {};
  if (has(side)) place(scene, side, entry);
  scene.updateMatrixWorld(true);
  const turretPivot = piv.turret ?? side.turretPivot;
  if (turretPivot) {
    const turret = (nodes.turret && byName(scene, nodes.turret)) || lower(scene, ['turret', 'wieza', 'wieża', 'bashnya']);
    const gun = (nodes.gun && byName(scene, nodes.gun)) || lower(scene, ['gun', 'barrel', 'cannon', 'lufa'], ['gunner']);
    // the gun rides with the turret; a gun already inside the turret node stays where it is
    const parts = turret ? [turret, gun && !turret.getObjectById(gun.id) ? gun : null] : [];
    repivot(scene, 'turret_pivot', turretPivot, parts);
    // the gun elevates about its own pivot, inside the turret pivot
    if (turret && gun && side.gunPivot && piv.turret === undefined) {
      repivotGun(scene, gun, [turretPivot[0] + side.gunPivot[0], turretPivot[1] + side.gunPivot[1], turretPivot[2] + side.gunPivot[2]]);
    }
  }
  const rotorPivot = piv.rotor ?? side.hub;
  if (rotorPivot) {
    const named = nodes.rotor ? byName(scene, nodes.rotor) : null;
    const parts = named ? [named] : every(scene, ['rotor_blades', 'rotor_hub', 'rotor', 'wirnik'], ['tail', 'ogon']);
    repivot(scene, 'rotor_pivot', rotorPivot, parts);
  }
  const tailPivot = piv.tailRotor ?? side.tailHub;
  if (tailPivot) {
    const named = nodes.tailRotor ? byName(scene, nodes.tailRotor) : null;
    const parts = named ? [named] : every(scene, ['tail_blades', 'tail_hub', 'tail_rotor', 'tailrotor', 'tail rotor', 'ogon'], []);
    repivot(scene, 'tail_rotor_pivot', tailPivot, parts);
  }
}

/** Landing gear stays out of the air strike jets. */
function hideGear(scene: THREE.Object3D): void {
  scene.traverse((o) => {
    if (/gear|wheel|undercarriage/i.test(o.name)) o.visible = false;
  });
}

const TARGET_ALBEDO = 0.22;
const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

function mapBrightness(tex: THREE.Texture | null | undefined, cache: Map<THREE.Texture, number>): number {
  if (!tex) return 1;
  const hit = cache.get(tex);
  if (hit !== undefined) return hit;
  let bright = 0.25;
  if (!(tex as THREE.CompressedTexture).isCompressedTexture && tex.image && typeof document !== 'undefined') {
    try {
      const size = 32;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(tex.image as CanvasImageSource, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        const isSrgb = tex.colorSpace === THREE.SRGBColorSpace;
        let sum = 0;
        let n = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] === 0) continue;
          let r = data[i] / 255;
          let g = data[i + 1] / 255;
          let b = data[i + 2] / 255;
          if (isSrgb) {
            r = srgbToLinear(r);
            g = srgbToLinear(g);
            b = srgbToLinear(b);
          }
          sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
          n++;
        }
        if (n > 0) bright = sum / n;
      }
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      // unreadable image (e.g. non-canvas source or tainted): keep 0.25 fallback
    }
  }
  cache.set(tex, bright);
  return bright;
}

function cloneMaterials(root: THREE.Object3D): THREE.Material[] {
  const cloned = new Map<THREE.Material, THREE.Material>();
  const mapOne = (m: THREE.Material) => {
    let c = cloned.get(m);
    if (!c) {
      c = m.clone();
      soak(c);
      cloned.set(m, c);
    }
    return c;
  };
  root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    const mesh = o as THREE.Mesh;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(mapOne) : mapOne(mesh.material);
  });
  return [...cloned.values()];
}

function estimateAlbedo(materials: THREE.Material[]): number {
  const texCache = new Map<THREE.Texture, number>();
  let sum = 0;
  let count = 0;
  for (const m of materials) {
    const std = m as THREE.MeshStandardMaterial;
    if (!std.color?.isColor) continue;
    const lum = 0.2126 * std.color.r + 0.7152 * std.color.g + 0.0722 * std.color.b;
    sum += lum * mapBrightness(std.map, texCache);
    count++;
  }
  return count > 0 ? sum / count : TARGET_ALBEDO;
}

/**
 * Clones materials once per model, clamps metalness when no scene environment map exists, and
 * boosts dark albedos towards TARGET_ALBEDO (clamped to [1, 2.5], or overridden by `bright`).
 */
export function normaliseMaterials(
  root: THREE.Object3D,
  options: { albedo?: number; hasEnv?: boolean; bright?: number; dropDetailMaps?: boolean } = {},
): number {
  const mats = cloneMaterials(root);
  if (options.dropDetailMaps) {
    for (const m of mats) dropMaterialDetailMaps(m);
  }
  if (!options.hasEnv) {
    for (const m of mats) {
      if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        const std = m as THREE.MeshStandardMaterial;
        std.metalness = Math.min(std.metalness, 0.2);
      }
    }
  }
  const albedo = typeof options.albedo === 'number' ? options.albedo : estimateAlbedo(mats);
  const autoK = Math.min(2.5, Math.max(1, TARGET_ALBEDO / Math.max(albedo, 1e-4)));
  const k = options.bright ?? autoK;
  if (k !== 1) {
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (std.color?.isColor) std.color.multiplyScalar(k);
    }
  }
  return k;
}

function rescaleMaterials(root: THREE.Object3D, factor: number): void {
  for (const m of cloneMaterials(root)) {
    const std = m as THREE.MeshStandardMaterial;
    if (std.color?.isColor) std.color.multiplyScalar(factor);
  }
}

/** Flying craft pitch/roll about their centre, not their belly. */
function centreFlying(fitted: THREE.Group): THREE.Group {
  fitted.updateMatrixWorld(true);
  const h = new THREE.Box3().setFromObject(fitted).getSize(new THREE.Vector3()).y;
  const wrap = new THREE.Group();
  fitted.position.y = -h / 2;
  wrap.add(fitted);
  return wrap;
}

function collectTrackTextures(root: THREE.Object3D): Set<THREE.Texture> {
  const out = new Set<THREE.Texture>();
  root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    const mats = Array.isArray((o as THREE.Mesh).material)
      ? ((o as THREE.Mesh).material as THREE.Material[])
      : [(o as THREE.Mesh).material as THREE.Material];
    for (const m of mats) {
      if (!m || !TRACK_MAT_RE.test(m.name)) continue;
      const std = m as THREE.MeshStandardMaterial;
      if (std.map) out.add(std.map);
    }
  });
  return out;
}

/**
 * Returns the unit, jet and drone manifest keys that can appear in a match for `factions`.
 */
export function matchUnitKeys(factions: readonly Faction[], extraKeys: Iterable<string> = []): string[] {
  const keys = new Set<string>(extraKeys);
  for (const faction of factions) {
    for (const pkg of packagesFor(faction)) {
      for (const u of pkg.units) keys.add(u);
      for (const p of pkg.passengers) keys.add(p);
    }
    for (const pkg of START_FORCE[faction]) {
      for (const u of pkg.units) keys.add(u);
      for (const p of pkg.passengers) keys.add(p);
    }
    keys.add(factionSide(faction) === 0 ? 'jet_west' : 'jet_east');
    keys.add('drone_fpv');
    if (faction === 'ru') keys.add('drone_orlan');
  }
  return [...keys];
}

/**
 * Returns only the unit, jet and drone manifest keys that can appear in a campaign mission.
 * Avoids loading unused faction/shop GLBs when a mission restricts enemy buying or player roles.
 */
export function missionUnitKeys(
  def: MissionDef,
  west: WestFaction,
  extraKeys: Iterable<string> = [],
): string[] {
  const keys = new Set<string>(extraKeys);
  const addPkg = (id: string) => {
    const pkg = PACKAGES.find((p) => p.id === id);
    if (!pkg) return;
    for (const u of pkg.units) keys.add(u);
    for (const p of pkg.passengers) keys.add(p);
  };
  const own = factionOnSide(def.playerSide, west);
  const foe = factionOnSide((1 - def.playerSide) as Side, west);
  const addForce = (f: ForceDef, faction: Faction) => {
    const spec = resolveForceSpec(f, west, faction);
    for (const u of spec.units) keys.add(u);
    for (const p of spec.passengers) keys.add(p);
  };
  for (const f of [...def.player.forces, ...(def.convoy?.forces ?? [])]) addForce(f, own);
  for (const v of def.enemyColumn?.vehicles ?? []) addForce({ unitsFor: v.unitsFor, ...(v.passengersFor ? { passengersFor: v.passengersFor } : {}), at: { x: 0, z: 0 } }, foe);
  for (const f of [...def.enemy.forces, ...(def.enemy.hardForces ?? [])]) addForce(f, foe);
  for (const ev of def.events ?? []) {
    for (const act of ev.actions) {
      if (act.kind === 'reinforce') {
        for (const f of act.forces) addForce(f, own);
      } else if (act.kind === 'wave') {
        for (const f of act.wave.forces) addForce(f, foe);
        for (const f of act.wave.hardForces ?? []) addForce(f, foe);
      } else if (act.kind === 'heliRaid') {
        keys.add(foe === 'ru' ? 'ka52' : 'ah64');
      }
    }
  }
  for (const role of def.player.roles) {
    addPkg(PLAYER_PKG[role][own]);
  }
  if (def.enemy.buy !== false) {
    for (const pkg of packagesFor(foe)) addPkg(pkg.id);
    for (const pkg of START_FORCE[foe]) addPkg(pkg.id);
  }
  keys.add(def.playerSide === 0 ? 'jet_west' : 'jet_east');
  if (def.enemy.buy !== false || def.enemy.points >= AIRSTRIKE[foe].cost) {
    keys.add(factionSide(foe) === 0 ? 'jet_west' : 'jet_east');
  }
  // one side of every battle is Russia, which brings its own drones
  keys.add('drone_fpv');
  keys.add('drone_orlan');
  keys.add('drone_lancet');
  for (const d of def.depots ?? []) {
    keys.add(d.kind === 'ammo' ? 'depot_ammo' : 'depot_fuel');
  }
  if (def.support?.air?.kind === 'apache') {
    keys.add(SUPPORT_HELI[def.playerSide].key);
  } else if (def.support?.air?.kind === 'jets') {
    if (def.support.air.aircraft.some((a) => a.id === 'f35')) keys.add('jet_f35');
  }
  return [...keys];
}

/** Returns all loaded unit, jet, drone and depot template roots (for memory inspection). */
export function loadedUnitTemplateRoots(): THREE.Object3D[] {
  const roots: THREE.Object3D[] = [];
  for (const t of templates.values()) roots.push(t.root);
  for (const j of jetTemplates.values()) roots.push(j);
  if (f35JetTemplate) roots.push(f35JetTemplate);
  for (const d of droneTemplates.values()) roots.push(d);
  for (const dp of depotTemplates.values()) roots.push(dp);
  return roots;
}

/**
 * Loads models listed in models.json whose key is in `keys`; `lengthOf` gives the length to fit a model to.
 * Keys not in `keys` are skipped. The renderer is needed to pick KTX2 texture formats.
 */
export async function loadUnitModels(
  renderer: THREE.WebGLRenderer,
  lengthOf: (key: string) => number,
  keys: readonly string[],
  scene?: THREE.Scene,
  budget?: TextureBudget,
): Promise<number> {
  templates.clear();
  jetTemplates.clear();
  f35JetTemplate = null;
  droneTemplates.clear();
  depotTemplates.clear();
  let manifest: Record<string, GlbEntry>;
  try {
    const res = await fetch(`${BASE}models.json`, { cache: 'no-cache' });
    if (!res.ok) return 0;
    manifest = (await res.json()) as Record<string, GlbEntry>;
  } catch {
    return 0;
  }
  const hasEnv = Boolean(scene?.environment);
  const ktx2 = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`).detectSupport(renderer);
  const loader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  const known = new Set<string>(keys);
  // one load per file: the units sharing a model share its geometry and textures
  const files = new Map<string, Promise<{ scene: THREE.Group; side: Sidecar; k: number }>>();
  const open = (file: string, entry: GlbEntry, vehicle: boolean) => {
    let p = files.get(file);
    if (!p) {
      p = Promise.all([loader.loadAsync(BASE + file), readSidecar(file)]).then(async ([gltf, side]) => {
        gltf.scene.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        const before = budget?.dropDetailMaps ? collectMaterialTextures(gltf.scene, file) : null;
        const k = normaliseMaterials(gltf.scene, {
          albedo: side.albedo,
          hasEnv,
          dropDetailMaps: budget?.dropDetailMaps,
        });
        if (vehicle) await loadWear(gltf, file, entry, side);
        if (before) disposeUnusedTextures(before, gltf.scene);
        if (budget) {
          const skipFree = collectTrackTextures(gltf.scene);
          await applyTextureBudget(gltf.scene, budget, {
            skipFreeTextures: skipFree,
            label: file,
          });
        }
        return { scene: gltf.scene, side, k };
      });
      files.set(file, p);
    }
    return p;
  };
  const skipped: string[] = [];
  await Promise.all(
    Object.entries(manifest).map(async ([key, entry]) => {
      const jet = JET_KEYS[key];
      const isF35Jet = key === 'jet_f35';
      const droneKey = key in DRONE_LENGTH ? (key as DroneModelKey) : undefined;
      const depotKind = DEPOT_KEYS[key];
      if (!entry?.file || !known.has(key)) {
        skipped.push(key);
        return;
      }
      try {
        const { scene: base, side, k } = await open(entry.file, entry, jet === undefined && !isF35Jet && droneKey === undefined && depotKind === undefined);
        const copy = base.clone(true); // shares geometry and materials
        if (entry.bright !== undefined && entry.bright !== k) {
          rescaleMaterials(copy, entry.bright / k);
        }
        rig(copy, entry, side);
        copy.userData.gain = entry.bright ?? k; // colour gain applied by normaliseMaterials (read by tools/paint/lineup.ts)
        if (jet !== undefined) {
          hideGear(copy);
          warmTree(copy, 0.7);
          jetTemplates.set(jet, centreFlying(fitModel(copy, entry, entry.length ?? JET_LENGTH[key]!)));
        } else if (isF35Jet) {
          hideGear(copy);
          warmTree(copy, 0.7);
          f35JetTemplate = centreFlying(fitModel(copy, entry, entry.length ?? JET_LENGTH.jet_f35!));
        } else if (droneKey !== undefined) {
          warmTree(copy, 0.7);
          droneTemplates.set(droneKey, centreFlying(fitModel(copy, entry, entry.length ?? DRONE_LENGTH[droneKey])));
        } else if (depotKind !== undefined) {
          depotTemplates.set(depotKind, copy);
        } else {
          warmTree(copy, 0.7);
          const fitted = fitModel(copy, entry, entry.length ?? lengthOf(key));
          templates.set(key, { root: fitted, entry, side });
        }
      } catch (e) {
        console.warn(`models.json: cannot load ${entry.file} for '${key}'`, e);
      }
    }),
  );
  ktx2.dispose();
  if (skipped.length > 0 && import.meta.env.DEV) console.debug(`models.json: skipped keys the game does not know: ${skipped.join(', ')}`);
  return templates.size + jetTemplates.size + (f35JetTemplate ? 1 : 0) + droneTemplates.size + depotTemplates.size;
}

export function hasGlb(key: string): boolean {
  return templates.has(key);
}

export function hasGlbF35(): boolean {
  return f35JetTemplate !== null;
}

/** A copy of the glTF jet for a side (or F-35A when requested and loaded), or null while it has none. */
export function glbJet(side: Side, aircraft?: MissionJetId): THREE.Group | null {
  if (aircraft === 'f35' && f35JetTemplate) return f35JetTemplate.clone(true);
  return jetTemplates.get(side)?.clone(true) ?? null;
}

/** A copy of a loaded glTF drone model, or null when missing. */
export function glbDrone(key: DroneModelKey): THREE.Group | null {
  return droneTemplates.get(key)?.clone(true) ?? null;
}

/** A copy of a loaded glTF supply depot model, or null when missing. */
export function glbDepot(kind: DepotKind): THREE.Group | null {
  return depotTemplates.get(kind)?.clone(true) ?? null;
}

function findNode(root: THREE.Object3D, words: string[], not: string[] = []): THREE.Object3D | null {
  return lower(root, words, not);
}

const TRACK_MAT_RE = /track|gusen|tread/i;

/**
 * Clones track materials and their map textures for a single model instance so each unit scrolls
 * its UVs independently without mutating the shared template.
 */
export function cloneTrackMaterials(root: THREE.Object3D): THREE.Texture[] {
  const tracks: THREE.Texture[] = [];
  const clonedMats = new Map<THREE.Material, THREE.Material>();
  const clonedTexs = new Map<THREE.Texture, THREE.Texture>();
  const cloneIfTrack = (m: THREE.Material): THREE.Material => {
    if (!TRACK_MAT_RE.test(m.name)) return m;
    const hit = clonedMats.get(m);
    if (hit) return hit;
    const c = m.clone();
    soak(c);
    const std = c as THREE.MeshStandardMaterial;
    if (std.map) {
      let tex = clonedTexs.get(std.map);
      if (!tex) {
        tex = std.map.clone();
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.needsUpdate = true;
        clonedTexs.set(std.map, tex);
        tracks.push(tex);
      }
      std.map = tex;
      c.needsUpdate = true;
    }
    clonedMats.set(m, c);
    return c;
  };
  root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    const mesh = o as THREE.Mesh;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(cloneIfTrack) : cloneIfTrack(mesh.material);
  });
  return tracks;
}

/** Paint, dirt and rain on the materials of one unit's model; those not yet its own become its own. */
function dress(root: THREE.Object3D, file: string, tracked: boolean, soil: Soil): void {
  const name = file.replace(/\.(glb|gltf)$/i, '');
  const done = new Map<THREE.Material, THREE.Material>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const worn = mesh.geometry.hasAttribute('_wear');
    const one = (m: THREE.Material) => {
      let c = done.get(m);
      if (c) return c;
      const rolls = Array.isArray(m.userData.patches); // by patchAnimMaterials: already this unit's own
      if (!worn && !rolls) return m;
      c = rolls ? m : m.clone();
      if (worn) addPatch(c, wearPatch(name, name in PAINTED && !TRACK_MAT_RE.test(m.name), tracked, rolls, soil));
      soak(c);
      done.set(m, c);
      return c;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(one) : one(mesh.material);
  });
}

/** A copy of a loaded model for one unit, with its moving parts found by name. */
export function glbInstance(key: string): GlbInstance | null {
  const t = templates.get(key);
  if (!t) return null;
  const root = t.root.clone(true);
  root.traverse((o) => (o.userData.restQ = o.quaternion.clone()));
  const tracks = cloneTrackMaterials(root);
  // without sidecar groups the `_anim` attribute is ignored: models behave as before
  const groups = t.side.anim?.groups;
  const uni = createAnimUniforms(groups ?? [], t.entry.trackAxis ?? 'v');
  const kinds = groups ? patchAnimMaterials(root, uni) : 0;
  const soil: Soil = { value: new THREE.Vector3(0.12, 0, weather().wet) };
  dress(root, t.entry.file, Boolean(t.side.anim?.tracks), soil);
  // re-apply after cloneTrackMaterials/patchAnimMaterials/dress since Material.clone resets defines
  warmTree(root, 0.7);
  const n = t.entry.nodes ?? {};
  const named = (name: string | undefined) => (name ? byName(root, name) : null);
  const gun = named(n.gun) ?? findNode(root, ['gun', 'barrel', 'cannon', 'lufa'], ['gunner']);
  const lowerRotor = byName(root, 'rotor_lower');
  return {
    root,
    // repivoted groups first ('turret_pivot' ...), then the plain nodes by name
    turret: named(n.turret) ?? byName(root, 'turret_pivot') ?? findNode(root, ['turret', 'wieza', 'wieża', 'bashnya']),
    gun,
    rotor: lowerRotor ? byName(root, 'rotor_upper') : (byName(root, 'rotor_pivot') ?? named(n.rotor) ?? findNode(root, ['rotor', 'wirnik'], ['tail', 'ogon'])),
    rotorLower: lowerRotor,
    tailRotor: byName(root, 'tail_rotor_pivot') ?? named(n.tailRotor) ?? findNode(root, ['tail_rotor', 'tailrotor', 'tail rotor', 'tail_blades', 'ogon']),
    tailAxis: n.tailAxis ?? 'x',
    mast: byName(root, 'mast'),
    tracks,
    trackAxis: t.entry.trackAxis ?? 'v',
    trackScroll: t.entry.trackScroll ?? 0.25,
    elevPivot: gun && gun.parent?.name === 'elev_pivot' ? gun.parent : null,
    gunRestZ: gun?.position.z ?? 0,
    anim: kinds !== 0 ? { uni, kinds, unit: t.side.anim?.unit ?? 1 } : null,
    soil,
  };
}

/** Wrecks: every mesh of the copy turns to the burnt material. */
export function burnGlb(inst: GlbInstance, burnt: THREE.Material): void {
  inst.root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = burnt;
  });
  if (inst.rotor) inst.rotor.visible = false;
  if (inst.rotorLower) inst.rotorLower.visible = false;
  if (inst.tailRotor) inst.tailRotor.visible = false;
  inst.root.traverse((o) => {
    (o as THREE.Mesh).customDepthMaterial = undefined; // a wreck stands still
  });
}

const _q = new THREE.Quaternion();
const AXIS = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

const _qy = new THREE.Quaternion();
const _qx = new THREE.Quaternion();

/** Turret yaw plus pitch (a launcher box that raises as a whole): rest pose, then yaw about Y, then pitch about X. */
export function poseTurret(node: THREE.Object3D, yaw: number, pitch: number): void {
  const rest = node.userData.restQ as THREE.Quaternion | undefined;
  _qy.setFromAxisAngle(AXIS.y, yaw);
  _qx.setFromAxisAngle(AXIS.x, pitch);
  if (rest) node.quaternion.copy(rest).multiply(_qy).multiply(_qx);
  else node.quaternion.copy(_qy).multiply(_qx);
}

/** Turn a moving part about its own axis, from the pose it has in the file. */
export function turnNode(node: THREE.Object3D, axis: Axis, angle: number): void {
  const rest = node.userData.restQ as THREE.Quaternion | undefined;
  _q.setFromAxisAngle(AXIS[axis], angle);
  if (rest) node.quaternion.copy(rest).multiply(_q);
  else node.quaternion.copy(_q);
}
