// Unit models from glTF files. Put them in public/models/rts/ and list them in
// public/models/rts/models.json, keyed by unit key:
//
//   { "bradley": { "file": "bradley.glb" },
//     "hind":    { "file": "mi24.glb", "rotY": 180, "scale": 0.01 } }
//
// file:   the .glb (or .gltf) in that folder
// scale:  optional; without it the model is scaled to the length of the built-in box model
// rotY:   optional turn in degrees, for models that do not face +z
// y:      optional lift in metres
// Nodes named "turret", "gun", "rotor" and "tail_rotor" (any case, the name may also just contain
// the word) are turned with the unit. Units without a file keep the box model, and so does the
// whole game when models.json is missing.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { UnitKey } from '../config';

export interface GlbEntry {
  file: string;
  scale?: number;
  rotY?: number;
  y?: number;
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
}

const BASE = `${import.meta.env.BASE_URL}models/rts/`;
const templates = new Map<UnitKey, THREE.Group>();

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

/** Loads every model listed in models.json; `lengthOf` gives the length to fit a model to. */
export async function loadUnitModels(lengthOf: (key: UnitKey) => number, keys: readonly UnitKey[]): Promise<number> {
  let manifest: Record<string, GlbEntry>;
  try {
    const res = await fetch(`${BASE}models.json`, { cache: 'no-cache' });
    if (!res.ok) return 0;
    manifest = (await res.json()) as Record<string, GlbEntry>;
  } catch {
    return 0;
  }
  const loader = new GLTFLoader();
  const known = new Set<string>(keys);
  await Promise.all(
    Object.entries(manifest).map(async ([key, entry]) => {
      if (!known.has(key) || !entry?.file) {
        console.warn(`models.json: unknown unit '${key}'`);
        return;
      }
      try {
        const gltf = await loader.loadAsync(BASE + entry.file);
        gltf.scene.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        templates.set(key as UnitKey, fitModel(gltf.scene, entry, lengthOf(key as UnitKey)));
      } catch (e) {
        console.warn(`models.json: cannot load ${entry.file} for '${key}'`, e);
      }
    }),
  );
  return templates.size;
}

export function hasGlb(key: UnitKey): boolean {
  return templates.has(key);
}

function findNode(root: THREE.Object3D, words: string[], not: string[] = []): THREE.Object3D | null {
  let hit: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (hit) return;
    const n = o.name.toLowerCase();
    if (words.some((w) => n.includes(w)) && !not.some((w) => n.includes(w))) hit = o;
  });
  return hit;
}

/** A copy of a loaded model for one unit, with its moving parts found by name. */
export function glbInstance(key: UnitKey): GlbInstance | null {
  const t = templates.get(key);
  if (!t) return null;
  const root = t.clone(true);
  root.traverse((o) => (o.userData.restQ = o.quaternion.clone()));
  return {
    root,
    turret: findNode(root, ['turret', 'wieza', 'wieża', 'bashnya']),
    gun: findNode(root, ['gun', 'barrel', 'cannon', 'lufa'], ['gunner']),
    rotor: findNode(root, ['rotor', 'wirnik'], ['tail', 'ogon']),
    tailRotor: findNode(root, ['tail_rotor', 'tailrotor', 'tail rotor', 'ogon']),
  };
}

/** Wrecks: every mesh of the copy turns to the burnt material. */
export function burnGlb(inst: GlbInstance, burnt: THREE.Material): void {
  inst.root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = burnt;
  });
  if (inst.rotor) inst.rotor.visible = false;
}

const _q = new THREE.Quaternion();
const AXIS = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0) };

/** Turn a moving part about its own axis, from the pose it has in the file. */
export function turnNode(node: THREE.Object3D, axis: 'x' | 'y', angle: number): void {
  const rest = node.userData.restQ as THREE.Quaternion | undefined;
  _q.setFromAxisAngle(AXIS[axis], angle);
  if (rest) node.quaternion.copy(rest).multiply(_q);
  else node.quaternion.copy(_q);
}
