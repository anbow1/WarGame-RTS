// Battle effects driven by the simulation's events: muzzle flashes and blast dust, shell tracers
// and missile flares, small-arms tracer streams, penetration sparks, ground bursts, bomb strikes,
// and wrecks that burn and smoke for minutes. Two billboard-quad systems (additive fire, alpha smoke)
// and one line buffer carry all of it in three draw calls.

import * as THREE from 'three';
import type { HouseStuff } from '../map/housePlacement';
import type { DepotKind } from '../campaign/types';
import { type BaseKind, isBaseKind } from '../sim/base';
import { type Side, WATER_LEVEL_M } from '../config';
import { COVER, type GameMap } from '../map/gameMap';
import type { Sim, SimEvent } from '../sim/sim';
import { smokeRadius } from '../sim/support';
import { craterWidth, type Decals } from './decals';
import { isRocketRound } from './rocketRound';
import { HDR_OUTPUT } from './post';
import { HEAT_UNIFORM, isHeatInstalled } from './heat';
import { flareGlow, type LightPools } from './lightPools';
import { weather } from './weather';
import { flareHeight } from '../sim/weatherRules';

/** puffs of one kind at a time; the ultra preset holds more */
const MAX_PARTICLES = 6000;
const MAX_PARTICLES_ULTRA = 14000;
const MAX_LINES = 1200;

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Near-camera alpha factor from view depth and particle size.
 * Small puffs (<= 6 m) keep the tight near fade; huge puffs fade over a larger depth multiple
 * so overlapping clouds do not turn into a full-screen grey veil when zoomed in.
 */
export function particleDepthAlpha(depth: number, psize: number): number {
  const big = smoothstep(6, 10, psize);
  const nearStart = (0.3 + 0.55 * big) * psize;
  const nearEnd = (1.2 + 1.6 * big) * psize;
  return smoothstep(nearStart, nearEnd, depth) * smoothstep(1.8, 2.4, depth);
}

/**
 * Per-particle alpha cap for non-additive smoke puffs so a single huge puff cannot darken the
 * screen. Small puffs (<= 6 m) are uncapped.
 */
export function smokeSizeAlphaCap(psize: number): number {
  return 1 - 0.7 * smoothstep(6, 20, psize);
}

/**
 * Screen-share fade for non-additive smoke puffs so a billboard cannot fill the viewport
 * as a dark veil when zoomed in close, regardless of quality preset or puff size.
 */
export function smokeScreenAlphaFade(depth: number, psize: number): number {
  if (depth <= 0) return 0;
  return 1 - smoothstep(0.68, 1.25, psize / depth);
}

class Particles {
  readonly points: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly grow: Float32Array;
  private readonly base: Float32Array;
  private readonly rise: Float32Array;
  private readonly rnd: Float32Array;
  private readonly baseY: Float32Array;
  /** share of the wind the puff takes, and how far it pales to light grey over its life */
  private readonly drift: Float32Array;
  private readonly pale: Float32Array;
  private count = 0;

  get fill(): number {
    return this.count / this.most;
  }

