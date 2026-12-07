// Static scenery: woods (instanced spruces and broadleaves per 512 m chunk, hidden far from the
// camera), lone trees and orchards, the houses of the villages merged into one mesh, bridges
// and the river surface.

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from '../../core/rng';
import { CELL_M, GRID_N, MAP_HALF_M, MAP_SIZE_M, WATER_LEVEL_M } from '../config';
import { COVER, type GameMap } from '../map/gameMap';

const CHUNK_M = 512;
const CHUNKS = MAP_SIZE_M / CHUNK_M;

interface TreeChunk {
  cx: number;
  cz: number;
  meshes: THREE.InstancedMesh[];
}

export class WorldView {
  readonly group = new THREE.Group();
  private readonly treeChunks: TreeChunk[] = [];

  constructor(map: GameMap) {
    this.buildTrees(map);
    this.group.add(buildHouses(map), buildBridges(map), buildWater(), buildApron(map));
  }

  private readonly windTime = { value: 0 };

  /** Subtle sway of the crowns: offset grows with height squared and is phased by the tree's position. */
  private addWind(mat: THREE.MeshStandardMaterial): void {
    const t = this.windTime;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uWind = t;
      sh.vertexShader = 'uniform float uWind;\n' + sh.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
        float ph = uWind * 1.3 + instanceMatrix[3].x * 0.043 + instanceMatrix[3].z * 0.037;
        float sway = position.y * position.y * 0.0007;
        transformed.x += sin(ph) * sway;
        transformed.z += cos(ph * 0.83) * sway * 0.7;
        #endif`,
      );
    };
  }

  /** Woods are drawn only within `distance` of the camera's ground point. */
  update(target: THREE.Vector3, camHeight: number, distance: number): void {
    this.windTime.value = performance.now() / 1000;
    const far = Math.min(distance, Math.max(1500, camHeight * 1.7));
    for (const c of this.treeChunks) {
      const visible = Math.hypot(c.cx - target.x, c.cz - target.z) < far + CHUNK_M * 0.7;
      for (const m of c.meshes) m.visible = visible;
    }
  }

  private buildTrees(map: GameMap): void {
    const spruce = buildSpruceGeometry();
    const broad = buildBroadleafGeometry();
    // vertex colours carry the shading gradient (dark inside, light at the tips), the instance
    // colour the species and the per-tree variation
    const spruceMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, flatShading: true, vertexColors: true });
    const broadMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, vertexColors: true });
    for (const mat of [spruceMat, broadMat]) this.addWind(mat);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const eul = new THREE.Euler();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const col = new THREE.Color();
    const seed = map.seed;
    const cellsPerChunk = CHUNK_M / CELL_M;
    const coverN = GRID_N - 1;
    for (let cj = 0; cj < CHUNKS; cj++) {
      for (let ci = 0; ci < CHUNKS; ci++) {
        const spruces: THREE.Matrix4[] = [];
        const broads: THREE.Matrix4[] = [];
        const sc: THREE.Color[] = [];
        const bc: THREE.Color[] = [];
        for (let j = cj * cellsPerChunk; j < (cj + 1) * cellsPerChunk; j++) {
          for (let i = ci * cellsPerChunk; i < (ci + 1) * cellsPerChunk; i++) {
            const cover = map.cover[j * coverN + i]!;
            const h = hash2(i, j, seed + 17);
            // woods: a big crown in most 8 m cells; lone trees on field edges; orchards in villages
            const count = cover === COVER.FOREST ? (h < 0.22 ? 0 : 1) : cover === COVER.TOWN ? (h < 0.12 ? 1 : 0) : cover === COVER.OPEN ? (h < 0.006 ? 1 : 0) : 0;
            for (let k = 0; k < count; k++) {
              const hx = hash2(i * 3 + k, j, seed + 5);
              const hz = hash2(i, j * 3 + k, seed + 6);
              const x = -MAP_HALF_M + (i + hx) * CELL_M;
              const z = -MAP_HALF_M + (j + hz) * CELL_M;
              const y = map.heightAt(x, z);
              if (y < WATER_LEVEL_M + 0.5) continue;
              const coniferous = cover === COVER.FOREST && map.forestDensity(x, z) + (hx - 0.5) * 0.3 > 0.62;
              const size = 0.8 + hash2(i + k, j - k, seed + 7) * 0.7;
              const tall = 0.85 + hz * 0.4;
              // a slight lean so the wood does not look combed
              eul.set((hash2(i, j + k, seed + 11) - 0.5) * 0.14, hx * 6.28, (hash2(i + k, j, seed + 12) - 0.5) * 0.14);
              q.setFromEuler(eul);
              s.set(size * (0.9 + hx * 0.2), size * tall, size * (0.9 + hz * 0.2));
              p.set(x, y - 0.3, z);
              m4.compose(p, q, s);
              const tint = hash2(i - k, j + k, seed + 8);
              const bright = 0.75 + hash2(i + 2 * k, j - 1, seed + 9) * 0.5;
              if (coniferous) {
                spruces.push(m4.clone());
                sc.push(col.setRGB((0.13 + tint * 0.05) * bright, (0.23 + tint * 0.06) * bright, (0.13 + tint * 0.03) * bright, THREE.SRGBColorSpace).clone());
              } else {
                broads.push(m4.clone());
                // from fresh green to yellowish and dull olive
                const dry = hash2(i - 1, j + 2 * k, seed + 10);
                bc.push(col.setRGB((0.22 + tint * 0.08 + dry * 0.05) * bright, (0.36 + tint * 0.08) * bright, (0.14 + tint * 0.04) * bright, THREE.SRGBColorSpace).clone());
              }
            }
          }
        }
        const cx = -MAP_HALF_M + (ci + 0.5) * CHUNK_M;
        const cz = -MAP_HALF_M + (cj + 0.5) * CHUNK_M;
        const meshes: THREE.InstancedMesh[] = [];
        for (const [geo, mat, list, colours] of [[spruce, spruceMat, spruces, sc], [broad, broadMat, broads, bc]] as const) {
          if (list.length === 0) continue;
          const im = new THREE.InstancedMesh(geo, mat, list.length);
          list.forEach((m, k) => {
            im.setMatrixAt(k, m);
            im.setColorAt(k, colours[k]!);
          });
          im.castShadow = true;
          im.receiveShadow = true;
          im.computeBoundingSphere();
          meshes.push(im);
          this.group.add(im);
        }
        this.treeChunks.push({ cx, cz, meshes });
      }
    }
  }
}

