// Draws the men of every infantry squad as animated soldiers: per soldier model one InstancedMesh
// for the near band and, when the model file has a "lod" mesh, a second one for the far band (see
// infantryModels.ts). Each man is an instance with his own clip, playback time, cross-fade and
// facing. Men are placed where the simulation puts them (squad position plus the man's offset) and
// the clip comes from the squad's state (pickInfantryAnim); stationary men now and then reload
// after a burst or throw (pickInfantryAction). Men step aside for vehicles (stepAside.ts). Men outside the camera frustum are skipped.

import * as THREE from 'three';
import { COVER } from '../map/gameMap';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import {
  type ClipName, hasLauncherWeapon, isLauncherMan, isThrower, pickInfantryAction, pickInfantryAnim,
  pickInfantryMesh, reloadsAfterBurst, TO_PRONE, TO_STAND,
} from './infantryAnim';
import { infantryModel, type InfantryModel } from './infantryModels';
import { type Mind, newMind, think } from './soldierMind';
import { type Aside, ASIDE_REACH, type Passing, stepAside } from './stepAside';

/** how far men are drawn: with a far mesh in the model file, or without it */
export const INFANTRY_RANGE_LOD = 1200;
export const INFANTRY_RANGE = 450;
/** beyond this distance a model with a far mesh draws that one */
export const INFANTRY_LOD_DISTANCE = 120;
/** the same on the ultra preset */
export const INFANTRY_LOD_DISTANCE_ULTRA = 320;
const CAPACITY = 2000;
/** a fallen man lies on the ground this long (seconds) before he is removed */
const CORPSE_TIME = 12;
const TRANSITION_RATE = 1.5;
const FADE_TIME = 0.2;
/** an enemy this close (m) in a squad's sights makes one man throw grenades now and then */
const CLOSE_COMBAT = 40;
/** bounding sphere of a man, and the margin that keeps his shadow when he is just off screen */
const MAN_RADIUS = 1.2;
const SHADOW_MARGIN = 10;
const SQUAD_RADIUS = 28;

interface ManState {
  clip: ClipName;
  t: number;
  /** the clip being faded out: start row, frame count, frozen time, loop flag; and its weight */
  pv: [number, number, number, number];
  fade: number;
  yaw: number;
  prone: boolean;
  /** stand/lie transition or action clips left to play, and the posture they end in */
  queue: ClipName[];
  queueProne: boolean;
  /** the queue is a reload or throw (cut short when the man moves) */
  action: boolean;
  /** how far he stands from his place because a vehicle drives through the squad */
  aside: Aside;
  mind: Mind;
  /** size of the man, about 1 */
  size: number;
  diedAt: number;
  /** where he fell: a body does not travel on with the squad */
  fell: [number, number] | null;
  seed: number;
  yawInit: boolean;
  wasFiring: boolean;
  burst: number;
  reloadAt: number;
  nextThrow: number;
  seenSmoke: number;
}

interface Layer {
  mesh: THREE.InstancedMesh;
  anim: THREE.InstancedBufferAttribute;
  prev: THREE.InstancedBufferAttribute;
  fade: THREE.InstancedBufferAttribute;
  n: number;
}

interface Batch {
  near: Layer;
  at: Layer | null;
  far: Layer | null;
}

