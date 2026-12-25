// Ruins of wrecked buildings: the building's own model with its walls broken off at a ragged height
// (hollow inside, sooty along the break) plus downloaded rubble, charred timber, chimneys and wall
// fragments (public/models/rts/ruins). Grouped by the same map cells as the houses.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { hash2 } from '../../core/rng';
import type { Building } from '../map/mapgen';
import { applyTextureBudget, type QualityPreset, type TextureBudget } from './textureBudget';

const URL_RUINS = `${import.meta.env.BASE_URL}models/rts/ruins/ruins.glb`;

export type RuinPieceKind = 'bricks' | 'heap' | 'frame' | 'posts' | 'slab';
const KINDS: readonly RuinPieceKind[] = ['bricks', 'heap', 'frame', 'posts', 'slab'];
/** Size of each piece as modelled (m): x, y, z. */
export const RUIN_PIECE_SIZE: Record<RuinPieceKind, readonly [number, number, number]> = {
  bricks: [3.84, 1.21, 5.0],
  heap: [6.08, 0.9, 8.0],
  frame: [8.0, 5.17, 5.26],
  posts: [7.0, 4.37, 3.61],
  slab: [0.14, 2.72, 6.0],
};

export interface RuinPiece {
  kind: RuinPieceKind;
  /** position in the building's own frame (m), before its rotation */
  x: number;
  z: number;
  yaw: number;
  /** lean about the piece's long axis (rad) */
  tilt: number;
  sx: number;
  sy: number;
  sz: number;
  /** brightness of the piece's colours, 0..1 */
  shade: number;
  /** lies outside the walls, so it follows the ground */
  outside: boolean;
}

/** How many loose brick heaps lie around a ruin on each preset. */
export function ruinHeaps(preset: QualityPreset): number {
  return preset === 'ultra' ? 9 : preset === 'high' ? 5 : preset === 'low' ? 3 : 1;
}

/** Rubble, timber and wall pieces of the ruin of building `b`, `height` m tall before it fell. */
export function ruinLayout(b: Pick<Building, 'w' | 'd'>, height: number, seed: number, heaps: number): RuinPiece[] {
  let k = 0;
  const rnd = (): number => hash2(seed, 31 + k++, 977);
  const out: RuinPiece[] = [];
  const piece = (kind: RuinPieceKind, x: number, z: number, yaw: number, sx: number, sy: number, sz: number, tilt = 0, outside = false): void => {
    out.push({ kind, x, z, yaw, tilt, sx, sy, sz, shade: 0.55 + rnd() * 0.35, outside });
  };
  // the fallen roof and floors fill the inside
  const nx = Math.max(1, Math.round(b.w / 10));
  const nz = Math.max(1, Math.round(b.d / 10));
  const [hx, hy, hz] = RUIN_PIECE_SIZE.heap;
  const fill = Math.min(4.5, 0.9 + height * 0.13);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const turn = rnd() < 0.5 ? 0 : Math.PI;
      const x = ((i + 0.5) / nx - 0.5) * b.w;
      const z = ((j + 0.5) / nz - 0.5) * b.d;
      piece('heap', x, z, turn, ((b.w / nx) * 1.3) / hx, (fill * (0.7 + rnd() * 0.6)) / hy, ((b.d / nz) * 1.3) / hz);
    }
  }
  const alongZ = b.d >= b.w;
  const long = Math.max(b.w, b.d);
  const short = Math.min(b.w, b.d);
  if (height < 11 && long < 20) {
    // a house: burnt timbers or a chimney standing over the rubble
    const kind: RuinPieceKind = rnd() < 0.6 ? 'frame' : 'posts';
    const [px, py, pz] = RUIN_PIECE_SIZE[kind];
    const top = height * (0.5 + rnd() * 0.15);
    piece(kind, 0, 0, (alongZ ? Math.PI / 2 : 0) + (rnd() < 0.5 ? Math.PI : 0), (long * 0.9) / px, top / py, (short * 0.88) / pz);
  } else {
    // a block: fragments of inner walls left standing and some leaning
    const n = Math.min(6, 2 + Math.round((b.w * b.d) / 160));
    const [, sy, sz] = RUIN_PIECE_SIZE.slab;
    for (let i = 0; i < n; i++) {
      const across = i % 2 === 0;
      const len = Math.min(9, (across ? b.w : b.d) * (0.35 + rnd() * 0.2));
      const h = Math.min(9, height * (0.18 + rnd() * 0.2));
      piece('slab', (rnd() - 0.5) * b.w * 0.6, (rnd() - 0.5) * b.d * 0.6, across ? Math.PI / 2 : 0, 2.2, h / sy, len / sz, rnd() < 0.4 ? (rnd() - 0.5) * 1.1 : 0);
    }
  }
  // brickwork spilled out at the foot of the walls
  const n = Math.max(1, Math.round(heaps * Math.min(2, 0.6 + long / 22)));
  for (let i = 0; i < n; i++) {
    const side = Math.floor(rnd() * 4);
    const t = rnd() - 0.5;
    const off = 0.4 + rnd() * 1.4;
    const x = side < 2 ? t * b.w : (side === 2 ? 1 : -1) * (b.w / 2 + off);
    const z = side < 2 ? (side === 0 ? 1 : -1) * (b.d / 2 + off) : t * b.d;
    const s = 0.7 + rnd() * 0.5;
    piece('bricks', x, z, rnd() * Math.PI * 2, s, s * (0.9 + rnd() * 0.5), s, 0, true);
  }
  return out;
}

