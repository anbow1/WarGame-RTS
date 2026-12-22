// Dashed centre lines on the town streets: small quads laid on the terrain, one mesh per 700 m
// cell, drawn only near the camera. They stop short of junctions.

import * as THREE from 'three';
import type { GameMap } from '../map/gameMap';

const DASH_M = 2.2;
const GAP_M = 4;
const WIDTH_M = 0.13;
const CELL_M = 700;
/** a dash keeps this far (m) from any other road's centre line */
const JUNCTION_M = 9;
const LIFT_M = 0.05;

export interface Dash {
  x: number;
  z: number;
  /** unit direction along the street */
  fx: number;
  fz: number;
}

export function placeDashes(map: GameMap): Dash[] {
  const out: Dash[] = [];
  // road points every few metres in a coarse hash, for the junction test
  const near = new Map<string, [number, number, number][]>();
  map.roads.forEach((road, ri) => {
    for (let k = 1; k < road.length; k++) {
      const [ax, az] = road[k - 1]!;
      const [bx, bz] = road[k]!;
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 4));
      for (let i = 0; i <= n; i++) {
        const x = ax + ((bx - ax) * i) / n;
        const z = az + ((bz - az) * i) / n;
        const key = `${Math.floor(x / 12)},${Math.floor(z / 12)}`;
        const l = near.get(key);
        if (l) l.push([x, z, ri]);
        else near.set(key, [[x, z, ri]]);
      }
    }
  });
  const junction = (x: number, z: number, own: number): boolean => {
    const i = Math.floor(x / 12);
    const j = Math.floor(z / 12);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      for (const [px, pz, ri] of near.get(`${i + a},${j + b}`) ?? []) if (ri !== own && Math.hypot(px - x, pz - z) < JUNCTION_M) return true;
    }
    return false;
  };
  for (let ri = map.streetStart; ri < map.roads.length; ri++) {
    const road = map.roads[ri]!;
    let next = GAP_M;
    let along = 0;
    for (let k = 1; k < road.length; k++) {
      const [ax, az] = road[k - 1]!;
      const [bx, bz] = road[k]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      const fx = (bx - ax) / len;
      const fz = (bz - az) / len;
      // only dashes that fit into this straight piece, so none cuts a corner
      while (next + DASH_M / 2 < along + len) {
        const d = next - along;
        if (d > DASH_M / 2) {
          const x = ax + fx * d;
          const z = az + fz * d;
          if (map.heightAt(x, z) > 0.6 && !junction(x, z, ri)) out.push({ x, z, fx, fz });
        }
        next += DASH_M + GAP_M;
      }
      along += len;
      next = Math.max(next, along);
    }
  }
  return out;
}

export class RoadMarks {
  readonly group = new THREE.Group();

  constructor(map: GameMap, private readonly distance: number) {
    const cells = new Map<string, Dash[]>();
    for (const d of placeDashes(map)) {
      const k = `${Math.floor(d.x / CELL_M)},${Math.floor(d.z / CELL_M)}`;
      const l = cells.get(k);
      if (l) l.push(d);
      else cells.set(k, [d]);
    }
    const mat = new THREE.MeshStandardMaterial({ color: 0x9a9a92, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    for (const dashes of cells.values()) {
      const pos = new Float32Array(dashes.length * 12);
      const nor = new Float32Array(dashes.length * 12);
      const idx: number[] = [];
      dashes.forEach((d, i) => {
        const hl = DASH_M / 2;
        const hw = WIDTH_M / 2;
        [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].forEach(([a, b], k) => {
          const x = d.x + d.fx * a! + d.fz * b!;
          const z = d.z + d.fz * a! - d.fx * b!;
          pos.set([x, map.heightAt(x, z) + LIFT_M, z], i * 12 + k * 3);
          nor.set([0, 1, 0], i * 12 + k * 3);
        });
        idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
  }

  cull(cam: THREE.Vector3): void {
    for (const o of this.group.children) {
      const s = (o as THREE.Mesh).geometry.boundingSphere!;
      o.visible = s.center.distanceTo(cam) - s.radius < this.distance;
    }
  }
}
