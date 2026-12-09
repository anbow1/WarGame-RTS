// Roads as a distance field for the terrain shader. One RGBA8 texture over the whole map
// (4 m per texel) carries everything the shader needs besides the photo layers:
//   R  distance to the nearest road centre line, 0..16 m in 1/16 m steps
//   G  kind of that road: 0 country road, 255 town street
//   B  cultivated field mask (see makeGroundCanvas), softly blurred
//   A  bridge deck mask (soft edge at 4.5 m from the bridge axis)
// The shader rebuilds a crisp road from the linearly filtered distance.

import { MAP_HALF_M, MAP_SIZE_M } from '../config';
import type { GameMap } from '../map/gameMap';

export const ROAD_MAX_D = 16;

export interface RoadSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** 0 country road, 1 town street */
  kind: 0 | 1;
}

/** A country road within this share of a town's radius counts as a town street (asphalt). */
const TOWN_ROAD_SHARE = 0.7;

/** Every road piece with its kind. Town streets are the polylines map.streetStart.. ; the main roads inside towns count too. */
export function roadSegments(map: GameMap): RoadSeg[] {
  const towns = map.settlements.filter((s) => s.kind !== 'village');
  const out: RoadSeg[] = [];
  map.roads.forEach((road, ri) => {
    const street = ri >= map.streetStart;
    for (let k = 1; k < road.length; k++) {
      const [ax, az] = road[k - 1]!;
      const [bx, bz] = road[k]!;
      let kind: 0 | 1 = street ? 1 : 0;
      if (!street) {
        const mx = (ax + bx) / 2;
        const mz = (az + bz) / 2;
        for (const t of towns) {
          if (Math.hypot(mx - t.x, mz - t.z) < t.r * TOWN_ROAD_SHARE) {
            kind = 1;
            break;
          }
        }
      }
      out.push({ ax, az, bx, bz, kind });
    }
  });
  return out;
}

function distToSeg(px: number, pz: number, s: { ax: number; az: number; bx: number; bz: number }): number {
  const dx = s.bx - s.ax;
  const dz = s.bz - s.az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - s.ax) * dx + (pz - s.az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (s.ax + dx * t), pz - (s.az + dz * t));
}

/**
 * RGBA bytes (n * n * 4): R distance to the nearest segment (0..16 m), G its kind, B and A zero.
 * Texel (i, j) is centred at (-sizeM/2 + (i + 0.5) * sizeM / n, same for z).
 */
export function rasteriseRoadSdf(segs: RoadSeg[], n: number, sizeM = MAP_SIZE_M, maxD = ROAD_MAX_D): Uint8Array {
  const texel = sizeM / n;
  const half = sizeM / 2;
  const best = new Float32Array(n * n).fill(maxD);
  const kindOf = new Uint8Array(n * n);
  for (const s of segs) {
    const i0 = Math.max(0, Math.floor((Math.min(s.ax, s.bx) - maxD + half) / texel - 0.5));
    const i1 = Math.min(n - 1, Math.ceil((Math.max(s.ax, s.bx) + maxD + half) / texel - 0.5));
    const j0 = Math.max(0, Math.floor((Math.min(s.az, s.bz) - maxD + half) / texel - 0.5));
    const j1 = Math.min(n - 1, Math.ceil((Math.max(s.az, s.bz) + maxD + half) / texel - 0.5));
    for (let j = j0; j <= j1; j++) {
      const z = -half + (j + 0.5) * texel;
      for (let i = i0; i <= i1; i++) {
        const x = -half + (i + 0.5) * texel;
        const d = distToSeg(x, z, s);
        const k = j * n + i;
        if (d < best[k]!) {
          best[k] = d;
          kindOf[k] = s.kind;
        } else if (d === best[k]! && s.kind === 1) kindOf[k] = 1;
      }
    }
  }
  const out = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) {
    out[k * 4] = Math.round((best[k]! / maxD) * 255);
    out[k * 4 + 1] = kindOf[k]! * 255;
  }
  return out;
}

/** Writes the bridge mask into the A channel: 255 within 3 m of a bridge axis, falling to 0 at 6 m. */
export function stampBridgeMask(rgba: Uint8Array, bridges: GameMap['bridges'], n: number, sizeM = MAP_SIZE_M): void {
  const texel = sizeM / n;
  const half = sizeM / 2;
  for (const b of bridges) {
    const pad = 6;
    const i0 = Math.max(0, Math.floor((Math.min(b.ax, b.bx) - pad + half) / texel - 0.5));
    const i1 = Math.min(n - 1, Math.ceil((Math.max(b.ax, b.bx) + pad + half) / texel - 0.5));
    const j0 = Math.max(0, Math.floor((Math.min(b.az, b.bz) - pad + half) / texel - 0.5));
    const j1 = Math.min(n - 1, Math.ceil((Math.max(b.az, b.bz) + pad + half) / texel - 0.5));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = distToSeg(-half + (i + 0.5) * texel, -half + (j + 0.5) * texel, b);
        const a = Math.round(255 * Math.min(1, Math.max(0, (6 - d) / 3)));
        const k = (j * n + i) * 4 + 3;
        if (a > rgba[k]!) rgba[k] = a;
      }
    }
  }
}

/** Decoded distance (m) of one RGBA texel. */
export function sdfDistance(rgba: Uint8Array, k: number, maxD = ROAD_MAX_D): number {
  return (rgba[k * 4]! / 255) * maxD;
}

/** The whole auxiliary texture: road distance and kind, field mask, bridge mask. `field` is n*n bytes. */
export function makeAuxData(map: GameMap, field: Uint8Array, n: number): Uint8Array {
  const out = rasteriseRoadSdf(roadSegments(map), n);
  stampBridgeMask(out, map.bridges, n);
  for (let k = 0; k < n * n; k++) out[k * 4 + 2] = field[k]!;
  return out;
}

/**
 * Minimap picture: the terrain colour map with roads and bridges stroked on top (the terrain
 * itself draws roads in the shader, so its colour map has none).
 */
export function makeMinimapCanvas(map: GameMap, ground: HTMLCanvasElement, size = 1024): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(ground, 0, 0, size, size);
  const texel = MAP_SIZE_M / size;
  const toPx = (v: number) => ((v + MAP_HALF_M) / MAP_SIZE_M) * size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const stroke = (width: number, colour: string) => {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width / texel;
    for (const road of map.roads) {
      ctx.beginPath();
      road.forEach(([x, z], k) => (k === 0 ? ctx.moveTo(toPx(x), toPx(z)) : ctx.lineTo(toPx(x), toPx(z))));
      ctx.stroke();
    }
  };
  stroke(13, 'rgb(118, 110, 90)');
  stroke(8, 'rgb(96, 90, 78)');
  ctx.strokeStyle = 'rgb(150, 148, 140)';
  ctx.lineWidth = 9 / texel;
  for (const b of map.bridges) {
    ctx.beginPath();
    ctx.moveTo(toPx(b.ax), toPx(b.az));
    ctx.lineTo(toPx(b.bx), toPx(b.bz));
    ctx.stroke();
  }
  return canvas;
}
