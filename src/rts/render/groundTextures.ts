// Photo ground textures (CC0, Poly Haven) loaded into two texture arrays: colour and normals.
// Layer order: grass, dry, forest, mud, rock, meadow, track (country roads), asphalt (town streets).

import * as THREE from 'three';

export type GroundMode = 'full' | 'lite' | 'flat';

export const GROUND_LAYERS = ['grass', 'dry', 'forest', 'mud', 'rock', 'meadow', 'track', 'asphalt'] as const;

export interface GroundTextures {
  col: THREE.DataArrayTexture;
  /** null on 'lite' */
  nrm: THREE.DataArrayTexture | null;
  /** average linear colour of each colour layer */
  mean: THREE.Vector3[];
}

/** 1x1 grey stand-in so the shader's samplers are valid before the images arrive. */
export function makePlaceholderArray(): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(new Uint8Array(4 * GROUND_LAYERS.length).fill(128), 1, 1, GROUND_LAYERS.length);
  t.needsUpdate = true;
  return t;
}

async function loadPixels(url: string, size: number): Promise<Uint8ClampedArray> {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  c.width = 0;
  c.height = 0;
  return data;
}

async function loadArray(kind: 'col' | 'nrm', size: number, suffix: string, aniso: number): Promise<{ tex: THREE.DataArrayTexture; layers: Uint8ClampedArray[] }> {
  const base = `${import.meta.env.BASE_URL}textures/ground/`;
  const layers = await Promise.all(GROUND_LAYERS.map((n) => loadPixels(`${base}${n}_${kind}${suffix}.jpg`, size)));
  const data = new Uint8Array(size * size * 4 * layers.length);
  layers.forEach((l, i) => data.set(l, i * size * size * 4));
  const tex = new THREE.DataArrayTexture(data, size, size, layers.length);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = kind === 'col' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = aniso;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return { tex, layers };
}

const toLinear = new Float32Array(256).map((_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
});

function meanLinear(px: Uint8ClampedArray): THREE.Vector3 {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < px.length; i += 16) {
    r += toLinear[px[i]!]!;
    g += toLinear[px[i + 1]!]!;
    b += toLinear[px[i + 2]!]!;
    n++;
  }
  return new THREE.Vector3(r / n, g / n, b / n);
}

export async function loadGroundTextures(mode: 'full' | 'lite'): Promise<GroundTextures> {
  const full = mode === 'full';
  const size = full ? 1024 : 512;
  const suffix = full ? '' : '_512';
  const col = await loadArray('col', size, suffix, full ? 8 : 4);
  const nrm = full ? (await loadArray('nrm', size, suffix, 4)).tex : null;
  return { col: col.tex, nrm, mean: col.layers.map(meanLinear) };
}
