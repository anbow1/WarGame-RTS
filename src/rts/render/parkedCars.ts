// Parked cars along the town streets (Generic passenger car pack by Comrade1280, CC BY 4.0, the
// low-poly versions from the FPS project). Placed deterministically from the map, drawn as one
// instanced mesh per model, material and 700 m map cell. A military vehicle driving over a car or a
// blast next to it leaves it a flattened, burnt wreck.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { hash2 } from '../../core/rng';
import { COVER, type GameMap } from '../map/gameMap';
import type { Building } from '../map/mapgen';
import type { Sim, SimEvent } from '../sim/sim';
import { normaliseMaterials } from './glbModels';

export const CAR_MODELS = ['compact', 'hatchback', 'sedan', 'wagon', 'minivan', 'pickup', 'suv', 'offroad'] as const;
export type CarModel = (typeof CAR_MODELS)[number];

export interface ParkedCar {
  x: number;
  z: number;
  /** heading of the car's long axis (rad) */
  yaw: number;
  model: number;
}

/** Share of the possible kerb-side spots that get a car, per quality preset. */
export function carDensity(preset: 'high' | 'low' | 'minimal'): number {
  return preset === 'high' ? 0.32 : preset === 'low' ? 0.22 : 0.1;
}

/** Distance (m) from a street's centre line to a parked car's centre. */
export const KERB_OFFSET_M = 3.3;
/** Spacing (m) between possible parking spots along a street. */
const SPOT_STEP_M = 7.5;
/** Cars a military vehicle within this distance (m) of their centre are crushed. */
export const CRUSH_RADIUS_M = 2.6;
const CELL_M = 700;
const HASH_M = 16;

function insideBuilding(b: Building, x: number, z: number, margin: number): boolean {
  const c = Math.cos(b.rot);
  const s = Math.sin(b.rot);
  const dx = x - b.x;
  const dz = z - b.z;
  const lx = dx * c + dz * s;
  const lz = -dx * s + dz * c;
  return Math.abs(lx) < b.w / 2 + margin && Math.abs(lz) < b.d / 2 + margin;
}

/**
 * Kerb-side spots on both sides of every town street, every 7.5 m, kept where the ground is open or
 * town, dry and clear of houses, other streets and other cars. Deterministic for a map and density.
 */
export function placeParkedCars(map: GameMap, density: number): ParkedCar[] {
  const out: ParkedCar[] = [];
  if (density <= 0) return out;
  // buildings in a coarse hash for the clearance test
  const bh = new Map<string, Building[]>();
  const key = (x: number, z: number) => `${Math.floor(x / 40)},${Math.floor(z / 40)}`;
  for (const b of map.buildings) {
    const k = key(b.x, b.z);
    let l = bh.get(k);
    if (!l) bh.set(k, (l = []));
    l.push(b);
  }
  const nearBuilding = (x: number, z: number): boolean => {
    const cx = Math.floor(x / 40);
    const cz = Math.floor(z / 40);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const b of bh.get(`${cx + i},${cz + j}`) ?? []) if (insideBuilding(b, x, z, 1.6)) return true;
      }
    }
    return false;
  };
  // all road segments, so a car is not left on a crossing street
  const segs: [number, number, number, number, number][] = [];
  map.roads.forEach((road, ri) => {
    for (let k = 1; k < road.length; k++) segs.push([road[k - 1]![0], road[k - 1]![1], road[k]![0], road[k]![1], ri]);
  });
  // too near the centre of its own street (a bend), or on the carriageway or verge of another road
  const onAnotherRoad = (x: number, z: number, own: number): boolean => {
    for (const [ax, az, bx, bz, ri] of segs) {
      if (Math.abs(x - ax) > 60 && Math.abs(x - bx) > 60) continue;
      const vx = bx - ax;
      const vz = bz - az;
      const l2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / l2));
      const clear = ri === own ? KERB_OFFSET_M - 0.4 : 5.5;
      if (Math.hypot(x - ax - vx * t, z - az - vz * t) < clear) return true;
    }
    return false;
  };
  const taken = new Map<string, ParkedCar[]>();
  const tooClose = (x: number, z: number): boolean => {
    const cx = Math.floor(x / HASH_M);
    const cz = Math.floor(z / HASH_M);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const c of taken.get(`${cx + i},${cz + j}`) ?? []) if (Math.hypot(c.x - x, c.z - z) < 5.6) return true;
      }
    }
    return false;
  };
  for (let ri = map.streetStart; ri < map.roads.length; ri++) {
    const road = map.roads[ri]!;
    let along = 0;
    for (let k = 1; k < road.length; k++) {
      const [ax, az] = road[k - 1]!;
      const [bx, bz] = road[k]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      const fx = (bx - ax) / len;
      const fz = (bz - az) / len;
      const yaw = Math.atan2(fx, fz);
      let d = (SPOT_STEP_M - (along % SPOT_STEP_M)) % SPOT_STEP_M;
      for (; d < len; d += SPOT_STEP_M) {
        for (const side of [-1, 1]) {
          const h = hash2(Math.round((ax + fx * d) * 4) + side * 7919, Math.round((az + fz * d) * 4) + ri * 104729);
          if (h >= density) continue;
          const x = ax + fx * d + fz * side * KERB_OFFSET_M;
          const z = az + fz * d - fx * side * KERB_OFFSET_M;
          const cover = map.coverAt(x, z);
          if (cover !== COVER.OPEN && cover !== COVER.TOWN && cover !== COVER.ROAD) continue;
          if (map.heightAt(x, z) < 0.6 || map.slopeAt(x, z) > 0.18) continue;
          if (nearBuilding(x, z) || onAnotherRoad(x, z, ri) || tooClose(x, z)) continue;
          const h2 = hash2(Math.round(x * 3), Math.round(z * 3) + 31);
          const car: ParkedCar = { x, z, yaw: yaw + (h2 < 0.5 ? 0 : Math.PI), model: Math.floor(hash2(Math.round(z * 3), Math.round(x * 3)) * CAR_MODELS.length) % CAR_MODELS.length };
          out.push(car);
          const tk = `${Math.floor(x / HASH_M)},${Math.floor(z / HASH_M)}`;
          let l = taken.get(tk);
          if (!l) taken.set(tk, (l = []));
          l.push(car);
        }
      }
      along += len;
    }
  }
  return out;
}