  constructor(additive: boolean, readonly scale: { value: number }, private readonly most = MAX_PARTICLES) {
    this.pos = new Float32Array(most * 3);
    this.col = new Float32Array(most * 4);
    this.size = new Float32Array(most);
    this.vel = new Float32Array(most * 3);
    this.life = new Float32Array(most);
    this.maxLife = new Float32Array(most);
    this.grow = new Float32Array(most);
    this.base = new Float32Array(most * 4);
    this.rise = new Float32Array(most);
    this.rnd = new Float32Array(most);
    this.baseY = new Float32Array(most);
    this.drift = new Float32Array(most);
    this.pale = new Float32Array(most);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('pcenter', new THREE.InstancedBufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('pcolor', new THREE.InstancedBufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('psize', new THREE.InstancedBufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('prand', new THREE.InstancedBufferAttribute(this.rnd, 1));
    g.setAttribute('pbasey', new THREE.InstancedBufferAttribute(this.baseY, 1).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = 0;
    const withHeat = isHeatInstalled();
    const mat = new THREE.ShaderMaterial({
      defines: { ADDITIVE: additive ? 1 : 0 },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `
        attribute vec3 pcenter; attribute vec4 pcolor; attribute float psize; attribute float prand; attribute float pbasey;
        varying vec4 vColor; varying vec2 vUv; varying float vRand; varying vec4 vGround;
        void main(){
          vec3 center = pcenter;
          float camUpY = max(0.0, viewMatrix[1][1]);
          #if !ADDITIVE
            // Lift ground-based puffs so their bottom stays mostly above the spawn ground height
            // instead of slicing horizontally through the terrain.
            float groundMask = step(-1e4, pbasey);
            float minCenterY = pbasey + psize * (0.42 * camUpY + 0.08);
            center.y = mix(center.y, max(center.y, minCenterY), groundMask);
          #endif
          vec4 mv = modelViewMatrix * vec4(center, 1.0);
          float depth = -mv.z;
          vColor = pcolor;
          // Fade puffs near the camera relative to their own size, more strongly for big (>6 m) clouds
          float big = smoothstep(6.0, 10.0, psize);
          float nearStart = (0.3 + 0.55 * big) * psize;
          float nearEnd = (1.2 + 1.6 * big) * psize;
          float depthFade = smoothstep(nearStart, nearEnd, depth) * smoothstep(1.8, 2.4, depth);
          #if !ADDITIVE
            float alphaCap = 1.0 - 0.70 * smoothstep(6.0, 20.0, psize);
            float screenFade = 1.0 - smoothstep(0.68, 1.25, psize / max(depth, 0.001));
            vColor.a = min(vColor.a, alphaCap) * depthFade * screenFade;
            float worldY = (modelMatrix * vec4(center, 1.0)).y
              + (viewMatrix[1][0] * position.x + viewMatrix[1][1] * position.y) * psize * 0.5;
            vGround = vec4(worldY, pbasey, psize, camUpY);
            mv.z += min(depth * 0.08, 0.08 * psize) * groundMask;
          #else
            vColor.a *= depthFade;
            vGround = vec4(0.0, -1e5, psize, camUpY);
          #endif
          vUv = position.xy;
          vRand = prand;
          mv.xy += position.xy * psize * 0.5;
          gl_Position = projectionMatrix * mv;
        }`,
      uniforms: withHeat
        ? { uLight: { value: weather().smokeLight }, uHdr: HDR_OUTPUT, uHeat: HEAT_UNIFORM }
        : { uLight: { value: weather().smokeLight }, uHdr: HDR_OUTPUT },
      fragmentShader: `
        uniform float uLight; uniform float uHdr;${withHeat ? ' uniform vec4 uHeat;' : ''}
        varying vec4 vColor; varying vec2 vUv; varying float vRand; varying vec4 vGround;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)) + vRand * 91.7) * 43758.5453); }
        float vnoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        void main(){
          float ang = vRand * 6.2831;
          mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
          vec2 p = rot * vUv;
          float n = vnoise(p * 2.2) * 0.55 + vnoise(p * 4.7 + 7.0) * 0.3 + vnoise(p * 9.5 + 3.0) * 0.15;
          float r = length(vUv);
          #if ADDITIVE
            float r2 = r + (n - 0.5) * 0.35;
          #else
            float r2 = r + (n - 0.5) * (0.7 + 0.3 * fract(vRand * 7.0));
          #endif
          float a = 1.0 - smoothstep(0.1, 1.0, r2);
          a *= a;
          // Ensure alpha always reaches 0 before the quad perimeter so close billboards never show a straight edge.
          a *= 1.0 - smoothstep(0.62, 1.0, r);
          #if !ADDITIVE
            float groundMask = step(-1e4, vGround.y);
            float hFade = smoothstep(vGround.y, vGround.y + max(0.5, 0.22 * vGround.z * max(0.25, vGround.w)), vGround.x);
            float nearGround = 1.0 - smoothstep(0.4 * vGround.z, 1.0 * vGround.z, vGround.x - vGround.y);
            float bottomFade = mix(1.0, smoothstep(-1.0, -0.42, vUv.y), smoothstep(4.0, 8.0, vGround.z) * smoothstep(0.2, 0.5, vGround.w) * nearGround);
            a *= mix(1.0, hFade * bottomFade, groundMask);
          #endif
          ${withHeat ? `if (uHeat.x > 0.5) {
            #if ADDITIVE
              // white hot also through its own smoke; faint puffs stay faint, the last pass cuts at white
              float hLum = max(vColor.r, max(vColor.g, vColor.b));
              gl_FragColor = vec4(vec3(min(hLum, 1.0) * 1.6), vColor.a * a);
            #else
              gl_FragColor = vec4(vec3(0.20 + 0.05 * n), vColor.a * a);
            #endif
            return;
          }` : ''}
          vec3 rgb = vColor.rgb;
          #if !ADDITIVE
            // lighter on top, darker underneath, slightly grey
            rgb *= mix(0.78, 1.05, vUv.y * 0.5 + 0.5) * (0.92 + 0.12 * n);
            rgb = mix(rgb, vec3(dot(rgb, vec3(0.333))), 0.15);
          #endif
          #if !ADDITIVE
            rgb *= uLight; // smoke and dust are unlit: dimmer under a dark sky
          #endif
          if (uHdr > 0.5) {
            // approximate inverse of the sRGB curve and the ACES tone curve
            vec3 lin = pow(max(rgb, vec3(0.0)), vec3(2.2));
            rgb = lin * 1.1 / (1.04 - 0.88 * min(lin, vec3(1.0)));
            #if ADDITIVE
              rgb *= 1.6;
            #endif
          }
          gl_FragColor = vec4(rgb, vColor.a * a);
        }`,
    });
    this.points = new THREE.Mesh(g, mat);
    this.points.frustumCulled = false;
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, grow: number, r: number, g: number, b: number, a: number, rise = 0, groundY = y, drift = 0, pale = 0): void {
    if (this.count >= this.most) return;
    const i = this.count++;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.life[i] = 0;
    this.maxLife[i] = life;
    this.size[i] = size;
    this.grow[i] = grow;
    this.base.set([r, g, b, a], i * 4);
    this.rise[i] = rise;
    this.rnd[i] = Math.random();
    this.baseY[i] = groundY;
    this.drift[i] = drift;
    this.pale[i] = pale;
  }

  update(dt: number): void {
    let i = 0;
    while (i < this.count) {
      this.life[i]! += dt;
      if (this.life[i]! >= this.maxLife[i]!) {
        this.move(this.count - 1, i);
        this.count--;
        continue;
      }
      const t = this.life[i]! / this.maxLife[i]!;
      const k = i * 3;
      this.vel[k + 1]! += this.rise[i]! * dt;
      const drag = Math.exp(-1.6 * dt);
      this.vel[k]! *= drag;
      this.vel[k + 1]! *= drag;
      this.vel[k + 2]! *= drag;
      this.pos[k]! += this.vel[k]! * dt;
      this.pos[k + 1]! += this.vel[k + 1]! * dt;
      this.pos[k + 2]! += this.vel[k + 2]! * dt;
      const w = this.drift[i]!;
      if (w > 0) {
        // the wind picks up with height; each puff also wanders a little on its own
        const push = windShare(this.pos[k + 1]! - this.baseY[i]!) * w * dt;
        const ph = this.rnd[i]! * 40 + this.life[i]! * (0.5 + this.rnd[i]! * 0.5);
        this.pos[k]! += (WIND.x + Math.sin(ph) * 1.3) * push;
        this.pos[k + 2]! += (WIND.z + Math.cos(ph * 1.27) * 1.3) * push;
      }
      this.size[i]! += this.grow[i]! * dt;
      const c = i * 4;
      const f = this.pale[i]! * Math.min(1, t * 1.3);
      this.col[c] = this.base[c]! + (0.46 - this.base[c]!) * f;
      this.col[c + 1] = this.base[c + 1]! + (0.45 - this.base[c + 1]!) * f;
      this.col[c + 2] = this.base[c + 2]! + (0.44 - this.base[c + 2]!) * f;
      this.col[c + 3] = this.base[c + 3]! * (1 - t) * Math.min(1, t * 12);
      i++;
    }
    const g = this.points.geometry;
    g.instanceCount = this.count;
    (g.getAttribute('pcenter') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('pcolor') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('psize') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('prand') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('pbasey') as THREE.BufferAttribute).needsUpdate = true;
  }

  private move(from: number, to: number): void {
    if (from === to) return;
    this.pos.copyWithin(to * 3, from * 3, from * 3 + 3);
    this.vel.copyWithin(to * 3, from * 3, from * 3 + 3);
    this.col.copyWithin(to * 4, from * 4, from * 4 + 4);
    this.base.copyWithin(to * 4, from * 4, from * 4 + 4);
    this.life[to] = this.life[from]!;
    this.maxLife[to] = this.maxLife[from]!;
    this.size[to] = this.size[from]!;
    this.grow[to] = this.grow[from]!;
    this.rise[to] = this.rise[from]!;
    this.rnd[to] = this.rnd[from]!;
    this.baseY[to] = this.baseY[from]!;
    this.drift[to] = this.drift[from]!;
    this.pale[to] = this.pale[from]!;
  }
}

/** Wind that carries smoke and dust (m/s at 30 m and above), the way the clouds and trees go. */
export const WIND = { x: 3.2, z: 1.4 } as const;

/** Share of the wind felt `h` metres above the ground: weak at the surface, full from 30 m up. */
export function windShare(h: number): number {
  return Math.max(0.12, Math.min(1, h / 30));
}

interface TracerAnim {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  start: number;
  dur: number;
  side: number;
}

interface Fire {
  x: number;
  y: number;
  z: number;
  until: number;
  big: boolean;
  unitId: number;
  scale?: number;
  /** grey smoke without flames */
  smoulder?: boolean;
}

/** Lingering ground haze left by a heavy impact (howitzer, MLRS, bomb); none for small rounds. */
export function impactCloud(size: number, amount: number): { puffs: number; life: number; radius: number } {
  if (size < 2.5) return { puffs: 0, life: 0, radius: 0 };
  const s = Math.min(size, 8);
  const puffs = Math.round((3 + s * 1.2) * amount);
  return { puffs, life: 18 + Math.min(10, s * 1.5), radius: 5 + s * 2 };
}

/**
 * Vehicle dust by speed (m/s): puffs per track side per burst, start size and growth (m, m/s),
 * life (s), opacity, rise (m/s) and sideways spread (m/s).
 */
export function dustParams(speed: number): { puffs: number; size: number; grow: number; life: number; alpha: number; up: number; spread: number } {
  const k = Math.max(0, Math.min(1, (speed - 3) / 14));
  return {
    puffs: 1,
    size: 2.2 + 2.3 * k,
    grow: 2.4 + 3.6 * k,
    life: 4 + 5 * k,
    alpha: 0.16 + 0.16 * k,
    up: 0.4 + 1.4 * k,
    spread: 0.6 + 1.6 * k,
  };
}

/** Metres of flight between two puffs of a rocket's smoke trail. */
export function trailSpacing(highQuality: boolean): number {
  return highQuality ? 3.5 : 7;
}

export { isRocketRound };

/** Smoke pool fill above which optional lingering puffs are skipped. */
const SOFT_LIMIT = 0.8;

const TRACER_RGB: Record<Side, [number, number, number]> = { 0: [1.0, 0.35, 0.2], 1: [0.45, 1.0, 0.35] };

export class Effects {
  readonly group = new THREE.Group();
  readonly scale = { value: 600 };
  private readonly lines: THREE.LineSegments;
  private readonly linePos = new Float32Array(MAX_LINES * 6);
  private readonly lineCol = new Float32Array(MAX_LINES * 6);
  private tracers: TracerAnim[] = [];
  private fires: Fire[] = [];
  /** spilt fuel on fire, and tanks that go up one after the other */
  private spills: { x: number; y: number; z: number; r: number; born: number; until: number }[] = [];
  private later: { at: number; run: () => void }[] = [];
  private time = 0;
  /** ground scorch marks and track imprints, when the preset has them */
  decals: Decals | null = null;
  /** light on the ground at night */
  pools: LightPools | null = null;
  /** distance flown since the last trail puff, per projectile */
  private readonly trailAcc = new WeakMap<object, number>();

  /** how many puffs, sparks and clods an effect gets, 1 on the high preset */
  private readonly amount: number;
  private readonly smoke: Particles;
  private readonly fire: Particles;

  constructor(private readonly highQuality = true, private readonly ultra = false) {
    this.amount = ultra ? 1.7 : highQuality ? 1 : 0.5;
    this.smoke = new Particles(false, this.scale, ultra ? MAX_PARTICLES_ULTRA : MAX_PARTICLES);
    this.fire = new Particles(true, this.scale, ultra ? MAX_PARTICLES_ULTRA : MAX_PARTICLES);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.linePos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.lineCol, 3).setUsage(THREE.DynamicDrawUsage));
    const lineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    if (isHeatInstalled()) {
      lineMat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <fog_fragment>',
          '#include <fog_fragment>\n  if (tkHeat.x > 0.5) gl_FragColor.rgb = vec3(clamp(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) * 1.2, 0.0, 1.0));',
        );
      };
      lineMat.customProgramCacheKey = () => 'tracer-heat';
    }
    this.lines = new THREE.LineSegments(g, lineMat);
    this.lines.frustumCulled = false;
    // fire and sparks glow through the smoke drawn before them
    this.fire.points.renderOrder = 1;
    this.lines.renderOrder = 1;
    this.group.add(this.smoke.points, this.fire.points, this.lines);
  }

