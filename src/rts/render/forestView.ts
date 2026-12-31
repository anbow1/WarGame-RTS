// Woods, lone trees and orchards as instanced card trees in three levels of detail:
//   full  - Tanks-style alpha-tested branch cards, nearest 128 m chunks only;
//   lite  - the same trees with fewer, wider cards;
//   far   - crossed-quad impostors baked from the card trees, one mesh per 512 m chunk.
// Every instance carries its own distance window (see foliageShader.ts), so levels cross-fade
// per tree with no popping and no per-chunk bookkeeping; chunks are only created and hidden
// for speed. Instance buffers are shared between the levels of one chunk.

import * as THREE from 'three';
import { hash2, Rng } from '../../core/rng';
import { G } from '../../render/shaderPatch';
import { CELL_M, MAP_HALF_M, MAP_SIZE_M } from '../config';
import { type GameMap } from '../map/gameMap';
import { TreeBlocker, treeSitesInCell, youngTreeInCell } from '../map/treePlacement';
import { alphaCoveragePatch, FOLIAGE, lodWindowPatch, translucencyPatch, windPatch } from './foliageShader';
import { broadleafGeometry, coniferGeometry, makeBarkTexture, makeLeafTexture, makeNeedleTexture } from './treeModels';
import { bakeAtlas, impostorGeometry, type TreeKind } from './treeImpostor';
import { addPatch, addThermalConst } from '../../render/shaderPatch';
import { foliage } from './heat';
import { SUN_DIR } from './scene';
import { weather } from './weather';

const NEAR_M = 128;
const NEAR_N = MAP_SIZE_M / NEAR_M;
const FAR_M = 512;
const FAR_N = MAP_SIZE_M / FAR_M;
const PER_FAR = FAR_M / NEAR_M;
const TREE_TOP_M = 28;

export interface ForestQuality {
  /** below this distance trees are drawn with full cards (m) */
  treeFull: number;
  /** below this distance they are drawn with lite cards, beyond it as impostors (m) */
  treeLite: number;
  /** no trees beyond this distance (m) */
  treeDistance: number;
  shadows: boolean;
  /** share of forest cells with an extra young tree (0..1) */
  fill?: number | undefined;
  /** a wide second shadow map is there to fill (scene.ts) */
  farShadows?: boolean | undefined;
}

/** Tree lists: two conifer sizes and a broadleaf. */
const LISTS: { kind: TreeKind; height: number }[] = [
  { kind: 'conifer', height: 15 },
  { kind: 'conifer', height: 19 },
  { kind: 'broad', height: 13 },
];

interface ListData {
  m: Float32Array;
  c: Float32Array;
  n: number;
}

interface NearChunk {
  cx: number;
  cz: number;
  y0: number;
  y1: number;
  lists: (ListData | null)[];
  total: number;
  meshes: { full: THREE.InstancedMesh[]; lite: THREE.InstancedMesh[] } | null;
}

interface FarChunk {
  cx: number;
  cz: number;
  y0: number;
  y1: number;
  total: number;
  meshes: THREE.InstancedMesh[];
}

interface Level {
  crown: THREE.Material;
  trunk: THREE.Material;
  crownDepth: THREE.Material;
  trunkDepth: THREE.Material;
  win: THREE.IUniform<THREE.Vector4>;
}

/** Instance counts of the last update, per level (for diagnostics). */
export interface ForestStats {
  full: number;
  lite: number;
  far: number;
}

export class ForestView {
  readonly group = new THREE.Group();
  readonly stats: ForestStats = { full: 0, lite: 0, far: 0 };
  private readonly near: NearChunk[] = [];
  private readonly far: FarChunk[] = [];
  private readonly geo: { full: { trunk: THREE.BufferGeometry; crown: THREE.BufferGeometry }[]; lite: { trunk: THREE.BufferGeometry; crown: THREE.BufferGeometry }[] };
  private readonly levels: { full: Level[]; lite: Level[] }; // per kind index: 0 conifer, 1 broad
  private readonly farMat: THREE.MeshStandardMaterial;
  private readonly farDepth: THREE.MeshDepthMaterial;
  private readonly farWin = { value: new THREE.Vector4(0, 1e6, 0, 0) };
  private q: ForestQuality = { treeFull: 120, treeLite: 400, treeDistance: 3000, shadows: false };
  readonly treeCount: number;

