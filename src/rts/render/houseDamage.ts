// Houses under fire: holes and soot where the shells went in, and the fall in motion when one gives way.
// A struck house leaves the instanced crowd and is drawn on its own. While it falls each part of its
// model is drawn once with a handful of instances, and the shader keeps only its own piece in each
// (map/houseFall.ts says how they move). Changes nothing in the battle.

import * as THREE from 'three';
import { breakUp, type Hole, holeRadius, type HouseFall, pierce, stepFall } from '../map/houseFall';
import type { HouseHit, HouseHurt } from '../map/houseHits';
import { BREAK_GLSL, ruinHeight, type RuinSite, type RuinView } from './ruinView';
import type { QualityPreset } from './textureBudget';
import { soak } from './wetLook';

export interface HouseDetail {
  /** most pieces along one side of a falling house */
  pieces: number;
  /** holes shown in one house, and houses that show any */
  holes: number;
  wounded: number;
  /** houses falling at the same time; more than that turn into ruins at once */
  falls: number;
  /** bricks and laths in the air and on the ground */
  bits: number;
}

export function houseDetail(preset: QualityPreset): HouseDetail {
  return {
    ultra: { pieces: 4, holes: 10, wounded: 70, falls: 8, bits: 260 },
    high: { pieces: 3, holes: 8, wounded: 40, falls: 5, bits: 130 },
    low: { pieces: 3, holes: 5, wounded: 18, falls: 3, bits: 60 },
    minimal: { pieces: 2, holes: 3, wounded: 8, falls: 2, bits: 0 },
  }[preset];
}

/** Smoke, dust and flashes that go with it (effects.ts). */
export interface HouseFx {
  /** plaster and dust out of a wall that was struck, away along (ox, oz) */
  houseStruck(x: number, y: number, z: number, ox: number, oz: number, size: number): void;
  /** a struck house that smokes, or burns; put out by setting `until` to 0 */
  houseSmoke(x: number, y: number, z: number, flames: boolean): { until: number };
  /** the last blow: flash and dust out of the windows, mostly along (ox, oz) */
  houseBlown(x: number, y: number, z: number, w: number, d: number, h: number, ox: number, oz: number): void;
  /** dust from a piece on its way down */
  houseTrail(x: number, y: number, z: number, size: number): void;
}

const HURT_HEAD = (holes: number) => /* glsl */ `
  uniform vec4 uHoles[${holes}];
  uniform float uWorn;
  varying vec3 vRuin;
  float hurtHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float hurtNoise(vec2 p){
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hurtHash(i), hurtHash(i + vec2(1.0, 0.0)), f.x), mix(hurtHash(i + vec2(0.0, 1.0)), hurtHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }`;

const HURT_HOLES = (holes: number) => /* glsl */ `#include <clipping_planes_fragment>
  float hurtBare = 0.0, hurtSoot = 0.0;
  {
    vec2 face = vec2(vRuin.x + vRuin.z, vRuin.y);
    float rag = hurtNoise(face * 2.3) * 0.6 + hurtNoise(face * 6.1) * 0.4 - 0.5;
    for (int i = 0; i < ${holes}; i++) {
      vec4 h = uHoles[i];
      vec3 d = vRuin - h.xyz;
      float l = length(d) / max(h.w, 0.01);
      if (h.w <= 0.0 || l > 7.0) continue;
      float edge = l + rag * 0.75;
      // small shells only chip the wall
      if (h.w >= 0.38 && edge < 1.0) discard;
      if (h.w < 0.38) hurtBare = max(hurtBare, step(0.62, hurtHash(floor(face * 3.4) + h.xy)) * (1.0 - smoothstep(1.6, 3.2, l)));
      hurtBare = max(hurtBare, 1.0 - smoothstep(1.05, 1.75, edge + rag * 0.4));
      float up = max(d.y, 0.0) / (h.w * 3.4), under = min(d.y, 0.0) / (h.w * 1.3);
      float side = length(d.xz) / (h.w * (1.8 + 0.16 * max(d.y, 0.0)));
      hurtSoot = max(hurtSoot, exp(-side * side - up * up * 1.4 - under * under) * (0.85 + 0.5 * hurtNoise(face * vec2(1.6, 0.4) + 31.0)));
    }
    hurtSoot = clamp(max(hurtSoot, uWorn * 0.36 * smoothstep(0.45, 0.95, hurtNoise(face * vec2(1.3, 0.13) + 17.0))), 0.0, 1.0);
  }`;

