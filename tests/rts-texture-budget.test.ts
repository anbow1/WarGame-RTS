import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normaliseMaterials, matchUnitKeys } from '../src/rts/render/glbModels';
import { qualityForDevice, RTS_QUALITY } from '../src/rts/render/scene';
import {
  applyTextureBudget,
  computeTargetTextureSize,
  computeTextureBudget,
  dropMaterialDetailMaps,
  hasMissingCpuImages,
  isIosDevice,
  measureTextureMemory,
  restoreTextureListFromGltf,
} from '../src/rts/render/textureBudget';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('textureBudget helpers', () => {
  it('detects iOS and iPadOS including MacIntel touch devices', () => {
    expect(isIosDevice({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X)' })).toBe(true);
    expect(isIosDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' })).toBe(true);
    expect(isIosDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);
    expect(isIosDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
    expect(isIosDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32', maxTouchPoints: 0 })).toBe(false);
  });

  it('computes texture budget by preset and device memory / iOS', () => {
    const desktop = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', deviceMemory: 16 };
    expect(computeTextureBudget('high', desktop)).toMatchObject({
      maxTextureSize: 2048,
      dropDetailMaps: false,
      freeCpuImagesAfterUpload: false,
      isIos: false,
      lowMemory: false,
    });
    expect(computeTextureBudget('low', desktop)).toMatchObject({
      maxTextureSize: 1024,
      dropDetailMaps: true,
      freeCpuImagesAfterUpload: true,
    });
    expect(computeTextureBudget('minimal', desktop)).toMatchObject({
      maxTextureSize: 512,
      dropDetailMaps: true,
      freeCpuImagesAfterUpload: true,
    });

    const ipad = { userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X)' };
    expect(computeTextureBudget('high', ipad)).toMatchObject({
      maxTextureSize: 1024,
      dropDetailMaps: true,
      freeCpuImagesAfterUpload: true,
      isIos: true,
    });
    expect(computeTextureBudget('low', ipad)).toMatchObject({
      maxTextureSize: 512,
      dropDetailMaps: true,
      freeCpuImagesAfterUpload: true,
      isIos: true,
    });
    expect(computeTextureBudget('minimal', ipad)).toMatchObject({
      maxTextureSize: 512,
      dropDetailMaps: true,
      freeCpuImagesAfterUpload: true,
      isIos: true,
    });

    const lowMem = { userAgent: 'Mozilla/5.0 (Linux; Android 13)', deviceMemory: 4 };
    expect(computeTextureBudget('high', lowMem)).toMatchObject({
      maxTextureSize: 1024,
      lowMemory: true,
      dropDetailMaps: false,
    });
    expect(computeTextureBudget('low', lowMem)).toMatchObject({
      maxTextureSize: 512,
      lowMemory: true,
      dropDetailMaps: true,
    });
  });

  it('computes downscaled target sizes preserving aspect ratio and power-of-two sizes', () => {
    expect(computeTargetTextureSize(2048, 2048, 512)).toEqual({ width: 512, height: 512, resized: true });
    expect(computeTargetTextureSize(2048, 1024, 512)).toEqual({ width: 512, height: 256, resized: true });
    expect(computeTargetTextureSize(1024, 2048, 1024)).toEqual({ width: 512, height: 1024, resized: true });
    expect(computeTargetTextureSize(512, 512, 512)).toEqual({ width: 512, height: 512, resized: false });
    expect(computeTargetTextureSize(256, 128, 512)).toEqual({ width: 256, height: 128, resized: false });
    expect(computeTargetTextureSize(1600, 900, 512)).toEqual({ width: 512, height: 288, resized: true });
  });

  it('drops detail maps and normalises scalar values on standard and physical materials', () => {
    const albedo = new THREE.Texture();
    const detail = new THREE.Texture();
    const phys = new THREE.MeshPhysicalMaterial({
      map: albedo,
      roughness: 0.2,
      metalness: 0.9,
      roughnessMap: detail,
      metalnessMap: detail,
      specularIntensityMap: detail,
      specularColorMap: detail,
      aoMap: detail,
      emissive: new THREE.Color(1, 1, 1),
      emissiveMap: detail,
      clearcoatMap: detail,
      clearcoatRoughnessMap: detail,
      clearcoatNormalMap: detail,
      normalMap: detail,
    });
    const prevVersion = phys.version;

    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.BoxGeometry(), phys));
    normaliseMaterials(g, { albedo: 0.22, hasEnv: true, dropDetailMaps: true });

    const mat = (g.children[0] as THREE.Mesh).material as THREE.MeshPhysicalMaterial;
    expect(mat.map).toBe(albedo);
    expect(mat.roughnessMap).toBeNull();
    expect(mat.metalnessMap).toBeNull();
    expect(mat.specularIntensityMap).toBeNull();
    expect(mat.specularColorMap).toBeNull();
    expect(mat.aoMap).toBeNull();
    expect(mat.emissiveMap).toBeNull();
    expect(mat.emissive.r).toBe(0);
    expect(mat.clearcoatMap).toBeNull();
    expect(mat.clearcoatRoughnessMap).toBeNull();
    expect(mat.clearcoatNormalMap).toBeNull();
    expect(mat.normalMap).toBeNull();
    expect(mat.roughness).toBe(0.8);
    expect(mat.metalness).toBeLessThanOrEqual(0.2);
    expect(mat.version).toBeGreaterThan(prevVersion);

    // direct helper also works on MeshStandardMaterial
    const std = new THREE.MeshStandardMaterial({ map: albedo, normalMap: detail, roughnessMap: detail, metalness: 0.5 });
    const dropped = dropMaterialDetailMaps(std);
    expect(dropped).toHaveLength(2);
    expect(std.map).toBe(albedo);
    expect(std.normalMap).toBeNull();
    expect(std.roughnessMap).toBeNull();
    expect(std.roughness).toBe(0.8);
    expect(std.metalness).toBe(0.2);
  });

  it('downscales shared textures once, closes old ImageBitmaps, trims KTX2 mips, and frees CPU images on upload', async () => {
    const oldClose = vi.fn();
    const newClose = vi.fn();
    const oldBitmap = { width: 2048, height: 2048, close: oldClose };
    const resizedBitmap = { width: 512, height: 512, close: newClose };
    const createBitmapMock = vi.fn().mockResolvedValue(resizedBitmap);
    vi.stubGlobal('createImageBitmap', createBitmapMock);

    const sharedTex = new THREE.Texture(oldBitmap as unknown as TexImageSource);
    const trackTex = new THREE.Texture({ width: 256, height: 256, close: vi.fn() } as unknown as TexImageSource);

    const m1 = new THREE.MeshStandardMaterial({ map: sharedTex });
    const m2 = new THREE.MeshStandardMaterial({ map: sharedTex });
    const mTrack = new THREE.MeshStandardMaterial({ name: 'TrackR1Mtl', map: trackTex });

    const ktxTex = new THREE.CompressedTexture(
      [
        { data: new Uint8Array(2048), width: 2048, height: 2048 },
        { data: new Uint8Array(512), width: 1024, height: 1024 },
        { data: new Uint8Array(128), width: 512, height: 512 },
        { data: new Uint8Array(32), width: 256, height: 256 },
      ] as unknown as ImageData[],
      2048,
      2048,
    );
    const mKtx = new THREE.MeshStandardMaterial({ map: ktxTex });

    const root = new THREE.Group();
    root.add(
      new THREE.Mesh(new THREE.BoxGeometry(), m1),
      new THREE.Mesh(new THREE.BoxGeometry(), m2),
      new THREE.Mesh(new THREE.BoxGeometry(), mTrack),
      new THREE.Mesh(new THREE.BoxGeometry(), mKtx),
    );

    const budget = computeTextureBudget('minimal', { userAgent: 'Desktop' });
    await applyTextureBudget(root, budget, { skipFreeTextures: new Set([trackTex]), label: 'tank.glb' });

    expect(createBitmapMock).toHaveBeenCalledTimes(1);
    expect(oldClose).toHaveBeenCalledTimes(1);
    expect(sharedTex.image).toBe(resizedBitmap);
    expect(typeof sharedTex.onUpdate).toBe('function');
    expect(trackTex.onUpdate).toBeNull();

    // KTX2 mips above 512 are dropped
    expect(ktxTex.mipmaps).toHaveLength(2);
    expect(ktxTex.image).toEqual({ width: 512, height: 512 });

    // Simulate GPU upload callback freeing CPU ImageBitmap
    sharedTex.onUpdate!(sharedTex);
    expect(newClose).toHaveBeenCalledTimes(1);
    expect(sharedTex.image).toBeNull();
    expect(sharedTex.onUpdate).toBeNull();

    // Memory helper still reports the downscaled GPU size after CPU image was nulled
    const mem = measureTextureMemory({ objectRoots: [root] });
    expect(mem.count).toBe(3);
    const largest = mem.top5[0]!;
    expect(largest.width).toBe(512);
    expect(largest.height).toBe(512);
    expect(largest.bytes).toBe(Math.round(512 * 512 * 4 * (4 / 3)));
  });

  it('caps renderer pixelRatio, shadowMapSize, and antialias by device and preset', () => {
    const ios = { userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' };
    const desktop = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' };

    expect(qualityForDevice('high', ios).pixelRatioCap).toBeLessThanOrEqual(1.5);
    expect(qualityForDevice('high', ios).shadowMapSize).toBeLessThanOrEqual(1024);
    expect(qualityForDevice('low', ios).pixelRatioCap).toBeLessThanOrEqual(1);
    expect(qualityForDevice('low', ios).antialias).toBe(false);
    expect(qualityForDevice('minimal', ios).pixelRatioCap).toBeLessThanOrEqual(1);
    expect(qualityForDevice('minimal', ios).antialias).toBe(false);

    expect(qualityForDevice('high', desktop)).toEqual(RTS_QUALITY.high);
    expect(qualityForDevice('low', desktop).antialias).toBe(false);
    expect(qualityForDevice('minimal', desktop).antialias).toBe(false);
  });

  it('filters match unit keys by participating factions plus their jets and drones', () => {
    const natoRu = new Set(matchUnitKeys(['nato', 'ru']));
    expect(natoRu.has('m1a2')).toBe(true);
    expect(natoRu.has('m2a4')).toBe(true);
    expect(natoRu.has('t90m')).toBe(true);
    expect(natoRu.has('jet_west')).toBe(true);
    expect(natoRu.has('jet_east')).toBe(true);
    expect(natoRu.has('drone_fpv')).toBe(true);
    expect(natoRu.has('drone_orlan')).toBe(true);
    expect(natoRu.has('k2')).toBe(false);
    expect(natoRu.has('borsuk')).toBe(false);
    expect(natoRu.has('krab')).toBe(false);

    const plRu = new Set(matchUnitKeys(['pl', 'ru']));
    expect(plRu.has('k2')).toBe(true);
    expect(plRu.has('borsuk')).toBe(true);
    expect(plRu.has('t90m')).toBe(true);
    expect(plRu.has('jet_west')).toBe(true);
    expect(plRu.has('jet_east')).toBe(true);
    expect(plRu.has('m2a4')).toBe(false);
    expect(plRu.has('paladin')).toBe(false);
    expect(plRu.has('himars')).toBe(false);
  });

  it('restores freed non-compressed textures from a fresh GLTF scene while respecting budget and skipFree', async () => {
    const closeSpy = vi.fn();
    const downscaledBitmap = { width: 512, height: 512, close: closeSpy };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(downscaledBitmap));

    const camoTex = new THREE.Texture(null);
    const trackTex = new THREE.Texture({ width: 256, height: 256, close: vi.fn() } as unknown as TexImageSource);
    const ktxTex = new THREE.CompressedTexture(
      [{ data: new Uint8Array(64), width: 256, height: 256 }] as unknown as ImageData[],
      256,
      256,
    );
    expect(hasMissingCpuImages([camoTex, trackTex, ktxTex])).toBe(true);
    expect(hasMissingCpuImages([trackTex, ktxTex])).toBe(false);

    const freshCamoClose = vi.fn();
    const freshCamoTex = new THREE.Texture({ width: 2048, height: 2048, close: freshCamoClose } as unknown as TexImageSource);
    const freshDetailClose = vi.fn();
    const freshDetailTex = new THREE.Texture({ width: 1024, height: 1024, close: freshDetailClose } as unknown as TexImageSource);
    const freshTrackTex = new THREE.Texture({ width: 256, height: 256, close: vi.fn() } as unknown as TexImageSource);
    const freshKtxTex = new THREE.CompressedTexture(
      [{ data: new Uint8Array(64), width: 256, height: 256 }] as unknown as ImageData[],
      256,
      256,
    );

    const freshRoot = new THREE.Group();
    freshRoot.add(
      new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: freshCamoTex, normalMap: freshDetailTex })),
      new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: freshTrackTex })),
      new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: freshKtxTex })),
    );

    const budget = computeTextureBudget('minimal', { userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' });
    const count = await restoreTextureListFromGltf([camoTex, trackTex, ktxTex], freshRoot, budget, new Set([trackTex]));

    expect(count).toBe(1);
    expect(camoTex.image).toBe(downscaledBitmap);
    expect(camoTex.userData.__texSize).toEqual({ width: 512, height: 512 });
    expect(typeof camoTex.onUpdate).toBe('function');
    expect(freshCamoClose).toHaveBeenCalledTimes(1);
    expect(freshDetailClose).toHaveBeenCalledTimes(1);

    // Re-uploading frees CPU image again
    camoTex.onUpdate!(camoTex);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(camoTex.image).toBeNull();
  });
});
