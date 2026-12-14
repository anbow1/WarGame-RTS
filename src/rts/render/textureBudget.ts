import * as THREE from 'three';

export type QualityPreset = 'high' | 'low' | 'minimal';

export interface DeviceInfo {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  deviceMemory?: number;
}

export interface TextureBudget {
  preset: QualityPreset;
  isIos: boolean;
  lowMemory: boolean;
  maxTextureSize: number;
  dropDetailMaps: boolean;
  freeCpuImagesAfterUpload: boolean;
}

export interface TargetTextureSize {
  width: number;
  height: number;
  resized: boolean;
}

const BASE_MAX_TEXTURE: Record<QualityPreset, number> = {
  high: 2048,
  low: 1024,
  minimal: 512,
};

/** Reads browser device hints safely (returns `{}` outside browsers). */
export function detectDeviceInfo(): DeviceInfo {
  if (typeof navigator === 'undefined') return {};
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    userAgent: nav.userAgent,
    platform: nav.platform,
    maxTouchPoints: nav.maxTouchPoints,
    deviceMemory: nav.deviceMemory,
  };
}

/** True on iOS and iPadOS (including desktop-mode Safari on iPad). */
export function isIosDevice(device: DeviceInfo): boolean {
  if (/iPad|iPhone|iPod/.test(device.userAgent ?? '')) return true;
  return device.platform === 'MacIntel' && (device.maxTouchPoints ?? 0) > 1;
}

/** Computes texture size caps and material/CPU-memory policies for a preset and device. */
export function computeTextureBudget(preset: QualityPreset, device: DeviceInfo = detectDeviceInfo()): TextureBudget {
  const isIos = isIosDevice(device);
  const lowMemory = typeof device.deviceMemory === 'number' && Number.isFinite(device.deviceMemory) && device.deviceMemory <= 4;
  const constrained = isIos || lowMemory;
  const base = BASE_MAX_TEXTURE[preset];
  const cap = constrained ? (preset === 'high' ? 1024 : 512) : base;
  const maxTextureSize = Math.min(base, cap);
  const dropDetailMaps = preset !== 'high' || isIos;
  const freeCpuImagesAfterUpload = preset !== 'high' || isIos;
  return {
    preset,
    isIos,
    lowMemory,
    maxTextureSize,
    dropDetailMaps,
    freeCpuImagesAfterUpload,
  };
}

/** Computes downscaled dimensions keeping aspect ratio (and power-of-two sizes for POT inputs). */
export function computeTargetTextureSize(width: number, height: number, maxTextureSize: number): TargetTextureSize {
  if (width <= 0 || height <= 0 || maxTextureSize <= 0) {
    return { width, height, resized: false };
  }
  const maxDim = Math.max(width, height);
  if (maxDim <= maxTextureSize) {
    return { width, height, resized: false };
  }
  const scale = maxTextureSize / maxDim;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    resized: true,
  };
}

/**
 * Strips secondary PBR detail maps from MeshStandardMaterial and MeshPhysicalMaterial,
 * sets sensible scalar defaults (roughness 0.8, metalness <= 0.2), and marks for update.
 * Returns any textures that were detached.
 */
