// The strip-field pattern as exact geometry. cropIndexAt (groundColor.ts) says which crop a point
// has; this file also says how far the point is from the nearest field border, so the terrain
// shader can draw a crisp edge with a grass headland, and the bush placer can put a hedge on the
// border line. The GLSL below is a line-for-line port of fieldInfo (uint hash included); the TS
// side is the reference the tests check.

// sRGB colours, late August in Central Europe
export const CROPS: [number, number, number][] = [
  [176, 158, 102], // ripe wheat
  [158, 144, 100], // stubble
  [102, 113, 64], // maize / beet, green
  [118, 127, 74], // second-cut clover
  [104, 88, 64], // ploughed
  [150, 138, 84], // barley stubble
  [90, 106, 60], // potatoes
];
/** which photo layer family each crop (index into CROPS) gets: 0 grass, 1 dry, 3 mud */
export const CROP_FAMILY = [1, 1, 0, 0, 3, 1, 0];
/** index of the ploughed crop (furrows) */
export const CROP_PLOUGHED = 4;

/**
 * Integer hash to [0,1) written the way GLSL ES 3.0 does it: 32-bit unsigned multiplies and
 * logical shifts, and only the top 24 bits kept so a float32 holds the result exactly. Differs
 * from hash2 (core/rng) by less than 2^-24.
 */
export function hashU(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041)) >>> 0;
  h = Math.imul((h ^ (h >>> 13)) >>> 0, 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return (h >>> 8) / 16777216;
}

/** Headland (grass strip on a field border): total width in metres, 1.5 .. 3. */
export const HEADLAND_MIN_M = 1.5;
export const HEADLAND_VAR_M = 1.5;
/** half width of the headland on region borders */
const REGION_HALF_M = 1.1;

export interface FieldInfo {
  /** index into CROPS */
  crop: number;
  /** distance to the nearest field border (m) */
  dist: number;
  /** 0 border between strips, 1 border between pieces of a strip, 2 region border */
  borderKind: 0 | 1 | 2;
  /** half width of that border's headland (m) */
  halfW: number;
  /** id of the nearest border line (strip index, or strip * 7 + piece) */
  lineIndex: number;
  /** v (kind 0) or u (kind 1) of the nearest border line, in the region's rotated frame */
  lineAt: number;
  /** rotated frame of the region: u along the strips, v across them */
  u: number;
  v: number;
  ca: number;
  sa: number;
  strip: number;
  /** v from the start of the strip */
  vIn: number;
  /** per strip hash (also the strip's piece length factor) */
  stripH: number;
  /** ri * 131 + rj, the region key used by the hashes */
  regionKey: number;
}

/** Everything about a point's field. Same maths as the shader's tkField. */
export function fieldInfo(x: number, z: number, seed: number): FieldInfo {
  const region = 700;
  const fx = x / region + Math.sin(z / 900) * 0.4;
  const fz = z / region + Math.sin(x / 800) * 0.4;
  const ri = Math.floor(fx);
  const rj = Math.floor(fz);
  // distance to the (sine-warped) region borders, to first order
  const gx = Math.hypot(1 / region, (0.4 * Math.cos(z / 900)) / 900);
  const gz = Math.hypot(1 / region, (0.4 * Math.cos(x / 800)) / 800);
  const fr = fx - ri;
  const fs = fz - rj;
  const dReg = Math.min(Math.min(fr, 1 - fr) / gx, Math.min(fs, 1 - fs) / gz);
  const angle = hashU(ri, rj, seed + 1) * Math.PI;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const u = x * ca + z * sa;
  const v = -x * sa + z * ca;
  const width = 25 + hashU(ri, rj, seed + 2) * 35;
  const sf = Math.floor(v / width);
  const stripH = hashU(sf, ri * 31 + rj, seed + 4);
  const len = 150 + stripH * 250;
  const pf = Math.floor(u / len);
  const regionKey = ri * 131 + rj;
  const crop = Math.floor(hashU(sf * 7 + pf, regionKey, seed + 5) * CROPS.length);
  const vIn = v - sf * width;
  const uIn = u - pf * len;
  const dv = Math.min(vIn, width - vIn);
  const du = Math.min(uIn, len - uIn);
  let borderKind: 0 | 1 | 2 = 2;
  let dist = dReg;
  if (dv < dist) {
    dist = dv;
    borderKind = 0;
  }
  if (du < dist) {
    dist = du;
    borderKind = 1;
  }
  let halfW = REGION_HALF_M;
  let lineIndex = 0;
  let lineAt = 0;
  if (borderKind === 0) {
    const L = vIn < width / 2 ? sf : sf + 1;
    halfW = (HEADLAND_MIN_M + HEADLAND_VAR_M * hashU(L, ri * 31 + rj, seed + 81)) * 0.5;
    lineIndex = L;
    lineAt = L * width;
  } else if (borderKind === 1) {
    const P = uIn < len / 2 ? pf : pf + 1;
    lineIndex = sf * 7 + P;
    halfW = (HEADLAND_MIN_M + HEADLAND_VAR_M * hashU(lineIndex, regionKey, seed + 82)) * 0.5;
    lineAt = P * len;
  }
  return { crop, dist, borderKind, halfW, lineIndex, lineAt, u, v, ca, sa, strip: sf, vIn, stripH, regionKey };
}

