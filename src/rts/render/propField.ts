// Small scenery models that military vehicles can drive over: parked cars, fences, tractors, bales.
// One instanced mesh per model, material and 700 m map cell; cells beyond the draw distance are
// hidden. A blast or a vehicle leaves a car a flattened, burnt wreck and lays a fence on the ground.
// Visual only: the simulation does not know these props.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Prop } from '../map/farmPlacement';
import type { GameMap } from '../map/gameMap';
import type { Sim, SimEvent } from '../sim/sim';
import { blobGeometry, blobMaterial } from './contactShadow';
import { normaliseMaterials } from './glbModels';

export interface PropModel {
  /** file under public/models/rts */
  url: string;
  /** military vehicles within this distance (m) of the centre flatten it; 0: nothing does */
  crushRadius: number;
  /** width and length (m) of the dark patch under it where shadow maps are off */
  blob?: [number, number];
  /** what is left of it: a burnt wreck, or the thing itself lying flat */
  wreck: 'burnt' | 'flat';
  /** draw distance (m) where it differs from the rest */
  distance?: number;
  /** the model stands on its own origin as it is, moved by `shift` m along its x; else it is centred on its footprint */
  own?: boolean;
  shift?: number;
  /** stands straight up on a slope */
  upright?: boolean;
}

const CELL_M = 700;
const HASH_M = 16;

interface Slot {
  meshes: THREE.InstancedMesh[];
  index: number;
}

const BURNT = new THREE.Color(0.16, 0.15, 0.14);
const TRODDEN = new THREE.Color(0.7, 0.66, 0.6);
const UP = new THREE.Vector3(0, 1, 0);
const SIDE = new THREE.Vector3(1, 0, 0);

export class PropField {
  readonly group = new THREE.Group();
  private readonly slots: (Slot | null)[];
  private readonly wrecked: boolean[];
  private readonly hash = new Map<string, number[]>();
  private crushTimer = 0;
  /** largest crush radius of any model */
  private readonly reach: number;

  private readonly cells: { x: number; z: number; r: number; far: number; meshes: THREE.InstancedMesh[] }[] = [];

  constructor(
    protected readonly map: GameMap,
    readonly items: Prop[],
    private readonly models: PropModel[],
    private readonly shadows: boolean,
    /** cells further than this from the camera are not drawn (m) */
    private readonly distance = Infinity,
  ) {
    this.reach = Math.max(...models.map((m) => m.crushRadius));
    this.slots = this.items.map(() => null);
    this.wrecked = this.items.map(() => false);
    this.items.forEach((c, i) => {
      const k = `${Math.floor(c.x / HASH_M)},${Math.floor(c.z / HASH_M)}`;
      let l = this.hash.get(k);
      if (!l) this.hash.set(k, (l = []));
      l.push(i);
    });
  }

