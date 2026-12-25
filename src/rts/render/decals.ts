// Ground decals as ring-buffered instanced meshes laid on the terrain normal: track and tyre
// imprints behind moving vehicles, shell craters with a raised rim of thrown-out earth, and burnt
// ground under wrecks. The ring buffer comes from the Tanks project; the crater and scorch textures
// (public/textures/decals) are baked from CC0 soil photographs.

import * as THREE from 'three';
import { Rng } from '../../core/rng';
import type { GameMap } from '../map/gameMap';
import type { QualityPreset } from './textureBudget';

/** Decal capacity per quality preset; zero turns that kind off. */
export interface DecalBudget {
  tracks: number;
  scorch: number;
  craters: number;
  /** craters with a modelled rim and surface relief; otherwise flat */
  relief: boolean;
}

export function decalBudget(preset: QualityPreset): DecalBudget {
  if (preset === 'ultra') return { tracks: 20000, scorch: 320, craters: 700, relief: true };
  if (preset === 'high') return { tracks: 8000, scorch: 160, craters: 360, relief: true };
  if (preset === 'low') return { tracks: 3000, scorch: 80, craters: 180, relief: true };
  return { tracks: 0, scorch: 40, craters: 80, relief: false };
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

/** Share of a crater's decal taken by its bowl; the rest is rim and thrown-out earth. */
export const CRATER_BOWL = 0.46;

/** Width (m) of the crater decal left by a round of blast size `size`. */
export function craterWidth(size: number): number {
  return Math.min(26, 2 + size * 3.1);
}

/** Disc with a raised, slightly uneven rim: unit width, unit height scaled with the crater. */
export function craterGeometry(segments = 18): THREE.BufferGeometry {
  // radius (0..0.5), height as a share of the width
  const rings: [number, number][] = [[0, 0.004], [0.16, 0.006], [0.215, 0.03], [0.255, 0.046], [0.31, 0.024], [0.4, 0.007], [0.5, 0]];
  const pos: number[] = [0, rings[0]![1], 0];
  const uv: number[] = [0.5, 0.5];
  const idx: number[] = [];
  for (let k = 1; k < rings.length; k++) {
    const [r, h] = rings[k]!;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const bump = 1 + 0.35 * Math.sin(a * 3 + 1) + 0.2 * Math.sin(a * 7);
      pos.push(Math.cos(a) * r, h * (h > 0.01 ? bump : 1), Math.sin(a) * r);
      uv.push(0.5 + Math.cos(a) * r, 0.5 - Math.sin(a) * r);
      const j = (i + 1) % segments;
      const c = 1 + (k - 1) * segments;
      if (k === 1) idx.push(0, 1 + j, 1 + i);
      else idx.push(c - segments + i, c + j, c + i, c - segments + i, c - segments + j, c + j);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function photoMaterial(name: string, relief: boolean, offset: number): THREE.MeshLambertMaterial {
  const load = (file: string, colour: boolean): THREE.Texture => {
    const t = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/decals/${file}.webp`);
    t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = relief ? 4 : 1;
    return t;
  };
  const m = new THREE.MeshLambertMaterial({
    map: load(name, true),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -offset,
    polygonOffsetUnits: -offset * 2,
  });
  if (relief) {
    m.normalMap = load(`${name}_n`, false);
    m.normalScale.set(1.1, 1.1);
  }
  return m;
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
  private readonly craters: DecalRing | null;
  /** bare patches (x, z, radius) where no grass grows any more; `bareVersion` counts the changes */
  readonly bare: { x: number; z: number; r: number }[] = [];
  bareVersion = 0;
  private focusX = 0;
  private focusZ = 0;

  constructor(private readonly map: GameMap, budget: DecalBudget) {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    this.tracks = budget.tracks > 0 ? new DecalRing(geo, decalMaterial(0x3a2e22, makeTrackMarkTexture(), 0.55, 2), budget.tracks) : null;
    this.scorch = budget.scorch > 0 ? new DecalRing(geo, photoMaterial('scorch', false, 3), budget.scorch) : null;
    this.craters = budget.craters > 0 ? new DecalRing(budget.relief ? craterGeometry() : geo, photoMaterial('crater', budget.relief, 4), budget.craters) : null;
    if (this.craters) this.group.add(this.craters.mesh);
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

  private place(ring: DecalRing, x: number, z: number, yaw: number, w: number, l: number, lift: number, h = 1): void {
    this.map.normalAt(x, z, _n);
    _nv.set(_n.x, _n.y, _n.z);
    _q.setFromUnitVectors(_up, _nv);
    _q2.setFromAxisAngle(_up, yaw);
    _q.multiply(_q2);
    _p.set(x, Math.max(0, this.map.heightAt(x, z)) + lift, z);
    _s.set(w, h, l);
    _m.compose(_p, _q, _s);
    ring.add(_m);
  }

  /** One imprint of a track or wheel row, `width` m wide, centred on (x, z), along heading `yaw`. */
  addTrack(x: number, z: number, yaw: number, width: number): void {
    if (this.tracks) this.place(this.tracks, x, z, yaw, width, TRACK_MARK_STEP_M + 0.1, 0.06);
  }

  /** Burnt ground `size` m across. */
  addScorch(x: number, z: number, size: number): void {
    if (!this.scorch) return;
    this.place(this.scorch, x, z, Math.random() * Math.PI * 2, size, size, 0.08);
    this.clearGrass(x, z, size * 0.3);
  }

  /** Shell crater `width` m across with its thrown-out earth. */
  addCrater(x: number, y: number, z: number, width: number): void {
    if (!this.craters || y - this.map.heightAt(x, z) > 3) return; // burst on a roof or in the air
    this.place(this.craters, x, z, Math.random() * Math.PI * 2, width, width, 0.1, width);
    this.clearGrass(x, z, width * 0.36);
  }

  /** No grass grows within `r` m of (x, z) any more. */
  clearGrass(x: number, z: number, r: number): void {
    this.bare.push({ x, z, r });
    if (this.bare.length > 600) this.bare.shift();
    this.bareVersion++;
  }

  /** Uploads this frame's new decals. */
  update(): void {
    this.tracks?.flush();
    this.scorch?.flush();
    this.craters?.flush();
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