  /** Point-sprite scale: pixels per metre at 1 m distance. */
  setViewport(heightPx: number, fovDeg: number): void {
    this.scale.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  /**
   * Kick up dust behind a moving ground vehicle on open ground or a dirt road: one puff behind each
   * track or wheel row, growing taller and longer-lived with speed, so a column at full speed drags
   * a wide brown cloud behind it.
   */
  dustPuff(x: number, y: number, z: number, vx = 0, vz = 0, speed = 8, width = 3, road = false): void {
    if (!this.highQuality) return;
    if (this.smoke.fill > SOFT_LIMIT) return;
    const d = dustParams(speed);
    // across-track direction from the backwards drift (vx, vz)
    const len = Math.hypot(vx, vz) || 1;
    const sx = -vz / len, sz = vx / len;
    const half = width * 0.42;
    const [r, g, b] = road ? [0.72, 0.64, 0.5] : [0.66, 0.58, 0.45];
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < d.puffs * (this.ultra ? 2 : 1); i++) {
        this.smoke.spawn(
          x + sx * half * side + rnd(0.8), y + 0.4, z + sz * half * side + rnd(0.8),
          vx * 0.8 + sx * side * d.spread + rnd(1.2), d.up * (0.6 + Math.random() * 0.8), vz * 0.8 + sz * side * d.spread + rnd(1.2),
          d.life * (0.8 + Math.random() * 0.4), d.size * (0.8 + Math.random() * 0.4), d.grow,
          r, g, b, d.alpha * (this.ultra ? 0.66 : 1), 0.08, y, 0.7,
        );
      }
    }
  }

  /**
   * Under a low helicopter a ring of dust, or of spray over water and wet ground, runs outwards.
   * `k`: how hard it blows 0..1 (downwash.ts).
   */
  downwash(map: GameMap, x: number, z: number, k: number, dt: number): void {
    if (this.smoke.fill > SOFT_LIMIT) return;
    const many = dt * k * 34 * Math.max(0.8, this.amount);
    const damp = Math.min(1, weather().wet * 1.3);
    for (let n = Math.floor(many + Math.random()); n > 0; n--) {
      const a = Math.random() * Math.PI * 2;
      const ox = Math.cos(a);
      const oz = Math.sin(a);
      const r = 5 + Math.random() * (6 + 6 * k);
      const px = x + ox * r;
      const pz = z + oz * r;
      const v = (12 + 18 * k) * (0.7 + 0.5 * Math.random());
      const y = map.heightAt(px, pz);
      if (y < WATER_LEVEL_M + 0.2) {
        this.smoke.spawn(px, WATER_LEVEL_M + 0.3, pz, ox * v, 0.5 + 2 * Math.random() * k, oz * v, 1.4 + Math.random() * 1.4, 2.4 + 2 * k, 4, 0.88, 0.92, 0.94, 0.75 * k, -1, WATER_LEVEL_M);
        continue;
      }
      const cover = map.coverAt(px, pz);
      if (cover === COVER.FOREST) continue;
      if (damp > 0.5) this.smoke.spawn(px, y + 0.7, pz, ox * v, 0.3 + 1.7 * Math.random(), oz * v, 1 + Math.random(), 2, 3.4, 0.8, 0.84, 0.87, 0.45 * k * damp, -0.6, y);
      else {
        this.smoke.spawn(px, y + 1 + k, pz, ox * v, (0.8 + 2.8 * Math.random()) * k, oz * v, 2.5 + 2.5 * Math.random(), 3 + 2.6 * k, 3.4 + 2.8 * k,
          0.74, 0.66, 0.52, 0.7 * k * (cover === COVER.ROAD ? 1 : 0.75) * (1 - damp), 0.2, y, 0.5);
      }
    }
  }

  handle(sim: Sim, events: SimEvent[]): void {
    for (const e of events) {
      switch (e.t) {
        case 'shot': this.shot(e.x, e.y, e.z, e.kind); break;
        case 'tracer': this.tracers.push({ ...e, start: this.time + e.delay, dur: Math.hypot(e.tx - e.x, e.ty - e.y, e.tz - e.z) / 850 }); break;
        case 'hit': this.hit(e.x, e.y, e.z, e.pen); break;
        case 'impact': this.impact(e.x, e.y, e.z, e.size, e.water); break;
        case 'bomb': this.bomb(e.x, e.y, e.z); break;
        case 'aps':
          // ASOP intercept: a small bright flash, a puff of dark grey smoke and a few sparks
          this.fire.spawn(e.x, e.y, e.z, 0, 0, 0, 0.15, 3, 6, 1, 0.95, 0.7, 1);
          for (let i = 0; i < 5; i++) this.smoke.spawn(e.x + rnd(1), e.y + rnd(1), e.z + rnd(1), rnd(4), 1 + Math.random() * 2, rnd(4), 1.6, 1.2, 3, 0.2, 0.2, 0.2, 0.55, 0.3);
          for (let i = 0; i < 6; i++) this.fire.spawn(e.x, e.y, e.z, rnd(14), Math.random() * 8, rnd(14), 0.2 + Math.random() * 0.2, 0.5, 0, 1, 0.85, 0.5, 1);
          break;
        case 'smoke':
          // the burst of a grenade salvo or a smoke shell: white phosphorus streamers
          for (let i = 0; i < (e.big ? 26 : 16); i++) this.smoke.spawn(e.x + rnd(3), e.y + 1.5, e.z + rnd(3), rnd(14), 2 + Math.random() * 8, rnd(14), 3 + Math.random() * 2, 6, 6, 0.93, 0.93, 0.9, 0.55, 0.2, e.y);
          if (e.big) this.fire.spawn(e.x, e.y + 1, e.z, 0, 0, 0, 0.25, 8, 10, 1, 0.9, 0.7, 0.8);
          break;
        case 'death': {
          const u = sim.units.get(e.unitId);
          if (u && !u.isInfantry) this.death(u.x, u.y, u.z, e.catastrophic, u.id);
          break;
        }
        case 'depotDestroyed':
          this.depotDestroyed(e.x, e.y, e.z, e.kind);
          break;
        default: break;
      }
    }
  }

  /** Seconds of battle; what `until` of a fire is reckoned by. */
  get clock(): number {
    return this.time;
  }

  update(sim: Sim, dt: number, alpha: number): void {
    this.time += dt;
    for (const l of this.later) if (l.at <= this.time) l.run();
    this.later = this.later.filter((l) => l.at > this.time);
    this.burnSpills(dt);
    // burning wrecks and damaged vehicles
    this.fires = this.fires.filter((f) => f.until > this.time);
    this.lights(sim, dt, alpha);
    for (const f of this.fires) {
      const sc = f.scale ?? 1;
      const fuelColumn = sc > 1.5;
      // the column thins out as the fire dies down
      const left = Math.min(1, (f.until - this.time) / 25);
      if (Math.random() < dt * (f.big ? 7 : 4) * (this.ultra ? 1.7 : 1) * Math.min(2, sc) * (0.35 + 0.65 * left)) {
        const grey = f.smoulder ? 0.34 : fuelColumn ? 0.055 : 0.1 + Math.random() * 0.07;
        this.smoke.spawn(
          f.x + rnd(0.7 * sc), f.y + 2 * Math.min(1.5, sc), f.z + rnd(0.7 * sc),
          rnd(1.2), (4 + Math.random() * 4) * (fuelColumn ? 1.5 : 1), rnd(1.2),
          ((this.highQuality ? 15 : 11) + Math.random() * 7) * (fuelColumn ? 1.4 : 1),
          (2.2 + Math.random() * 1.2) * sc, (f.big ? 1.7 : 1.2) * Math.min(1.5, sc) * (0.7 + Math.random() * 0.6),
          grey, grey * 0.97, grey * 0.93,
          (fuelColumn ? 0.66 : f.smoulder ? 0.3 : 0.5) * (0.75 + Math.random() * 0.4) * (this.ultra ? 0.72 : 1),
          (f.big ? 4.6 : 3.4) * Math.min(1.6, sc) * (0.75 + Math.random() * 0.5), f.y,
          1, fuelColumn ? 0.35 : 0.75,
        );
      }
      if (!f.smoulder && Math.random() < dt * (f.big ? 8 : 3) * Math.min(2, sc) * left) {
        this.fire.spawn(
          f.x + rnd(0.8 * sc), f.y + 1.5, f.z + rnd(0.8 * sc),
          rnd(0.3), 2.5 * Math.min(1.8, sc), rnd(0.3),
          0.55, 1.6 * sc, 0.6 * sc, 1.0, 0.45, 0.12, 0.9,
        );
      }
    }
    for (const u of sim.unitList) {
      if (u.alive && u.burning > 0 && u.onMap && Math.random() < dt * 4) this.smoke.spawn(u.x, u.y + 2.5, u.z, rnd(0.8), 2.5, rnd(0.8), 7, 2.4, 1.5, 0.1, 0.1, 0.1, 0.5, 3, u.y, 0.8, 0.6);
    }
    // shot-down drones fall trailing fire and dark smoke
    for (const d of sim.drones) {
      if (!d.shotDown || d.done) continue;
      const x = d.prevX + (d.x - d.prevX) * alpha;
      const y = d.prevY + (d.y - d.prevY) * alpha;
      const z = d.prevZ + (d.z - d.prevZ) * alpha;
      if (Math.random() < dt * 26) {
        this.fire.spawn(x, y, z, rnd(1.5), rnd(1.5), rnd(1.5), 0.3, 2.2, 1.5, 1.0, 0.5, 0.15, 0.9);
        this.smoke.spawn(x, y, z, rnd(1.2), 1.0, rnd(1.2), 2.4, 2.0, 2.2, 0.2, 0.19, 0.18, 0.55, 0.4, -1e5);
      }
    }
    // smoke screens: keep each cloud filled with slow, dense puffs
    for (const c of sim.smokes) {
      const r = smokeRadius(sim, c);
      if (r < 2) continue;
      const rate = dt * r * 1.6;
      const n = Math.floor(rate) + (Math.random() < rate % 1 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = Math.sqrt(Math.random()) * r * 0.85;
        const shade = 0.82 + Math.random() * 0.1;
        this.smoke.spawn(c.x + Math.cos(a) * d, c.y + 1 + Math.random() * r * 0.6, c.z + Math.sin(a) * d, rnd(0.8), 0.4, rnd(0.8), 7 + Math.random() * 3, r * 0.8, r * 0.08, shade, shade, shade * 0.98, 0.5, 0.05, c.y);
      }
    }
    // rockets and missiles leave a long white trail, one puff per few metres flown
    const spacing = trailSpacing(this.highQuality);
    for (const p of sim.projectiles) {
      if (!isRocketRound(p.round)) continue;
      const dx = p.x - p.px, dy = p.y - p.py, dz = p.z - p.pz;
      const len = Math.hypot(dx, dy, dz);
      let acc = (this.trailAcc.get(p) ?? 0) + len;
      let k = 0;
      while (acc >= spacing && len > 0) {
        acc -= spacing;
        k++;
        const f = Math.min(1, 1 - acc / len);
        const t = (alpha < 1 ? Math.min(f, alpha) : f);
        if (this.smoke.fill < 0.9) this.smoke.spawn(p.px + dx * t, p.py + dy * t, p.pz + dz * t, rnd(0.2), 0.15, rnd(0.2), 6 + Math.random() * 4, 0.9, 1.1, 0.92, 0.92, 0.9, 0.4, 0.02, -1e5);
        if (k > 12) { acc = 0; break; }
      }
      this.trailAcc.set(p, acc);
    }
    this.fire.update(dt);
    this.smoke.update(dt);
    this.updateLines(sim, alpha);
  }

  /** Fires, burning vehicles, rocket motors and flares, for the light they throw on the ground. */
  private lights(sim: Sim, dt: number, alpha: number): void {
    for (const f of sim.flares) {
      const k = flareGlow(sim.time - f.born);
      const y = flareHeight(sim, f);
      this.fire.spawn(f.x, y, f.z, 0, 0, 0, 0.09, 7 * k + 1, 0, 1, 0.97, 0.85, 1, 0, -1e5);
      this.fire.spawn(f.x, y, f.z, 0, 0, 0, 0.09, 26 * k + 1, 0, 1, 0.9, 0.7, 0.35, 0, -1e5);
      if (Math.random() < dt * 5) this.smoke.spawn(f.x, y + 2, f.z, rnd(0.4), 0.6, rnd(0.4), 7, 1.6, 1.1, 0.9, 0.9, 0.88, 0.35, 0.05, -1e5, 0.8);
    }
    const p = this.pools;
    if (!p) return;
    p.begin(dt);
    for (const f of this.fires) {
      const sc = f.scale ?? 1;
      const left = Math.min(1, (f.until - this.time) / 25);
      p.fire(f.x, f.y + 3 * sc, f.z, (f.smoulder ? 16 : f.big ? 46 : 32) * Math.min(1.8, sc), (f.smoulder ? 1.2 : f.big ? 7 : 5) * (0.3 + 0.7 * left), f.x + f.z);
    }
    for (const u of sim.unitList) if (u.alive && u.burning > 0 && u.onMap) p.fire(u.x, u.y + 3.5, u.z, 26, 3.5, u.id);
    for (const r of sim.projectiles) {
      if (isRocketRound(r.round)) p.add(r.px + (r.x - r.px) * alpha, r.py + (r.y - r.py) * alpha, r.pz + (r.z - r.pz) * alpha, 26, 3.4, 2.4, 1.3, 1 / 64);
    }
    p.commit(sim);
  }

  private updateLines(sim: Sim, alpha: number): void {
    let n = 0;
    const push = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, g: number, b: number, fade: number) => {
      if (n >= MAX_LINES) return;
      this.linePos.set([ax, ay, az, bx, by, bz], n * 6);
      this.lineCol.set([r * fade * 0.1, g * fade * 0.1, b * fade * 0.1, r * fade, g * fade, b * fade], n * 6);
      n++;
    };
    for (const p of sim.projectiles) {
      const x = p.px + (p.x - p.px) * alpha;
      const y = p.py + (p.y - p.py) * alpha;
      const z = p.pz + (p.z - p.pz) * alpha;
      const sp = Math.hypot(p.vx, p.vy, p.vz);
      const tail = Math.min(45, sp * 0.03);
      const [r, g, b] = p.round.tracer;
      push(x - (p.vx / sp) * tail, y - (p.vy / sp) * tail, z - (p.vz / sp) * tail, x, y, z, r * 1.6, g * 1.6, b * 1.6, 1);
    }
    this.tracers = this.tracers.filter((t) => this.time < t.start + t.dur);
    for (const t of this.tracers) {
      if (this.time < t.start) continue;
      const k = (this.time - t.start) / t.dur;
      const k0 = Math.max(0, k - 0.12);
      const [r, g, b] = TRACER_RGB[(t.side === 1 ? 1 : 0) as Side];
      push(t.x + (t.tx - t.x) * k0, t.y + (t.ty - t.y) * k0, t.z + (t.tz - t.z) * k0, t.x + (t.tx - t.x) * k, t.y + (t.ty - t.y) * k, t.z + (t.tz - t.z) * k, r * 1.5, g * 1.5, b * 1.5, 1);
    }
    const g = this.lines.geometry;
    g.setDrawRange(0, n * 2);
    (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  private shot(x: number, y: number, z: number, kind: string): void {
    if (kind === 'smallarms') {
      this.fire.spawn(x, y, z, 0, 0, 0, 0.08, 1.2, 0, 1, 0.7, 0.3, 0.8);
      return;
    }
    if (kind === 'mortar') {
      this.pools?.flash(x, y + 3, z, 40, 5, 0.12);
      this.fire.spawn(x, y + 1, z, 0, 0, 0, 0.1, 4, 10, 1, 0.75, 0.4, 1);
      for (let i = 0; i < 6; i++) this.smoke.spawn(x + rnd(1), y + 2, z + rnd(1), rnd(2), 4 + Math.random() * 4, rnd(2), 2.5, 3, 3, 0.7, 0.68, 0.64, 0.4, 0.2);
      return;
    }
    if (kind === 'howitzer') {
      this.pools?.flash(x, y + 5, z, 95, 9, 0.22);
      this.fire.spawn(x, y + 1.5, z, 0, 0, 0, 0.16, 11, 22, 1.0, 0.72, 0.35, 1);
      for (let i = 0; i < 10; i++) this.smoke.spawn(x + rnd(1.5), y + 2, z + rnd(1.5), rnd(6), 3 + Math.random() * 4, rnd(6), 3.5, 5, 4, 0.65, 0.63, 0.58, 0.45, 0.3);
      for (let i = 0; i < 8; i++) this.smoke.spawn(x + rnd(4), y - 0.5, z + rnd(4), rnd(10), 1, rnd(10), 2.5, 4, 5, 0.55, 0.5, 0.4, 0.35);
      return;
    }
    if (kind === 'mlrs') {
      this.pools?.flash(x, y + 6, z, 95, 9, 0.4);
      this.fire.spawn(x, y + 2, z, 0, 0, 0, 0.22, 14, 26, 1.0, 0.78, 0.35, 1);
      for (let i = 0; i < 6; i++) this.fire.spawn(x + rnd(0.4), y + 2.5 + i * 2.5, z + rnd(0.4), rnd(2), 18 + i * 5, rnd(2), 0.4, 4.5, 3, 1.0, 0.65, 0.25, 0.95);
      for (let i = 0; i < 16; i++) this.smoke.spawn(x + rnd(1), y + 2 + i * 2.2, z + rnd(1), rnd(2.5), 10 + i * 1.8, rnd(2.5), 4.5 + Math.random() * 1.5, 4, 5, 0.78, 0.76, 0.72, 0.55, 0.4);
      for (let i = 0; i < 8; i++) this.smoke.spawn(x + rnd(4), y - 0.5, z + rnd(4), rnd(10), 1.5, rnd(10), 3, 4.5, 5, 0.55, 0.5, 0.42, 0.4);
      return;
    }
    const big = kind === 'gun';
    const missile = kind === 'atgm' || kind === 'rocket' || kind === 'sam';
    this.pools?.flash(x, y + 1.5, z, big ? 80 : missile ? 34 : 16, big ? 9 : missile ? 5 : 2.4, big ? 0.2 : 0.12);
    this.fire.spawn(x, y, z, 0, 0, 0, big ? 0.14 : 0.08, big ? 9 : missile ? 4 : 3, 20, 1.0, 0.7, 0.35, 1);
    const puffs = big ? 10 : missile ? 6 : 2;
    for (let i = 0; i < puffs; i++) {
      this.smoke.spawn(x + rnd(1), y + rnd(0.5), z + rnd(1), rnd(big ? 8 : 3), Math.random() * 2, rnd(big ? 8 : 3), big ? 3.5 : 2, big ? 5 : 3, big ? 4 : 2, 0.62, 0.6, 0.55, big ? 0.45 : 0.3, 0.3);
    }
    if (big) {
      // blast dust kicked up around the tank
      for (let i = 0; i < 8; i++) this.smoke.spawn(x + rnd(4), y - 1.8, z + rnd(4), rnd(10), 1, rnd(10), 2.5, 4, 5, 0.55, 0.5, 0.4, 0.35);
    }
  }

  /**
   * Fireball, sparks and a dark smoke core (recipe from the Tanks project): fire puffs thrown out in
   * a dome, sparks that arc down under gravity, and a sooty core that rises and spreads.
   */
  private explosionCore(x: number, y: number, z: number, scale: number): void {
    const q = this.amount;
    const nFire = Math.round((16 * scale + 6) * q);
    for (let i = 0; i < nFire; i++) {
      const a = Math.random() * Math.PI * 2;
      const e = Math.random() * 1.2;
      const sp = 3 + Math.random() * 10 * scale;
      const size = (2.5 * scale + 1) * (0.7 + Math.random() * 0.5);
      // start half a puff above the ground so the ball is not sliced by the terrain
      this.fire.spawn(x, y + size * 0.45, z, Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + 2, Math.sin(a) * Math.cos(e) * sp, 0.25 + Math.random() * 0.35, size, size * 1.6, 1, 0.5 + Math.random() * 0.14, 0.16, 0.8);
    }
    const nSpark = Math.round(12 * scale * q);
    for (let i = 0; i < nSpark; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 14 + Math.random() * 36;
      this.fire.spawn(x, y, z, Math.cos(a) * sp, 6 + Math.random() * 20, Math.sin(a) * sp, 0.5 + Math.random() * 0.7, 0.35, 0, 1, 0.8, 0.45, 1, -14);
    }
    if (this.smoke.fill > SOFT_LIMIT) return;
    const nSmoke = Math.round(10 * scale * q);
    for (let i = 0; i < nSmoke; i++) {
      const shade = 0.16 + Math.random() * 0.1;
      const size = (2.2 * scale + 1) * (0.6 + Math.random() * 0.7);
      this.smoke.spawn(x + rnd(1.5 * scale), y + size * 0.4 + Math.random() * 2 * scale, z + rnd(1.5 * scale), rnd(2.5 * scale), 2 + Math.random() * 4, rnd(2.5 * scale), 4 + Math.random() * 5, size, 1.4 * scale, shade, shade * 0.95, shade * 0.9, 0.42, 1.1, y, 0.8, 0.6);
    }
  }

  /** Clods of earth or wreck fragments thrown up in arcs that fall back under gravity. */
  private debris(x: number, y: number, z: number, n: number, up: number, out: number, dark: boolean): void {
    if (this.smoke.fill > SOFT_LIMIT) return;
    const count = Math.round(n * this.amount);
    const [r, g, b] = dark ? [0.08, 0.08, 0.08] : [0.24, 0.19, 0.14];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const o = out * (0.3 + Math.random() * 0.7);
      this.smoke.spawn(x, y + 0.3, z, Math.cos(a) * o, up * (0.5 + Math.random() * 0.7), Math.sin(a) * o, 1.2 + Math.random() * 1.2, 0.35 + Math.random() * 0.45, 0, r, g, b, 1, -16, -1e5);
    }
  }

  private hit(x: number, y: number, z: number, pen: boolean): void {
    for (let i = 0; i < (pen ? 18 : 10); i++) this.fire.spawn(x, y, z, rnd(18), Math.random() * 12, rnd(18), 0.25 + Math.random() * 0.3, 0.7, 0, 1, 0.75, 0.4, 1);
    if (pen) {
      this.pools?.flash(x, y + 2, z, 40, 6, 0.35);
      this.fire.spawn(x, y, z, 0, 0, 0, 0.3, 6, 10, 1, 0.55, 0.2, 1);
      this.explosionCore(x, y, z, 0.4);
      for (let i = 0; i < 4; i++) this.smoke.spawn(x, y, z, rnd(2), 2, rnd(2), 3, 3, 3, 0.15, 0.14, 0.13, 0.6, 0.5);
    }
  }

  private impact(x: number, y: number, z: number, size: number, water: boolean): void {
    const n = Math.round(6 + size * 10);
    for (let i = 0; i < n; i++) {
      const up = 6 + Math.random() * 14 * size;
      if (water) this.smoke.spawn(x + rnd(1), y, z + rnd(1), rnd(3), up, rnd(3), 1.4, 2 * size + 1, 3, 0.85, 0.9, 0.92, 0.7);
      else this.smoke.spawn(x + rnd(1), y, z + rnd(1), rnd(4) * size, up, rnd(4) * size, 2.2, 2.5 * size + 1, 3 * size, 0.33, 0.27, 0.2, 0.75, -2);
    }
    if (size > 0.5 && !water) {
      this.pools?.flash(x, y + 3, z, 28 + 32 * size, 5 + 2 * size, 0.35 + 0.12 * size);
      this.fire.spawn(x, y + 1, z, 0, 0, 0, 0.18, 5 * size, 15, 1, 0.6, 0.25, 1);
      this.explosionCore(x, y + 0.6, z, Math.min(2.5, size * 0.7));
      this.debris(x, y, z, 10 + size * 12, 14 + size * 6, 4 + size * 3, false);
      this.decals?.addCrater(x, y, z, craterWidth(size));
    }
    if (!water) this.lingeringCloud(x, y, z, size);
  }

  /** Wide, low, slow dust haze that hangs over the impact area for 20 to 30 s. */
  private lingeringCloud(x: number, y: number, z: number, size: number): void {
    const c = impactCloud(size, this.amount);
    if (c.puffs === 0 || this.smoke.fill > SOFT_LIMIT) return;
    const puffSize = c.radius * 0.6;
    for (let i = 0; i < c.puffs; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * c.radius * 0.5;
      this.smoke.spawn(
        x + Math.cos(a) * d, y + puffSize * 0.4 + Math.random() * 3, z + Math.sin(a) * d,
        0.5 + rnd(0.4), 0.15 + Math.random() * 0.3, 0.3 + rnd(0.4),
        c.life * (0.75 + Math.random() * 0.25), puffSize, c.radius * 0.05,
        0.66, 0.61, 0.52, 0.075, 0.01, y, 0.6,
      );
    }
  }

  private bomb(x: number, y: number, z: number): void {
    this.pools?.flash(x, y + 10, z, 190, 14, 0.9);
    this.fire.spawn(x, y + 4, z, 0, 0, 0, 0.5, 30, 40, 1, 0.55, 0.2, 1);
    this.explosionCore(x, y + 2, z, 3);
    this.debris(x, y, z, 60, 30, 16, false);
    this.decals?.addCrater(x, y, z, craterWidth(8));
    for (let i = 0; i < 16; i++) this.fire.spawn(x + rnd(5), y + 3, z + rnd(5), rnd(14), Math.random() * 18, rnd(14), 0.7, 7, 6, 1, 0.45, 0.12, 0.9);
    for (let i = 0; i < 30; i++) this.smoke.spawn(x + rnd(6), y + 2, z + rnd(6), rnd(12), 6 + Math.random() * 20, rnd(12), 4 + Math.random() * 3, 10, 8, 0.35, 0.31, 0.27, 0.65, -1, y);
    this.lingeringCloud(x, y, z, 8);
  }

  // ------------------------------------------------------------- houses under fire (HouseFx)
  /** Plaster and dust out of a wall that was struck. */
  houseStruck(x: number, y: number, z: number, ox: number, oz: number, size: number): void {
    if (this.smoke.fill > SOFT_LIMIT) return;
    const k = Math.max(0.3, Math.min(3, size));
    for (let i = 0; i < Math.round((3 + 4 * k) * this.amount); i++) {
      const v = (2 + Math.random() * 5) * k;
      const c = 0.46 + Math.random() * 0.14;
      this.smoke.spawn(x + ox * 0.4, y, z + oz * 0.4, ox * v + rnd(1.5 * k), rnd(1.5), oz * v + rnd(1.5 * k), 2 + Math.random() * 2.5, 1 + k, 1.6 + k * 0.5, c, c * 0.93, c * 0.84, 0.5, 0.1, -1e5, 0.5, 0.3);
    }
  }

  /** A struck house that smokes, or burns when little is left of it. */
  houseSmoke(x: number, y: number, z: number, flames: boolean): { until: number } {
    const f: Fire = { x, y, z, until: this.time + 60 + Math.random() * 50, big: false, unitId: -1, scale: flames ? 0.65 : 0.75, smoulder: !flames };
    this.fires.push(f);
    return f;
  }

  /** Flames in a hole of a wooden house, or in what is left of it. */
  houseFire(x: number, y: number, z: number, scale: number, seconds: number): { until: number } {
    const f: Fire = { x, y, z, until: this.time + seconds, big: scale > 0.7, unitId: -1, scale };
    this.fires.push(f);
    return f;
  }

  /** A flame that comes through its roof. */
  roofFlame(x: number, y: number, z: number): void {
    this.fire.spawn(x, y, z, rnd(0.4), 1.8 + Math.random() * 1.6, rnd(0.4), 0.5 + Math.random() * 0.4, 1 + Math.random() * 0.9, 0.8, 1, 0.46, 0.12, 0.85);
  }

  /** The tank of a filling station: a ball of fire that rolls up into black smoke. */
  private tank(x: number, y: number, z: number, k: number): void {
    this.pools?.flash(x, y + 6, z, 170 * k, 14 * k, 1.3);
    this.fire.spawn(x, y + 3, z, 0, 0, 0, 0.4, 16 * k, 26, 1, 0.6, 0.25, 1);
    this.explosionCore(x, y + 1.5, z, 2.4 * k);
    for (let i = 0; i < Math.round(24 * k * this.amount); i++) {
      this.fire.spawn(x + rnd(4 * k), y + (1 + Math.random() * 3) * k, z + rnd(4 * k), rnd(8 * k), 5 + Math.random() * 13 * k, rnd(8 * k), 0.7 + Math.random(), (4 + Math.random() * 3) * k, 5, 1, 0.4 + Math.random() * 0.15, 0.12, 0.9);
    }
    // the smoke comes out of the fire as it goes dark
    this.later.push({ at: this.time + 0.45, run: () => {
      for (let i = 0; i < Math.round(18 * k * this.amount); i++) {
        const c = 0.04 + Math.random() * 0.04;
        this.smoke.spawn(x + rnd(4 * k), y + (6 + Math.random() * 6) * k, z + rnd(4 * k), rnd(5 * k), 6 + Math.random() * 10 * k, rnd(5 * k), 8 + Math.random() * 7, 6 * k, 4.5, c, c * 0.95, c * 0.9, 0.7, 2.5, -1e5, 0.8, 0.35);
      }
    } });
  }

  /** A filling station blows up: the pumps, the tanks one after the other, and burning fuel all over the yard. */
  private stationBlown(x: number, y: number, z: number, r: number): void {
    const a = Math.random() * Math.PI * 2;
    const [ox, oz] = [Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55];
    this.tank(x, y, z, 1);
    this.debris(x, y + 1, z, 40, 24, 15, true);
    this.decals?.addScorch(x, z, 24);
    this.later.push(
      { at: this.time + 0.45, run: () => this.tank(x + ox, y, z + oz, 0.7) },
      { at: this.time + 1, run: () => this.tank(x - ox, y, z - oz, 0.85) },
      { at: this.time + 2.1, run: () => this.tank(x + ox * 0.4, y, z + oz * 0.4, 0.6) },
    );
    this.spills.push({ x, y, z, r: Math.max(8, Math.min(13, r * 0.95)), born: this.time, until: this.time + 70 + Math.random() * 25 });
    for (const [k, s, scale] of [[0, 280, 2.2], [1, 200, 1.7], [-1, 150, 1.3]] as const) this.fires.push({ x: x + ox * k, y, z: z + oz * k, until: this.time + s, big: true, unitId: -1, scale });
  }

  private burnSpills(dt: number): void {
    if (this.spills.length === 0 || dt <= 0) return;
    this.spills = this.spills.filter((s) => s.until > this.time);
    for (const s of this.spills) {
      // it spreads fast and burns out from the rim
      const r = s.r * Math.min(1, 0.35 + (this.time - s.born) / 3) * Math.max(0.25, Math.min(1, (s.until - this.time) / 40));
      if (Math.random() < dt * 1.4) this.pools?.flash(s.x + rnd(3), s.y + 4, s.z + rnd(3), 42, 2.6, 0.9);
      let n = dt * 45 * (r / 10) * this.amount;
      for (n += Math.random(); n >= 1; n--) {
        const a = Math.random() * Math.PI * 2;
        const o = Math.sqrt(Math.random()) * r;
        const [x, z] = [s.x + Math.cos(a) * o, s.z + Math.sin(a) * o];
        this.fire.spawn(x, s.y + 0.5, z, rnd(0.4), 1.6 + Math.random() * 2, rnd(0.4), 0.5 + Math.random() * 0.45, 1.5 + Math.random() * 1.3, 0.7, 1, 0.42 + Math.random() * 0.14, 0.13, 0.85, 1.6);
        if (Math.random() < 0.08) this.smoke.spawn(x, s.y + 3, z, rnd(0.8), 3 + Math.random() * 3, rnd(0.8), 7 + Math.random() * 5, 2.6, 1.8, 0.07, 0.07, 0.066, 0.5, 3, -1e5, 1, 0.4);
      }
    }
  }

  /** The last blow: a flash inside, fire and dust out of the windows, most of it on the side that was struck. */
  houseBlown(x: number, y: number, z: number, w: number, d: number, h: number, ox: number, oz: number, stuff: HouseStuff = 'brick'): void {
    if (stuff === 'fuel') {
      this.stationBlown(x, y, z, Math.max(w, d) / 2);
      return;
    }
    this.pools?.flash(x + ox * w * 0.4, y + h * 0.5, z + oz * d * 0.4, 30 + h * 2, 8, 0.5);
    this.explosionCore(x + ox * w * 0.35, y + h * 0.4, z + oz * d * 0.35, Math.min(2, 0.6 + h * 0.06));
    for (let i = 0; i < Math.round((10 + h) * this.amount); i++) {
      const a = Math.random() * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const at = y + (0.2 + Math.random() * 0.6) * h;
      const v = (3 + Math.random() * 6) * (1 + Math.max(0, c * ox + s * oz));
      this.fire.spawn(x + c * w * 0.5, at, z + s * d * 0.5, c * v, Math.random() * 3, s * v, 0.22 + Math.random() * 0.3, 1.2 + Math.random() * 1.2, 3.5, 1, 0.52, 0.16, 0.85);
      const g = 0.44 + Math.random() * 0.12;
      this.smoke.spawn(x + c * w * 0.5, at, z + s * d * 0.5, c * v * 1.2, rnd(1.5), s * v * 1.2, 3 + Math.random() * 3, 1.8, 3, g, g * 0.94, g * 0.85, 0.5, -0.2, -1e5, 0.7, 0.3);
    }
  }

  /** Dust from a piece of a house on its way down. */
  houseTrail(x: number, y: number, z: number, size: number, stuff: HouseStuff = 'brick'): void {
    if (this.smoke.fill > SOFT_LIMIT) return;
    if (stuff !== 'brick') {
      // burning on the way down
      this.fire.spawn(x, y, z, rnd(1), 1.5, rnd(1), 0.4 + Math.random() * 0.4, 0.8 + size * 0.5, 0.8, 1, 0.46, 0.13, 0.85, 1);
      this.smoke.spawn(x, y, z, rnd(1), 0.5, rnd(1), 2.5 + Math.random() * 2, 0.6 + size * 0.6, 2, 0.13, 0.12, 0.11, 0.5, 0.6, -1e5, 0.6, 0.3);
      return;
    }
    const c = 0.46 + Math.random() * 0.14;
    this.smoke.spawn(x, y, z, rnd(1), 0, rnd(1), 2.5 + Math.random() * 2, 0.8 + size * 0.8, 2.4, c, c * 0.94, c * 0.86, 0.5, -0.1, -1e5, 0.5, 0.3);
  }

  /** Its mass comes down: dust billows up and rolls out over the ground, then the ruin smoulders for a while. */
  collapse(x: number, y: number, z: number, w: number, d: number, h: number, stuff: HouseStuff = 'brick'): void {
    if (stuff === 'fuel') return; // all fire, see stationBlown
    const q = this.amount * (stuff === 'wood' ? 0.6 : 1);
    const r = Math.max(w, d) / 2;
    const n = Math.round(Math.min(34, 12 + r * 1.4) * q);
    for (let i = 0; i < n; i++) {
      const a = ((i + Math.random()) / n) * Math.PI * 2;
      const shade = 0.5 + Math.random() * 0.14;
      const size = 4 + Math.random() * 4 + r * 0.2;
      // two of three roll away along the ground, the rest stands over the ruin
      const rolls = i % 3 > 0;
      const o = rolls ? 0.8 + Math.random() * 0.2 : Math.sqrt(Math.random()) * 0.8;
      const v = rolls ? 8 + Math.random() * 9 + h * 0.3 : 1 + Math.random() * 3;
      this.smoke.spawn(
        x + Math.cos(a) * o * w * 0.5, y + (rolls ? 0.8 : 1 + Math.random() * h * 0.5), z + Math.sin(a) * o * d * 0.5,
        Math.cos(a) * v, rolls ? Math.random() * 0.6 : 2 + Math.random() * 3, Math.sin(a) * v,
        7 + Math.random() * 9, rolls ? size * 0.75 : size, 1.1 + Math.random() * (rolls ? 1.6 : 1),
        shade, shade * 0.95, shade * 0.86, 0.5, rolls ? 0.15 : 0.35, y, 0.8, 0.3,
      );
    }
    this.debris(x, y + h * 0.4, z, 26, 9, 10, false);
    if (stuff === 'wood') {
      // the timber goes on burning where it fell
      for (let i = 0; i < (this.highQuality ? 4 : 2); i++) this.houseFire(x + rnd(Math.min(w, d) * 0.32), y + 0.4, z + rnd(Math.min(w, d) * 0.32), i < 2 ? 1.2 : 0.8, 120 + Math.random() * 110);
      return;
    }
    this.fires.push({ x: x + rnd(w * 0.25), y, z: z + rnd(d * 0.25), until: this.time + 90 + Math.random() * 60, big: true, unitId: -1, smoulder: true });
    if (Math.random() < 0.5) this.fires.push({ x: x + rnd(w * 0.3), y, z: z + rnd(d * 0.3), until: this.time + 40 + Math.random() * 30, big: false, unitId: -1 });
  }

  private death(x: number, y: number, z: number, catastrophic: boolean, unitId: number): void {
    this.pools?.flash(x, y + 5, z, catastrophic ? 130 : 70, catastrophic ? 12 : 8, catastrophic ? 0.9 : 0.6);
    this.fire.spawn(x, y + 2, z, 0, 0, 0, 0.45, catastrophic ? 22 : 10, 20, 1, 0.55, 0.2, 1);
    this.explosionCore(x, y + 1.5, z, catastrophic ? 2.5 : 1);
    this.debris(x, y + 1, z, catastrophic ? 60 : 16, catastrophic ? 22 : 12, catastrophic ? 16 : 7, true);
    this.decals?.addScorch(x, z, catastrophic ? 11 : 7);
    for (let i = 0; i < (catastrophic ? 26 : 10); i++) this.fire.spawn(x + rnd(2), y + 2, z + rnd(2), rnd(10), 5 + Math.random() * 14, rnd(10), 0.8, 4, 3, 1, 0.5, 0.15, 0.9);
    for (let i = 0; i < 12; i++) this.smoke.spawn(x + rnd(3), y + 2, z + rnd(3), rnd(5), 4 + Math.random() * 6, rnd(5), 5, 8, 5, 0.18, 0.17, 0.16, 0.6, 0.5, y);
    this.fires.push({ x, y, z, until: this.time + (catastrophic ? 150 : 70), big: catastrophic, unitId });
  }

  private depotDestroyed(x: number, y: number, z: number, kind: DepotKind | BaseKind): void {
    if (isBaseKind(kind)) {
      this.death(x, y, z, kind === 'hq' || kind === 'supply', -1);
      return;
    }
    this.pools?.flash(x, y + 10, z, 220, 15, 1.4);
    this.fire.spawn(x, y + 4, z, 0, 0, 0, 0.55, 32, 42, 1, 0.58, 0.22, 1);
    this.explosionCore(x, y + 2, z, 3);
    this.debris(x, y + 1, z, 60, 26, 18, true);
    this.decals?.addScorch(x, z, 20);
    for (let i = 0; i < 20; i++) {
      this.fire.spawn(x + rnd(5), y + 3, z + rnd(5), rnd(14), Math.random() * 18, rnd(14), 0.8, 6, 5, 1, 0.45, 0.12, 0.9);
    }
    for (let i = 0; i < 28; i++) {
      this.smoke.spawn(x + rnd(6), y + 2, z + rnd(6), rnd(10), 6 + Math.random() * 18, rnd(10), 5 + Math.random() * 3, 10, 8, 0.2, 0.18, 0.17, 0.68, -0.5, y);
    }
    this.lingeringCloud(x, y, z, 8);
    if (kind === 'fuel') {
      // Large lasting fire and tall black smoke column over the ruptured fuel tanks
      this.fires.push({ x: x - 2.5, y, z, until: this.time + 300, big: true, unitId: -1, scale: 2.2 });
      this.fires.push({ x: x + 2.5, y, z, until: this.time + 300, big: true, unitId: -1, scale: 2.0 });
    } else {
      this.fires.push({ x, y, z, until: this.time + 45, big: true, unitId: -1, scale: 1.3 });
    }
  }
}

function rnd(s: number): number {
  return (Math.random() - 0.5) * 2 * s;
}