const HURT_COLOUR = /* glsl */ `#include <map_fragment>
  {
    vec2 face = vec2(vRuin.x + vRuin.z, vRuin.y);
    vec3 brick = mix(vec3(0.17, 0.07, 0.045), vec3(0.24, 0.2, 0.165), hurtNoise(face * 1.7 + 5.0)) * (0.6 + 0.6 * hurtNoise(face * 9.0));
    diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.22 * uWorn), brick, hurtBare * 0.85);
    // under its roof the inside is dark
    if (!gl_FrontFacing) diffuseColor.rgb = vec3(0.035, 0.03, 0.026);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.026, 0.023), hurtSoot * 0.92);
  }`;

const OWN_METRES = /* glsl */ `#include <begin_vertex>
  vRuin = position * vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));`;

const PIECE_VERTEX = /* glsl */ `#include <begin_vertex>
  vRuin = position * uScale;
  vRuinSeed = uSeed;
  vPiece = aPiece;`;

/** Only its own cell of the house, with ragged borders, and nothing of the walls that stay. */
const PIECE_CUT = /* glsl */ `#include <clipping_planes_fragment>
  {
    vec3 bend = vec3(ruinNoise(vRuin.yz * 1.1 + 3.0), ruinNoise(vRuin.xz * 1.1 + 11.0), ruinNoise(vRuin.xy * 1.1 + 23.0)) - 0.5;
    vec3 cell = clamp(floor((vRuin + bend * uCell * 0.7 - uLow) / uCell), vec3(0.0), uGrid - 1.0);
    if (any(greaterThan(abs(cell - vPiece), vec3(0.5))) || vRuin.y < ruinCut()) discard;
  }`;

const PIECE_COLOUR = /* glsl */ `#include <map_fragment>
  if (!gl_FrontFacing) diffuseColor.rgb = vec3(0.20, 0.17, 0.14) * (0.65 + 0.6 * ruinNoise(vRuin.xz * 0.7 + vRuin.y * 0.9));
  else diffuseColor.rgb *= 0.85;`;

const PIECE_GLOW = /* glsl */ `#include <emissivemap_fragment>
  if (!gl_FrontFacing) totalEmissiveRadiance += vec3(1.0, 0.36, 0.09) * uGlow * 0.7;`;

interface Wound {
  site: RuinSite;
  holes: Hole[];
  meshes: THREE.Mesh[];
  uniforms: { uHoles: { value: THREE.Vector4[] }; uWorn: { value: number } };
  smoke: { until: number } | null;
}

interface Falling {
  site: RuinSite;
  fall: HouseFall;
  base: THREE.Matrix4;
  meshes: THREE.InstancedMesh[];
  glow: { value: number };
  depth: THREE.Material;
  land: (() => void) | null;
}

interface Bit {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  spin: number;
  size: [number, number, number];
  until: number;
  rest: boolean;
}

export class HouseDamage {
  /** bricks and laths; the houses themselves lie in the groups of their map cells */
  readonly group = new THREE.Group();
  /** one of each material, never seen: the browser builds their programs before the first shell falls */
  readonly samples = new THREE.Group();
  fx: HouseFx | null = null;
  private readonly wounds = new Map<number, Wound>();
  private readonly falling: Falling[] = [];
  private bits: THREE.InstancedMesh | null = null;
  private readonly flying: (Bit | null)[] = [];
  /** the first shadow material stays, so that its program is not built again for every house */
  private keptDepth: THREE.Material | null = null;
  private nextBit = 0;
  private alive = 0;
  private time = 0;