const UP = new THREE.Vector3(0, 1, 0);

/** Deterministic pseudo-noise in [-1, 1) from a position, so shared vertices move together. */
function jitter(x: number, y: number, z: number, salt: number): number {
  return hash2(Math.round(x * 40) * 7 + Math.round(z * 40), Math.round(y * 40), salt) * 2 - 1;
}

/** Linear vertex colour: `base` scaled by a gradient between `lo` and `hi` over [y0, y1]. */
function shade(g: THREE.BufferGeometry, y0: number, y1: number, lo: number, hi: number, tint: [number, number, number] = [1, 1, 1]): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const a = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) - y0) / (y1 - y0)));
    const k = lo + (hi - lo) * t;
    a[i * 3] = k * tint[0];
    a[i * 3 + 1] = k * tint[1];
    a[i * 3 + 2] = k * tint[2];
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

function plain(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(out.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') out.deleteAttribute(k);
  return out;
}

const TRUNK_TINT: [number, number, number] = [3.2, 1.9, 1.0];

/** Spruce: a trunk and four irregular, drooping cone tiers (42 triangles). */
function buildSpruceGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.22, 0.4, 4.5, 5, 1, true).translate(0, 2.25, 0);
  parts.push(plain(shade(trunk, 0, 4.5, 0.7, 1, TRUNK_TINT)));
  // base height, radius, height of each tier
  const tiers: [number, number, number][] = [[2.4, 3.7, 6.2], [5.4, 3.1, 5.6], [8.4, 2.4, 5.0], [11.4, 1.6, 5.2]];
  tiers.forEach(([base, r, h], n) => {
    const cone = new THREE.ConeGeometry(r, h, 8, 1, true).translate(0, base + h / 2, 0);
    const pos = cone.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const rim = y < base + h / 2;
      const k = rim ? 1 + jitter(x, y, z, 31 + n) * 0.22 : 1;
      pos.setXYZ(i, rim ? x * k : x + jitter(x, y, z, 41 + n) * 0.25, rim ? y + jitter(x, y, z, 51 + n) * 0.4 : y, rim ? z * k : z + jitter(x, y, z, 61 + n) * 0.25);
    }
    // each tier is dark under its skirt and lighter towards its tip; the crown lightens upwards
    parts.push(plain(shade(cone, base, base + h, 0.55 + n * 0.08, 1.1 + n * 0.05)));
  });
  return mergeGeometries(parts)!;
}