export function dropMaterialDetailMaps(material: THREE.Material): THREE.Texture[] {
  const std = material as THREE.MeshStandardMaterial;
  if (!std.isMeshStandardMaterial) return [];

  const dropped: THREE.Texture[] = [];
  const dropSlot = (obj: object, key: string) => {
    const rec = obj as Record<string, unknown>;
    const tex = rec[key] as THREE.Texture | null | undefined;
    if (tex?.isTexture) dropped.push(tex);
    if (tex !== undefined) rec[key] = null;
  };

  if (std.emissiveMap) {
    std.emissive?.setScalar(0);
  }
  dropSlot(std, 'roughnessMap');
  dropSlot(std, 'metalnessMap');
  dropSlot(std, 'aoMap');
  dropSlot(std, 'emissiveMap');
  dropSlot(std, 'normalMap');

  if ((std as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) {
    dropSlot(std, 'specularIntensityMap');
    dropSlot(std, 'specularColorMap');
    dropSlot(std, 'clearcoatMap');
    dropSlot(std, 'clearcoatRoughnessMap');
    dropSlot(std, 'clearcoatNormalMap');
  }

  std.roughness = 0.8;
  std.metalness = Math.min(std.metalness, 0.2);
  std.needsUpdate = true;
  return dropped;
}

function materialsOf(obj: THREE.Object3D): THREE.Material[] {
  const mesh = obj as THREE.Mesh;
  const out: THREE.Material[] = [];
  if (mesh.material) {
    if (Array.isArray(mesh.material)) out.push(...mesh.material);
    else out.push(mesh.material);
  }
  if (mesh.customDepthMaterial) out.push(mesh.customDepthMaterial);
  if (mesh.customDistanceMaterial) out.push(mesh.customDistanceMaterial);
  return out;
}

function addMaterialTextures(mat: THREE.Material, out: Map<THREE.Texture, string>, fallbackLabel: string): void {
  const matLabel = mat.name || fallbackLabel;
  for (const val of Object.values(mat)) {
    const tex = val as THREE.Texture | null | undefined;
    if (tex?.isTexture && !out.has(tex)) {
      out.set(tex, (tex.userData?.__texLabel as string | undefined) || tex.name || matLabel);
    }
  }
  const shaderMat = mat as THREE.ShaderMaterial;
  if (shaderMat.uniforms) {
    for (const u of Object.values(shaderMat.uniforms)) {
      const val = u?.value as THREE.Texture | THREE.Texture[] | null | undefined;
      if ((val as THREE.Texture | null | undefined)?.isTexture && !out.has(val as THREE.Texture)) {
        const tex = val as THREE.Texture;
        out.set(tex, (tex.userData?.__texLabel as string | undefined) || tex.name || matLabel);
      }
    }
  }
  const extraUniforms = mat.userData?.__extraUniforms as Array<{ value?: unknown }> | undefined;
  if (Array.isArray(extraUniforms)) {
    for (const u of extraUniforms) {
      const tex = u?.value as THREE.Texture | null | undefined;
      if (tex?.isTexture && !out.has(tex)) {
        out.set(tex, (tex.userData?.__texLabel as string | undefined) || tex.name || matLabel);
      }
    }
  }
}

/** Collects every unique Texture referenced by materials in `root`. */
export function collectMaterialTextures(root: THREE.Object3D, fallbackLabel = 'glb'): Map<THREE.Texture, string> {
  const out = new Map<THREE.Texture, string>();
  root.traverse((o) => {
    for (const mat of materialsOf(o)) {
      addMaterialTextures(mat, out, fallbackLabel);
    }
  });
  return out;
}

function closeImage(img: unknown): void {
  if (!img) return;
  if (typeof (img as { close?: () => void }).close === 'function') {
    (img as { close: () => void }).close();
  } else if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) {
    img.width = 0;
    img.height = 0;
  }
}

/** Disposes textures from `before` that are no longer referenced anywhere in `root`. */
export function disposeUnusedTextures(before: Map<THREE.Texture, string>, root: THREE.Object3D): void {
  const active = collectMaterialTextures(root);
  for (const tex of before.keys()) {
    if (active.has(tex)) continue;
    if (!(tex as THREE.CompressedTexture).isCompressedTexture) {
      closeImage(tex.image);
      tex.image = null;
    }
    tex.dispose();
  }
}

interface ImageDims {
  width: number;
  height: number;
}

function getImageDimensions(image: unknown): ImageDims | null {
  if (!image || typeof image !== 'object') return null;
  const img = image as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number; data?: unknown };
  if (img.data !== undefined) return null;
  const width = img.naturalWidth || img.width || 0;
  const height = img.naturalHeight || img.height || 0;
  return width > 0 && height > 0 ? { width, height } : null;
}

