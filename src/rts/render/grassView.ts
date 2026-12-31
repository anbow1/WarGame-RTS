// Grass blades around the camera focus. Blades are instanced in fixed 8 m tiles laid out on a
// grid that follows the focus in whole tiles (so nothing swims); each tile repeats the same
// low-discrepancy pattern with a per-tile shift. Everything about a blade is worked out in the
// vertex shader: its height comes from a height texture, whether it exists from the splat map
// (grass full, dry crops sparse and tall, forest floor very sparse, rock / mud / roads / water /
// buildings none), its colour from the terrain colour map under it. Blades shrink to nothing
// towards the outer radius and when the camera is high. Three rings keep the vertex count down:
// near blades are thin and dense, far rings hold fewer, wider blades.

import * as THREE from 'three';
import { G } from '../../render/shaderPatch';
import { CELL_M, GRID_N, MAP_HALF_M, MAP_SIZE_M } from '../config';
import { COVER, type GameMap } from '../map/gameMap';
import { poolGlsl, atmosphereUniforms, cloudGlsl } from './atmosphere';
import { isHeatInstalled } from './heat';
import { WASH, WASH_GLSL } from './downwash';
import { ROAD_MAX_D } from './groundRoads';
import { SUN_DIR } from './scene';
import { weather } from './weather';

export interface GrassQuality {
  /** outer radius of the grass around the focus (m) */
  radius: number;
  /** blades per m2 in the nearest ring */
  density: number;
}

export const GRASS_TILE_M = 8;
/** camera height above the ground: full below the first, gone above the second (m) */
export const GRASS_FADE_LOW_M = 60;
export const GRASS_FADE_HIGH_M = 140;

/** Share of full density by splat weights [grass, dry, forest floor, rock]; mirrors the shader. */
export function grassDensity(w: readonly [number, number, number, number], mask = 1): { density: number; dry: number } {
  const g = Math.max(0, w[0]);
  const d = Math.max(0, w[1]);
  const f = Math.max(0, w[2]);
  const density = Math.min(1, g + 0.6 * d + 0.22 * f) * mask;
  const total = g + d + f;
  return { density, dry: total > 1e-4 ? d / total : 0 };
}

/** 0..1 by camera height above the ground: how much of the grass is shown. */
export function grassFade(heightAboveGround: number): number {
  const t = Math.min(1, Math.max(0, (heightAboveGround - GRASS_FADE_LOW_M) / (GRASS_FADE_HIGH_M - GRASS_FADE_LOW_M)));
  return 1 - t * t * (3 - 2 * t);
}

/** One ring of tiles: blades per tile, blade width factor, and where the ring starts and ends (share of the radius). */
const RINGS = [
  { from: 0, to: 0.3, density: 1, width: 1 },
  { from: 0.3, to: 0.6, density: 1 / 3, width: 1.7 },
  { from: 0.6, to: 1, density: 1 / 9, width: 2.8 },
];
/** the fade between rings, as a share of the radius */
const BAND = 0.07;