/** Broadleaf: a trunk and three lumpy smooth-shaded lobes (190 triangles). */
function buildBroadleafGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.3, 0.5, 6.5, 5, 1, true).translate(0, 3.25, 0);
  parts.push(plain(shade(trunk, 0, 6.5, 0.7, 1, TRUNK_TINT)));
  // radius, detail, centre
  const lobes: [number, number, [number, number, number]][] = [
    [4.6, 1, [0, 9.4, 0]],
    [3.4, 1, [2.4, 11.4, 1.0]],
    [3.0, 0, [-2.2, 10.6, -1.5]],
  ];
  lobes.forEach(([r, detail, c], n) => {
    const ico = mergeVertices(new THREE.IcosahedronGeometry(r, detail).deleteAttribute('uv').deleteAttribute('normal'));
    const pos = ico.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const v = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
      const bump = 1 + jitter(v.x, v.y, v.z, 71 + n) * 0.22;
      v.multiplyScalar(bump);
      pos.setXYZ(i, c[0] + v.x, c[1] + v.y * 0.85, c[2] + v.z);
    }
    ico.computeVertexNormals();
    parts.push(plain(shade(ico, 5.5, 14.5, 0.5, 1.25)));
  });
  return mergeGeometries(parts)!;
}

/** Every house in one vertex-coloured mesh: plastered or brick walls, tiled or sheet roofs. */
function buildHouses(map: GameMap): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const walls = [0xd8cfb8, 0xcbbf9c, 0xa8563f, 0xe2dccb, 0x9a8f7c];
  const roofs = [0x8e3b2a, 0x6f3a2c, 0x4a4a4a, 0x7a6a5a];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  map.buildings.forEach((b, k) => {
    const y = map.heightAt(b.x, b.z);
    const h = hash2(k, 7, map.seed);
    const wall = new THREE.Color(b.kind === 1 ? 0x7c6650 : walls[Math.floor(h * walls.length)]!);
    const roof = new THREE.Color(b.kind === 2 ? 0x5a5a58 : roofs[Math.floor(hash2(k, 9, map.seed) * roofs.length)]!);
    const wallH = b.kind === 2 ? b.h : b.h * 0.55;
    const body = new THREE.BoxGeometry(b.w, wallH + 2, b.d).translate(0, wallH / 2 - 1, 0).toNonIndexed();
    paint(body, wall);
    q.setFromAxisAngle(UP, b.rot);
    m.compose(new THREE.Vector3(b.x, y, b.z), q, new THREE.Vector3(1, 1, 1));
    body.applyMatrix4(m);
    parts.push(body);
    if (b.kind !== 2) {
      const roofGeo = gableRoof(b.w + 0.8, b.d + 0.8, b.h - wallH).translate(0, wallH, 0);
      paint(roofGeo, roof);
      roofGeo.applyMatrix4(m);
      parts.push(roofGeo);
    }
  });
  const merged = mergeGeometries(parts)!;
  const mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function gableRoof(w: number, d: number, h: number): THREE.BufferGeometry {
  const x = w / 2;
  const z = d / 2;
  // ridge along z
  const v = [
    -x, 0, -z, 0, h, -z, 0, h, z, -x, 0, -z, 0, h, z, -x, 0, z,
    x, 0, -z, x, 0, z, 0, h, z, x, 0, -z, 0, h, z, 0, h, -z,
    -x, 0, -z, x, 0, -z, 0, h, -z,
    -x, 0, z, 0, h, z, x, 0, z,
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}

function paint(g: THREE.BufferGeometry, c: THREE.Color): void {
  const lin = c.clone().convertSRGBToLinear();
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a[i * 3] = lin.r;
    a[i * 3 + 1] = lin.g;
    a[i * 3 + 2] = lin.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
}

function buildBridges(map: GameMap): THREE.Group {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x8d8a82, roughness: 0.8 });
  for (const b of map.bridges) {
    const len = Math.hypot(b.bx - b.ax, b.bz - b.az);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(9, 1.2, len), mat);
    deck.position.set((b.ax + b.bx) / 2, WATER_LEVEL_M + 2.0, (b.az + b.bz) / 2);
    deck.rotation.y = Math.atan2(b.bx - b.ax, b.bz - b.az);
    deck.castShadow = true;
    deck.receiveShadow = true;
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.1, len), mat);
      rail.position.set(side * 4.3, 1.1, 0);
      deck.add(rail);
    }
    for (let k = 1; k < Math.max(2, Math.round(len / 18)); k++) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 1.6), mat);
      pier.position.set(0, -3, -len / 2 + (k * len) / Math.max(2, Math.round(len / 18)));
      deck.add(pier);
    }
    group.add(deck);
  }
  return group;
}

