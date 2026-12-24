// Terrain as 16 × 16 chunks of 512 m with four levels of detail (8 / 16 / 32 / 64 m between
// vertices), skirts against cracks between levels, the colour map over everything and a
// tiled detail noise in the shader so the ground does not look flat close up. The shader also
// draws the strip fields analytically (exact borders, grass headlands, furrows), and the roads
// from a distance field (groundRoads.ts), so their edges stay crisp at any zoom.

import * as THREE from 'three';
import { weather } from './weather';
import { tileableFbm } from '../../core/noise';
import type { Area } from '../campaign/types';
import { CELL_M, MAP_HALF_M, MAP_SIZE_M, WATER_LEVEL_M } from '../config';
import type { GameMap } from '../map/gameMap';
import { GROUND_TEX, makeSplatData, SPLAT_TEX } from './groundColor';
import { CROP_FAMILY, CROP_PLOUGHED, CROPS, FIELD_GLSL } from './groundField';
import { makeAuxData, ROAD_MAX_D } from './groundRoads';
import { GROUND_LAYERS, type GroundMode, loadGroundTextures, makePlaceholderArray } from './groundTextures';
import { detectDeviceInfo, isIosDevice } from './textureBudget';

const CHUNK_M = 512;
const CHUNKS = MAP_SIZE_M / CHUNK_M;
const LOD_STEPS = [1, 2, 4, 8];
const LOD_DIST = [1000, 2100, 4200];
const SKIRT_M = 12;

interface Chunk {
  ci: number;
  cj: number;
  cx: number;
  cz: number;
  cy: number;
  lod: number;
  mesh: THREE.Mesh;
  geoms: (THREE.BufferGeometry | null)[];
}

export class TerrainView {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  /** colour map (sRGB, flipY off) and splat map (null on the flat preset), shared with the grass */
  readonly colourTexture: THREE.Texture;
  splatTexture: THREE.DataTexture | null = null;
  /** road distance and kind, field and bridge masks (groundRoads.ts) */
  readonly auxTexture: THREE.DataTexture;
  private readonly chunks: Chunk[] = [];
  private readonly areaUniform = { value: new THREE.Vector4(-1e9, 1e9, -1e9, 1e9) };