interface Slot {
  meshes: THREE.InstancedMesh[];
  index: number;
}

const BURNT = new THREE.Color(0.16, 0.15, 0.14);
const UP = new THREE.Vector3(0, 1, 0);

export class ParkedCars {
  readonly group = new THREE.Group();
  readonly cars: ParkedCar[];
  private readonly slots: (Slot | null)[];
  private readonly wrecked: boolean[];
  private readonly hash = new Map<string, number[]>();
  private crushTimer = 0;

  constructor(private readonly map: GameMap, density: number, private readonly shadows: boolean) {
    this.cars = placeParkedCars(map, density);
    this.slots = this.cars.map(() => null);
    this.wrecked = this.cars.map(() => false);
    this.cars.forEach((c, i) => {
      const k = `${Math.floor(c.x / HASH_M)},${Math.floor(c.z / HASH_M)}`;
      let l = this.hash.get(k);
      if (!l) this.hash.set(k, (l = []));
      l.push(i);
    });
  }

  async load(renderer: THREE.WebGLRenderer, hasEnv: boolean): Promise<void> {
    if (this.cars.length === 0) return;
    const ktx2 = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`).detectSupport(renderer);
    const loader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
    const base = `${import.meta.env.BASE_URL}models/rts/cars/`;
    const used = [...new Set(this.cars.map((c) => c.model))];
    const parts = new Map<number, { geometry: THREE.BufferGeometry; material: THREE.Material }[]>();
    await Promise.all(used.map(async (m) => {
      try {
        const gltf = await loader.loadAsync(`${base}${CAR_MODELS[m]}.glb`);
        normaliseMaterials(gltf.scene, { hasEnv });
        gltf.scene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const list: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = [];
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
          // centre on the car's footprint, wheels on the ground
          g.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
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
        console.warn('auto', CAR_MODELS[m], e);
      }
    }));
    ktx2.dispose();

    // group cars by map cell and model
    const groups = new Map<string, number[]>();
    this.cars.forEach((c, i) => {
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
    }
  }

  private matrixFor(i: number, wreck: boolean, out: THREE.Matrix4): void {
    const c = this.cars[i]!;
    const n = { x: 0, y: 1, z: 0 };
    this.map.normalAt(c.x, c.z, n);
    const q = new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(n.x, n.y, n.z));
    q.multiply(new THREE.Quaternion().setFromAxisAngle(UP, c.yaw + (wreck ? 0.15 : 0)));
    out.compose(
      new THREE.Vector3(c.x, Math.max(0, this.map.heightAt(c.x, c.z)) - (wreck ? 0.05 : 0), c.z),
      q,
      new THREE.Vector3(wreck ? 1.06 : 1, wreck ? 0.42 : 1, wreck ? 1.02 : 1),
    );
  }

  /** Turns car `i` into a flattened, burnt wreck. */
  wreck(i: number): void {
    if (this.wrecked[i]) return;
    this.wrecked[i] = true;
    const s = this.slots[i];
    if (!s) return;
    const m = new THREE.Matrix4();
    this.matrixFor(i, true, m);
    for (const inst of s.meshes) {
      inst.setMatrixAt(s.index, m);
      inst.setColorAt(s.index, BURNT);
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    }
  }

  isWrecked(i: number): boolean {
    return this.wrecked[i] ?? false;
  }

  /** Indices of the cars within `r` m of (x, z). */
  near(x: number, z: number, r: number): number[] {
    const out: number[] = [];
    const span = Math.ceil(r / HASH_M);
    const cx = Math.floor(x / HASH_M);
    const cz = Math.floor(z / HASH_M);
    for (let i = -span; i <= span; i++) {
      for (let j = -span; j <= span; j++) {
        for (const ci of this.hash.get(`${cx + i},${cz + j}`) ?? []) {
          const c = this.cars[ci]!;
          if (Math.hypot(c.x - x, c.z - z) < r) out.push(ci);
        }
      }
    }
    return out;
  }

  /** Blasts wreck the cars around them; military vehicles crush the cars they drive over. */
  update(sim: Sim, events: readonly SimEvent[], dt: number): void {
    if (this.cars.length === 0) return;
    for (const e of events) {
      if (e.t === 'impact' && !e.water && e.size >= 0.8) for (const ci of this.near(e.x, e.z, 2 + e.size * 2)) this.wreck(ci);
      else if (e.t === 'bomb') for (const ci of this.near(e.x, e.z, 18)) this.wreck(ci);
    }
    this.crushTimer += dt;
    if (this.crushTimer < 0.2) return;
    this.crushTimer = 0;
    for (const u of sim.unitList) {
      if (!u.alive || !u.onMap || u.isAir || u.isInfantry || u.speed < 0.5) continue;
      for (const ci of this.near(u.x, u.z, CRUSH_RADIUS_M)) this.wreck(ci);
    }
  }
}
