// Bushes: rounded deciduous shrubs made of the same alpha-tested leaf cards as the broadleaf
// trees (no trunk), four shapes, instanced per 512 m chunk. Two levels of detail cross-fade per
// instance through the foliage distance window (foliageShader.ts): full cards close in, a lite
// set (fewer, larger cards) out to the draw distance. Visual only: sim cover is untouched.

import * as THREE from 'three';
import { Rng } from '../../core/rng';
import { addPatch, addThermalConst } from '../../render/shaderPatch';
import { foliage } from './heat';
import { MAP_HALF_M, MAP_SIZE_M } from '../config';
import type { GameMap } from '../map/gameMap';
import { type BushSite, bushSites } from '../map/bushPlacement';
import { alphaCoveragePatch, FOLIAGE, lodWindowPatch, translucencyPatch, windPatch } from './foliageShader';
import { makeLeafTexture } from './treeModels';

const CHUNK_M = 512;
const CHUNKS = MAP_SIZE_M / CHUNK_M;
const TOP_M = 5;

export interface BushQuality {
  /** no bushes beyond this distance (m) */
  distance: number;
  /** share of the high-preset bush count (0..1) */
  density: number;
  shadows: boolean;
}

/** height and width (m) of the four shapes at size 1 */
const SHAPES: [number, number][] = [
  [1.5, 2.4],
  [2.5, 2.2],
  [1.0, 3.2],
  [1.9, 3.0],
];

interface Chunk {
  cx: number;
  cz: number;
  y0: number;
  y1: number;
  total: number;
  full: THREE.InstancedMesh[];
  lite: THREE.InstancedMesh[];
}

