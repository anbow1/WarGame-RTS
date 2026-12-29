// Ruins of wrecked buildings: the building's own model with its walls broken off at a ragged height
// (hollow inside, sooty along the break) plus downloaded rubble, charred timber, chimneys and wall
// fragments (public/models/rts/ruins). Grouped by the same map cells as the houses.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Building } from '../map/mapgen';
import type { HouseStuff } from '../map/housePlacement';
import { type RuinPieceKind, ruinLayout } from '../map/ruinLayout';
import type { HouseBox } from '../map/houseFall';
import { applyTextureBudget, type QualityPreset, type TextureBudget } from './textureBudget';
import { soak } from './wetLook';

const URL_RUINS = `${import.meta.env.BASE_URL}models/rts/ruins/ruins.glb`;

const KINDS: readonly RuinPieceKind[] = ['bricks', 'heap', 'frame', 'posts', 'slab'];

/** How many loose brick heaps lie around a ruin on each preset. */
export function ruinHeaps(preset: QualityPreset): number {
  return preset === 'ultra' ? 9 : preset === 'high' ? 5 : preset === 'low' ? 3 : 1;
}

/** Height the break line is reckoned from: in half metres, so that houses alike share a material. */
export function ruinHeight(height: number): number {
  return Math.round(height * 2) / 2;
}

/** Ragged break line of the walls and the look of their insides, shared by the colour and shadow passes. */
export const BREAK_GLSL = /* glsl */ `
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
  const charred = colour && m.userData.stuff !== undefined && m.userData.stuff !== 'brick';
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
        diffuseColor.rgb = mix(diffuseColor.rgb * 0.78, vec3(0.035, 0.03, 0.027), ${charred ? 'max(soot * 0.8, 0.74 + 0.22 * blot)' : 'soot * 0.8'});
      }`,
    );
  };
  m.customProgramCacheKey = () => (charred ? 'ruin-charred' : colour ? 'ruin' : 'ruin-depth');
}

/** One wrecked building as the view needs it. */
export interface RuinSite {
  index: number;
  building: Pick<Building, 'x' | 'z' | 'w' | 'd' | 'rot'>;
  /** ground level the model stands on and its height (m) */
  y: number;
  height: number;
  /** where the model stands, how it is turned and stretched, and its walls in metres of its own */
  x: number;
  z: number;
  yaw: number;
  scale: THREE.Vector3;
  box: HouseBox;
  stuff: HouseStuff;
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

  /** A model of the rubble, for the bits that fly about. */
  piece(kind: RuinPieceKind): { geometry: THREE.BufferGeometry; material: THREE.Material } | undefined {
    return this.pieces.get(kind);
  }

  shade(o: THREE.Object3D): void {
    if (!(o as THREE.Mesh).isMesh) return;
    o.castShadow = this.shadows;
    o.receiveShadow = this.shadows;
  }

  /** Everything of the ruins in map cell `key`; `fresh` when it was just made and still has to be shown. */
  cell(key: string): { group: THREE.Group; fresh: boolean } {
    const old = this.cells.get(key);
    if (old) return { group: old.group, fresh: false };
    const cell: RuinCell = { group: new THREE.Group(), rubble: [], matrices: new Map() };
    this.cells.set(key, cell);
    return { group: cell.group, fresh: true };
  }

  /** The broken walls of a house that came down. */
  addWalls(key: string, site: RuinSite): void {
    const { group } = this.cell(key);
    for (const p of site.parts) {
      const mats = this.brokenMaterial(p.material, site.height);
      const mesh = new THREE.Mesh(p.geometry, mats.colour);
      mesh.customDepthMaterial = mats.depth;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(p.matrix);
      this.shade(mesh);
      group.add(mesh);
    }
  }

  /** What is left lying in and around it. */
  addRubble(key: string, site: RuinSite): void {
    this.cell(key);
    const cell = this.cells.get(key)!;
    const b = site.building;
    const cos = Math.cos(b.rot);
    const sin = Math.sin(b.rot);
    for (const p of ruinLayout(b, site.height, site.index, this.heaps, site.stuff)) {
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

  brokenMaterial(src: THREE.Material, height: number): { colour: THREE.Material; depth: THREE.Material } {
    const h = ruinHeight(height);
    const key = `${src.uuid}|${h}`;
    let m = this.materials.get(key);
    if (!m) {
      const colour = src.clone();
      colour.side = THREE.DoubleSide;
      const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
      breakWalls(colour, h, true);
      breakWalls(depth, h, false);
      soak(colour);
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
