// Dev-only: decode the KTX2 textures of a GLB to RGBA PNG (data URLs) for repainting.
// ?file=cargo_truck.glb  -> window.DUMP = [{mat, slot, w, h, png}]
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
const file = new URLSearchParams(location.search).get('file')!;
const ktx2 = new KTX2Loader().setTranscoderPath('/basis/');
(ktx2 as unknown as { workerConfig: object }).workerConfig = {
  astcSupported: false, astcHDRSupported: false, etc1Supported: false, etc2Supported: false,
  dxtSupported: false, bptcSupported: false, pvrtcSupported: false,
};
const gltf = await new GLTFLoader().setKTX2Loader(ktx2).loadAsync('/models/rts/' + file);
const out: unknown[] = [];
const seen = new Set<THREE.Texture>();
gltf.scene.traverse((o) => {
  const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
  if (!m) return;
  for (const slot of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
    const t = (m as unknown as Record<string, THREE.Texture | null>)[slot];
    if (!t || seen.has(t)) continue;
    seen.add(t);
    const img = t.image as { width: number; height: number; data?: Uint8Array };
    try {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d')!;
    const mip = (t as THREE.CompressedTexture).mipmaps?.[0] as { data: Uint8Array; width: number; height: number } | undefined;
    if (mip && t.format !== THREE.RGBAFormat) throw new Error('format ' + t.format);
    const raw = mip?.data ?? img.data;
    if (raw) {
      c.width = mip?.width ?? img.width; c.height = mip?.height ?? img.height;
      const d = new ImageData(new Uint8ClampedArray(raw.buffer, raw.byteOffset, c.width * c.height * 4), c.width, c.height);
      ctx.putImageData(d, 0, 0);
    } else ctx.drawImage(img as unknown as CanvasImageSource, 0, 0);
    out.push({ mat: m.name, slot, w: c.width, h: c.height, cls: t.constructor.name, png: c.toDataURL('image/png') });
    } catch (e) {
      out.push({ mat: m.name, slot, w: 0, h: 0, cls: String(e) + ' ' + t.constructor.name + ' ' + Object.keys(t.image ?? {}) + ' mip=' + (t as THREE.CompressedTexture).mipmaps?.length, png: ',' });
    }
  }
});
(window as unknown as { DUMP: unknown }).DUMP = out;
document.getElementById('out')!.textContent = 'done ' + out.length;