/** Ragged break line of the walls and the look of their insides, shared by the colour and shadow passes. */
const BREAK_GLSL = /* glsl */ `
  varying vec3 vRuin;
  varying vec2 vRuinSeed;
  uniform float uRuinH;
  float ruinHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float ruinNoise(vec2 p){
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(ruinHash(i), ruinHash(i + vec2(1.0, 0.0)), f.x), mix(ruinHash(i + vec2(0.0, 1.0)), ruinHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float ruinCut(){
    // taller walls break into larger pieces
    float bit = clamp(uRuinH * 0.05, 0.35, 0.9);
    vec2 off = fract(vRuinSeed * 0.137) * 40.0;
    vec2 c = floor(vRuin.xz / bit) * bit + off;
    float span = clamp(uRuinH * 0.45, 3.2, 8.0);
    float n = ruinNoise((vRuin.xz + off) / span) * 0.72 + ruinNoise(c * 0.5 + 9.0) * 0.2 + ruinHash(c) * 0.08;
    float top = uRuinH * mix(0.05, 0.62, smoothstep(0.25, 0.8, n));
    return floor(top / 0.24) * 0.24 + ruinNoise((vRuin.xz + off) * 4.0) * 0.2;
  }`;

const VERTEX_HEAD = 'varying vec3 vRuin;\nvarying vec2 vRuinSeed;\n';
const VERTEX_BODY = /* glsl */ `#include <begin_vertex>
  vRuin = position * vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
  vRuinSeed = modelMatrix[3].xz;`;

function breakWalls(m: THREE.Material, height: number, colour: boolean): void {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uRuinH = { value: height };
    shader.vertexShader = VERTEX_HEAD + shader.vertexShader.replace('#include <begin_vertex>', VERTEX_BODY);
    shader.fragmentShader = `${BREAK_GLSL}\n${shader.fragmentShader}`.replace(
      '#include <clipping_planes_fragment>',
      '#include <clipping_planes_fragment>\n  float ruinTop = ruinCut();\n  if (vRuin.y > ruinTop) discard;',
    );
    if (!colour) return;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      /* glsl */ `#include <map_fragment>
      {
        float blot = ruinNoise(vRuin.xz * 0.7 + vRuin.y * 0.9);
        // bare, dusty masonry on the inside of the walls
        if (!gl_FrontFacing) diffuseColor.rgb = vec3(0.20, 0.17, 0.14) * (0.65 + 0.6 * blot);
        float soot = smoothstep(ruinTop - 0.22 * uRuinH, ruinTop, vRuin.y) * (0.45 + 0.55 * blot);
        diffuseColor.rgb = mix(diffuseColor.rgb * 0.78, vec3(0.035, 0.03, 0.027), soot * 0.8);
      }`,
    );
  };
  m.customProgramCacheKey = () => (colour ? 'ruin' : 'ruin-depth');
}

/** One wrecked building as the view needs it. */
export interface RuinSite {
  index: number;
  building: Pick<Building, 'x' | 'z' | 'w' | 'd' | 'rot'>;
  /** ground level the model stands on and its height (m) */
  y: number;
  height: number;
  /** parts of the building's model with their placement */
  parts: { geometry: THREE.BufferGeometry; material: THREE.Material; matrix: THREE.Matrix4 }[];
}

