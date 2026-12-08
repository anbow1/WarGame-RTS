// The terrain's colour map (4 m per texel over the whole 8 km map): a patchwork of strip fields
// in late summer, meadows in the river valley, woodland floor, village gardens, then roads and
// bridges stroked on top. Also serves as the minimap's base picture.

import { hash2 } from '../../core/rng';
import { MAP_HALF_M, MAP_SIZE_M } from '../config';
import { COVER, type GameMap } from '../map/gameMap';

export const GROUND_TEX = 2048;

// sRGB colours, late August in Central Europe
const CROPS: [number, number, number][] = [
  [178, 160, 98], // ripe wheat
  [160, 146, 96], // stubble
  [112, 132, 64], // maize / beet, green
  [128, 146, 72], // second-cut clover
  [104, 88, 64], // ploughed
  [150, 138, 84], // barley stubble
  [96, 124, 60], // potatoes
];
const MEADOW: [number, number, number] = [104, 132, 66];
const FOREST_FLOOR: [number, number, number] = [52, 66, 38];
const GARDEN: [number, number, number] = [98, 116, 70];
const MUD: [number, number, number] = [92, 84, 64];

export function makeGroundCanvas(map: GameMap): HTMLCanvasElement {
  const n = GROUND_TEX;
  const canvas = document.createElement('canvas');
  canvas.width = n;
  canvas.height = n;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(n, n);
  const px = img.data;
  const texel = MAP_SIZE_M / n;
  const seed = map.seed;
  for (let j = 0; j < n; j++) {
    const z = -MAP_HALF_M + (j + 0.5) * texel;
    for (let i = 0; i < n; i++) {
      const x = -MAP_HALF_M + (i + 0.5) * texel;
      const cover = map.coverAt(x, z);
      let c: [number, number, number];
      let shade = 1;
      if (cover === COVER.FOREST) {
        c = FOREST_FLOOR;
        shade = 0.85 + hash2(i >> 1, j >> 1, seed) * 0.3;
      } else if (cover === COVER.TOWN) {
        c = hash2(i >> 2, j >> 2, seed + 3) < 0.25 ? [120, 116, 104] : GARDEN;
        shade = 0.9 + hash2(i, j, seed) * 0.2;
      } else if (cover === COVER.WATER || cover === COVER.SHALLOW) {
        c = MUD;
      } else {
        const valley = map.river.distance(x, z) < 320;
        c = valley ? MEADOW : fieldColour(x, z, seed);
        // headlands and furrows
        shade = 0.93 + hash2(i, j, seed + 9) * 0.1;
        const slope = map.slopeAt(x, z);
        if (slope > 0.3) {
          c = MEADOW;
          shade *= 0.85;
        }
      }
      const k = (j * n + i) * 4;
      px[k] = Math.min(255, c[0] * shade);
      px[k + 1] = Math.min(255, c[1] * shade);
      px[k + 2] = Math.min(255, c[2] * shade);
      px[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // roads and bridges as smooth strokes
  const toPx = (v: number) => ((v + MAP_HALF_M) / MAP_SIZE_M) * n;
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

/**
 * Strip fields: each ~700 m region has its own furrow direction; strips 25–60 m wide are cut
 * into lengths of 150–400 m and each piece gets a crop.
 */
function fieldColour(x: number, z: number, seed: number): [number, number, number] {
  return CROPS[cropIndexAt(x, z, seed)]!;
}

export function cropIndexAt(x: number, z: number, seed: number): number {
  const region = 700;
  const ri = Math.floor(x / region + Math.sin(z / 900) * 0.4);
  const rj = Math.floor(z / region + Math.sin(x / 800) * 0.4);
  const angle = hash2(ri, rj, seed + 1) * Math.PI;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const u = x * ca + z * sa;
  const v = -x * sa + z * ca;
  const width = 25 + hash2(ri, rj, seed + 2) * 35;
  const strip = Math.floor(v / width);
  const len = 150 + hash2(strip, ri * 31 + rj, seed + 4) * 250;
  const piece = Math.floor(u / len);
  const h = hash2(strip * 7 + piece, ri * 131 + rj, seed + 5);
  return Math.floor(h * CROPS.length);
}

// which photo layer family each crop (index into CROPS) gets: 0 grass, 1 dry, 3 mud
const CROP_FAMILY = [1, 1, 0, 0, 3, 1, 0];

export const SPLAT_TEX = 1024;

export interface SplatInput {
  cover: number;
  /** index into the crop list, or -1 when the cell is not a field */
  crop: number;
  slope: number;
}

/**
 * Photo-layer weights of one ground cell: [grass, dry, forest, rock], each 0..1, sum <= 1.
 * Mud is whatever is left over (1 - sum), so water beds and ploughed land end up as mud.
 */
export function splatWeights(inp: SplatInput): [number, number, number, number] {
  let g = 0;
  let d = 0;
  let f = 0;
  if (inp.cover === COVER.FOREST) f = 1;
  else if (inp.cover === COVER.TOWN) g = 0.9;
  else if (inp.cover === COVER.WATER || inp.cover === COVER.SHALLOW) {
    /* all mud */
  } else if (inp.crop < 0 || inp.slope > 0.3) g = 1;
  else {
    const fam = CROP_FAMILY[inp.crop]!;
    if (fam === 0) g = 1;
    else if (fam === 1) d = 1;
  }
  const t = Math.min(1, Math.max(0, (inp.slope - 0.35) / 0.25));
  const rock = t * t * (3 - 2 * t);
  const keep = 1 - rock;
  return [g * keep, d * keep, f * keep, rock];
}

/**
 * Splat map (8 m per texel, RGBA bytes, not premultiplied, so it is raw data and not a canvas):
 * R grass, G dry, B forest floor, A rock. Cells are sampled at jittered positions and the result
 * is blurred, so borders are soft and not ruler-straight.
 */
export function makeSplatData(map: GameMap): Uint8Array {
  const n = SPLAT_TEX;
  const texel = MAP_SIZE_M / n;
  const seed = map.seed;
  const w = new Float32Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = -MAP_HALF_M + (i + 0.5) * texel + (hash2(i, j, seed + 21) - 0.5) * texel * 1.6;
      const z = -MAP_HALF_M + (j + 0.5) * texel + (hash2(i, j, seed + 22) - 0.5) * texel * 1.6;
      const cover = map.coverAt(x, z);
      const open = cover !== COVER.FOREST && cover !== COVER.TOWN && cover !== COVER.WATER && cover !== COVER.SHALLOW;
      const valley = open && map.river.distance(x, z) < 320;
      const r = splatWeights({
        cover,
        crop: open && !valley ? cropIndexAt(x, z, seed) : -1,
        slope: open || cover === COVER.FOREST ? map.slopeAt(x, z) : 0,
      });
      const k = (j * n + i) * 4;
      w[k] = r[0];
      w[k + 1] = r[1];
      w[k + 2] = r[2];
      w[k + 3] = r[3];
    }
  }
  const out = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const acc = [0, 0, 0, 0];
      let wt = 0;
      for (let dj = -1; dj <= 1; dj++) {
        const jj = Math.min(n - 1, Math.max(0, j + dj));
        for (let di = -1; di <= 1; di++) {
          const ii = Math.min(n - 1, Math.max(0, i + di));
          const kw = di === 0 && dj === 0 ? 4 : di === 0 || dj === 0 ? 2 : 1;
          const k = (jj * n + ii) * 4;
          for (let c = 0; c < 4; c++) acc[c]! += w[k + c]! * kw;
          wt += kw;
        }
      }
      const k = (j * n + i) * 4;
      for (let c = 0; c < 4; c++) out[k + c] = Math.round((acc[c]! / wt) * 255);
    }
  }
  return out;
}