async function downscaleImage(
  image: unknown,
  targetW: number,
  targetH: number,
  tex: THREE.Texture,
): Promise<ImageBitmap | OffscreenCanvas | HTMLCanvasElement | null> {
  if (!image) return null;
  if (typeof createImageBitmap === 'function') {
    try {
      const opts: ImageBitmapOptions = {
        resizeWidth: targetW,
        resizeHeight: targetH,
        resizeQuality: 'medium',
        premultiplyAlpha: tex.premultiplyAlpha ? 'premultiply' : 'none',
      };
      if (tex.flipY) opts.imageOrientation = 'flipY';
      return await createImageBitmap(image as ImageBitmapSource, opts);
    } catch {
      // fall back to 2D canvas below
    }
  }
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(targetW, targetH)
      : typeof document !== 'undefined'
        ? Object.assign(document.createElement('canvas'), { width: targetW, height: targetH })
        : null;
  if (!canvas) return null;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) return null;
  ctx.drawImage(image as CanvasImageSource, 0, 0, targetW, targetH);
  return canvas;
}

function attachFreeOnUpload(tex: THREE.Texture): void {
  tex.onUpdate = () => {
    closeImage(tex.image);
    tex.image = null;
    tex.onUpdate = null;
  };
}

async function applySingleTextureBudget(
  tex: THREE.Texture,
  budget: TextureBudget,
  skipFree: boolean,
): Promise<void> {
  const dims = getImageDimensions(tex.image);
  if (dims) {
    const target = computeTargetTextureSize(dims.width, dims.height, budget.maxTextureSize);
    if (target.resized) {
      const resized = await downscaleImage(tex.image, target.width, target.height, tex);
      if (resized) {
        closeImage(tex.image);
        tex.image = resized;
        tex.needsUpdate = true;
        tex.userData.__texSize = { width: target.width, height: target.height };
      } else {
        tex.userData.__texSize = { width: dims.width, height: dims.height };
      }
    } else {
      tex.userData.__texSize = { width: dims.width, height: dims.height };
    }
  }

  if (budget.freeCpuImagesAfterUpload && !skipFree) {
    attachFreeOnUpload(tex);
  }
}

/** True when any non-compressed, non-data texture in the list has lost its CPU image. */
export function hasMissingCpuImages(textures: readonly THREE.Texture[]): boolean {
  return textures.some(
    (tex) => !(tex as THREE.CompressedTexture).isCompressedTexture && !(tex as THREE.DataTexture).isDataTexture && !tex.image,
  );
}

/** Disposes geometries, materials, and remaining textures of a temporary GLTF scene. */
export function disposeTempScene(root: THREE.Object3D, extraTextures?: Iterable<THREE.Texture>): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  const texs = new Set<THREE.Texture>(collectMaterialTextures(root).keys());
  if (extraTextures) {
    for (const tex of extraTextures) texs.add(tex);
  }
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) geos.add(mesh.geometry);
    for (const m of materialsOf(o)) mats.add(m);
  });
  for (const tex of texs) {
    if (!(tex as THREE.CompressedTexture).isCompressedTexture && tex.image) {
      closeImage(tex.image);
      tex.image = null;
    }
    tex.dispose();
  }
  for (const m of mats) m.dispose();
  for (const g of geos) g.dispose();
}

/**
 * Restores any freed non-compressed textures in `targetTextures` from a freshly loaded `freshRoot`,
 * downscaling to `budget.maxTextureSize` and re-attaching CPU cleanup after upload.
 */
export async function restoreTextureListFromGltf(
  targetTextures: readonly THREE.Texture[],
  freshRoot: THREE.Object3D,
  budget: TextureBudget,
  skipFreeTextures?: Set<THREE.Texture>,
): Promise<number> {
  const allFresh = [...collectMaterialTextures(freshRoot).keys()];
  if (budget.dropDetailMaps) {
    const mats = new Set<THREE.Material>();
    freshRoot.traverse((o) => {
      for (const m of materialsOf(o)) mats.add(m);
    });
    for (const m of mats) dropMaterialDetailMaps(m);
  }
  const freshTextures = [...collectMaterialTextures(freshRoot).keys()];
  let restored = 0;
  for (let i = 0; i < targetTextures.length; i++) {
    const oldTex = targetTextures[i]!;
    if (
      (oldTex as THREE.CompressedTexture).isCompressedTexture ||
      (oldTex as THREE.DataTexture).isDataTexture ||
      oldTex.image
    ) {
      continue;
    }
    const freshTex = freshTextures[i];
    if (!freshTex?.image) continue;
    oldTex.image = freshTex.image;
    freshTex.image = null;
    oldTex.needsUpdate = true;
    await applySingleTextureBudget(oldTex, budget, skipFreeTextures?.has(oldTex) ?? false);
    restored++;
  }
  disposeTempScene(freshRoot, allFresh);
  return restored;
}

