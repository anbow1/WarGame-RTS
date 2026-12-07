// Terrain as 16 × 16 chunks of 512 m with four levels of detail (8 / 16 / 32 / 64 m between
// vertices), skirts against cracks between levels, the colour map over everything and a
// tiled detail noise in the shader so the ground does not look flat close up.

import * as THREE from 'three';
import { tileableFbm } from '../../core/noise';
import { Rng } from '../../core/rng';
import { CELL_M, MAP_HALF_M, MAP_SIZE_M, WATER_LEVEL_M } from '../config';
import type { GameMap } from '../map/gameMap';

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
  private readonly chunks: Chunk[] = [];

  constructor(
    private readonly map: GameMap,
    groundCanvas: HTMLCanvasElement,
  ) {
    const colour = new THREE.CanvasTexture(groundCanvas);
    colour.colorSpace = THREE.SRGBColorSpace;
    colour.flipY = false;
    colour.anisotropy = 8;
    colour.generateMipmaps = true;
    colour.minFilter = THREE.LinearMipmapLinearFilter;
    this.material = new THREE.MeshStandardMaterial({ map: colour, roughness: 0.96, metalness: 0 });
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.detailMap = { value: makeDetailTexture() };
      shader.uniforms.grassMap = { value: makeGrassDetail() };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWorldXZ;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWorldXZ;\nuniform sampler2D detailMap;\nuniform sampler2D grassMap;\nfloat tkGrassH; float tkNearW;')
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          {
            vec2 tkdH = vec2(dFdx(tkGrassH), dFdy(tkGrassH)) * 2.2 * tkNearW;
            vec3 tkSx = normalize(dFdx(-vViewPosition));
            vec3 tkSy = normalize(dFdy(-vViewPosition));
            vec3 tkR1 = cross(tkSy, normal);
            vec3 tkR2 = cross(normal, tkSx);
            float tkDet = dot(tkSx, tkR1);
            normal = normalize(abs(tkDet) * normal - sign(tkDet) * (tkdH.x * tkR1 + tkdH.y * tkR2));
          }`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float dA = texture2D(detailMap, vWorldXZ.xz / 41.0).r;
          float dB = texture2D(detailMap, vWorldXZ.xz / 233.0 + 0.37).r;
          diffuseColor.rgb *= 0.78 + 0.26 * dA + 0.18 * dB;
          // close-range blades and soil grain: two scales, fading out with distance
          float tkDist = length(vViewPosition);
          float tkNear = 1.0 - smoothstep(40.0, 420.0, tkDist);
          vec4 gA = texture2D(grassMap, vWorldXZ.xz / 5.3);
          vec4 gB = texture2D(grassMap, vWorldXZ.xz / 1.7 + 0.5);
          tkGrassH = gA.a * 0.65 + gB.a * 0.35;
          tkNearW = tkNear;
          vec3 tkTone = mix(vec3(1.0), (gA.rgb * 0.62 + gB.rgb * 0.38) * 2.0, tkNear);
          diffuseColor.rgb *= tkTone;
          // wet, dark banks just above the water line
          diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(${(WATER_LEVEL_M + 0.2).toFixed(2)}, ${(WATER_LEVEL_M + 1.6).toFixed(2)}, vWorldXZ.y));`,
        );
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

/**
 * Tileable close-range ground grain, centred on neutral grey: blades and tufts seen from above
 * (light and dark strokes over soft clumps). rgb = tone / 2 (so 0.5 leaves the colour as it is),
 * alpha = blade height for a cheap bump.
 */
function makeGrassDetail(): THREE.DataTexture {
  const S = 512;
  const rng = new Rng(777);
  const base = tileableFbm(S, 6, 4, 515);
  const tone = new Float32Array(S * S);
  const height = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    tone[i] = 0.82 + 0.3 * base[i]!;
    height[i] = 0.2 * base[i]!;
  }
  const wrap = (v: number) => ((v % S) + S) % S;
  for (let n = 0; n < 30000; n++) {
    const x0 = rng.next() * S;
    const y0 = rng.next() * S;
    const a = -Math.PI / 2 + rng.range(-1.2, 1.2) + (rng.next() < 0.5 ? 0 : Math.PI);
    const len = rng.range(5, 13);
    const k = rng.next() < 0.45 ? rng.range(0.62, 0.86) : rng.range(1.12, 1.4);
    const ht = rng.range(0.5, 1);
    for (let t = 0; t < len; t += 0.7) {
      const x = wrap(Math.round(x0 + Math.cos(a) * t));
      const y = wrap(Math.round(y0 + Math.sin(a) * t));
      const i = y * S + x;
      const h = ht * (1 - (t / len) * 0.4);
      if (h > height[i]!) {
        height[i] = h;
        tone[i] = k * (0.85 + 0.3 * (t / len));
      }
    }
  }
  const data = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const v = Math.max(0, Math.min(255, tone[i]! * 127.5));
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = Math.max(0, Math.min(255, height[i]! * 255));
  }
  const t = new THREE.DataTexture(data, S, S);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