  async load(renderer: THREE.WebGLRenderer, hasEnv: boolean): Promise<void> {
    if (this.items.length === 0) return;
    const ktx2 = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`).detectSupport(renderer);
    const loader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
    const base = `${import.meta.env.BASE_URL}models/rts/`;
    const used = [...new Set(this.items.map((c) => c.model))];
    const parts = new Map<number, { geometry: THREE.BufferGeometry; material: THREE.Material }[]>();
    await Promise.all(used.map(async (m) => {
      try {
        const gltf = await loader.loadAsync(`${base}${this.models[m]!.url}`);
        normaliseMaterials(gltf.scene, { hasEnv });
        gltf.scene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const list: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = [];
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
          // centre on the footprint, standing on the ground
          if (this.models[m]!.own) g.translate(this.models[m]!.shift ?? 0, 0, 0);
          else g.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          if (mats.length === 1) list.push({ geometry: g, material: mats[0]! });
          else {
            for (const grp of g.groups) {
              const sub = g.clone();
              sub.clearGroups();
              sub.setDrawRange(grp.start, grp.count);
              list.push({ geometry: sub, material: mats[grp.materialIndex ?? 0]! });
            }
          }
        });
        parts.set(m, list);
      } catch (e) {
        console.warn('model', this.models[m]!.url, e);
      }
    }));
    ktx2.dispose();

    // group by map cell and model
    const groups = new Map<string, number[]>();
    this.items.forEach((c, i) => {
      if (!parts.has(c.model)) return;
      const k = `${c.model}:${Math.floor(c.x / CELL_M)},${Math.floor(c.z / CELL_M)}`;
      let l = groups.get(k);
      if (!l) groups.set(k, (l = []));
      l.push(i);
    });
    const m = new THREE.Matrix4();
    const white = new THREE.Color(1, 1, 1);
    for (const [k, idx] of groups) {
      const model = Number(k.split(':')[0]);
      const meshes: THREE.InstancedMesh[] = [];
      for (const p of parts.get(model)!) {
        const inst = new THREE.InstancedMesh(p.geometry, p.material, idx.length);
        inst.castShadow = this.shadows;
        inst.receiveShadow = this.shadows;
        meshes.push(inst);
        this.group.add(inst);
      }
      const blob = this.shadows ? undefined : this.models[model]!.blob;
      if (blob) {
        const inst = new THREE.InstancedMesh(blobGeometry(blob[0], blob[1]), blobMaterial(), idx.length);
        inst.renderOrder = -1;
        meshes.push(inst);
        this.group.add(inst);
      }
      idx.forEach((ci, j) => {
        this.slots[ci] = { meshes, index: j };
        this.matrixFor(ci, false, m);
        for (const inst of meshes) {
          inst.setMatrixAt(j, m);
          inst.setColorAt(j, white);
        }
      });
      for (const inst of meshes) {
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.computeBoundingSphere();
      }
      const b = meshes[0]?.boundingSphere;
      if (b) this.cells.push({ x: b.center.x, z: b.center.z, r: b.radius, far: this.models[model]!.distance ?? this.distance, meshes });
    }
  }

  private matrixFor(i: number, wreck: boolean, out: THREE.Matrix4): void {
    const c = this.items[i]!;
    const n = { x: 0, y: 1, z: 0 };
    if (wreck || !this.models[c.model]!.upright) this.map.normalAt(c.x, c.z, n);
    const q = new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(n.x, n.y, n.z));
    q.multiply(new THREE.Quaternion().setFromAxisAngle(UP, c.yaw + (wreck ? 0.15 : 0)));
    if (wreck && this.models[c.model]!.wreck === 'flat') {
      // tipped over onto its side, still in its own colours
      q.multiply(new THREE.Quaternion().setFromAxisAngle(SIDE, 1.5));
      out.compose(new THREE.Vector3(c.x, Math.max(0, this.map.heightAt(c.x, c.z)) + 0.08, c.z), q, new THREE.Vector3(1, 1, 1));
      return;
    }
    out.compose(
      new THREE.Vector3(c.x, Math.max(0, this.map.heightAt(c.x, c.z)) - (wreck ? 0.05 : 0), c.z),
      q,
      new THREE.Vector3(wreck ? 1.06 : 1, wreck ? 0.42 : 1, wreck ? 1.02 : 1),
    );
  }

  /** Hides the cells beyond the draw distance. */
  cull(cam: THREE.Vector3): void {
    for (const c of this.cells) {
      if (c.far === Infinity) continue;
      const on = Math.hypot(cam.x - c.x, cam.y, cam.z - c.z) - c.r < c.far;
      for (const m of c.meshes) m.visible = on;
    }
  }

  /** Turns item `i` into its wreck; false if it was one already or cannot fall. */
  wreck(i: number): boolean {
    if (this.wrecked[i] || this.models[this.items[i]!.model]!.crushRadius <= 0) return false;
    this.wrecked[i] = true;
    const s = this.slots[i];
    if (!s) return true;
    const m = new THREE.Matrix4();
    this.matrixFor(i, true, m);
    for (const inst of s.meshes) {
      inst.setMatrixAt(s.index, m);
      inst.setColorAt(s.index, this.models[this.items[i]!.model]!.wreck === 'burnt' ? BURNT : TRODDEN);
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    }
    return true;
  }

  isWrecked(i: number): boolean {
    return this.wrecked[i] ?? false;
  }

  /** Indices of the items within `r` m of (x, z). */
  near(x: number, z: number, r: number): number[] {
    const out: number[] = [];
    const span = Math.ceil(r / HASH_M);
    const cx = Math.floor(x / HASH_M);
    const cz = Math.floor(z / HASH_M);
    for (let i = -span; i <= span; i++) {
      for (let j = -span; j <= span; j++) {
        for (const ci of this.hash.get(`${cx + i},${cz + j}`) ?? []) {
          const c = this.items[ci]!;
          if (Math.hypot(c.x - x, c.z - z) < r) out.push(ci);
        }
      }
    }
    return out;
  }

  /** Blasts wreck the items around them; military vehicles crush what they drive over. */
  update(sim: Sim, events: readonly SimEvent[], dt: number): void {
    if (this.items.length === 0) return;
    for (const e of events) {
      if (e.t === 'impact' && !e.water && e.size >= 0.8) for (const ci of this.near(e.x, e.z, 2 + e.size * 2)) this.wreck(ci);
      else if (e.t === 'bomb') for (const ci of this.near(e.x, e.z, 18)) this.wreck(ci);
    }
    this.crushTimer += dt;
    if (this.crushTimer < 0.2) return;
    this.crushTimer = 0;
    for (const u of sim.unitList) {
      if (!u.alive || !u.onMap || u.isAir || u.isInfantry || u.speed < 0.5) continue;
      for (const ci of this.near(u.x, u.z, this.reach)) {
        const c = this.items[ci]!;
        if (Math.hypot(c.x - u.x, c.z - u.z) < this.models[c.model]!.crushRadius) this.wreck(ci);
      }
    }
  }
}