  constructor(map: GameMap, quality: ForestQuality) {
    this.q = quality;
    FOLIAGE.sunIrr.value.set(weather().sunColor).multiplyScalar(weather().sunIntensity);
    G.uSunDir.value.copy(SUN_DIR);
    const seed = map.seed;
    const needleMap = makeNeedleTexture(seed + 1);
    const leafMap = makeLeafTexture(seed + 2);
    const barkDark = makeBarkTexture(seed + 3);
    const barkBirch = makeBarkTexture(seed + 4, true);

    // geometries: lists 0,1 conifers, 2 broadleaf; each in full and lite form
    const make = (lite: boolean) =>
      LISTS.map((l) => (l.kind === 'conifer' ? coniferGeometry(new Rng(seed + 10 + l.height), l.height, lite) : broadleafGeometry(new Rng(seed + 20), l.height, lite)));
    this.geo = { full: make(false), lite: make(true) };

    const mk = (crownMap: THREE.Texture, barkMap: THREE.Texture, transl: number, win: THREE.IUniform<THREE.Vector4>, depthWin: THREE.IUniform<THREE.Vector4>): Level => {
      const crown = new THREE.MeshStandardMaterial({ map: crownMap, alphaTest: 0.42, side: THREE.DoubleSide, vertexColors: true, roughness: 0.85, metalness: 0 });
      const trunk = new THREE.MeshStandardMaterial({ map: barkMap, vertexColors: true, roughness: 0.9, metalness: 0 });
      const crownDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: crownMap, alphaTest: 0.42, side: THREE.DoubleSide });
      const trunkDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      const lod = lodWindowPatch(win);
      const depthLod = lodWindowPatch(depthWin);
      for (const m of [crown, trunk, crownDepth, trunkDepth]) {
        addPatch(m, windPatch(m === trunk || m === trunkDepth ? 0.12 : 0.35));
        addPatch(m, m === crownDepth || m === trunkDepth ? depthLod : lod);
      }
      addPatch(crown, alphaCoveragePatch);
      addPatch(crown, translucencyPatch(transl));
      addPatch(crown, { key: 'rtsFoliageNormal', apply: (s) => s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);') });
      addThermalConst(crown, 0.05);
      addThermalConst(trunk, 0.07);
      foliage(crown);
      return { crown, trunk, crownDepth, trunkDepth, win };
    };
    const win = (): THREE.IUniform<THREE.Vector4> => ({ value: new THREE.Vector4() });
    const fullWin = win();
    const liteWin = win();
    // Shadows come from the lite cards of every tree inside the lite range (cheaper than the
    // full cards and the same silhouette), so the lite depth window starts at the camera.
    const shadowWin = win();
    this.levels = {
      full: [mk(needleMap, barkDark, 0.3, fullWin, fullWin), mk(leafMap, barkBirch, 0.5, fullWin, fullWin)],
      lite: [mk(needleMap, barkDark, 0.3, liteWin, shadowWin), mk(leafMap, barkBirch, 0.5, liteWin, shadowWin)],
    };
    // the same window uniform object serves both kinds of a level
    this.levelWins = { full: fullWin, lite: liteWin, shadow: shadowWin };