/** Farmland beyond the battlefield's edge, so a zoomed-out view does not end in a cliff. */
function buildApron(map: GameMap): THREE.Mesh {
  let sum = 0;
  let n = 0;
  for (let k = -MAP_HALF_M; k <= MAP_HALF_M; k += 256) {
    for (const [x, z] of [[k, -MAP_HALF_M], [k, MAP_HALF_M], [-MAP_HALF_M, k], [MAP_HALF_M, k]] as const) {
      sum += map.heightAt(x, z);
      n++;
    }
  }
  // four slabs around the map, none over it
  const far = MAP_SIZE_M * 4;
  const parts = [
    new THREE.PlaneGeometry(far * 2, far - MAP_HALF_M).rotateX(-Math.PI / 2).translate(0, 0, -(far + MAP_HALF_M) / 2),
    new THREE.PlaneGeometry(far * 2, far - MAP_HALF_M).rotateX(-Math.PI / 2).translate(0, 0, (far + MAP_HALF_M) / 2),
    new THREE.PlaneGeometry(far - MAP_HALF_M, MAP_SIZE_M).rotateX(-Math.PI / 2).translate(-(far + MAP_HALF_M) / 2, 0, 0),
    new THREE.PlaneGeometry(far - MAP_HALF_M, MAP_SIZE_M).rotateX(-Math.PI / 2).translate((far + MAP_HALF_M) / 2, 0, 0),
  ];
  const mesh = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ color: 0x6f7a48, roughness: 1 }));
  mesh.position.y = sum / n - 3;
  return mesh;
}

function buildWater(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(MAP_SIZE_M, MAP_SIZE_M).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({ color: 0x24404a, roughness: 0.08, metalness: 0.0, transparent: true, opacity: 0.86 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = WATER_LEVEL_M;
  mesh.receiveShadow = true;
  return mesh;
}