/** Share of strip borders that carry a hedge (in runs), and of piece borders. */
export const HEDGE_STRIP_SHARE = 0.2;
export const HEDGE_PIECE_SHARE = 0.1;

/**
 * Does the border stretch next to this point carry a hedge? Strip borders are cut into runs of
 * 40..150 m along the strip, each run on or off; a piece border (across one strip, 25..60 m) is
 * on or off as a whole. Region borders never have one.
 */
export function hedgeOn(info: FieldInfo, seed: number): boolean {
  if (info.borderKind === 0) {
    const runLen = 40 + 110 * hashU(info.lineIndex, info.regionKey, seed + 84);
    const run = Math.floor(info.u / runLen);
    return hashU(info.lineIndex * 977 + run, info.regionKey, seed + 85) < HEDGE_STRIP_SHARE;
  }
  if (info.borderKind === 1) return hashU(info.lineIndex, info.regionKey, seed + 86) < HEDGE_PIECE_SHARE;
  return false;
}

/**
 * Moves a point onto the centre line of the nearest hedged field border (`across` metres to the
 * side of it). Null when no hedged border is within `maxDist`.
 */
export function hedgeSnap(x: number, z: number, seed: number, maxDist = 4.5, across = 0): { x: number; z: number } | null {
  const f = fieldInfo(x, z, seed);
  if (f.borderKind === 2 || f.dist > maxDist || !hedgeOn(f, seed)) return null;
  const u = f.borderKind === 1 ? f.lineAt + across : f.u;
  const v = f.borderKind === 0 ? f.lineAt + across : f.v;
  return { x: u * f.ca - v * f.sa, z: u * f.sa + v * f.ca };
}

// ---------------------------------------------------------------------------------------------
// GLSL

/** Shader code: hash, field geometry and the crop uniforms. Needs `uniform int tkSeed`. */
export const FIELD_GLSL = /* glsl */ `
uniform int tkSeed;
uniform vec3 tkCrops[${CROPS.length}];
float tkHash(int x, int y, int s) {
  uint h = uint(x) * 374761393u ^ uint(y) * 668265263u ^ uint(s) * 1442695041u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  h ^= h >> 16u;
  return float(h >> 8u) / 16777216.0;
}
// crop, distance to the nearest field border (m), half width of its headland (m), v inside the
// strip (m) and the strip's hash
void tkField(vec2 p, int seed, out int crop, out float dist, out float halfW, out float vIn, out float stripH) {
  float fx = p.x / 700.0 + sin(p.y / 900.0) * 0.4;
  float fz = p.y / 700.0 + sin(p.x / 800.0) * 0.4;
  int ri = int(floor(fx));
  int rj = int(floor(fz));
  float gx = length(vec2(1.0 / 700.0, 0.4 * cos(p.y / 900.0) / 900.0));
  float gz = length(vec2(1.0 / 700.0, 0.4 * cos(p.x / 800.0) / 800.0));
  float fr = fx - float(ri);
  float fs = fz - float(rj);
  float dReg = min(min(fr, 1.0 - fr) / gx, min(fs, 1.0 - fs) / gz);
  float ang = tkHash(ri, rj, seed + 1) * 3.14159265358979;
  float ca = cos(ang);
  float sa = sin(ang);
  float u = p.x * ca + p.y * sa;
  float v = -p.x * sa + p.y * ca;
  float width = 25.0 + tkHash(ri, rj, seed + 2) * 35.0;
  float sf = floor(v / width);
  int strip = int(sf);
  int rk = ri * 31 + rj;
  stripH = tkHash(strip, rk, seed + 4);
  float len = 150.0 + stripH * 250.0;
  float pf = floor(u / len);
  int piece = int(pf);
  crop = min(int(floor(tkHash(strip * 7 + piece, ri * 131 + rj, seed + 5) * ${CROPS.length}.0)), ${CROPS.length - 1});
  vIn = v - sf * width;
  float uIn = u - pf * len;
  float dv = min(vIn, width - vIn);
  float du = min(uIn, len - uIn);
  dist = dReg;
  halfW = ${REGION_HALF_M.toFixed(2)};
  int kind = 2;
  if (dv < dist) { dist = dv; kind = 0; }
  if (du < dist) { dist = du; kind = 1; }
  if (kind == 0) {
    int L = vIn < width * 0.5 ? strip : strip + 1;
    halfW = (${HEADLAND_MIN_M.toFixed(2)} + ${HEADLAND_VAR_M.toFixed(2)} * tkHash(L, rk, seed + 81)) * 0.5;
  } else if (kind == 1) {
    int P = uIn < len * 0.5 ? piece : piece + 1;
    halfW = (${HEADLAND_MIN_M.toFixed(2)} + ${HEADLAND_VAR_M.toFixed(2)} * tkHash(strip * 7 + P, ri * 131 + rj, seed + 82)) * 0.5;
  }
}`;