    // far level: the atlas baked from the card trees
    const atlas = bakeAtlas({
      conifer: { ...this.geo.full[1]!, trunkMap: barkDark, crownMap: needleMap, height: LISTS[1]!.height },
      broad: { ...this.geo.full[2]!, trunkMap: barkBirch, crownMap: leafMap, height: LISTS[2]!.height },
    });
    this.farMat = new THREE.MeshStandardMaterial({ map: atlas, alphaTest: 0.38, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 });
    this.farDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: atlas, alphaTest: 0.38, side: THREE.DoubleSide });
    const farLod = lodWindowPatch(this.farWin);
    for (const m of [this.farMat, this.farDepth]) {
      addPatch(m, windPatch(0.3));
      addPatch(m, farLod);
    }
    addPatch(this.farMat, alphaCoveragePatch);
    addPatch(this.farMat, translucencyPatch(0.35));
    addPatch(this.farMat, { key: 'rtsFoliageNormal', apply: (s) => s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);') });
    addThermalConst(this.farMat, 0.05);
    foliage(this.farMat);

    this.treeCount = this.scatter(map);
    this.buildFar();
    this.setQuality(quality);
  }

  private readonly levelWins: { full: THREE.IUniform<THREE.Vector4>; lite: THREE.IUniform<THREE.Vector4>; shadow: THREE.IUniform<THREE.Vector4> };

  setQuality(q: ForestQuality): void {
    this.q = q;
    const f0 = Math.max(8, q.treeFull * 0.16);
    const f1 = Math.max(20, q.treeLite * 0.12);
    this.levelWins.full.value.set(0, q.treeFull, 0, f0);
    this.levelWins.lite.value.set(q.treeFull, q.treeLite, f0, f1);
    this.levelWins.shadow.value.set(0, q.treeLite, 0, f1);
    this.farWin.value.set(q.treeLite, q.treeDistance, f1, Math.max(60, q.treeDistance * 0.05));
    // release near chunks so they are rebuilt with the new windows
    for (const c of this.near) this.dropNear(c);
  }

  /** Places the trees: a wood is a big crown in most 8 m cells, lone trees stand on field edges, orchards in villages. */
  private scatter(map: GameMap): number {
    const seed = map.seed;
    const blocker = new TreeBlocker(map);
    const cellsPerChunk = NEAR_M / CELL_M;
    const m4 = new THREE.Matrix4();
    const qt = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    let total = 0;
    for (let cj = 0; cj < NEAR_N; cj++) {
      for (let ci = 0; ci < NEAR_N; ci++) {
        const ms: number[][] = [[], [], []];
        const cs: number[][] = [[], [], []];
        let y0 = 1e9;
        let y1 = -1e9;
        for (let j = cj * cellsPerChunk; j < (cj + 1) * cellsPerChunk; j++) {
          for (let i = ci * cellsPerChunk; i < (ci + 1) * cellsPerChunk; i++) {
            // sites keep clear of buildings (footprint + 3 m) and road centrelines (+ half road width)
            const sites = treeSitesInCell(map, i, j, blocker);
            const young = this.q.fill ? youngTreeInCell(map, i, j, blocker, this.q.fill) : null;
            if (young) sites.push(young);
            for (const site of sites) {
              const { x, z, y, k, hx, hz, coniferous } = site;
              const size = (site === young ? 0.45 : 0.9) + hash2(i + k, j - k, seed + 7) * 0.5;
              const tint = hash2(i - k, j + k, seed + 8);
              const list = coniferous ? (hz < 0.5 ? 0 : 1) : 2;
              qt.setFromAxisAngle(up, hx * 6.28);
              s.set(size, size * (0.92 + hz * 0.25), size);
              p.set(x, y - 0.3, z);
              m4.compose(p, qt, s);
              ms[list]!.push(...m4.elements);
              // linear multipliers on the card textures
              if (coniferous) cs[list]!.push(1.2 + tint * 0.4, 1.25 + tint * 0.3, 1.1 + tint * 0.15);
              else cs[list]!.push(1.1 + tint * 0.45, 1.15 + tint * 0.3, 0.95 + tint * 0.15);
              if (y < y0) y0 = y;
              if (y > y1) y1 = y;
              total++;
            }
          }
        }
        let n = 0;
        const lists = ms.map((m, l): ListData | null => {
          if (m.length === 0) return null;
          n += m.length / 16;
          return { m: new Float32Array(m), c: new Float32Array(cs[l]!), n: m.length / 16 };
        });
        this.near.push({
          cx: -MAP_HALF_M + (ci + 0.5) * NEAR_M,
          cz: -MAP_HALF_M + (cj + 0.5) * NEAR_M,
          y0: n ? y0 : 0,
          y1: n ? y1 : 0,
          lists,
          total: n,
          meshes: null,
        });
      }
    }
    return total;
  }

  /** One impostor mesh per list in every 512 m chunk, built from the chunk's near chunks. */
  private buildFar(): void {
    const imGeos = LISTS.map((l) => impostorGeometry(l.kind, l.height));
    for (let fj = 0; fj < FAR_N; fj++) {
      for (let fi = 0; fi < FAR_N; fi++) {
        const parts: NearChunk[] = [];
        for (let b = 0; b < PER_FAR; b++) for (let a = 0; a < PER_FAR; a++) parts.push(this.near[(fj * PER_FAR + b) * NEAR_N + fi * PER_FAR + a]!);
        const meshes: THREE.InstancedMesh[] = [];
        let y0 = 1e9;
        let y1 = -1e9;
        let total = 0;
        for (let l = 0; l < LISTS.length; l++) {
          let n = 0;
          for (const c of parts) n += c.lists[l]?.n ?? 0;
          if (n === 0) continue;
          const m = new Float32Array(n * 16);
          const col = new Float32Array(n * 3);
          let o = 0;
          for (const c of parts) {
            const d = c.lists[l];
            if (!d) continue;
            m.set(d.m, o * 16);
            col.set(d.c, o * 3);
            o += d.n;
          }
          const im = new THREE.InstancedMesh(imGeos[l]!, this.farMat, n);
          im.instanceMatrix = new THREE.InstancedBufferAttribute(m, 16);
          im.instanceColor = new THREE.InstancedBufferAttribute(col, 3);
          im.customDepthMaterial = this.farDepth;
          im.receiveShadow = true;
          im.matrixAutoUpdate = false;
          meshes.push(im);
          total += n;
        }
        for (const c of parts) {
          if (c.total) {
            y0 = Math.min(y0, c.y0);
            y1 = Math.max(y1, c.y1);
          }
        }
        const cx = -MAP_HALF_M + (fi + 0.5) * FAR_M;
        const cz = -MAP_HALF_M + (fj + 0.5) * FAR_M;
        const fc: FarChunk = { cx, cz, y0: total ? y0 : 0, y1: total ? y1 : 0, total, meshes };
        for (const im of meshes) {
          im.boundingSphere = boundSphere(cx, cz, FAR_M, fc.y0, fc.y1);
          im.visible = false;
          this.group.add(im);
        }
        this.far.push(fc);
      }
    }
  }

  private makeNear(c: NearChunk): void {
    const mk = (lite: boolean): THREE.InstancedMesh[] => {
      const out: THREE.InstancedMesh[] = [];
      c.lists.forEach((d, l) => {
        if (!d) return;
        const kindIdx = LISTS[l]!.kind === 'conifer' ? 0 : 1;
        const lv = (lite ? this.levels.lite : this.levels.full)[kindIdx]!;
        const g = (lite ? this.geo.lite : this.geo.full)[l]!;
        const mat = new THREE.InstancedBufferAttribute(d.m, 16);
        const col = new THREE.InstancedBufferAttribute(d.c, 3);
        const bound = boundSphere(c.cx, c.cz, NEAR_M, c.y0, c.y1);
        for (const [geo, material, depth] of [[g.crown, lv.crown, lv.crownDepth], [g.trunk, lv.trunk, lv.trunkDepth]] as const) {
          const im = new THREE.InstancedMesh(geo, material, d.n);
          im.instanceMatrix = mat;
          im.instanceColor = col;
          im.customDepthMaterial = depth;
          im.boundingSphere = bound;
          im.receiveShadow = true;
          im.castShadow = lite;
          im.matrixAutoUpdate = false;
          out.push(im);
          this.group.add(im);
        }
      });
      return out;
    };
    c.meshes = { full: mk(false), lite: mk(true) };
  }

  private dropNear(c: NearChunk): void {
    if (!c.meshes) return;
    for (const im of [...c.meshes.full, ...c.meshes.lite]) {
      this.group.remove(im);
      im.dispose();
    }
    c.meshes = null;
  }

  /** Streams chunks and levels by the camera position; `viewDist` switches far shadows off. */
  update(cam: THREE.Vector3, viewDist: number): void {
    G.uTime.value = performance.now() / 1000;
    FOLIAGE.cam.value.copy(cam);
    const q = this.q;
    const f0 = Math.max(8, q.treeFull * 0.16);
    const f1 = Math.max(20, q.treeLite * 0.12);
    const keep = q.treeLite + f1 + 40;
    let full = 0;
    let lite = 0;
    let far = 0;
    for (const c of this.near) {
      if (c.total === 0) continue;
      const d = boxDist(cam, c.cx, c.cz, NEAR_M / 2, c.y0 - 2, c.y1 + TREE_TOP_M);
      if (d > keep + 80) {
        if (c.meshes) this.dropNear(c);
        continue;
      }
      if (d > keep) {
        if (c.meshes) for (const im of [...c.meshes.full, ...c.meshes.lite]) im.visible = false;
        continue;
      }
      if (!c.meshes) this.makeNear(c);
      const showFull = d < q.treeFull + f0;
      const showLite = true; // its shadows reach the whole lite range; the main pass collapses what is too close
      for (const im of c.meshes!.full) im.visible = showFull;
      for (const im of c.meshes!.lite) im.visible = showLite;
      if (showFull) full += c.total;
      lite += c.total;
    }
    const shadowReach = q.shadows && viewDist < 3500 ? (q.farShadows ? 2800 : Math.min(1000, viewDist * 1.1 + 200)) : -1;
    for (const c of this.far) {
      if (c.total === 0) continue;
      const d = boxDist(cam, c.cx, c.cz, FAR_M / 2, c.y0 - 2, c.y1 + TREE_TOP_M);
      // judged by its far corner: a chunk that reaches the camera still has trees beyond the lite range
      const reach = Math.hypot(Math.abs(cam.x - c.cx) + FAR_M / 2, Math.abs(cam.z - c.cz) + FAR_M / 2, Math.max(Math.abs(cam.y - c.y0), Math.abs(cam.y - c.y1 - TREE_TOP_M)));
      const visible = reach > q.treeLite - f1 && d < q.treeDistance + 60;
      const cast = visible && d < shadowReach;
      for (const im of c.meshes) {
        im.visible = visible;
        im.castShadow = cast;
      }
      if (visible) far += c.total;
    }
    this.stats.full = full;
    this.stats.lite = lite;
    this.stats.far = far;
  }
}

function boundSphere(cx: number, cz: number, size: number, y0: number, y1: number): THREE.Sphere {
  const top = y1 + TREE_TOP_M;
  const cy = (y0 + top) / 2;
  const r = Math.hypot(size / 2 + 6, size / 2 + 6, (top - y0) / 2);
  return new THREE.Sphere(new THREE.Vector3(cx, cy, cz), r);
}

/** Distance from `p` to an axis-aligned box centred (cx, ·, cz) with half-size `h` in x/z. */
function boxDist(p: THREE.Vector3, cx: number, cz: number, h: number, y0: number, y1: number): number {
  const dx = Math.max(Math.abs(p.x - cx) - h, 0);
  const dz = Math.max(Math.abs(p.z - cz) - h, 0);
  const dy = Math.max(y0 - p.y, 0, p.y - y1);
  return Math.hypot(dx, dy, dz);
}