export interface ApplyTextureBudgetOptions {
  /** Textures whose CPU image must stay intact (e.g. shared track maps cloned per instance). */
  skipFreeTextures?: Set<THREE.Texture>;
  label?: string;
}

/**
 * Applies `budget` to every unique texture in `root`: downscales oversized non-compressed
 * textures, drops oversized KTX2 mip levels, and attaches one-shot CPU image cleanup on upload.
 */
export async function applyTextureBudget(
  root: THREE.Object3D,
  budget: TextureBudget,
  options: ApplyTextureBudgetOptions = {},
): Promise<void> {
  const textures = collectMaterialTextures(root, options.label ?? 'glb');
  await Promise.all(
    [...textures.entries()].map(async ([tex, label]) => {
      if (label && !tex.userData.__texLabel) tex.userData.__texLabel = label;

      if ((tex as THREE.CompressedTexture).isCompressedTexture) {
        if (Array.isArray(tex.mipmaps) && tex.mipmaps.length > 1) {
          const idx = tex.mipmaps.findIndex((m) => Math.max(m.width, m.height) <= budget.maxTextureSize);
          if (idx > 0) {
            tex.mipmaps = tex.mipmaps.slice(idx);
            const top = tex.mipmaps[0]!;
            tex.image = { width: top.width, height: top.height };
            if (tex.mipmaps.length === 1 && tex.minFilter === THREE.LinearMipmapLinearFilter) {
              tex.minFilter = THREE.LinearFilter;
            }
            tex.needsUpdate = true;
          }
        }
        const top = tex.mipmaps?.[0];
        const img = tex.image as { width?: number; height?: number } | null | undefined;
        const w = top?.width ?? img?.width ?? 0;
        const h = top?.height ?? img?.height ?? 0;
        if (w > 0 && h > 0) tex.userData.__texSize = { width: w, height: h };
        return;
      }

      if ((tex as THREE.DataTexture).isDataTexture) return;

      await applySingleTextureBudget(tex, budget, options.skipFreeTextures?.has(tex) ?? false);
    }),
  );
}

function bytesPerPixel(format: THREE.PixelFormat | THREE.AnyPixelFormat, type: THREE.TextureDataType): number {
  if (
    type === THREE.UnsignedShort4444Type ||
    type === THREE.UnsignedShort5551Type
  ) {
    return 2;
  }
  let channels = 4;
  if (format === THREE.RedFormat || format === THREE.RedIntegerFormat || format === THREE.AlphaFormat || format === THREE.DepthFormat) {
    channels = 1;
  } else if (format === THREE.RGFormat || format === THREE.RGIntegerFormat) {
    channels = 2;
  } else if (format === THREE.RGBFormat) {
    channels = 3;
  }
  let bpc = 1;
  if (type === THREE.UnsignedShortType || type === THREE.ShortType || type === THREE.HalfFloatType) {
    bpc = 2;
  } else if (type === THREE.UnsignedIntType || type === THREE.IntType || type === THREE.FloatType) {
    bpc = 4;
  }
  return channels * bpc;
}

export interface TextureMemoryEntry {
  label: string;
  width: number;
  height: number;
  depth: number;
  bytes: number;
}

export interface TextureMemoryReport {
  totalBytes: number;
  totalMB: number;
  count: number;
  top5: TextureMemoryEntry[];
}