  constructor(private readonly groundAt: (x: number, z: number) => number, private readonly ruins: RuinView, readonly detail: HouseDetail) {
    this.samples.visible = false;
  }

  get busy(): number {
    return this.falling.length;
  }

  /** Whether another house may show its wounds. */
  mayWound(index: number): boolean {
    return this.wounds.has(index) || this.wounds.size < this.detail.wounded;
  }

  /** Holes, soot and smoke on a house that still stands; `old`: a loaded game, without the blasts. */
  wound(site: RuinSite, group: THREE.Object3D, hurt: HouseHurt, old: boolean): void {
    let w = this.wounds.get(site.index);
    if (!w) this.wounds.set(site.index, (w = this.lift(site, group)));
    const { box } = site;
    const wide = Math.hypot(box.maxX - box.minX, box.maxZ - box.minZ);
    if (hurt.hits.length === 0 && (old || w.holes.length === 0)) {
      // where it was struck is not known: the same places every time
      let dice = site.index * 7919 + 1;
      const roll = () => (dice = (dice * 16807) % 2147483647) / 2147483647;
      roll();
      for (let i = 0; i < Math.ceil((1 - hurt.hp) * 5); i++) {
        const a = roll() * Math.PI * 2;
        const at = toWorld(site, Math.cos(a) * wide, box.tall * (0.25 + 0.55 * roll()), Math.sin(a) * wide);
        const p = this.onWall(w, at.x, at.y, at.z);
        pierce(w.holes, { x: p.x, y: p.y, z: p.z, r: Math.min(0.5 + roll() * 0.6, box.tall * 0.3) }, this.detail.holes, box.tall);
      }
    }
    for (const [x, y, z, size] of hurt.hits) {
      const p = this.onWall(w, x, y, z);
      pierce(w.holes, { x: p.x, y: p.y, z: p.z, r: holeRadius(size, box.tall) }, this.detail.holes, box.tall);
      if (old) continue;
      const at = toWorld(site, p.x, p.y, p.z);
      const far = Math.max(0.1, Math.hypot(at.x - site.x, at.z - site.z));
      const ox = (at.x - site.x) / far;
      const oz = (at.z - site.z) / far;
      this.fx?.houseStruck(at.x, at.y, at.z, ox, oz, size);
      this.throwBits(at.x + ox * 0.3, at.y, at.z + oz * 0.3, ox, oz, 1 + size * 3, 3 + 3 * Math.min(3, size), 0.8);
    }
    w.uniforms.uWorn.value = 1 - hurt.hp;
    w.uniforms.uHoles.value.forEach((v, i) => {
      const h = w.holes[i];
      if (h) v.set(h.x, h.y, h.z, h.r);
      else v.set(0, 0, 0, 0);
    });
    // a badly hit house smokes from its largest hole, and burns when it is nearly gone
    if (hurt.hp >= 0.62 || w.holes.length === 0 || !this.fx) return;
    const most = w.holes.reduce((a, b) => (b.r > a.r ? b : a));
    const at = toWorld(site, most.x, most.y, most.z);
    if (w.smoke) w.smoke.until = 0;
    // from inside, so that the flames lick out of the hole
    const deep = Math.min(1, most.r);
    const off = Math.max(0.1, Math.hypot(at.x - site.x, at.z - site.z));
    w.smoke = this.fx.houseSmoke(at.x - ((at.x - site.x) / off) * deep, at.y - 1.6, at.z - ((at.z - site.z) / off) * deep, hurt.hp < 0.3);
  }

