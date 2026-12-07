// Terrain as 16 × 16 chunks of 512 m with four levels of detail (8 / 16 / 32 / 64 m between
// vertices), skirts against cracks between levels, the colour map over everything and a
// tiled detail noise in the shader so the ground does not look flat close up.

import * as THREE from 'three';
import { tileableFbm } from '../../core/noise';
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
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWorldXZ;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWorldXZ;\nuniform sampler2D detailMap;')
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float dA = texture2D(detailMap, vWorldXZ.xz / 41.0).r;
          float dB = texture2D(detailMap, vWorldXZ.xz / 233.0 + 0.37).r;
          diffuseColor.rgb *= 0.78 + 0.26 * dA + 0.18 * dB;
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