  constructor(
    private readonly map: GameMap,
    groundCanvas: HTMLCanvasElement,
    ground: GroundMode = 'flat',
    /** cultivated field mask from makeGroundCanvas (GROUND_TEX squared bytes) */
    field: Uint8Array = new Uint8Array(GROUND_TEX * GROUND_TEX),
  ) {
    const isIos = isIosDevice(detectDeviceInfo());
    const colour = new THREE.CanvasTexture(groundCanvas);
    colour.colorSpace = THREE.SRGBColorSpace;
    colour.flipY = false;
    colour.anisotropy = isIos ? 1 : 8;
    colour.generateMipmaps = true;
    colour.minFilter = THREE.LinearMipmapLinearFilter;
    colour.userData.__texSize = { width: GROUND_TEX, height: GROUND_TEX };
    if (isIos) {
      colour.onUpdate = () => {
        groundCanvas.width = 0;
        groundCanvas.height = 0;
        colour.onUpdate = null;
      };
    }
    this.colourTexture = colour;
    // little sky reflection: at grazing angles the blue sky sheen turned grey roads and dark soil lavender
    this.material = new THREE.MeshStandardMaterial({ map: colour, roughness: 1, metalness: 0, envMapIntensity: 0.25 });
    const photo = ground !== 'flat';
    const full = ground === 'full';
    // shared with the shader: updated in place when the photo textures arrive
    this.auxTexture = makeAuxTexture(map, field, ground);
    const uniforms = {
      detailMap: { value: makeDetailTexture() },
      tkReady: { value: 0 },
      tkSplat: { value: null as THREE.Texture | null },
      tkColA: { value: null as THREE.DataArrayTexture | null },
      tkNrmA: { value: null as THREE.DataArrayTexture | null },
      tkMean: { value: Array.from({ length: GROUND_LAYERS.length }, () => new THREE.Vector3(0.2, 0.2, 0.2)) },
      tkAux: { value: this.auxTexture },
      tkSeed: { value: map.seed | 0 },
      tkCrops: { value: CROPS.map(([r, g, b]) => new THREE.Vector3(toLinear(r), toLinear(g), toLinear(b))) },
    };
    if (photo) {
      const splat = new THREE.DataTexture(makeSplatData(map), SPLAT_TEX, SPLAT_TEX, THREE.RGBAFormat);
      splat.magFilter = THREE.LinearFilter;
      splat.minFilter = THREE.LinearFilter;
      splat.generateMipmaps = false;
      splat.needsUpdate = true;
      uniforms.tkSplat.value = splat;
      this.splatTexture = splat;
      uniforms.tkColA.value = makePlaceholderArray();
      uniforms.tkNrmA.value = makePlaceholderArray();
      loadGroundTextures(ground as 'full' | 'lite')
        .then((t) => {
          uniforms.tkColA.value = t.col;
          if (t.nrm) uniforms.tkNrmA.value = t.nrm;
          uniforms.tkMean.value = t.mean;
          uniforms.tkReady.value = 1;
        })
        .catch((e) => console.warn('ground textures failed, using the colour map only', e));
    }
    this.material.userData.__extraUniforms = [uniforms.detailMap, uniforms.tkAux, uniforms.tkColA, uniforms.tkNrmA];
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.detailMap = uniforms.detailMap;
      shader.uniforms.tkAux = uniforms.tkAux;
      shader.uniforms.tkSeed = uniforms.tkSeed;
      shader.uniforms.tkCrops = uniforms.tkCrops;
      shader.uniforms.tkArea = this.areaUniform;
      shader.uniforms.tkWet = { value: weather().wet };
      shader.uniforms.tkRain = { value: weather().rain ?? 0 };
      if (photo) Object.assign(shader.uniforms, { tkReady: uniforms.tkReady, tkSplat: uniforms.tkSplat, tkColA: uniforms.tkColA, tkMean: uniforms.tkMean });
      if (full) shader.uniforms.tkNrmA = uniforms.tkNrmA;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWorldXZ;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vWorldXZ;\nuniform sampler2D detailMap;\nuniform vec4 tkArea;\n${fieldDecl()}\n${photo ? photoDecl(full) : ''}`)
        .replace(
          '#include <map_fragment>',
          `// colour map read through a small noise warp, so forest and meadow edges are not 4 m stair steps
          {
            vec2 tkWp = vec2(texture2D(detailMap, vWorldXZ.xz / 29.0).r, texture2D(detailMap, vWorldXZ.xz / 29.0 + 0.43).r) - 0.5;
            // a finer second warp breaks up the 4 m texel steps
            tkWp += 0.45 * (vec2(texture2D(detailMap, vWorldXZ.xz / 6.1 + 0.27).r, texture2D(detailMap, vWorldXZ.xz / 6.1 + 0.71).r) - 0.5);
            diffuseColor *= texture2D(map, vMapUv + tkWp * ${(8 / MAP_SIZE_M).toFixed(7)});
          }
          ${groundBody(photo, full)}
          // rain soaks the ground dark
          diffuseColor.rgb *= 1.0 - 0.3 * tkRain;
          // wet, dark banks just above the water line
          diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(${(WATER_LEVEL_M + 0.2).toFixed(2)}, ${(WATER_LEVEL_M + 1.6).toFixed(2)}, vWorldXZ.y));
          // darken ground outside the active mission area without screen-space clipping artifacts
          {
            float tkOut = max(
              max(1.0 - smoothstep(tkArea.x - 2.0, tkArea.x + 2.0, vWorldXZ.x), smoothstep(tkArea.y - 2.0, tkArea.y + 2.0, vWorldXZ.x)),
              max(1.0 - smoothstep(tkArea.z - 2.0, tkArea.z + 2.0, vWorldXZ.z), smoothstep(tkArea.w - 2.0, tkArea.w + 2.0, vWorldXZ.z))
            );
            diffuseColor.rgb *= mix(1.0, 0.55, tkOut);
          }`,
        );
      // wet streets catch the sky, more so in the hollows
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, mix(0.6, 0.42, smoothstep(0.35, 0.7, dA)), tkWet * tkRoadW * tkStreet);
        roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.72, tkRain);`,
      );
      if (full) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          normal = normalize(normal + (viewMatrix * vec4(tkNrmOff, 0.0)).xyz);`,
        );
      }
    };
    for (let cj = 0; cj < CHUNKS; cj++) {
      for (let ci = 0; ci < CHUNKS; ci++) {
        const cx = -MAP_HALF_M + (ci + 0.5) * CHUNK_M;
        const cz = -MAP_HALF_M + (cj + 0.5) * CHUNK_M;
        const mesh = new THREE.Mesh(undefined, this.material);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        const chunk: Chunk = { ci, cj, cx, cz, cy: map.heightAt(cx, cz), lod: -1, mesh, geoms: [null, null, null, null] };
        this.chunks.push(chunk);
        this.setLod(chunk, 3);
        this.group.add(mesh);
      }
    }
  }

  /** Darkens terrain outside `area` (or clears the mask when `area` is null). */
  setMissionArea(area: Area | null): void {
    if (area) this.areaUniform.value.set(area.x0, area.x1, area.z0, area.z1);
    else this.areaUniform.value.set(-1e9, 1e9, -1e9, 1e9);
  }

  /** Picks each chunk's level of detail from its distance to the camera. */
  update(cam: THREE.Vector3): void {
    for (const c of this.chunks) {
      const d = Math.hypot(cam.x - c.cx, cam.y - c.cy, cam.z - c.cz) - CHUNK_M * 0.5;
      const lod = d < LOD_DIST[0]! ? 0 : d < LOD_DIST[1]! ? 1 : d < LOD_DIST[2]! ? 2 : 3;
      if (lod !== c.lod) this.setLod(c, lod);
    }
  }

  private setLod(c: Chunk, lod: number): void {
    c.lod = lod;
    let g = c.geoms[lod];
    if (!g) {
      g = this.buildChunk(c.ci, c.cj, LOD_STEPS[lod]!);
      c.geoms[lod] = g;
    }
    c.mesh.geometry = g;
  }

  private buildChunk(ci: number, cj: number, step: number): THREE.BufferGeometry {
    const map = this.map;
    const cells = CHUNK_M / CELL_M / step;
    const vn = cells + 1;
    const x0 = -MAP_HALF_M + ci * CHUNK_M;
    const z0 = -MAP_HALF_M + cj * CHUNK_M;
    const spacing = CELL_M * step;
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const n = { x: 0, y: 1, z: 0 };
    const vert = (x: number, y: number, z: number) => {
      pos.push(x, y, z);
      map.normalAt(x, z, n);
      nor.push(n.x, n.y, n.z);
      uv.push((x + MAP_HALF_M) / MAP_SIZE_M, (z + MAP_HALF_M) / MAP_SIZE_M);
    };
    for (let j = 0; j < vn; j++) for (let i = 0; i < vn; i++) {
      const x = x0 + i * spacing;
      const z = z0 + j * spacing;
      vert(x, map.heightAt(x, z), z);
    }
    const idx: number[] = [];
    for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
      const a = j * vn + i;
      const b = a + 1;
      const c = a + vn;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    // skirts: a curtain hanging from each edge hides T-junction gaps to coarser neighbours
    const edge = (k: number) => {
      const base = pos.length / 3;
      const x = pos[k * 3]!;
      const y = pos[k * 3 + 1]!;
      const z = pos[k * 3 + 2]!;
      vert(x, y - SKIRT_M, z);
      return base;
    };
    const ring: number[][] = [
      [...Array(vn).keys()],
      [...Array(vn).keys()].map((i) => (vn - 1) * vn + i).reverse(),
      [...Array(vn).keys()].map((j) => j * vn).reverse(),
      [...Array(vn).keys()].map((j) => j * vn + vn - 1),
    ];
    for (const side of ring) {
      for (let k = 0; k < side.length - 1; k++) {
        const top0 = side[k]!;
        const top1 = side[k + 1]!;
        const low0 = edge(top0);
        const low1 = edge(top1);
        idx.push(top0, top1, low0, top1, low1, low0, top0, low0, top1, top1, low0, low1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeBoundingSphere();
    return g;
  }
}

function makeDetailTexture(): THREE.DataTexture {
  const size = 256;
  const f = tileableFbm(size, 32, 5, 4242);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, f[i]! * 255));
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const LAYER_FN = (full: boolean) => `
// one photo layer without visible repetition: a slow noise picks between shifted copies of the
// tile and blends them (after Inigo Quilez, "texture repetition", technique 3)
vec3 tkTex(float L, vec2 uv, vec2 dx, vec2 dy, vec2 p) {
  float k = texture2D(detailMap, p / 67.0 + 0.11).r * 6.0;
  float i = floor(k);
  float f = fract(k);
  vec2 oa = sin(vec2(3.0, 7.0) * i);
  vec2 ob = sin(vec2(3.0, 7.0) * (i + 1.0));
  vec3 ca = textureGrad(tkColA, vec3(uv + oa, L), dx, dy).rgb;
  vec3 cb = textureGrad(tkColA, vec3(uv + ob, L), dx, dy).rgb;
  vec3 d = ca - cb;
  return mix(ca, cb, smoothstep(0.2, 0.8, f - 0.1 * (d.x + d.y + d.z)));
}
vec3 tkLay(float L, vec2 p, vec2 dx, vec2 dy, float far) {
  vec3 a = far < 0.999 ? tkTex(L, p / 1.6, dx / 1.6, dy / 1.6, p) : vec3(0.0);
${full ? `  if (far > 0.001) {
    vec2 q = tkRot * p; vec2 qx = tkRot * dx; vec2 qy = tkRot * dy;
    a = mix(a, tkTex(L, q / 5.5 + 0.31, qx / 5.5, qy / 5.5, q + 37.0), far);
  }` : ''}
  return a;
}
${full ? `// the same no-repeat scheme for the detail normals (same cell offsets and blend as tkTex, far tile
// rotated back), so no 1.6 m period shows in the bumps either
vec2 tkNrmTex(float L, vec2 uv, vec2 dx, vec2 dy, vec2 p) {
  float k = texture2D(detailMap, p / 67.0 + 0.11).r * 6.0;
  float i = floor(k);
  float f = fract(k);
  vec2 oa = sin(vec2(3.0, 7.0) * i);
  vec2 ob = sin(vec2(3.0, 7.0) * (i + 1.0));
  vec2 na = textureGrad(tkNrmA, vec3(uv + oa, L), dx, dy).xy * 2.0 - 1.0;
  vec2 nb = textureGrad(tkNrmA, vec3(uv + ob, L), dx, dy).xy * 2.0 - 1.0;
  return mix(na, nb, smoothstep(0.2, 0.8, f));
}
vec2 tkNrmLay(float L, vec2 p, vec2 dx, vec2 dy, float far) {
  vec2 a = far < 0.999 ? tkNrmTex(L, p / 1.6, dx / 1.6, dy / 1.6, p) : vec2(0.0);
  if (far > 0.001) {
    vec2 q = tkRot * p; vec2 qx = tkRot * dx; vec2 qy = tkRot * dy;
    vec2 b = tkNrmTex(L, q / 5.5 + 0.31, qx / 5.5, qy / 5.5, q + 37.0) * tkRot;
    a = mix(a, b, far);
  }
  return a;
}` : ''}`;

function toLinear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Road distance + kind, field mask and bridge mask in one RGBA texture (see groundRoads.ts). */
function makeAuxTexture(map: GameMap, field: Uint8Array, ground: GroundMode): THREE.DataTexture {
  const isIos = isIosDevice(detectDeviceInfo());
  const t = new THREE.DataTexture(makeAuxData(map, field, GROUND_TEX), GROUND_TEX, GROUND_TEX, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = isIos ? 1 : ground === 'full' ? 4 : 2;
  t.userData.__texSize = { width: GROUND_TEX, height: GROUND_TEX };
  t.needsUpdate = true;
  return t;
}

function fieldDecl(): string {
  return `uniform sampler2D tkAux;