  /** The house gives way: false when too many fall already and it should turn into a ruin at once. */
  fall(site: RuinSite, group: THREE.Object3D, hit: HouseHit | undefined, land: () => void): boolean {
    const w = this.wounds.get(site.index);
    if (w) {
      for (const m of w.meshes) {
        m.removeFromParent();
        (m.material as THREE.Material).dispose();
      }
      if (w.smoke) w.smoke.until = 0;
      this.wounds.delete(site.index);
    }
    if (this.falling.length >= this.detail.falls) return false;
    const { box, building: b } = site;
    const from = hit ? toOwn(site, hit[0], hit[1], hit[2]) : null;
    const side = from ? { x: from.x - (box.minX + box.maxX) / 2, z: from.z - (box.minZ + box.maxZ) / 2 } : { x: 0, z: 0 };
    const fall = breakUp(box, side, this.detail.pieces, Math.random);
    const glow = { value: 0 };
    const cells = new THREE.InstancedBufferAttribute(new Float32Array(fall.pieces.flatMap((p) => [p.i, p.j, p.k])), 3);
    const reach = Math.hypot(box.maxX - box.minX, box.maxZ - box.minZ) + box.tall;
    const uniforms = {
      uScale: { value: site.scale }, uSeed: { value: new THREE.Vector2(site.x, site.z) }, uLow: { value: new THREE.Vector3(...fall.low) },
      uCell: { value: new THREE.Vector3(...fall.cell) }, uGrid: { value: new THREE.Vector3(...fall.grid) }, uRuinH: { value: ruinHeight(site.height) }, uGlow: glow,
    };
    const depth = pieceMaterial(new THREE.MeshDepthMaterial(), uniforms, false);
    this.keptDepth ??= depth;
    const meshes = site.parts.map((p) => {
      const g = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(p.geometry.attributes)) g.setAttribute(k, a);
      g.setIndex(p.geometry.index);
      g.setAttribute('aPiece', cells);
      const mesh = new THREE.InstancedMesh(g, pieceMaterial(p.material.clone(), uniforms, true), fall.pieces.length);
      mesh.customDepthMaterial = depth;
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(site.x, site.y + box.tall / 2, site.z), reach);
      this.ruins.shade(mesh);
      group.add(mesh);
      return mesh;
    });
    const base = new THREE.Matrix4().makeRotationY(site.yaw).setPosition(site.x, site.y, site.z);
    const f: Falling = { site, fall, base, meshes, glow, depth, land };
    this.falling.push(f);
    this.place(f);
    const far = Math.hypot(side.x, side.z);
    const out = far > 0.5 ? toWorld(site, side.x / far, 0, side.z / far).sub(_v.set(site.x, site.y, site.z)) : new THREE.Vector3();
    this.fx?.houseBlown(b.x, site.y, b.z, b.w, b.d, box.tall, out.x, out.z);
    this.throwBits(b.x + out.x * b.w * 0.3, site.y + box.tall * 0.4, b.z + out.z * b.d * 0.3, out.x, out.z, 14 + box.tall, 10, Math.min(b.w, b.d) * 0.4);
    return true;
  }

  /** `dt`: seconds of battle since the last frame. */
  update(dt: number): void {
    if (dt <= 0) return;
    this.time += dt;
    this.moveBits(dt);
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const f = this.falling[i]!;
      const more = stepFall(f.fall, Math.min(dt, 0.25));
      // dark while the pieces still fit together, or the eaves would shine
      f.glow.value = Math.min(1, f.fall.age / 0.25) * Math.max(0, 1 - f.fall.age / 0.8);
      if (f.land && f.fall.age >= f.fall.lands * 0.75) {
        // the rubble lies there when the dust that hides it goes up
        f.land();
        f.land = null;
        this.throwBits(f.site.x, f.site.y + 1, f.site.z, 0, 0, 8 + f.site.box.tall * 0.5, 6, f.site.building.w * 0.4);
      }
      if (more) {
        this.place(f);
        if (this.fx && Math.random() < dt * 14) {
          const p = f.fall.pieces[Math.floor(Math.random() * f.fall.pieces.length)]!;
          if (p.down < 0 && f.fall.age > p.wait) {
            const at = toWorld(f.site, p.px, p.py, p.pz);
            this.fx.houseTrail(at.x, at.y, at.z, p.reach);
          }
        }
        continue;
      }
      f.land?.();
      for (const m of f.meshes) {
        m.removeFromParent();
        // the walls that stay share these buffers: only what is ours may go
        for (const k of Object.keys(m.geometry.attributes)) if (k !== 'aPiece') m.geometry.deleteAttribute(k);
        m.geometry.setIndex(null);
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
        m.dispose();
      }
      if (f.depth !== this.keptDepth) f.depth.dispose();
      this.falling.splice(i, 1);
    }
  }

  /** Remembers one mesh for each kind of material the houses use, to be compiled while the game loads. */
  prepare(parts: Iterable<{ geometry: THREE.BufferGeometry; material: THREE.Material }>): void {
    const seen = new Set<string>();
    for (const p of parts) {
      const m = p.material as THREE.MeshStandardMaterial;
      const kind = [m.type, m.map && 1, m.normalMap && 1, m.roughnessMap && 1, m.metalnessMap && 1, m.aoMap && 1, m.emissiveMap && 1, m.alphaTest > 0, m.transparent, m.vertexColors, ...Object.keys(p.geometry.attributes).sort()].join();
      if (seen.has(kind)) continue;
      seen.add(kind);
      const one = new THREE.Vector3(1, 1, 1);
      const flat = { uScale: { value: one }, uSeed: { value: new THREE.Vector2() }, uLow: { value: one }, uCell: { value: one }, uGrid: { value: one }, uRuinH: { value: 8 }, uGlow: { value: 0 } };
      const g = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(p.geometry.attributes)) g.setAttribute(k, a);
      g.setIndex(p.geometry.index);
      g.setAttribute('aPiece', new THREE.InstancedBufferAttribute(new Float32Array(3), 3));
      this.samples.add(
        new THREE.Mesh(p.geometry, this.ruins.brokenMaterial(p.material, 8).colour),
        new THREE.Mesh(p.geometry, this.hurtMaterial(p.material, { uHoles: { value: this.noHoles() }, uWorn: { value: 0 } })),
        new THREE.InstancedMesh(g, pieceMaterial(p.material.clone(), flat, true), 1),
      );
    }
    for (const o of this.samples.children) this.ruins.shade(o);
  }

  private noHoles(): THREE.Vector4[] {
    return Array.from({ length: this.detail.holes }, () => new THREE.Vector4());
  }

  private lift(site: RuinSite, group: THREE.Object3D): Wound {
    const uniforms: Wound['uniforms'] = { uHoles: { value: this.noHoles() }, uWorn: { value: 0 } };
    const meshes = site.parts.map((p) => {
      const mesh = new THREE.Mesh(p.geometry, this.hurtMaterial(p.material, uniforms));
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(p.matrix);
      mesh.matrixWorld.copy(p.matrix);
      this.ruins.shade(mesh);
      group.add(mesh);
      return mesh;
    });
    return { site, holes: [], meshes, uniforms, smoke: null };
  }

  private hurtMaterial(src: THREE.Material, uniforms: Wound['uniforms']): THREE.Material {
    const n = this.detail.holes;
    const m = src.clone();
    m.side = THREE.DoubleSide;
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = `varying vec3 vRuin;\n${shader.vertexShader.replace('#include <begin_vertex>', OWN_METRES)}`;
      shader.fragmentShader = `${HURT_HEAD(n)}\n${shader.fragmentShader}`
        .replace('#include <clipping_planes_fragment>', HURT_HOLES(n))
        .replace('#include <map_fragment>', HURT_COLOUR);
    };
    m.customProgramCacheKey = () => `house-hurt${n}`;
    soak(m);
    return m;
  }

  /** The place on the walls or the roof nearest to where the shell burst, in the house's own metres. */
  private onWall(w: Wound, x: number, y: number, z: number): THREE.Vector3 {
    const { site } = w;
    const { box } = site;
    const p = toOwn(site, x, y, z);
    p.y = Math.max(1, Math.min(box.tall * 0.92, p.y));
    const mx = (box.minX + box.maxX) / 2;
    const mz = (box.minZ + box.maxZ) / 2;
    let ox = p.x - mx;
    let oz = p.z - mz;
    const far = Math.hypot(ox, oz);
    if (far < 0.3) [ox, oz] = [1, 0];
    else [ox, oz] = [ox / far, oz / far];
    const reach = Math.hypot(box.maxX - box.minX, box.maxZ - box.minZ);
    // towards the middle past the point of the burst: walls first, and the roof from above
    const from = toWorld(site, mx + ox * reach, p.y, mz + oz * reach);
    _ray.set(from, toWorld(site, mx, Math.min(p.y, box.tall * 0.6), mz).sub(from).normalize());
    let hit = _ray.intersectObjects(w.meshes, false)[0];
    if (!hit) {
      _ray.set(toWorld(site, p.x, box.tall + 2, p.z), _v.set(0, -1, 0));
      hit = _ray.intersectObjects(w.meshes, false)[0];
    }
    if (hit) return toOwn(site, hit.point.x, hit.point.y, hit.point.z);
    return p.set(Math.max(box.minX, Math.min(box.maxX, p.x)), p.y, Math.max(box.minZ, Math.min(box.maxZ, p.z)));
  }

  private place(f: Falling): void {
    f.fall.pieces.forEach((p, i) => {
      if (p.gone) _m.makeScale(0, 0, 0);
      else {
        _m.copy(f.base).multiply(_n.makeRotationFromEuler(_e.set(p.ax, p.ay, p.az)).setPosition(p.px, p.py, p.pz));
        _m.multiply(_n.makeTranslation(-p.x, -p.y, -p.z)).scale(f.site.scale);
      }
      for (const m of f.meshes) m.setMatrixAt(i, _m);
    });
    for (const m of f.meshes) m.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------- bricks and laths
  private throwBits(x: number, y: number, z: number, ox: number, oz: number, n: number, fast: number, wide: number): void {
    const most = this.detail.bits;
    const src = this.ruins.piece('slab');
    if (most === 0 || !src) return;
    if (!this.bits) {
      // the smallest downloaded piece of a wall, cut down to a brick or a lath
      this.bits = new THREE.InstancedMesh(src.geometry, src.material, most);
      this.bits.frustumCulled = false;
      this.ruins.shade(this.bits);
      for (let i = 0; i < most; i++) {
        this.bits.setMatrixAt(i, _m.makeScale(0, 0, 0));
        this.bits.setColorAt(i, _c.set(0xffffff));
      }
      this.group.add(this.bits);
    }
    const count = Math.round(n * Math.min(1, most / 130));
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2;
      const own = ox || oz ? 0.7 : 1;
      const speed = fast * (0.35 + Math.random() * 0.75);
      const kind = Math.random();
      const g = 0.8 + Math.random() * 1.1;
      const size: Bit['size'] = kind < 0.3 ? [0.1, 0.13, 0.7 + Math.random() * 1.5] : kind < 0.75 ? [0.24 * g, 0.2 * g, 0.32 * g] : [0.12 * g, 0.4 * g, 0.5 * g];
      const i = this.nextBit;
      this.nextBit = (i + 1) % most;
      if (!this.flying[i]) this.alive++;
      this.flying[i] = {
        x: x + (Math.random() - 0.5) * 2 * wide, y: y + (Math.random() - 0.5) * wide, z: z + (Math.random() - 0.5) * 2 * wide,
        vx: (ox * 1.3 + Math.cos(a) * own) * speed, vy: (0.1 + Math.random() * 0.8) * fast, vz: (oz * 1.3 + Math.sin(a) * own) * speed,
        rx: Math.random() * 6, ry: Math.random() * 6, rz: 0, spin: 3 + Math.random() * 7, size, until: this.time + 12 + Math.random() * 10, rest: false,
      };
      this.bits.setColorAt(i, _c.set(kind < 0.3 ? 0x77604a : kind < 0.75 ? 0xa06a52 : 0xb9b3a8).multiplyScalar(0.7 + Math.random() * 0.5));
    }
    this.bits.instanceColor!.needsUpdate = true;
  }

  private moveBits(dt: number): void {
    if (!this.bits || this.alive === 0) return;
    this.flying.forEach((b, i) => {
      if (!b) return;
      if (this.time >= b.until) {
        this.flying[i] = null;
        this.alive--;
        this.bits!.setMatrixAt(i, _m.makeScale(0, 0, 0));
        return;
      }
      const left = Math.min(1, (b.until - this.time) / 2);
      if (b.rest && left >= 1) return;
      if (!b.rest) {
        b.vy -= 9.8 * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.z += b.vz * dt;
        b.rx += b.spin * dt;
        b.rz += b.spin * 0.6 * dt;
        const low = this.groundAt(b.x, b.z) + Math.min(b.size[0], b.size[1]) / 2;
        if (b.y < low) {
          // it bounces, rolls on and comes to rest flat
          b.y = low;
          b.vx *= 0.55;
          b.vz *= 0.55;
          b.vy = Math.abs(b.vy) * 0.3;
          b.spin *= 0.5;
          if (Math.hypot(b.vx, b.vy, b.vz) < 0.8) {
            b.rest = true;
            b.rx = 0;
            b.rz = b.size[0] < b.size[1] ? Math.PI / 2 : 0;
          }
        }
      }
      // the piece is 0.14 by 2.72 by 6 m and stands on its lower edge
      _m.makeRotationFromEuler(_e.set(b.rx, b.ry, b.rz)).setPosition(b.x, b.y, b.z);
      _m.scale(_v.set((b.size[0] / 0.14) * left, (b.size[1] / 2.72) * left, (b.size[2] / 6) * left)).multiply(_n.makeTranslation(0, -1.36, 0));
      this.bits!.setMatrixAt(i, _m);
    });
    this.bits.instanceMatrix.needsUpdate = true;
  }
}

