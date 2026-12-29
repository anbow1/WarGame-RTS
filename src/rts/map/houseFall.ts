// How a house falls apart into a few pieces of its own walls and roof and how each of them moves: plain
// sums without three.js. The same idea as godot/house_damage.gd with fewer, larger pieces.

/** Radius (m) of the hole a blast of this size makes in a wall; the smallest only chip it. */
export function holeRadius(size: number, tall: number): number {
  return Math.min(size < 0.65 ? 0.3 : Math.max(0.5, Math.min(2.6, 0.35 + size * 0.42)), tall * 0.3);
}

export interface Hole {
  x: number;
  y: number;
  z: number;
  r: number;
}

/** Adds a hole; another shell into the same place widens it, and past `most` the smallest one goes. */
export function pierce(holes: Hole[], h: Hole, most: number, tall: number): void {
  for (const o of holes) {
    if (Math.hypot(o.x - h.x, o.y - h.y, o.z - h.z) >= Math.max(o.r, h.r) * 1.1) continue;
    o.r = Math.min(Math.sqrt(o.r * o.r + h.r * h.r * 0.5), tall * 0.34);
    return;
  }
  if (holes.length >= most) {
    let least = 0;
    for (let i = 1; i < holes.length; i++) if (holes[i]!.r < holes[least]!.r) least = i;
    holes.splice(least, 1);
  }
  holes.push(h);
}

/** The house in its own metres: walls from `minX..maxX` and `minZ..maxZ`, `tall` above the ground. */
export interface HouseBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  tall: number;
}

export interface FallPiece {
  /** which cell of the grid it is cut out of */
  i: number;
  j: number;
  k: number;
  /** its middle (m, in the house's own axes) and reach */
  x: number;
  y: number;
  z: number;
  reach: number;
  /** moves after so many seconds; speed (m/s) and turning (rad/s) */
  wait: number;
  vx: number;
  vy: number;
  vz: number;
  sx: number;
  sy: number;
  sz: number;
  /** where it is now, how far it has turned, and when it came down (-1: still falling) */
  px: number;
  py: number;
  pz: number;
  ax: number;
  ay: number;
  az: number;
  down: number;
  gone: boolean;
}

export interface HouseFall {
  grid: [number, number, number];
  cell: [number, number, number];
  low: [number, number, number];
  pieces: FallPiece[];
  age: number;
  /** the mass comes down about now (s) */
  lands: number;
}

/** Buildings taller than this sink storey by storey instead of being blown apart. */
export const BLOCK_M = 11;
/** a little slower than a free fall: the walls hold on to each other */
const DROP = 8.2;
/** a piece on the ground breaks up under the dust in so many seconds */
const SETTLE_S = 1.3;

/**
 * Cuts the house up. `side` points from its middle to where the last blow came from (0, 0 when not
 * known); `most` is the largest number of pieces along any side. `thrown`: a filling station, whose roof is
 * thrown up whole and comes down in sheets.
 */
export function breakUp(box: HouseBox, side: { x: number; z: number }, most: number, rnd: () => number, thrown = false): HouseFall {
  const w = box.maxX - box.minX;
  const d = box.maxZ - box.minZ;
  const size = Math.max(2.4, Math.min(4.6, box.tall * 0.3));
  const n = (m: number) => Math.max(2, Math.min(most, Math.round(m / size)));
  const grid: [number, number, number] = [n(w), n(box.tall), n(d)];
  const cell: [number, number, number] = [w / grid[0], box.tall / grid[1], d / grid[2]];
  const cx = (box.minX + box.maxX) / 2;
  const cz = (box.minZ + box.maxZ) / 2;
  const far = Math.hypot(side.x, side.z);
  const hit = far > 0.5 ? { x: side.x / far, z: side.z / far } : null;
  const block = box.tall > BLOCK_M;
  const spread = (s: number) => (rnd() - 0.5) * 2 * s;
  const pieces: FallPiece[] = [];
  for (let i = 0; i < grid[0]; i++) for (let j = 0; j < grid[1]; j++) for (let k = 0; k < grid[2]; k++) {
    // nothing but air inside, below the roof
    if (i > 0 && i < grid[0] - 1 && k > 0 && k < grid[2] - 1 && j < grid[1] - 1) continue;
    const x = box.minX + (i + 0.5) * cell[0];
    const y = (j + 0.5) * cell[1];
    const z = box.minZ + (k + 0.5) * cell[2];
    const out = Math.hypot(x - cx, z - cz);
    const ox = out > 0.2 ? (x - cx) / out : 0;
    const oz = out > 0.2 ? (z - cz) / out : 0;
    const rim = Math.min(1, out / (Math.hypot(w, d) * 0.35));
    const near = hit ? Math.max(0, ox * hit.x + oz * hit.z) : 0.5;
    const high = j / Math.max(1, grid[1] - 1);
    const p: FallPiece = {
      i, j, k, x, y, z, reach: Math.hypot(...cell) / 2, wait: 0, vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0,
      px: x, py: y, pz: z, ax: 0, ay: 0, az: 0, down: -1, gone: false,
    };
    if (thrown) {
      const push = rim * (2 + rnd() * 4);
      p.wait = rnd() * 0.15;
      p.vx = ox * push + spread(1.5);
      p.vz = oz * push + spread(1.5);
      p.vy = (4 + rnd() * 7) * (0.25 + 0.75 * high);
    } else if (block) {
      // a block sinks as a whole, storey after storey, leaning to the side that was struck
      p.wait = 0.1 * (1 - near) + 0.16 * j + rnd() * 0.08;
      p.vx = (hit?.x ?? 0) * high * 1.3 + ox * rim * 0.5 + spread(0.3);
      p.vz = (hit?.z ?? 0) * high * 1.3 + oz * rim * 0.5 + spread(0.3);
    } else {
      // the wall that was struck is blown out, the roof falls in, the rest follows
      const push = near * rim * (2 + rnd() * 2.5) - 0.7 * high;
      p.wait = 0.34 * (1 - near) + 0.12 * high + rnd() * 0.12;
      p.vx = ox * push + spread(0.4);
      p.vz = oz * push + spread(0.4);
      p.vy = near * rnd() * 2.6;
    }
    // tips over outwards where it is thrown, inwards elsewhere
    const tip = (near > 0.3 ? 1 : -1) * (0.25 + rnd() * 0.65) * (block ? 0.45 : 1) * (0.4 + rim);
    p.sx = oz * tip + spread(0.3);
    p.sy = spread(0.2);
    p.sz = -ox * tip + spread(0.3);
    pieces.push(p);
  }
  return { grid, cell, low: [box.minX, 0, box.minZ], pieces, age: 0, lands: 0.25 + Math.sqrt((2 * box.tall * 0.55) / DROP) };
}

/** Moves the pieces on by `dt` seconds of battle; false once nothing is left of them. */
export function stepFall(f: HouseFall, dt: number): boolean {
  f.age += dt;
  let left = false;
  for (const p of f.pieces) {
    if (p.gone) continue;
    left = true;
    if (f.age < p.wait) continue;
    p.px += p.vx * dt;
    p.py += p.vy * dt;
    p.pz += p.vz * dt;
    if (p.down < 0) {
      p.vy -= DROP * dt;
      p.ax += p.sx * dt;
      p.ay += p.sy * dt;
      p.az += p.sz * dt;
      if (p.py < p.reach * 0.45) {
        p.down = f.age;
        p.vx *= 0.25;
        p.vy = -p.reach * 1.1;
        p.vz *= 0.25;
      }
    } else if (f.age - p.down > SETTLE_S) p.gone = true;
  }
  return left;
}