uniform float tkWet;
uniform float tkRain;
${FIELD_GLSL}`;
}

function photoDecl(full: boolean): string {
  return `precision highp sampler2DArray;
uniform float tkReady;
uniform sampler2D tkSplat;
uniform sampler2DArray tkColA;
${full ? 'uniform sampler2DArray tkNrmA;\nvec3 tkNrmOff = vec3(0.0);' : ''}
uniform vec3 tkMean[${GROUND_LAYERS.length}];
const mat2 tkRot = mat2(0.8, 0.6, -0.6, 0.8);
${LAYER_FN(full)}`;
}

/** GLSL vec4 of photo-layer weights [grass, dry, forest, rock] for the crop in `tkCrop`. */
function cropFamilyExpr(): string {
  const w = (f: number) => (f === 0 ? 'vec4(1.0, 0.0, 0.0, 0.0)' : f === 1 ? 'vec4(0.0, 1.0, 0.0, 0.0)' : 'vec4(0.0)');
  return CROP_FAMILY.map((f, i) => `tkCrop == ${i} ? ${w(f)} : `).join('') + 'vec4(0.0)';
}

/**
 * Everything the ground shader does after the colour map is read: crisp analytic fields with
 * grass headlands, road distance field, then (photo presets) the photo layers on top.
 */
function groundBody(photo: boolean, full: boolean): string {
  const far = full ? 'smoothstep(45.0, 170.0, tkDist)' : '0.0';
  return `
          vec2 tkP = vWorldXZ.xz;
          vec2 tkDx = dFdx(tkP);
          vec2 tkDy = dFdy(tkP);
          float tkPx = max(length(tkDx), length(tkDy));
          float tkDist = length(vViewPosition);
          vec4 tkAx = texture2D(tkAux, tkP / ${MAP_SIZE_M.toFixed(1)} + 0.5);
          float tkBr = smoothstep(0.35, 0.65, tkAx.a);

          // fields: the crop and its border come from the field geometry itself (exact, straight),
          // only the cultivated / not-cultivated edge comes from the mask
          float tkFmW = max(fwidth(tkAx.b), 0.04);
          float tkFld = smoothstep(0.5 - tkFmW, 0.5 + tkFmW, tkAx.b) * (1.0 - tkBr);
          float tkCropW = 0.0;
          float tkHlW = 0.0;
          float tkFurr = 1.0;
          vec4 tkFam = vec4(0.0);
          int tkCrop = 0;
          if (tkFld > 0.002) {
            float tkFd; float tkHw; float tkVin; float tkSh;
            tkField(tkP, tkSeed, tkCrop, tkFd, tkHw, tkVin, tkSh);
            // far out the colour map (the same crops) takes over: no aliasing on 3 m headlands
            float tkAn = 1.0 - smoothstep(1200.0, 2600.0, tkDist);
            float tkHf = 1.0 - smoothstep(500.0, 1600.0, tkDist);
            float tkAa = max(tkPx * 0.75, 0.02);
            float tkHl = 1.0 - smoothstep(tkHw - tkAa, tkHw + tkAa, tkFd);
            tkCropW = tkFld * (1.0 - tkHl) * tkAn;
            tkHlW = tkFld * tkHl * tkHf * tkAn;
            diffuseColor.rgb = mix(diffuseColor.rgb, tkCrops[tkCrop], tkCropW);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.105, 0.152, 0.042), tkHlW);
            tkFam = ${cropFamilyExpr()};
            if (tkPx < 0.6) {
              if (tkCrop == ${CROP_PLOUGHED}) {
                // furrows every 0.8 m along the strip
                float tkFa = 1.0 - smoothstep(0.1, 0.35, tkPx);
                tkFurr = 1.0 - 0.18 * (0.5 + 0.5 * cos(tkVin * 7.853982)) * tkFa;
              } else {
                // tractor tramlines: two thin lines 1.8 m apart every 18-24 m
                float tkPer = 18.0 + 6.0 * tkSh;
                float tkVm = mod(tkVin + tkSh * tkPer * 7.0, tkPer) - tkPer * 0.5;
                float tkLa = max(tkPx * 0.6, 0.02);
                float tkTl = 1.0 - smoothstep(0.11 - tkLa, 0.11 + tkLa, abs(abs(tkVm) - 0.9));
                tkFurr = 1.0 - 0.15 * tkTl * (1.0 - smoothstep(0.12, 0.5, tkPx));
              }
            }
          }

          // roads from the distance field: country road 5 m of dirt with a worn verge, town street
          // 7 m of asphalt with a light pavement strip and faint edge lines
          float tkRd = tkAx.r * ${ROAD_MAX_D.toFixed(1)};
          float tkKd = tkAx.g;
          float tkStreet = smoothstep(0.35, 0.65, tkKd);
          float tkHwR = mix(2.5, 3.5, tkKd);
          float tkRhw = max(tkHwR, min(tkPx * 0.5, 6.0));
          float tkRaa = max(tkPx * 0.6, 0.03);
          float tkRoadW = (1.0 - smoothstep(tkRhw - tkRaa, tkRhw + tkRaa, tkRd)) * (1.0 - tkBr);
          float tkPaveW = (1.0 - smoothstep(tkHwR + 1.6 - tkRaa, tkHwR + 1.6 + tkRaa, tkRd)) * tkStreet * (1.0 - smoothstep(1.0, 4.0, tkPx)) * (1.0 - tkBr);
          float tkPaveRing = tkPaveW * (1.0 - tkRoadW);
          float tkRoadMask = tkRoadW + tkPaveRing;
          float tkVerge = (1.0 - smoothstep(tkHwR, tkHwR + 1.5, tkRd)) * (1.0 - tkStreet) * (1.0 - tkRoadW) * (1.0 - smoothstep(2.0, 10.0, tkPx)) * (1.0 - tkBr);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.13, 0.075), 0.5 * tkVerge);

          vec3 tkMapC = diffuseColor.rgb;
          float dA = texture2D(detailMap, vWorldXZ.xz / 41.0).r;
          float dB = texture2D(detailMap, vWorldXZ.xz / 233.0 + 0.37).r;
          diffuseColor.rgb *= 0.78 + 0.26 * dA + 0.18 * dB;
          ${photo ? photoBody(full) : FLAT_GRAIN}
          diffuseColor.rgb *= mix(1.0, tkFurr, tkCropW);

          if (tkRoadMask > 0.002) {
            vec3 tkRoadBase = mix(vec3(0.18, 0.14, 0.085), vec3(0.061, 0.061, 0.069), tkStreet);
            vec3 tkRc = (tkRoadBase * tkRoadW + vec3(0.30, 0.29, 0.255) * tkPaveRing) / tkRoadMask;
            tkRc *= 0.88 + 0.24 * dA;
${photo ? `            if (tkReady > 0.5) {
              int tkRi = tkStreet > 0.5 ? 7 : 6;
              vec3 tkRp = tkLay(float(tkRi), tkP, tkDx, tkDy, ${far});
              tkRc *= mix(vec3(1.0), clamp(tkRp / tkMean[tkRi], 0.3, 3.0), 1.0 - smoothstep(60.0, 700.0, tkDist));
            }` : ''}
            float tkLine = (1.0 - smoothstep(0.07 - tkRaa, 0.07 + tkRaa, abs(tkRd - (tkHwR - 0.45)))) * tkStreet * (1.0 - smoothstep(0.15, 0.6, tkPx));
            tkRc = mix(tkRc, vec3(0.5), 0.45 * tkLine * tkRoadW);
            // rain-dark asphalt under the storm front
            tkRc *= 1.0 - 0.28 * tkWet * tkRoadW * (0.4 + 0.6 * tkStreet);
            diffuseColor.rgb = mix(diffuseColor.rgb, tkRc, tkRoadMask);
          }`;
}

/** The preset without photo textures: clods and tufts from the noise texture near the camera. */
const FLAT_GRAIN = `
          float tkGr = 1.0 - smoothstep(50.0, 260.0, tkDist);
          if (tkGr > 0.01) {
            float tkG1 = texture2D(detailMap, tkP / 5.3).r;
            float tkG2 = texture2D(detailMap, tkP.yx / 1.37 + 0.31).r;
            diffuseColor.rgb *= 1.0 + tkGr * ((tkG1 - 0.5) * 0.7 + (tkG2 - 0.5) * 0.85);
          }`;

/** Photo grain on top of the colour map: final = macro colour * (photo / layer average). */
function photoBody(full: boolean): string {
  const far = full ? 'smoothstep(45.0, 170.0, tkDist)' : '0.0';
  return `
          float tkStr = mix(1.0, 0.3, smoothstep(60.0, 900.0, tkDist));
          if (tkReady > 0.5 && tkStr > 0.01) {
            vec4 tkSp = texture(tkSplat, tkP / ${MAP_SIZE_M.toFixed(1)} + 0.5);
            // fields: the crop's own photo family, grass on the headland
            tkSp = mix(tkSp, tkFam, tkCropW);
            tkSp = mix(tkSp, vec4(1.0, 0.0, 0.0, 0.0), tkHlW);
            float tkBank = 1.0 - smoothstep(${(WATER_LEVEL_M + 0.2).toFixed(2)}, ${(WATER_LEVEL_M + 1.4).toFixed(2)}, vWorldXZ.y);
            // bridges: plain worn surface
            tkBank = max(tkBank, tkBr);
            float tkKeep = 1.0 - tkBank;
            float tkW[5];
            tkW[0] = tkSp.r * tkKeep;
            tkW[1] = tkSp.g * tkKeep;
            tkW[2] = tkSp.b * tkKeep;
            tkW[4] = tkSp.a * tkKeep;
            tkW[3] = max(0.0, 1.0 - tkSp.r - tkSp.g - tkSp.b - tkSp.a) * tkKeep + tkBank;
            float tkFar = ${far};
            // close up the photos are the ground itself (crisp, their own colour); far out they only add
            // grain to the colour map, which keeps the patchwork readable
            float tkClose = (1.0 - smoothstep(70.0, 380.0, tkDist)) * tkKeep;
            float tkSharp = mix(1.0, 6.0, tkClose);
            vec3 tkRatio = vec3(0.0);
            vec3 tkAbs = vec3(0.0);
            vec3 tkMB = vec3(0.0);
            float tkWs = 0.0;
            for (int i = 0; i < 5; i++) {
              if (tkW[i] > 0.02) {
                vec3 c = tkLay(float(i), tkP, tkDx, tkDy, tkFar);
                // height blend: where two grounds meet, the higher-standing detail (lighter grain) wins,
                // so the border is a crisp, ragged line rather than a wide smear
                float h = dot(c, vec3(0.333)) / max(dot(tkMean[i], vec3(0.333)), 0.001);
                float w = pow(tkW[i] * (0.55 + 0.45 * h), tkSharp);
                tkRatio += w * c / tkMean[i];
                tkAbs += w * c;
                tkMB += w * tkMean[i];
                tkWs += w;
              }
            }
            tkRatio /= max(tkWs, 1e-6);
            tkAbs /= max(tkWs, 1e-6);
            tkMB /= max(tkWs, 1e-6);
            float tkGd = tkW[0] + tkW[1];
            if (tkGd > 0.02) {
              vec3 tkM = tkTex(5.0, tkRot * tkP / 14.0 + 0.17, tkRot * tkDx / 14.0, tkRot * tkDy / 14.0, tkP * 1.7 + 11.0) / tkMean[5];
              vec3 tkMv = mix(vec3(1.0), tkM, 0.45 * tkGd);
              tkRatio *= tkMv;
              tkAbs *= tkMv;
            }
            tkRatio = clamp(tkRatio, 0.15, 3.0);
            // far: mostly brightness, the colour map keeps the hue
            tkRatio = mix(vec3(dot(tkRatio, vec3(0.299, 0.587, 0.114))), tkRatio, 0.4 * tkKeep);
            vec3 tkFarC = diffuseColor.rgb * mix(vec3(1.0), tkRatio, tkStr);
            // near: the photo, nudged toward the colour map's hue so crop types still differ
            vec3 tkTint = clamp(tkMapC / max(tkMB, vec3(0.001)), vec3(0.25), vec3(4.0));
            vec3 tkNearC = tkAbs * mix(vec3(1.0), tkTint, 0.92);
            diffuseColor.rgb = mix(tkFarC, tkNearC, tkClose);
${full ? `            float tkNs = 1.0 - smoothstep(60.0, 500.0, tkDist);
            if (tkNs > 0.01) {
              vec2 tkN = vec2(0.0);
              float tkNw = 0.0;
              for (int i = 0; i < 5; i++) {
                if (tkW[i] > 0.02) {
                  vec2 tkT = tkNrmLay(float(i), tkP, tkDx, tkDy, tkFar);
                  tkN += tkW[i] * tkT;
                  tkNw += tkW[i];
                }
              }
              tkN /= max(tkNw, 0.001);
              if (tkRoadMask > 0.002) {
                vec2 tkRn = tkNrmLay(tkStreet > 0.5 ? 7.0 : 6.0, tkP, tkDx, tkDy, tkFar);
                tkN = mix(tkN, tkRn, tkRoadMask);
              }
              tkNrmOff = vec3(tkN.x, 0.0, -tkN.y) * tkNs * (mix(0.6, 0.35, tkRoadMask) - 0.4 * tkBank);
            }` : ''}
          }`;
}