export class BushView {
  readonly group = new THREE.Group();
  readonly count: number;
  /** instances in view at the last update: full, lite */
  readonly stats = { full: 0, lite: 0 };
  private readonly chunks: Chunk[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly texture: THREE.Texture;
  private readonly fullWin = { value: new THREE.Vector4() };
  private readonly liteWin = { value: new THREE.Vector4() };
  private readonly fullReach: number;
  private readonly fullFade: number;
  private readonly liteFade: number;

  constructor(map: GameMap, private readonly q: BushQuality) {
    const seed = map.seed;
    this.texture = makeLeafTexture(seed + 41);
    const fullGeo = SHAPES.map(([h, w], v) => bushGeometry(new Rng(seed + 100 + v), h, w, 12, 3));
    const liteGeo = SHAPES.map(([h, w], v) => bushGeometry(new Rng(seed + 100 + v), h, w, 6, 2));
    this.geos.push(...fullGeo, ...liteGeo);
    this.fullReach = Math.min(180, q.distance * 0.12);
    this.fullFade = Math.max(8, this.fullReach * 0.16);
    this.liteFade = Math.max(20, q.distance * 0.1);
    this.fullWin.value.set(0, this.fullReach, 0, this.fullFade);
    this.liteWin.value.set(this.fullReach, q.distance, this.fullFade, this.liteFade);
    const fullMat = this.material(this.fullWin);
    const liteMat = this.material(this.liteWin);
    this.mats.push(fullMat, liteMat);

    const sites = bushSites(map, q.density);
    this.count = sites.length;
    const cells: BushSite[][] = Array.from({ length: CHUNKS * CHUNKS }, () => []);
    for (const s of sites) {
      const ci = Math.min(CHUNKS - 1, Math.max(0, Math.floor((s.x + MAP_HALF_M) / CHUNK_M)));
      const cj = Math.min(CHUNKS - 1, Math.max(0, Math.floor((s.z + MAP_HALF_M) / CHUNK_M)));
      cells[cj * CHUNKS + ci]!.push(s);
    }
    const m4 = new THREE.Matrix4();
    const qt = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    for (let cj = 0; cj < CHUNKS; cj++) {
      for (let ci = 0; ci < CHUNKS; ci++) {
        const list = cells[cj * CHUNKS + ci]!;
        if (list.length === 0) continue;
        const cx = -MAP_HALF_M + (ci + 0.5) * CHUNK_M;
        const cz = -MAP_HALF_M + (cj + 0.5) * CHUNK_M;
        let y0 = 1e9;
        let y1 = -1e9;
        const chunk: Chunk = { cx, cz, y0: 0, y1: 0, total: list.length, full: [], lite: [] };
        for (let v = 0; v < SHAPES.length; v++) {
          const own = list.filter((s) => s.variant === v);
          if (own.length === 0) continue;
          const mat = new Float32Array(own.length * 16);
          const col = new Float32Array(own.length * 3);
          own.forEach((s, n) => {
            qt.setFromAxisAngle(up, s.rot);
            sc.set(s.size, s.size * (0.9 + s.tint * 0.2), s.size);
            p.set(s.x, s.y - 0.08, s.z);
            m4.compose(p, qt, sc);
            m4.toArray(mat, n * 16);
            // linear multipliers on the leaf texture: lush to slightly yellowed
            col[n * 3] = 0.85 + s.tint * 0.4;
            col[n * 3 + 1] = 0.95 + s.tint * 0.25;
            col[n * 3 + 2] = 0.8 + s.tint * 0.1;
            if (s.y < y0) y0 = s.y;
            if (s.y > y1) y1 = s.y;
          });
          const mAttr = new THREE.InstancedBufferAttribute(mat, 16);
          const cAttr = new THREE.InstancedBufferAttribute(col, 3);
          for (const [geo, material, out] of [[fullGeo[v]!, fullMat, chunk.full], [liteGeo[v]!, liteMat, chunk.lite]] as const) {
            const im = new THREE.InstancedMesh(geo, material, own.length);
            im.instanceMatrix = mAttr;
            im.instanceColor = cAttr;
            im.receiveShadow = q.shadows;
            im.castShadow = false;
            im.matrixAutoUpdate = false;
            im.visible = false;
            out.push(im);
            this.group.add(im);
          }
        }
        chunk.y0 = y0;
        chunk.y1 = y1;
        const r = Math.hypot(CHUNK_M / 2 + 4, CHUNK_M / 2 + 4, (y1 + TOP_M - y0) / 2);
        const sphere = new THREE.Sphere(new THREE.Vector3(cx, (y0 + y1 + TOP_M) / 2, cz), r);
        for (const im of [...chunk.full, ...chunk.lite]) im.boundingSphere = sphere;
        this.chunks.push(chunk);
      }
    }
  }

  private material(win: THREE.IUniform<THREE.Vector4>): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ map: this.texture, alphaTest: 0.42, side: THREE.DoubleSide, vertexColors: true, roughness: 0.88, metalness: 0 });
    addPatch(m, windPatch(1.2));
    addPatch(m, lodWindowPatch(win));
    addPatch(m, alphaCoveragePatch);
    addPatch(m, translucencyPatch(0.4));
    addPatch(m, { key: 'rtsFoliageNormal', apply: (s) => (s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')) });
    addThermalConst(m, 0.05);
    foliage(m);
    return m;
  }

  /** Shows the chunks and levels in range of the camera. */
  update(cam: THREE.Vector3): void {
    FOLIAGE.cam.value.copy(cam);
    const q = this.q;
    let full = 0;
    let lite = 0;
    for (const c of this.chunks) {
      const d = boxDist(cam, c.cx, c.cz, CHUNK_M / 2, c.y0 - 2, c.y1 + TOP_M);
      const visible = d < q.distance + this.liteFade;
      const showFull = d < this.fullReach + this.fullFade;
      for (const im of c.lite) im.visible = visible;
      for (const im of c.full) im.visible = visible && showFull;
      if (visible) lite += c.total;
      if (visible && showFull) full += c.total;
    }
    this.stats.full = full;
    this.stats.lite = lite;
  }

  dispose(): void {
    for (const c of this.chunks) for (const im of [...c.full, ...c.lite]) im.dispose();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.texture.dispose();
    this.group.clear();
  }
}

/**
 * A rounded shrub: leaf-cluster cards spread over an ellipsoid of height `h` and width `w` that
 * sits on the ground. Normals point out of the volume so the bush shades as one blob.
 */
export function bushGeometry(rng: Rng, h: number, w: number, clusters: number, planes: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const rx = w / 2;
  const ry = h / 2;
  const cy = ry * 0.92;
  const size = Math.min(h, w) * 0.5 * (clusters < 8 ? 1.35 : 1);
  const n = new THREE.Vector3();
  const c = new THREE.Vector3();
  const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
  const corner = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
  for (let i = 0; i < clusters; i++) {
    // fibonacci-ish spread over the shell and a little inside
    const u = clusters === 1 ? 0 : -0.55 + 1.55 * ((i + 0.5) / clusters);
    const a = i * 2.39996 + rng.next() * 0.6;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const r = 0.55 + rng.next() * 0.4;
    c.set(Math.cos(a) * s * rx * r, Math.max(0.12, cy + u * ry * r), Math.sin(a) * s * rx * r);
    n.set((c.x) / (rx * rx), (c.y - cy) / (ry * ry), c.z / (rx * rx)).normalize();
    const rot = rng.next() * Math.PI;
    const sz = size * rng.range(0.85, 1.2);
    const ao = 0.5 + 0.5 * Math.min(1, Math.max(0, (c.y / h) * 0.7 + r * 0.45));
    for (let k = 0; k < planes; k++) {
      const ax = axes[k % 3]!;
      const e1 = new THREE.Vector3().crossVectors(ax, k === 1 ? axes[0]! : axes[1]!).normalize();
      const e2 = new THREE.Vector3().crossVectors(ax, e1).normalize();
      e1.applyAxisAngle(axes[1]!, rot).multiplyScalar(sz / 2);
      e2.applyAxisAngle(axes[1]!, rot).multiplyScalar(sz / 2);
      for (const q of [0, 1, 2, 0, 2, 3]) {
        const [cx, cz] = corner[q]!;
        pos.push(c.x + e1.x * cx! + e2.x * cz!, Math.max(0.02, c.y + e1.y * cx! + e2.y * cz!), c.z + e1.z * cx! + e2.z * cz!);
        nrm.push(n.x, n.y, n.z);
        uv.push(uvs[q]![0]!, uvs[q]![1]!);
        col.push(ao, ao, ao);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}

function boxDist(p: THREE.Vector3, cx: number, cz: number, h: number, y0: number, y1: number): number {
  const dx = Math.max(Math.abs(p.x - cx) - h, 0);
  const dz = Math.max(Math.abs(p.z - cz) - h, 0);
  const dy = Math.max(y0 - p.y, 0, p.y - y1);
  return Math.hypot(dx, dy, dz);
}