const hash01 = (a: number, b: number) => {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function angleDiff(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function makeLayer(geometry: THREE.BufferGeometry, material: THREE.Material, shadow: THREE.Material | null): Layer {
  const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
  if (shadow) mesh.customDepthMaterial = shadow;
  mesh.castShadow = !!shadow;
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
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
  lodDistance = INFANTRY_LOD_DISTANCE;
  private readonly batches = new Map<InfantryModel, Batch>();
  private readonly states = new Map<number, ManState[]>();
  private readonly frustum = new THREE.Frustum();
  private readonly pv = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();
  private shadows = false;

  private batch(model: InfantryModel): Batch {
    let b = this.batches.get(model);
    if (!b) {
      const near = makeLayer(model.geometry, model.material, model.depthMaterial);
      this.group.add(near.mesh);
      const at = model.at ? makeLayer(model.at, model.material, model.depthMaterial) : null;
      if (at) this.group.add(at.mesh);
      // the far band casts no shadows
      const far = model.lod ? makeLayer(model.lod.geometry, model.lod.material, null) : null;
      if (far) this.group.add(far.mesh);
      b = { near, at, far };
      this.batches.set(model, b);
    }
    return b;
  }

  begin(camera?: THREE.Camera, shadows = false): void {
    this.stats.drawn = 0;
    this.stats.culled = 0;
    this.shadows = shadows;
    for (const b of this.batches.values()) {
      b.near.n = 0;
      if (b.at) b.at.n = 0;
      if (b.far) b.far.n = 0;
    }
    if (camera) {
      camera.updateMatrixWorld();
      this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.pv);
    } else this.cull = false;
  }

  end(sim: Sim): void {
    for (const b of this.batches.values()) {
      for (const l of [b.near, b.at, b.far]) {
        if (!l) continue;
        l.mesh.count = l.n;
        l.mesh.instanceMatrix.needsUpdate = true;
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
  private play(st: ManState, model: InfantryModel, clip: ClipName, t: number): void {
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
    const model = infantryModel(sim.factions[u.side]);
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
    let states = this.states.get(u.id);
    if (!states) {
      states = [];
      this.states.set(u.id, states);
    }
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    const firedAgo = sim.time - u.firedAt;
    const hasAt = hasLauncherWeapon(u.weapons);
    const tube = u.weapons.some((w) => (w.spec.kind === 'atgm' || w.spec.kind === 'rocket') && w.ammo > 0);
    const aimYaw = heading + turret;
    // an enemy in the squad's sights close by: close combat
    let closeEnemy = false;
    for (const w of u.weapons) {
      if (w.targetId < 0) continue;
      const t = sim.units.get(w.targetId);
      if (t && Math.hypot(t.x - u.x, t.z - u.z) < CLOSE_COMBAT) {
        closeEnemy = true;
        break;
      }
    }
    const vehicles: Passing[] = [];
    sim.hash.query(x, z, ASIDE_REACH, (o) => {
      if (o.isInfantry || o.isAir || !o.alive) return;
      const ox = o.prevX + (o.x - o.prevX) * alpha;
      const oz = o.prevZ + (o.z - o.prevZ) * alpha;
      vehicles.push({ id: o.id, x: ox, z: oz, heading: o.heading, speed: o.speed, w: o.spec.size.w, l: o.spec.size.l });
    });
    const n = u.soldiers.length;
    for (let i = 0; i < n; i++) {
      const man = u.soldiers[i]!;
      let st = states[i];
      const alive = man.alive && u.alive;
      if (!st && !alive) continue; // already dead when first seen: no body
      if (st && !alive && st.diedAt >= 0 && time - st.diedAt > CORPSE_TIME) continue;
      let mx = x + man.ox * c + man.oz * s;
      let mz = z - man.ox * s + man.oz * c;
      let stepSpeed = 0;
      if (st) {
        if (alive) stepSpeed = stepAside(st.aside, mx, mz, vehicles, dt);
        mx += st.aside.x + st.mind.lagX;
        mz += st.aside.z + st.mind.lagZ;
        if (!alive) [mx, mz] = st.fell ??= [mx, mz];
      }
      const my = sim.map.groundY(mx, mz);
      if (!this.visible(mx, my + 0.9, mz, MAN_RADIUS + margin)) {
        this.stats.culled++;
        continue;
      }
      const kind = pickInfantryMesh(i, hasAt, far, !!batch.at, !!batch.far);
      const layer = kind === 'lod' ? batch.far! : kind === 'at' ? batch.at! : batch.near;
      if (layer.n >= CAPACITY) continue;
      if (!st) {
        const seed = hash01(u.id, i);
        st = {
          clip: 'idle', t: seed * 8, pv: [0, 1, 0, 0], fade: 0, yaw: heading, prone: false, queue: [], queueProne: false, action: false,
          aside: { x: 0, z: 0, id: -1, side: 0 }, mind: newMind(seed, sim.time), size: 0.96 + hash01(i + 7, u.id) * 0.08, diedAt: -1, fell: null, seed, yawInit: false, wasFiring: false, burst: 0, reloadAt: -1, nextThrow: -1, seenSmoke: u.smokeAt,
        };
        states[i] = st;
      }
      if (!alive && st.diedAt < 0) {
        st.diedAt = time;
        st.queue.length = 0;
        this.play(st, model, 'die', 0);
      }
      let firing = firedAgo < 1.2;
      let look = 0;

      if (st.diedAt >= 0) {
        // the death clip plays out and holds its last frame
        st.t += dt;
      } else {
        const cover = sim.map.coverAt(mx, mz);
        const inCover = cover === COVER.FOREST || cover === COVER.TOWN;
        const deed = think(st.mind, {
          time: sim.time, dt, seed: st.seed, vx: Math.sin(u.heading) * u.speed, vz: Math.cos(u.heading) * u.speed,
          suppression: u.suppression, sinceFired: firedAgo, inCover,
        });
        const ownSpeed = Math.max(deed.speed, stepSpeed);
        const stationary = ownSpeed <= 0.6;
        firing = deed.sinceFired < 1.2;
        look = stationary ? deed.look : 0;
        const pick = pickInfantryAnim({
          alive: true,
          speed: ownSpeed,
          marching: u.marching,
          suppression: deed.suppression,
          wasProne: st.prone,
          inCover,
          sinceFired: deed.sinceFired,
          launcher: isLauncherMan(i, tube),
          hash: st.seed,
          pose: deed.pose,
          kneels: deed.kneels,
          clipSpeeds: model.clipSpeeds,
        });
        // a burst ends: some men reload a little later, each at his own moment
        if (firing) st.wasFiring = true;
        else if (st.wasFiring && firedAgo > 2.5) {
          st.wasFiring = false;
          st.burst++;
          if (reloadsAfterBurst(st.seed, st.burst)) st.reloadAt = time + 0.4 + st.seed * 3;
        }
        // one man per squad throws smoke when it goes off, or grenades in close combat
        const thrower = isThrower(i, n);
        let throwDue = false;
        if (thrower) {
          if (u.smokeAt > st.seenSmoke) {
            st.seenSmoke = u.smokeAt;
            throwDue = true;
          } else if (closeEnemy) {
            if (st.nextThrow < 0) st.nextThrow = time + 1 + st.seed * 4;
            else if (time >= st.nextThrow) throwDue = true;
          }
        }
        const reloadDue = st.reloadAt >= 0 && time >= st.reloadAt;
        // moving or lying down cuts an action short
        if (st.action && (!stationary || pick.prone || firing)) {
          st.queue.length = 0;
          st.action = false;
        }
        const act = pickInfantryAction({ stationary, prone: pick.prone || st.prone, busy: st.queue.length > 0, reloadDue, throwDue });
        if (act && !firing) {
          st.queue = [act];
          st.queueProne = st.prone;
          st.action = true;
          this.play(st, model, act, 0);
          if (act === 'reload') st.reloadAt = -1;
          else st.nextThrow = time + 8 + st.seed * 8;
        } else if (reloadDue && (firing || !stationary)) st.reloadAt = -1;
        if (st.queue.length === 0 && pick.prone !== st.prone) {
          st.queue = [...(pick.prone ? TO_PRONE : TO_STAND)];
          st.queueProne = pick.prone;
          st.action = false;
          this.play(st, model, st.queue[0]!, 0);
        }
        if (st.queue.length > 0) {
          st.t += dt * TRANSITION_RATE;
          const info = model.clips[st.queue[0]!];
          if (!info || st.t >= info.duration) {
            st.queue.shift();
            if (st.queue.length === 0) {
              st.prone = st.queueProne;
              st.action = false;
              st.t = info?.duration ?? 0;
            } else this.play(st, model, st.queue[0]!, 0);
          }
        } else {
          if (st.clip !== pick.clip) this.play(st, model, pick.clip, st.seed * (model.clips[pick.clip]?.duration ?? 1));
          st.t += dt * pick.rate * deed.tempo;
        }
      }
      if (st.fade > 0) st.fade = Math.max(0, st.fade - dt / FADE_TIME);

      // face the way he moves, or his target while firing
      const want = firedAgo < 4 && !u.moving ? aimYaw : heading + look;
      if (st.diedAt >= 0) {
        // he does not turn any more
      } else if (!st.yawInit) {
        st.yaw = want;
        st.yawInit = true;
      } else {
        st.yaw += angleDiff(st.yaw, want) * Math.min(1, dt * (look !== 0 ? 2.5 : 8));
      }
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
    }
  }
}