const VERT = /* glsl */ `
precision highp sampler2D;
uniform sampler2D uHeight;
uniform sampler2D uSplat;
uniform sampler2D uColour;
uniform sampler2D uMask;
uniform sampler2D uBare; // craters and burnt ground near the focus: no grass
uniform vec3 uBareO; // its corner (xz) and 1 / size
uniform sampler2D uRoads; // R road distance, G kind (see groundRoads.ts)
uniform vec2 uFocus;
uniform float uTime;
uniform vec2 uWind;
uniform float uTile;
uniform int uBpt;
uniform float uWidth;
uniform float uFade;
uniform vec4 uWin; // inner fade (from, to), outer fade (from, to) in metres from the focus
attribute vec2 aTile;
varying vec3 vN;
varying vec3 vCol;
varying float vT;
varying vec3 vWorld;
varying float vCloud;
${cloudGlsl(2)}
${WASH_GLSL}
const float HALF = ${MAP_HALF_M.toFixed(1)};
const float SIZE = ${MAP_SIZE_M.toFixed(1)};
const float CELL = ${CELL_M.toFixed(1)};
const float ROAD_MAX = ${ROAD_MAX_D.toFixed(1)};
const int GRID = ${GRID_N};

float hash11(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float groundY(vec2 p) {
  vec2 g = clamp((p + HALF) / CELL, 0.0, float(GRID) - 1.001);
  ivec2 i = ivec2(floor(g));
  vec2 f = g - vec2(i);
  float a = texelFetch(uHeight, i, 0).r;
  float b = texelFetch(uHeight, i + ivec2(1, 0), 0).r;
  float c = texelFetch(uHeight, i + ivec2(0, 1), 0).r;
  float d = texelFetch(uHeight, i + ivec2(1, 1), 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  int k = gl_InstanceID % uBpt;
  float tileH = fract(sin(dot(aTile, vec2(12.9898, 78.233))) * 43758.5453);
  float tileH2 = fract(tileH * 91.7 + 0.37);
  float fk = float(k + 1);
  // low-discrepancy (R2) offsets, shifted per tile so repeats do not line up
  vec2 off = fract(vec2(0.5) + fk * vec2(0.7548776662, 0.5698402909) + vec2(tileH, tileH2));
  vec2 xz = aTile + off * uTile;
  float sd = fk * 0.137 + tileH * 53.1;
  float r0 = hash11(sd);
  float r1 = hash11(sd + 7.7);
  float r2 = hash11(sd + 13.1);
  float r3 = hash11(sd + 19.3);
  float r4 = hash11(sd + 23.9);

  vec2 uv = (xz + HALF) / SIZE;
  vec4 sp = textureLod(uSplat, uv, 0.0);
  vec2 masks = textureLod(uMask, uv, 0.0).rg;
  float mask = masks.r;
  vec4 rd = textureLod(uRoads, uv, 0.0);
  // the drawn edge of the road: half the carriageway, plus the pavement along a street
  float edge = mix(2.6, 5.2, rd.g);
  float offRoad = smoothstep(edge - 0.1, edge + 0.7, rd.r * ROAD_MAX) * (1.0 - textureLod(uBare, (xz - uBareO.xy) * uBareO.z, 0.0).r);
  mask *= offRoad;
  float tot = sp.r + sp.g + sp.b;
  float dens = min(1.0, sp.r + 0.6 * sp.g + 0.22 * sp.b) * mask;
  float dry = sp.g / max(tot, 1e-4);
  // a strip nobody mows along the country roads: tall, thick, half of it dry
  float road = rd.r * ROAD_MAX;
  float verge = smoothstep(3.6, 5.2, road) * (1.0 - smoothstep(7.6, 10.0, road)) * (1.0 - smoothstep(0.3, 0.7, sp.b / max(tot, 1e-4))) * step(rd.g, 0.5);
  dens = max(dens, 0.9 * verge * masks.g * offRoad);
  float weed = verge * smoothstep(0.25, 0.6, hash11(dot(floor(xz / 2.3), vec2(1.7, 9.1))) * 0.5 + hash11(dot(floor(xz / 0.9), vec2(3.1, 5.3))) * 0.5);

  float d = distance(xz, uFocus);
  float scale = smoothstep(uWin.x, uWin.y, d) * (1.0 - smoothstep(uWin.z, uWin.w, d)) * uFade;
  scale *= smoothstep(r0, r0 + 0.12, dens);

  float H = mix(0.35, 0.8, r1) * (1.0 + 0.45 * dry) * mix(0.7, 1.0, smoothstep(0.0, 0.5, dens)) * (1.0 + 0.95 * weed);
  float W = mix(0.028, 0.055, r2) * uWidth;
  float lean = 0.12 + 0.5 * r3;
  float yaw = r4 * 6.2831853;
  vec2 side = vec2(cos(yaw), sin(yaw));
  float sgn = r0 > 0.5 ? 1.0 : -1.0;
  vec2 bendDir = vec2(-side.y, side.x) * sgn;

  float t = position.y;
  float gust = sin(uTime * 1.6 + xz.x * 0.11 + xz.y * 0.07) * 0.6 + sin(uTime * 3.1 + xz.x * 0.31 - xz.y * 0.23) * 0.25;
  vec2 disp = bendDir * (lean * H * t * t) + uWind * (0.55 + gust) * 0.16 * H * t * t;
  float y = H * t * (1.0 - 0.3 * lean * t);
  // laid flat and shaking under a helicopter
  vec2 blown = wash_at(xz, r0);
  disp += blown * H * t * 1.25;
  y *= 1.0 - 0.55 * min(1.0, length(blown));
  float gy = groundY(xz) - 0.06;
  vec3 world = vec3(xz.x, gy, xz.y) + scale * vec3(side.x * position.x * W + disp.x, y, side.y * position.x * W + disp.y);

  vec3 tang = normalize(vec3(bendDir.x * 2.0 * lean * t, 1.0, bendDir.y * 2.0 * lean * t));
  vec3 n = normalize(cross(vec3(side.x, 0.0, side.y), tang));
  vN = normalize(mix(n, vec3(0.0, 1.0, 0.0), 0.5));
  vT = t;
  vWorld = world;

  vec3 ground = textureLod(uColour, uv, 1.0).rgb;
  vec3 tint = mix(vec3(0.95, 1.08, 0.82), vec3(1.12, 1.0, 0.76), dry);
  float shade = mix(0.42, 1.2, t) * (0.82 + 0.36 * r1);
  vCol = mix(ground * tint, mix(vec3(0.085, 0.115, 0.03), vec3(0.27, 0.225, 0.10), step(0.62, hash11(dot(floor(xz / 1.3), vec2(7.7, 2.9))))), 0.62 * verge) * shade;
  vCloud = tk_cloudShadow(vec3(xz.x, gy, xz.y));

  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  if (scale < 0.02) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

const FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uAmbient;
//POOLS
varying vec3 vN;
varying vec3 vCol;
varying float vT;
varying vec3 vWorld;
varying float vCloud;

void main() {
  vec3 n = normalize(vN);
  // the back of a blade faces the other way, but still up at the sky
  if (!gl_FrontFacing) n.xz = -n.xz;
  float ndl = max(dot(n, uSunDir), 0.0);
  vec3 view = normalize(vWorld - cameraPosition);
  float back = pow(max(dot(view, uSunDir), 0.0), 3.0);
  vec3 light = uSunCol * vCloud * (0.12 + 0.88 * ndl + 0.55 * back * vT) + uAmbient;
  //POOLSUM
  gl_FragColor = vec4(vCol * light, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Sky light on the blades, in proportion to the hemisphere light of the weather. */
function grassAmbient(): THREE.Vector3 {
  const w = weather();
  const c = new THREE.Color(w.hemiSky).multiplyScalar(w.hemiIntensity * 0.62);
  return new THREE.Vector3(c.r, c.g, c.b);
}

export class GrassField {
  readonly group = new THREE.Group();
  /** blade instances drawn at the last update (all rings) */
  drawnBlades = 0;
  private readonly rings: { mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; tiles: THREE.InstancedBufferAttribute; bpt: number; mat: THREE.ShaderMaterial; from: number; to: number }[] = [];
  private readonly shared: { uFocus: THREE.IUniform<THREE.Vector2>; uFade: THREE.IUniform<number> };
  private readonly textures: THREE.Texture[] = [];
  private readonly geo: THREE.BufferGeometry;
  private readonly bare: { tex: THREE.DataTexture; data: Uint8Array; n: number; origin: THREE.Vector3; key: string };

  constructor(map: GameMap, splat: THREE.Texture, colour: THREE.Texture, roads: THREE.Texture, q: GrassQuality) {
    const height = new THREE.DataTexture(map.heights, GRID_N, GRID_N, THREE.RedFormat, THREE.FloatType);
    height.minFilter = height.magFilter = THREE.NearestFilter;
    height.generateMipmaps = false;
    height.needsUpdate = true;
    const mask = new THREE.DataTexture(twoMasks(map), GRID_N - 1, GRID_N - 1, THREE.RGFormat, THREE.UnsignedByteType);
    mask.minFilter = mask.magFilter = THREE.LinearFilter;
    mask.generateMipmaps = false;
    mask.needsUpdate = true;
    this.textures.push(height, mask);

    const bareN = Math.ceil(2 * (q.radius + 2 * GRASS_TILE_M));
    const bareData = new Uint8Array(bareN * bareN);
    const bareTex = new THREE.DataTexture(bareData, bareN, bareN, THREE.RedFormat, THREE.UnsignedByteType);
    bareTex.minFilter = bareTex.magFilter = THREE.LinearFilter;
    bareTex.unpackAlignment = 1;
    bareTex.needsUpdate = true;
    this.textures.push(bareTex);
    this.bare = { tex: bareTex, data: bareData, n: bareN, origin: new THREE.Vector3(0, 0, 1 / bareN), key: '' };

    this.geo = bladeGeometry();
    const focus = { value: new THREE.Vector2() };
    const fade = { value: 1 };
    this.shared = { uFocus: focus, uFade: fade };
    const sunCol = new THREE.Color(weather().sunColor).multiplyScalar(weather().sunIntensity / Math.PI);
    for (const ring of RINGS) {
      const bpt = Math.max(1, Math.round(GRASS_TILE_M * GRASS_TILE_M * q.density * ring.density));
      const outer = q.radius * ring.to;
      const inner = q.radius * ring.from;
      const band = q.radius * BAND;
      const baseFrag = poolGlsl() ? FRAG.replace('//POOLS', poolGlsl()).replace('//POOLSUM', 'light += tk_pools(vWorld, n) * 0.3183;') : FRAG;
      const fragmentShader = isHeatInstalled()
        ? baseFrag
            .replace('uniform vec3 uAmbient;', 'uniform vec3 uAmbient;\nuniform vec4 tkHeat;')
            .replace(
              '#include <tonemapping_fragment>',
              `if (tkHeat.x > 0.5) {
                float tkLum = dot(vCol, vec3(0.2126, 0.7152, 0.0722));
                float tkG = 0.05 + 0.50 * clamp(pow(max(tkLum, 1e-4), 0.55), 0.0, 1.0);
                tkG *= mix(0.75, 1.08, vT);
                gl_FragColor = vec4(vec3(tkG), 1.0);
                return;
              }
              #include <tonemapping_fragment>`,
            )
        : baseFrag;
      const mat = new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader,
        side: THREE.DoubleSide,
        uniforms: {
          uHeight: { value: height },
          uSplat: { value: splat },
          uColour: { value: colour },
          uMask: { value: mask },
          uBare: { value: bareTex },
          uBareO: { value: this.bare.origin },
          uRoads: { value: roads },
          uFocus: focus,
          uTime: G.uTime,
          uWind: G.uWind,
          uWash: WASH,
          uTile: { value: GRASS_TILE_M },
          uBpt: { value: bpt },
          uWidth: { value: ring.width },
          uFade: fade,
          uWin: { value: new THREE.Vector4(inner - band, inner, outer - band, outer) },
          uSunDir: { value: SUN_DIR },
          uSunCol: { value: new THREE.Vector3(sunCol.r, sunCol.g, sunCol.b) },
          uAmbient: { value: grassAmbient() },
          ...atmosphereUniforms(),
        },
      });
      // tiles of this ring: those whose centre is within the ring (plus the tile's half diagonal)
      const reach = outer + GRASS_TILE_M;
      const maxTiles = Math.ceil((Math.PI * reach * reach) / (GRASS_TILE_M * GRASS_TILE_M)) + 8;
      const tiles = new THREE.InstancedBufferAttribute(new Float32Array(maxTiles * 2), 2, false, bpt);
      tiles.setUsage(THREE.DynamicDrawUsage);
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = this.geo.index;
      geo.setAttribute('position', this.geo.getAttribute('position'));
      geo.setAttribute('aTile', tiles);
      geo.instanceCount = 0;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.visible = false;
      this.group.add(mesh);
      this.rings.push({ mesh, geo, tiles, bpt, mat, from: inner - band, to: outer + band });
    }
  }

  /**
   * Moves the tile window to the focus (the ground point the camera looks at) and sets the fade
   * from the camera's height above the ground there.
   */
  update(cam: THREE.Vector3, focusX: number, focusZ: number, groundY: number, decals?: BarePatches): void {
    const fade = grassFade(cam.y - groundY);
    G.uTime.value = performance.now() / 1000;
    this.shared.uFade.value = fade;
    if (fade <= 0.001) {
      this.group.visible = false;
      this.drawnBlades = 0;
      return;
    }
    this.group.visible = true;
    this.shared.uFocus.value.set(focusX, focusZ);
    const T = GRASS_TILE_M;
    const ci = Math.floor(focusX / T);
    const cj = Math.floor(focusZ / T);
    if (decals) this.updateBare(decals, ci * T, cj * T);
    let blades = 0;
    for (const r of this.rings) {
      const span = Math.ceil((r.to + T) / T);
      const arr = r.tiles.array as Float32Array;
      let n = 0;
      const max = arr.length / 2;
      for (let dj = -span; dj <= span && n < max; dj++) {
        for (let di = -span; di <= span && n < max; di++) {
          // distance from the focus to the nearest and furthest point of the tile
          const x0 = (ci + di) * T;
          const z0 = (cj + dj) * T;
          const nx = Math.max(x0 - focusX, 0, focusX - (x0 + T));
          const nz = Math.max(z0 - focusZ, 0, focusZ - (z0 + T));
          const fx = Math.max(Math.abs(x0 - focusX), Math.abs(x0 + T - focusX));
          const fz = Math.max(Math.abs(z0 - focusZ), Math.abs(z0 + T - focusZ));
          if (Math.hypot(nx, nz) > r.to || Math.hypot(fx, fz) < r.from) continue;
          arr[n * 2] = x0;
          arr[n * 2 + 1] = z0;
          n++;
        }
      }
      r.geo.instanceCount = n * r.bpt;
      r.mesh.visible = n > 0;
      r.tiles.needsUpdate = true;
      blades += n * r.bpt;
    }
    this.drawnBlades = blades;
  }

  /** Redraws the bare patches around the focus when it has moved to another tile or a new one appeared. */
  private updateBare(decals: BarePatches, tileX: number, tileZ: number): void {
    const b = this.bare;
    const key = `${tileX},${tileZ},${decals.bareVersion}`;
    if (key === b.key) return;
    b.key = key;
    b.origin.x = tileX - Math.floor(b.n / 2);
    b.origin.y = tileZ - Math.floor(b.n / 2);
    stampBare(b.data, b.n, b.origin.x, b.origin.y, decals.bare);
    b.tex.needsUpdate = true;
  }

  dispose(): void {
    for (const r of this.rings) {
      r.geo.dispose();
      r.mat.dispose();
    }
    this.geo.dispose();
    for (const t of this.textures) t.dispose();
    this.group.clear();
  }
}

