// Unit models from glTF files. Put them in public/models/rts/ and list them in
// public/models/rts/models.json, keyed by unit key:
//
//   { "bradley": { "file": "bradley.glb" },
//     "hind":    { "file": "mi24.glb", "rotY": 180, "scale": 0.01 } }
//
// file:   the .glb (or .gltf) in that folder
// scale:  optional; without it the model is scaled to the length of the built-in box model
// length: optional; fit the model to this length in metres instead (ignored with scale)
// rotY:   optional turn in degrees, for models that do not face +z
// y:      optional lift in metres
// nodes:  optional node names overriding the search by name: turret, gun, rotor, tailRotor,
//         plus tailAxis ("x" | "y" | "z", the tail rotor's axle, default "x")
// pivots: optional pivot points {turret, rotor, tailRotor} for a file whose parts are in place but
//         not centred on their own axes (the turn then goes about that point)
// A sidecar "<file name>.json" next to a model (written by the model tools) lists the pivots of parts
// whose vertices are centred on them: turretPivot, gunPivot, hub, tailHub, hinges; the loader puts
// those parts in place and turns them about those points.
// Nodes named "turret", "gun", "rotor" and "tail_rotor" (any case, the name may also just contain
// the word) are turned with the unit. Units without a file keep the box model, and so does the
// whole game when models.json is missing. Keys the game does not know are skipped; the extra keys
// "jet_west" and "jet_east" replace the air strike jets of that side.
// Textures may be KTX2 (KHR_texture_basisu) and meshes meshopt-compressed.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Side } from '../config';

type Vec3 = [number, number, number];
type Axis = 'x' | 'y' | 'z';

export interface GlbEntry {
  file: string;
  scale?: number;
  length?: number;
  rotY?: number;
  y?: number;
  nodes?: { turret?: string; gun?: string; rotor?: string; tailRotor?: string; tailAxis?: Axis };
  pivots?: { turret?: Vec3; rotor?: Vec3; tailRotor?: Vec3 };
}

export interface GlbTemplate {
  scene: THREE.Group;
}

export interface GlbInstance {
  root: THREE.Group;
  turret: THREE.Object3D | null;
  gun: THREE.Object3D | null;
  rotor: THREE.Object3D | null;
  tailRotor: THREE.Object3D | null;
  /** axis the tail rotor turns about */
  tailAxis: Axis;
}

interface Template {
  root: THREE.Group;
  entry: GlbEntry;
}

/** Strike jets have no unit key: models.json lists them as jet_west / jet_east. */
const JET_KEYS: Record<string, Side> = { jet_west: 0, jet_east: 1 };
const JET_LENGTH: Record<string, number> = { jet_west: 16, jet_east: 20 };

const BASE = `${import.meta.env.BASE_URL}models/rts/`;
const templates = new Map<string, Template>();
const jetTemplates = new Map<Side, THREE.Group>();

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
  turretPivot?: Vec3;
  /** gun pivot: relative to the turret pivot on a tank, in model space on a helicopter */
  gunPivot?: Vec3;
  hub?: Vec3;
  tailHub?: Vec3;
  /** jet control surfaces: each sits at its hinge point `a` */
  hinges?: { name: string; a: Vec3 }[];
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

/**
 * Loads every model listed in models.json; `lengthOf` gives the length to fit a model to.
 * `keys` are the unit keys the game knows: others in the file are skipped (a stale or future key
 * must not break anything), except the jets. The renderer is needed to pick KTX2 texture formats.
 */
