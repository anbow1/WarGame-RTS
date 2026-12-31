// Draws the men of every infantry squad as animated soldiers: per soldier model one InstancedMesh
// for each of its different men and, when the model file has a "lod" mesh, one more for the far band
// (see infantryModels.ts). Each man is an instance with his own clip, playback time, cross-fade and
// facing; what he does comes from squadMen.ts. Men outside the camera frustum are skipped.

import * as THREE from 'three';
import { armyOf } from '../sim/armies';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import { type ClipName, pickInfantryMesh } from './infantryAnim';
import { infantryModel, type InfantryModel } from './infantryModels';
import { type Clips, type ManState, newMan, SquadNow } from './squadMen';

/** how far men are drawn: with a far mesh in the model file, or without it */
export const INFANTRY_RANGE_LOD = 1200;
export const INFANTRY_RANGE = 450;
/** within this distance on the ultra preset a model with full meshes draws those */
export const INFANTRY_FULL_DISTANCE_ULTRA = 70;
/** beyond this distance a model with a far mesh draws that one */
export const INFANTRY_LOD_DISTANCE = 120;
/** the same on the ultra preset */
export const INFANTRY_LOD_DISTANCE_ULTRA = 320;
const CAPACITY = 2000;
/** a fallen man lies on the ground this long (seconds) before he is removed */
const CORPSE_TIME = 12;
const FADE_TIME = 0.2;
/** bounding sphere of a man, and the margin that keeps his shadow when he is just off screen */
const MAN_RADIUS = 1.2;
const SHADOW_MARGIN = 10;
const SQUAD_RADIUS = 28;

interface DrawnMan extends ManState {
  /** the clip being faded out: start row, frame count, frozen time, loop flag; and its weight */
  pv: [number, number, number, number];
  fade: number;
}

interface Layer {
  mesh: THREE.InstancedMesh;
  anim: THREE.InstancedBufferAttribute;
  prev: THREE.InstancedBufferAttribute;
  fade: THREE.InstancedBufferAttribute;
  n: number;
}

interface Batch {
  /** full-detail men (only on ultra when the model has them) */
  full: Layer[];
  fullAt: Layer | null;
  /** the army's different men */
  near: Layer[];
  at: Layer | null;
  far: Layer | null;
}

function makeLayer(geometry: THREE.BufferGeometry, material: THREE.Material, shadow: THREE.Material | null): Layer {
  const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
  if (shadow) mesh.customDepthMaterial = shadow;
  mesh.castShadow = !!shadow;
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3).fill(1), 3);
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  const attr = (size: number) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    return a;
  };
  const anim = attr(4);
  const prev = attr(4);
  const fade = attr(1);
  geometry.setAttribute('aAnim', anim);
  geometry.setAttribute('aPrev', prev);
  geometry.setAttribute('aFade', fade);
  return { mesh, anim, prev, fade, n: 0 };
}

export class InfantryView {
  readonly group = new THREE.Group();
  /** men drawn and skipped by the frustum test in the last frame (for measuring) */
  readonly stats = { drawn: 0, culled: 0 };
  /** the frustum test can be switched off to compare */
  cull = true;
  fullDistance = 0;
  lodDistance = INFANTRY_LOD_DISTANCE;
  /** how many different men of an army are drawn; each is one more thing to draw */
  kinds = 3;
  private readonly batches = new Map<InfantryModel, Batch>();
  private readonly states = new Map<number, DrawnMan[]>();
  private readonly frustum = new THREE.Frustum();
  private readonly pv = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();
  private shadows = false;

  private layersOf(b: Batch): Array<Layer | null> {
    return [...b.full, b.fullAt, ...b.near, b.at, b.far];
  }