/** Patches of ground without grass, kept by the decals. */
export interface BarePatches {
  readonly bare: readonly { x: number; z: number; r: number }[];
  readonly bareVersion: number;
}

/** Draws the patches into an `n` x `n` map of 1 m texels whose corner is at (x0, z0): 255 = bare. */
export function stampBare(data: Uint8Array, n: number, x0: number, z0: number, patches: BarePatches['bare']): void {
  data.fill(0);
  for (const p of patches) {
    const reach = p.r + 1;
    const i0 = Math.max(0, Math.floor(p.x - reach - x0));
    const i1 = Math.min(n - 1, Math.ceil(p.x + reach - x0));
    const j0 = Math.max(0, Math.floor(p.z - reach - z0));
    const j1 = Math.min(n - 1, Math.ceil(p.z + reach - z0));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(x0 + i + 0.5 - p.x, z0 + j + 0.5 - p.z);
        const v = Math.round(255 * Math.max(0, Math.min(1, p.r + 0.5 - d)));
        if (v > data[j * n + i]!) data[j * n + i] = v;
      }
    }
  }
}

/** A tapered, three-segment strip: x is the side (-0.5..0.5 of the width), y the height 0..1. */
export function bladeGeometry(): THREE.BufferGeometry {
  const rows = [
    [0, 0.5],
    [1 / 3, 0.42],
    [2 / 3, 0.28],
  ];
  const pos: number[] = [];
  for (const [t, w] of rows) pos.push(-w!, t!, 0, w!, t!, 0);
  pos.push(0, 1, 0);
  const idx = [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

/** The two masks of the shader: R for the fields, G for the verge, which begins at the very edge of the road. */
function twoMasks(map: GameMap): Uint8Array {
  const field = makeMaskData(map);
  const verge = makeMaskData(map, true);
  const out = new Uint8Array(field.length * 2);
  for (let k = 0; k < field.length; k++) {
    out[k * 2] = field[k]!;
    out[k * 2 + 1] = verge[k]!;
  }
  return out;
}

/** 255 where grass may grow, 0 on roads (unless `roads`), bridges, water and under buildings (one texel per 8 m cover cell). */
export function makeMaskData(map: GameMap, roads = false): Uint8Array {
  const n = GRID_N - 1;
  const out = new Uint8Array(n * n);
  for (let k = 0; k < n * n; k++) {
    const c = map.cover[k]!;
    const blocked = (c === COVER.ROAD && !roads) || c === COVER.BRIDGE || c === COVER.WATER || c === COVER.SHALLOW || map.buildingH[k]! > 0;
    out[k] = blocked ? 0 : 255;
  }
  return out;
}
