// What lies in and around a collapsed building: heaps, brickwork, burnt timber, wall fragments. Plain
// sums, shared by the browser and the Godot version.

import { hash2 } from '../../core/rng';
import type { HouseStuff } from './housePlacement';
import type { Building } from './mapgen';

export type RuinPieceKind = 'bricks' | 'heap' | 'frame' | 'posts' | 'slab';
/** Size of each piece as modelled (m): x, y, z. */
export const RUIN_PIECE_SIZE: Record<RuinPieceKind, readonly [number, number, number]> = {
  bricks: [3.84, 1.21, 5.0],
  heap: [6.08, 0.9, 8.0],
  frame: [8.0, 5.17, 5.26],
  posts: [7.0, 4.37, 3.61],
  slab: [0.14, 2.72, 6.0],
};

export interface RuinPiece {
  kind: RuinPieceKind;
  /** position in the building's own frame (m), before its rotation */
  x: number;
  z: number;
  yaw: number;
  /** lean about the piece's long axis (rad) */
  tilt: number;
  sx: number;
  sy: number;
  sz: number;
  /** brightness of the piece's colours, 0..1 */
  shade: number;
  /** lies outside the walls, so it follows the ground */
  outside: boolean;
}

/**
 * Rubble, timber and wall pieces of the ruin of building `b`, `height` m tall before it fell. Of a wooden house
 * charred beams are left, of a fuel station its fallen roof.
 */
export function ruinLayout(b: Pick<Building, 'w' | 'd'>, height: number, seed: number, heaps: number, stuff: HouseStuff = 'brick'): RuinPiece[] {
  let k = 0;
  const rnd = (): number => hash2(seed, 31 + k++, 977);
  const out: RuinPiece[] = [];
  const dark = stuff === 'brick' ? 1 : 0.3;
  const piece = (kind: RuinPieceKind, x: number, z: number, yaw: number, sx: number, sy: number, sz: number, tilt = 0, outside = false): void => {
    out.push({ kind, x, z, yaw, tilt, sx, sy, sz, shade: (0.55 + rnd() * 0.35) * dark, outside });
  };
  // the fallen roof and floors fill the inside
  const nx = Math.max(1, Math.round(b.w / 10));
  const nz = Math.max(1, Math.round(b.d / 10));
  const [hx, hy, hz] = RUIN_PIECE_SIZE.heap;
  const fill = Math.min(4.5, 0.9 + height * 0.13) * (stuff === 'brick' ? 1 : stuff === 'wood' ? 0.65 : 0.3);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const turn = rnd() < 0.5 ? 0 : Math.PI;
      const x = ((i + 0.5) / nx - 0.5) * b.w;
      const z = ((j + 0.5) / nz - 0.5) * b.d;
      piece('heap', x, z, turn, ((b.w / nx) * 1.3) / hx, (fill * (0.7 + rnd() * 0.6)) / hy, ((b.d / nz) * 1.3) / hz);
    }
  }
  const alongZ = b.d >= b.w;
  const long = Math.max(b.w, b.d);
  const short = Math.min(b.w, b.d);
  if (stuff === 'fuel') {
    // the roof over the pumps lies in two sheets, each on its edge
    const [, py, pz] = RUIN_PIECE_SIZE.slab;
    for (const end of [-1, 1]) {
      const lean = 1.05 + rnd() * 0.3;
      const wide = short * 0.8;
      const along = end * long * 0.24;
      const across = (Math.sin(lean) * wide) / 2;
      piece('slab', alongZ ? across : along, alongZ ? along : -across, alongZ ? 0 : Math.PI / 2, 2.4, wide / py, (long * 0.44) / pz, lean);
    }
  } else if (height < 11 && (long < 20 || stuff === 'wood')) {
    // a house: burnt timbers or a chimney standing over the rubble
    const kind: RuinPieceKind = rnd() < (stuff === 'wood' ? 0.8 : 0.6) ? 'frame' : 'posts';
    const [px, py, pz] = RUIN_PIECE_SIZE[kind];
    const top = height * (0.5 + rnd() * 0.15);
    piece(kind, 0, 0, (alongZ ? Math.PI / 2 : 0) + (rnd() < 0.5 ? Math.PI : 0), (long * 0.9) / px, top / py, (short * 0.88) / pz);
  } else {
    // a block: fragments of inner walls left standing and some leaning
    const n = Math.min(6, 2 + Math.round((b.w * b.d) / 160));
    const [, sy, sz] = RUIN_PIECE_SIZE.slab;
    for (let i = 0; i < n; i++) {
      const across = i % 2 === 0;
      const len = Math.min(9, (across ? b.w : b.d) * (0.35 + rnd() * 0.2));
      const h = Math.min(9, height * (0.18 + rnd() * 0.2));
      piece('slab', (rnd() - 0.5) * b.w * 0.6, (rnd() - 0.5) * b.d * 0.6, across ? Math.PI / 2 : 0, 2.2, h / sy, len / sz, rnd() < 0.4 ? (rnd() - 0.5) * 1.1 : 0);
    }
  }
  // brickwork spilled out at the foot of the walls
  const n = Math.max(1, Math.round(heaps * Math.min(2, 0.6 + long / 22) * (stuff === 'brick' ? 1 : 0.4)));
  for (let i = 0; i < n; i++) {
    const side = Math.floor(rnd() * 4);
    const t = rnd() - 0.5;
    const off = 0.4 + rnd() * 1.4;
    const x = side < 2 ? t * b.w : (side === 2 ? 1 : -1) * (b.w / 2 + off);
    const z = side < 2 ? (side === 0 ? 1 : -1) * (b.d / 2 + off) : t * b.d;
    const s = 0.7 + rnd() * 0.5;
    piece('bricks', x, z, rnd() * Math.PI * 2, s, s * (0.9 + rnd() * 0.5), s, 0, true);
  }
  return out;
}