interface RuinCell {
  group: THREE.Group;
  rubble: THREE.InstancedMesh[];
  matrices: Map<RuinPieceKind, { m: THREE.Matrix4; shade: number }[]>;
}

export class RuinView {
  private readonly pieces = new Map<RuinPieceKind, { geometry: THREE.BufferGeometry; material: THREE.Material }>();
  private readonly cells = new Map<string, RuinCell>();
  private readonly materials = new Map<string, { colour: THREE.Material; depth: THREE.Material }>();

  constructor(private readonly groundAt: (x: number, z: number) => number, private readonly heaps: number, private shadows: boolean) {}

  get ready(): boolean {
    return this.pieces.size === KINDS.length;
  }

  async load(budget?: TextureBudget): Promise<void> {
    const gltf = await new GLTFLoader().loadAsync(URL_RUINS);
    if (budget) await applyTextureBudget(gltf.scene, budget, { label: 'ruins.glb' });
    for (const kind of KINDS) {
      const mesh = gltf.scene.getObjectByName(kind)?.getObjectByProperty('isMesh', true) as THREE.Mesh | undefined;
      if (!mesh) throw new Error(`ruins.glb: no ${kind}`);
      this.pieces.set(kind, { geometry: mesh.geometry, material: mesh.material as THREE.Material });
    }
  }

  setShadows(on: boolean): void {
    this.shadows = on;
    for (const c of this.cells.values()) c.group.traverse((o) => this.shade(o));
  }

  private shade(o: THREE.Object3D): void {
    if (!(o as THREE.Mesh).isMesh) return;
    o.castShadow = this.shadows;
    o.receiveShadow = this.shadows;
  }

  /** Adds a ruin to map cell `key`; returns the cell's group when it is new. */
  add(key: string, site: RuinSite): THREE.Group | null {
    let cell = this.cells.get(key);
    const fresh = !cell;
    if (!cell) this.cells.set(key, (cell = { group: new THREE.Group(), rubble: [], matrices: new Map() }));
    for (const p of site.parts) {
      const mats = this.brokenMaterial(p.material, site.height);
      const mesh = new THREE.Mesh(p.geometry, mats.colour);
      mesh.customDepthMaterial = mats.depth;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(p.matrix);
      this.shade(mesh);
      cell.group.add(mesh);
    }
    const b = site.building;
    const cos = Math.cos(b.rot);
    const sin = Math.sin(b.rot);
    for (const p of ruinLayout(b, site.height, site.index, this.heaps)) {
      const x = b.x + cos * p.x + sin * p.z;
      const z = b.z - sin * p.x + cos * p.z;
      _e.set(0, b.rot + p.yaw, p.tilt, 'YXZ');
      const y = p.outside ? this.groundAt(x, z) - 0.12 : site.y + 0.2;
      const m = new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e), _s.set(p.sx, p.sy, p.sz));
      let list = cell.matrices.get(p.kind);
      if (!list) cell.matrices.set(p.kind, (list = []));
      list.push({ m, shade: p.shade });
    }
    this.rebuild(cell);
    return fresh ? cell.group : null;
  }

  private rebuild(cell: RuinCell): void {
    for (const r of cell.rubble) {
      cell.group.remove(r);
      r.dispose();
    }
    cell.rubble = [];
    for (const [kind, list] of cell.matrices) {
      const src = this.pieces.get(kind)!;
      const mesh = new THREE.InstancedMesh(src.geometry, src.material, list.length);
      list.forEach((e, i) => {
        mesh.setMatrixAt(i, e.m);
        mesh.setColorAt(i, _c.setScalar(e.shade));
      });
      mesh.computeBoundingSphere();
      this.shade(mesh);
      cell.rubble.push(mesh);
      cell.group.add(mesh);
    }
  }

  private brokenMaterial(src: THREE.Material, height: number): { colour: THREE.Material; depth: THREE.Material } {
    const h = Math.round(height * 2) / 2;
    const key = `${src.uuid}|${h}`;
    let m = this.materials.get(key);
    if (!m) {
      const colour = src.clone();
      colour.side = THREE.DoubleSide;
      const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
      breakWalls(colour, h, true);
      breakWalls(depth, h, false);
      this.materials.set(key, (m = { colour, depth }));
    }
    return m;
  }
}

const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