  private batch(model: InfantryModel): Batch {
    let b = this.batches.get(model);
    if (!b) {
      const full = this.fullDistance > 0 ? model.full.slice(0, this.kinds).map((g) => makeLayer(g, model.material, model.depthMaterial)) : [];
      const fullAt = this.fullDistance > 0 && model.fullAt ? makeLayer(model.fullAt, model.material, model.depthMaterial) : null;
      const near = model.men.slice(0, this.kinds).map((g) => makeLayer(g, model.material, model.depthMaterial));
      const at = model.at ? makeLayer(model.at, model.material, model.depthMaterial) : null;
      // the far band casts no shadows
      const far = model.lod ? makeLayer(model.lod.geometry, model.lod.material, null) : null;
      b = { full, fullAt, near, at, far };
      for (const l of this.layersOf(b)) if (l) this.group.add(l.mesh);
      this.batches.set(model, b);
    }
    return b;
  }

  begin(camera?: THREE.Camera, shadows = false): void {
    this.stats.drawn = 0;
    this.stats.culled = 0;
    this.shadows = shadows;
    for (const b of this.batches.values()) {
      for (const l of this.layersOf(b)) if (l) l.n = 0;
    }
    if (camera) {
      camera.updateMatrixWorld();
      this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.pv);
    } else this.cull = false;
  }

  end(sim: Sim): void {
    for (const b of this.batches.values()) {
      for (const l of this.layersOf(b)) {
        if (!l) continue;
        l.mesh.count = l.n;
        l.mesh.instanceMatrix.needsUpdate = true;
        l.mesh.instanceColor!.needsUpdate = true;
        l.anim.needsUpdate = true;
        l.prev.needsUpdate = true;
        l.fade.needsUpdate = true;
      }
    }
    for (const id of this.states.keys()) if (!sim.units.has(id)) this.states.delete(id);
  }

  /** Whether the squad has men on the ground that still need drawing (a squad just wiped out). */
  hasCorpses(u: Unit, time: number): boolean {
    if (u.surrendered || u.escaped || u.garrison >= 0) return false;
    const st = this.states.get(u.id);
    return !!st && st.some((s) => s.diedAt >= 0 && time - s.diedAt < CORPSE_TIME);
  }

  /** Clears cached soldier animation/corpse state when a squad enters a building. */
  clearSquad(id: number): void {
    this.states.delete(id);
  }

  private visible(x: number, y: number, z: number, r: number): boolean {
    if (!this.cull) return true;
    this.sphere.center.set(x, y, z);
    this.sphere.radius = r;
    return this.frustum.intersectsSphere(this.sphere);
  }

  /** Start a clip, fading out the one that was playing. */
  private play(st: DrawnMan, model: InfantryModel, clip: ClipName, t: number): void {
    const old = model.clips[st.clip];
    if (old) {
      st.pv[0] = old.start;
      st.pv[1] = old.count;
      st.pv[2] = st.t;
      st.pv[3] = old.loop ? 1 : 0;
      st.fade = 1;
    }
    st.clip = clip;
    st.t = t;
  }

  addSquad(sim: Sim, u: Unit, alpha: number, dt: number, time: number, camPos: THREE.Vector3, heading: number, turret: number): void {
    if (u.garrison >= 0) {
      this.states.delete(u.id);
      return;
    }
    const model = infantryModel(armyOf(sim, u.side, u.key));
    if (!model) return;
    const x = u.prevX + (u.x - u.prevX) * alpha;
    const z = u.prevZ + (u.z - u.prevZ) * alpha;
    const dx = camPos.x - x;
    const dz = camPos.z - z;
    const d2 = dx * dx + dz * dz;
    const range = model.lod ? INFANTRY_RANGE_LOD : INFANTRY_RANGE;
    if (d2 > range * range) return;
    const sy = u.prevY + (u.y - u.prevY) * alpha;
    const margin = this.shadows ? SHADOW_MARGIN : 0;
    if (!this.visible(x, sy + 1, z, SQUAD_RADIUS + margin)) {
      this.stats.culled += u.soldiers.length;
      return;
    }
    const batch = this.batch(model);
    const far = d2 > this.lodDistance * this.lodDistance;
    const close = this.fullDistance > 0 && d2 <= this.fullDistance * this.fullDistance;
    let states = this.states.get(u.id);
    if (!states) {
      states = [];
      this.states.set(u.id, states);
    }
    const now = new SquadNow(sim, u, alpha, heading, turret);
    const clips: Clips = { length: (c) => model.clips[c]?.duration, speeds: model.clipSpeeds };
    const n = u.soldiers.length;
    for (let i = 0; i < n; i++) {
      const man = u.soldiers[i]!;
      let st = states[i];
      const alive = man.alive && u.alive;
      if (!st && !alive) continue; // already dead when first seen: no body
      if (st && !alive && st.diedAt >= 0 && time - st.diedAt > CORPSE_TIME) continue;
      const [mx, mz, stepSpeed] = now.place(i, st, alive, dt);
      const my = sim.map.groundY(mx, mz);
      if (!this.visible(mx, my + 0.9, mz, MAN_RADIUS + margin)) {
        this.stats.culled++;
        continue;
      }
      const kind = pickInfantryMesh(i, now.hasAt, far, !!batch.at, !!batch.far, close, batch.full.length > 0, !!batch.fullAt);
      const variant = u.id * 2 + i;
      const layer =
        kind === 'lod' ? batch.far!
          : kind === 'full_at' ? batch.fullAt!
          : kind === 'full' ? batch.full[variant % batch.full.length]!
          : kind === 'at' ? batch.at!
          : batch.near[variant % batch.near.length]!;
      if (layer.n >= CAPACITY) continue;
      if (!st) {
        st = { ...newMan(sim, u, i, heading), pv: [0, 1, 0, 0], fade: 0 };
        states[i] = st;
      }
      const drawn = st;
      now.live(i, st, mx, mz, stepSpeed, alive, dt, time, clips, (clip, t) => this.play(drawn, model, clip, t));
      if (st.fade > 0) st.fade = Math.max(0, st.fade - dt / FADE_TIME);

      const info = model.clips[st.clip] ?? model.clips.idle;
      if (!info) continue;
      const k = layer.n++;
      this.stats.drawn++;
      const arr = layer.mesh.instanceMatrix.array as Float32Array;
      const anim = layer.anim.array as Float32Array;
      const prev = layer.prev.array as Float32Array;
      const fade = layer.fade.array as Float32Array;
      const cy = Math.cos(st.yaw);
      const syw = Math.sin(st.yaw);
      const o = k * 16;
      const g = st.size;
      arr[o] = cy * g; arr[o + 1] = 0; arr[o + 2] = -syw * g; arr[o + 3] = 0;
      arr[o + 4] = 0; arr[o + 5] = g; arr[o + 6] = 0; arr[o + 7] = 0;
      arr[o + 8] = syw * g; arr[o + 9] = 0; arr[o + 10] = cy * g; arr[o + 11] = 0;
      arr[o + 12] = mx; arr[o + 13] = my; arr[o + 14] = mz; arr[o + 15] = 1;
      const a = k * 4;
      anim[a] = info.start;
      anim[a + 1] = info.count;
      anim[a + 2] = st.t;
      anim[a + 3] = info.loop ? 1 : 0;
      prev[a] = st.pv[0];
      prev[a + 1] = st.pv[1];
      prev[a + 2] = st.pv[2];
      prev[a + 3] = st.pv[3];
      fade[k] = st.fade;
      // sun, dust and mud have worked on every uniform differently
      const tint = layer.mesh.instanceColor!.array as Float32Array;
      const light = 0.84 + st.seed * 0.3;
      const warm = (st.seed * 7.3) % 1;
      tint[k * 3] = light * (0.97 + warm * 0.07);
      tint[k * 3 + 1] = light;
      tint[k * 3 + 2] = light * (1.04 - warm * 0.12);
    }
  }
}