function pieceMaterial(m: THREE.Material, uniforms: Record<string, THREE.IUniform>, colour: boolean): THREE.Material {
  m.side = THREE.DoubleSide;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `attribute vec3 aPiece;\nuniform vec3 uScale;\nuniform vec2 uSeed;\nvarying vec3 vRuin;\nvarying vec2 vRuinSeed;\nvarying vec3 vPiece;\n${shader.vertexShader.replace('#include <begin_vertex>', PIECE_VERTEX)}`;
    shader.fragmentShader = `${BREAK_GLSL}\nuniform vec3 uLow;\nuniform vec3 uCell;\nuniform vec3 uGrid;\nuniform float uGlow;\nvarying vec3 vPiece;\n${shader.fragmentShader}`.replace('#include <clipping_planes_fragment>', PIECE_CUT);
    if (colour) shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', PIECE_COLOUR).replace('#include <emissivemap_fragment>', PIECE_GLOW);
  };
  m.customProgramCacheKey = () => (colour ? 'house-piece' : 'house-piece-depth');
  if (colour) soak(m);
  return m;
}

function toWorld(s: RuinSite, x: number, y: number, z: number): THREE.Vector3 {
  const c = Math.cos(s.yaw);
  const n = Math.sin(s.yaw);
  return new THREE.Vector3(s.x + c * x + n * z, s.y + y, s.z - n * x + c * z);
}

function toOwn(s: RuinSite, x: number, y: number, z: number): THREE.Vector3 {
  const c = Math.cos(s.yaw);
  const n = Math.sin(s.yaw);
  const dx = x - s.x;
  const dz = z - s.z;
  return new THREE.Vector3(c * dx - n * dz, y - s.y, n * dx + c * dz);
}

const _ray = new THREE.Raycaster();
const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _n = new THREE.Matrix4();
const _e = new THREE.Euler();
const _c = new THREE.Color();
