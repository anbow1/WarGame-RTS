// Static scenery: woods, lone trees and orchards (forestView.ts), the houses of the villages merged into one mesh, bridges
// and the river surface.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from '../../core/rng';
import { MAP_HALF_M, MAP_SIZE_M, WATER_LEVEL_M } from '../config';
import type { GameMap } from '../map/gameMap';
import { ForestView, type ForestQuality } from './forestView';
import type { RtsQuality } from './scene';

export class WorldView {
  readonly group = new THREE.Group();
  readonly forest: ForestView;

  constructor(map: GameMap, quality: RtsQuality) {
    this.forest = new ForestView(map, forestQuality(quality));
    this.group.add(this.forest.group, buildHouses(map), buildBridges(map), buildWater(), buildApron(map));
  }

  setQuality(q: RtsQuality): void {
    this.forest.setQuality(forestQuality(q));
  }

  /** Streams the woods' levels of detail around the camera; `distance` is the camera's view distance. */
  update(cam: THREE.Vector3, viewDist: number): void {
    this.forest.update(cam, viewDist);
  }
}

function forestQuality(q: RtsQuality): ForestQuality {
  return { treeFull: q.treeFull, treeLite: q.treeLite, treeDistance: q.treeDistance, shadows: q.shadows };
}

const UP = new THREE.Vector3(0, 1, 0);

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
