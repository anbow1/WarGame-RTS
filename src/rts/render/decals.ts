// Ground decals as ring-buffered instanced quads laid on the terrain normal: track and tyre
// imprints behind moving vehicles and scorch marks after explosions. Adapted from the decals of
// the Tanks project (same ring buffer, textures made the same way).

import * as THREE from 'three';
import { Rng } from '../../core/rng';
import { tileableFbm } from '../../core/noise';
import type { GameMap } from '../map/gameMap';

/** Decal capacity per quality preset; zero turns that kind off. */
export interface DecalBudget {
  tracks: number;
  scorch: number;
}

export function decalBudget(preset: 'high' | 'low' | 'minimal'): DecalBudget {
  if (preset === 'high') return { tracks: 8000, scorch: 300 };
  if (preset === 'low') return { tracks: 3000, scorch: 150 };
  return { tracks: 0, scorch: 0 };
}

/** Track marks are laid only within this distance (m) of the camera's ground target. */
export const TRACK_MARK_RANGE_M = 900;
/** Length (m) of one track imprint, and the distance driven between two of them. */
export const TRACK_MARK_STEP_M = 1.4;

class DecalRing {
  readonly mesh: THREE.InstancedMesh;
  private next = 0;
  private dirtyFrom = -1;
  private dirtyTo = -1;
  private wrapped = false;

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, readonly capacity: number) {
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.count = 0;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  add(m: THREE.Matrix4): void {
    const i = this.next;
    this.mesh.setMatrixAt(i, m);
    if (this.dirtyFrom < 0) {
      this.dirtyFrom = i;
      this.dirtyTo = i;
    } else if (i < this.dirtyFrom) {
      this.wrapped = true;
      this.dirtyTo = Math.max(this.dirtyTo, i);
    } else {
      this.dirtyTo = Math.max(this.dirtyTo, i);
    }
    this.next = (i + 1) % this.capacity;
    this.mesh.count = Math.max(this.mesh.count, this.next === 0 ? this.capacity : this.next);
  }

  /** Uploads only the instances written since the last flush. */
  flush(): void {
    if (this.dirtyFrom < 0) return;
    const im = this.mesh.instanceMatrix;
    im.clearUpdateRanges();
    if (this.wrapped) im.addUpdateRange(0, this.capacity * 16);
    else im.addUpdateRange(this.dirtyFrom * 16, (this.dirtyTo - this.dirtyFrom + 1) * 16);
    im.needsUpdate = true;
    this.dirtyFrom = -1;
    this.dirtyTo = -1;
    this.wrapped = false;
  }
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

/** Track-mark alpha: tread imprint with soft edges; U across the track, V along travel. */
function makeTrackMarkTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(64, 64);
  const img = ctx.createImageData(64, 64);
  const rng = new Rng(9);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const u = x / 63;
      const v = y / 63;
      const edge = Math.min(1, Math.min(u, 1 - u) * 7);
      const ends = Math.min(1, Math.min(v, 1 - v) * 6);
      const grouser = Math.sin((y / 64) * Math.PI * 8) > 0.2 ? 1 : 0.55;
      const a = edge * ends * (0.55 + 0.45 * grouser) * (0.8 + rng.next() * 0.2);
      const i = (y * 64 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(a * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** Scorch alpha: dark blotch with a ragged edge. */
function makeScorchTexture(): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = canvas(S, S);
  const img = ctx.createImageData(S, S);
  const n = tileableFbm(S, 8, 4, 77);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x - S / 2) / (S / 2);
      const dy = (y - S / 2) / (S / 2);
      const d = Math.sqrt(dx * dx + dy * dy) + (n[y * S + x]! - 0.5) * 0.6;
      const a = Math.max(0, Math.min(1, (1 - d) * 2.2)) * (0.7 + 0.3 * n[y * S + x]!);
      const i = (y * S + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(a * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

function decalMaterial(color: number, alphaMap: THREE.Texture, opacity: number, offset: number): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({
    color,
    alphaMap,
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -offset,
    polygonOffsetUnits: -offset * 2,
  });
}

export class Decals {
  readonly group = new THREE.Group();
  private readonly tracks: DecalRing | null;
  private readonly scorch: DecalRing | null;
  private focusX = 0;
  private focusZ = 0;

  constructor(private readonly map: GameMap, budget: DecalBudget) {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    this.tracks = budget.tracks > 0 ? new DecalRing(geo, decalMaterial(0x3a2e22, makeTrackMarkTexture(), 0.55, 2), budget.tracks) : null;
    this.scorch = budget.scorch > 0 ? new DecalRing(geo, decalMaterial(0x161210, makeScorchTexture(), 0.8, 3), budget.scorch) : null;
    if (this.tracks) this.group.add(this.tracks.mesh);
    if (this.scorch) this.group.add(this.scorch.mesh);
  }

  get tracksOn(): boolean {
    return this.tracks !== null;
  }

  /** Ground point the camera looks at: track marks far from it are not laid. */
  setFocus(x: number, z: number): void {
    this.focusX = x;
    this.focusZ = z;
  }

  nearFocus(x: number, z: number): boolean {
    return Math.abs(x - this.focusX) < TRACK_MARK_RANGE_M && Math.abs(z - this.focusZ) < TRACK_MARK_RANGE_M;
  }

  private place(ring: DecalRing, x: number, z: number, yaw: number, w: number, l: number, lift: number): void {
    this.map.normalAt(x, z, _n);
    _nv.set(_n.x, _n.y, _n.z);
    _q.setFromUnitVectors(_up, _nv);
    _q2.setFromAxisAngle(_up, yaw);
    _q.multiply(_q2);
    _p.set(x, Math.max(0, this.map.heightAt(x, z)) + lift, z);
    _s.set(w, 1, l);
    _m.compose(_p, _q, _s);
    ring.add(_m);
  }

  /** One imprint of a track or wheel row, `width` m wide, centred on (x, z), along heading `yaw`. */
  addTrack(x: number, z: number, yaw: number, width: number): void {
    if (this.tracks) this.place(this.tracks, x, z, yaw, width, TRACK_MARK_STEP_M + 0.1, 0.06);
  }

  addScorch(x: number, z: number, size: number): void {
    if (this.scorch) this.place(this.scorch, x, z, Math.random() * Math.PI * 2, size, size, 0.08);
  }

  /** Uploads this frame's new decals. */
  update(): void {
    this.tracks?.flush();
    this.scorch?.flush();
  }
}

const _n = { x: 0, y: 1, z: 0 };
const _nv = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
