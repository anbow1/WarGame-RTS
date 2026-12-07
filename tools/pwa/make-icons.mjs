// Generates PNG app icons in public/icons/ with plain Node (zlib + manual PNG encoding).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, '../../public/icons');

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, 'ascii');
  const body = Buffer.concat([tag, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter: None
    rgba.copy(raw, rowOff + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function inRect(x, y, x0, y0, x1, y1) {
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

function inCircle(x, y, cx, cy, r) {
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

// Normalised coordinates [-1, 1], y down. Safe zone for maskable icons is ~[-0.68, 0.68].
const HULL = [
  [-0.50, 0.14],
  [-0.44, 0.02],
  [0.28, 0.02],
  [0.44, 0.10],
  [0.46, 0.18],
  [-0.48, 0.18],
];

const TURRET = [
  [-0.32, 0.01],
  [-0.28, -0.13],
  [0.08, -0.13],
  [0.24, -0.05],
  [0.24, 0.01],
];

const TRACKS = [
  [-0.46, 0.19],
  [0.44, 0.19],
  [0.37, 0.31],
  [-0.39, 0.31],
];

function samplePixel(nx, ny) {
  // Background: dark olive gradient
  const t = Math.max(0, Math.min(1, (ny + 1) * 0.5));
  let r = Math.round(28 - t * 12);
  let g = Math.round(35 - t * 15);
  let b = Math.round(24 - t * 10);

  // Subtle inner tactical border inside maskable safe area
  const bx = Math.abs(nx);
  const by = Math.abs(ny);
  const maxB = Math.max(bx, by);
  if (maxB >= 0.72 && maxB <= 0.745) {
    r = 74;
    g = 86;
    b = 64;
  }

  // Tank silhouette (facing right)
  const inCupola = inRect(nx, ny, -0.17, -0.175, -0.04, -0.13);
  const inTurret = pointInPoly(nx, ny, TURRET);
  const inBarrel = inRect(nx, ny, 0.22, -0.085, 0.64, -0.045);
  const inEvacuator = inRect(nx, ny, 0.37, -0.098, 0.47, -0.032);
  const inMuzzle = inRect(nx, ny, 0.61, -0.095, 0.65, -0.035);
  const inHull = pointInPoly(nx, ny, HULL);
  const inTrack = pointInPoly(nx, ny, TRACKS) || inCircle(nx, ny, -0.40, 0.25, 0.06) || inCircle(nx, ny, 0.38, 0.25, 0.06);

  if (inCupola || inTurret || inBarrel || inEvacuator || inMuzzle || inHull || inTrack) {
    r = 232;
    g = 236;
    b = 223;
    // Slight darker accent on lower tracks / gap between hull and tracks
    if (inTrack) {
      r = 198;
      g = 205;
      b = 186;
    }
    // Small olive wheel hubs for clarity at large sizes
    for (const wx of [-0.30, -0.15, 0.0, 0.15, 0.30]) {
      if (inCircle(nx, ny, wx, 0.255, 0.025)) {
        r = 38;
        g = 46;
        b = 34;
      }
    }
  }

  return [r, g, b];
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const sub = 4;
  const invSub2 = 1 / (sub * sub);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let sy = 0; sy < sub; sy++) {
        const ny = ((y + (sy + 0.5) / sub) / size) * 2 - 1;
        for (let sx = 0; sx < sub; sx++) {
          const nx = ((x + (sx + 0.5) / sub) / size) * 2 - 1;
          const [r, g, b] = samplePixel(nx, ny);
          sr += r;
          sg += g;
          sb += b;
        }
      }
      const off = (y * size + x) * 4;
      rgba[off] = Math.round(sr * invSub2);
      rgba[off + 1] = Math.round(sg * invSub2);
      rgba[off + 2] = Math.round(sb * invSub2);
      rgba[off + 3] = 255;
    }
  }
  return encodePng(size, size, rgba);
}

mkdirSync(outDir, { recursive: true });
const targets = [
  ['apple-touch-icon.png', 180],
  ['icon-192.png', 192],
  ['icon-512.png', 512],
];
for (const [name, size] of targets) {
  const png = renderIcon(size);
  writeFileSync(resolve(outDir, name), png);
  console.log(`${name}: ${size}x${size} (${png.length} bytes)`);
}