/** Estimates GPU bytes for a single Three.js texture (including mipmaps and array depth). */
export function estimateTextureBytes(tex: THREE.Texture): { width: number; height: number; depth: number; bytes: number } {
  const img = tex.image as { width?: number; height?: number; depth?: number; naturalWidth?: number; naturalHeight?: number } | null | undefined;
  const cached = tex.userData?.__texSize as { width?: number; height?: number; depth?: number } | undefined;

  if ((tex as THREE.CompressedTexture).isCompressedTexture && Array.isArray(tex.mipmaps) && tex.mipmaps.length > 0) {
    let bytes = 0;
    for (const m of tex.mipmaps) {
      bytes += (m as { data?: { byteLength?: number } }).data?.byteLength ?? 0;
    }
    const top = tex.mipmaps[0]!;
    return {
      width: top.width || cached?.width || 0,
      height: top.height || cached?.height || 0,
      depth: img?.depth || cached?.depth || 1,
      bytes,
    };
  }

  const width = img?.naturalWidth || img?.width || cached?.width || 0;
  const height = img?.naturalHeight || img?.height || cached?.height || 0;
  const depth = img?.depth || cached?.depth || 1;
  if (width <= 0 || height <= 0) {
    return { width, height, depth, bytes: 0 };
  }
  const bpp = bytesPerPixel(tex.format, tex.type);
  const hasMips =
    (Array.isArray(tex.mipmaps) && tex.mipmaps.length > 1) ||
    (tex.generateMipmaps && tex.minFilter !== THREE.NearestFilter && tex.minFilter !== THREE.LinearFilter);
  const mipFactor = hasMips ? 4 / 3 : 1;
  return {
    width,
    height,
    depth,
    bytes: Math.round(width * height * depth * bpp * mipFactor),
  };
}

export interface TextureMemorySources {
  scene?: THREE.Scene;
  objectRoots?: Iterable<THREE.Object3D>;
  materials?: Iterable<THREE.Material>;
  textures?: Iterable<{ texture: THREE.Texture; label: string }>;
}

/** Walks scene, loaded templates, and extra textures to compute total GPU texture memory. */
export function measureTextureMemory(sources: TextureMemorySources): TextureMemoryReport {
  const seen = new Map<THREE.Texture, string>();
  const addTex = (tex: THREE.Texture | null | undefined, label: string) => {
    if (tex?.isTexture && !seen.has(tex)) {
      seen.set(tex, (tex.userData?.__texLabel as string | undefined) || tex.name || label);
    }
  };

  if (sources.scene) {
    if ((sources.scene.background as THREE.Texture | null)?.isTexture) {
      addTex(sources.scene.background as THREE.Texture, 'scene.background');
    }
    if ((sources.scene.environment as THREE.Texture | null)?.isTexture) {
      addTex(sources.scene.environment as THREE.Texture, 'scene.environment');
    }
    for (const [tex, label] of collectMaterialTextures(sources.scene, 'scene')) {
      addTex(tex, label);
    }
  }

  if (sources.objectRoots) {
    for (const root of sources.objectRoots) {
      for (const [tex, label] of collectMaterialTextures(root, root.name || 'template')) {
        addTex(tex, label);
      }
    }
  }

  if (sources.materials) {
    for (const mat of sources.materials) {
      addMaterialTextures(mat, seen, 'material');
    }
  }

  if (sources.textures) {
    for (const item of sources.textures) {
      addTex(item.texture, item.label);
    }
  }

  const entries: TextureMemoryEntry[] = [];
  let totalBytes = 0;
  for (const [tex, label] of seen) {
    const est = estimateTextureBytes(tex);
    totalBytes += est.bytes;
    entries.push({ label, ...est });
  }
  entries.sort((a, b) => b.bytes - a.bytes);

  return {
    totalBytes,
    totalMB: totalBytes / (1024 * 1024),
    count: entries.length,
    top5: entries.slice(0, 5),
  };
}

/** Measures GPU texture memory and logs total MB, count, and top 5 largest textures via console.info. */
export function logTextureMemory(sources: TextureMemorySources): TextureMemoryReport {
  const report = measureTextureMemory(sources);
  const topStr = report.top5
    .map((t) => `${t.label} (${t.width}x${t.height}${t.depth > 1 ? `x${t.depth}` : ''}, ${(t.bytes / (1024 * 1024)).toFixed(2)} MB)`)
    .join(', ');
  console.info(`GPU texture memory: ${report.totalMB.toFixed(1)} MB (${report.count} textures)${topStr ? ` | top 5: ${topStr}` : ''}`);
  return report;
}