export async function loadUnitModels(
  renderer: THREE.WebGLRenderer,
  lengthOf: (key: string) => number,
  keys: readonly string[],
): Promise<number> {
  let manifest: Record<string, GlbEntry>;
  try {
    const res = await fetch(`${BASE}models.json`, { cache: 'no-cache' });
    if (!res.ok) return 0;
    manifest = (await res.json()) as Record<string, GlbEntry>;
  } catch {
    return 0;
  }
  const ktx2 = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`).detectSupport(renderer);
  const loader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  const known = new Set<string>(keys);
  // one load per file: the units sharing a model share its geometry and textures
  const files = new Map<string, Promise<{ scene: THREE.Group; side: Sidecar }>>();
  const open = (file: string) => {
    let p = files.get(file);
    if (!p) {
      p = Promise.all([loader.loadAsync(BASE + file), readSidecar(file)]).then(([gltf, side]) => {
        gltf.scene.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        return { scene: gltf.scene, side };
      });
      files.set(file, p);
    }
    return p;
  };
  const skipped: string[] = [];
  await Promise.all(
    Object.entries(manifest).map(async ([key, entry]) => {
      const jet = JET_KEYS[key];
      if (!entry?.file || (jet === undefined && !known.has(key))) {
        skipped.push(key);
        return;
      }
      try {
        const { scene, side } = await open(entry.file);
        const copy = scene.clone(true); // shares geometry and materials
        rig(copy, entry, side);
        if (jet !== undefined) {
          hideGear(copy);
          const fitted = fitModel(copy, entry, entry.length ?? JET_LENGTH[key]!);
          fitted.updateMatrixWorld(true);
          // a jet flies about its centre, not its belly
          const h = new THREE.Box3().setFromObject(fitted).getSize(new THREE.Vector3()).y;
          const wrap = new THREE.Group();
          fitted.position.y = -h / 2;
          wrap.add(fitted);
          jetTemplates.set(jet, wrap);
        } else {
          const fitted = fitModel(copy, entry, entry.length ?? lengthOf(key));
          templates.set(key, { root: fitted, entry });
        }
      } catch (e) {
        console.warn(`models.json: cannot load ${entry.file} for '${key}'`, e);
      }
    }),
  );
  ktx2.dispose();
  if (skipped.length > 0 && import.meta.env.DEV) console.debug(`models.json: skipped keys the game does not know: ${skipped.join(', ')}`);
  return templates.size + jetTemplates.size;
}

export function hasGlb(key: string): boolean {
  return templates.has(key);
}

/** A copy of the glTF jet for a side, or null while it has none. */
export function glbJet(side: Side): THREE.Group | null {
  return jetTemplates.get(side)?.clone(true) ?? null;
}

function findNode(root: THREE.Object3D, words: string[], not: string[] = []): THREE.Object3D | null {
  return lower(root, words, not);
}

/** A copy of a loaded model for one unit, with its moving parts found by name. */
export function glbInstance(key: string): GlbInstance | null {
  const t = templates.get(key);
  if (!t) return null;
  const root = t.root.clone(true);
  root.traverse((o) => (o.userData.restQ = o.quaternion.clone()));
  const n = t.entry.nodes ?? {};
  const named = (name: string | undefined) => (name ? byName(root, name) : null);
  return {
    root,
    // repivoted groups first ('turret_pivot' ...), then the plain nodes by name
    turret: named(n.turret) ?? byName(root, 'turret_pivot') ?? findNode(root, ['turret', 'wieza', 'wieża', 'bashnya']),
    gun: named(n.gun) ?? findNode(root, ['gun', 'barrel', 'cannon', 'lufa'], ['gunner']),
    rotor: byName(root, 'rotor_pivot') ?? named(n.rotor) ?? findNode(root, ['rotor', 'wirnik'], ['tail', 'ogon']),
    tailRotor: byName(root, 'tail_rotor_pivot') ?? named(n.tailRotor) ?? findNode(root, ['tail_rotor', 'tailrotor', 'tail rotor', 'tail_blades', 'ogon']),
    tailAxis: n.tailAxis ?? 'x',
  };
}

/** Wrecks: every mesh of the copy turns to the burnt material. */
export function burnGlb(inst: GlbInstance, burnt: THREE.Material): void {
  inst.root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = burnt;
  });
  if (inst.rotor) inst.rotor.visible = false;
  if (inst.tailRotor) inst.tailRotor.visible = false;
}

const _q = new THREE.Quaternion();
const AXIS = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

/** Turn a moving part about its own axis, from the pose it has in the file. */
export function turnNode(node: THREE.Object3D, axis: Axis, angle: number): void {
  const rest = node.userData.restQ as THREE.Quaternion | undefined;
  _q.setFromAxisAngle(AXIS[axis], angle);
  if (rest) node.quaternion.copy(rest).multiply(_q);
  else node.quaternion.copy(_q);
}
