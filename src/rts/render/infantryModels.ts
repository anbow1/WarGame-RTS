// Animated soldiers from the glTF models inf_ru.glb, inf_pl.glb, inf_us.glb (tools/anim/lekko.py), drawn
// without a SkinnedMesh and AnimationMixer per man. Each model's clips are sampled once at load
// into a float texture of bone matrices (one row per frame, four texels per bone); every man of a
// model is then one instance of one InstancedMesh, and the vertex shader skins him from the row
// his instance attribute names. Lighting, fog and shadows stay those of MeshStandardMaterial.

import * as THREE from 'three';
import { soak } from './wetLook';
import { warm } from './heat';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Faction } from '../config';
import { type ClipName, MORE_SPEED, ONE_SHOT } from './infantryAnim';
import { normaliseMaterials } from './glbModels';
import {
  applyTextureBudget,
  collectMaterialTextures,
  disposeUnusedTextures,
  type TextureBudget,
} from './textureBudget';

/** Which model each faction uses: the first file that loads. NATO falls back to the Polish soldier until inf_us.glb exists. */
export const INFANTRY_FILES: Record<Faction, readonly string[]> = {
  ru: ['inf_ru.glb'],
  pl: ['inf_pl.glb'],
  nato: ['inf_us.glb', 'inf_pl.glb'],
};

/** Candidate model files for a faction; on ultra each file's full-detail version precedes the regular fallback. */
export function infantryFiles(faction: Faction, ultra: boolean): readonly string[] {
  const base = INFANTRY_FILES[faction];
  if (!ultra) return base;
  return base.flatMap((file) => [file.replace(/\.glb$/, '_ultra.glb'), file]);
}

export const BAKE_FPS = 20;
const GAIT = new Set<ClipName>(['walk', 'run', 'sprint', 'crawl']);
/** a soldier's picture keeps at least this size: the whole army shares it */
const MIN_PICTURE = 1024;
const BASE = `${import.meta.env.BASE_URL}models/rts/`;

export interface ClipInfo {
  start: number;
  count: number;
  loop: boolean;
  /** seconds */
  duration: number;
}

export interface InfantryModel {
  file: string;
  /** the different men of the army ("a", "b", "c" in the file), each with his rifle */
  men: THREE.BufferGeometry[];
  material: THREE.MeshStandardMaterial;
  depthMaterial: THREE.MeshDepthMaterial;
  clips: Partial<Record<ClipName, ClipInfo>>;
  bones: THREE.DataTexture;
  /** ground speed each travelling clip covers at rate 1 (m/s), measured from the baked feet */
  clipSpeeds: Partial<Record<ClipName, number>>;
  /** the ~400 triangle far version ("lod" mesh of the file), when the file has one */
  lod: { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial } | null;
  /** the anti-tank soldier geometry ("at" mesh of the file), sharing skeleton and material, when present */
  at: THREE.BufferGeometry | null;
  /** full-detail men ("full_a", "full_b", "full_c"), empty when the file does not have them */
  full: THREE.BufferGeometry[];
  /** full-detail anti-tank soldier ("full_at"), when present */
  fullAt: THREE.BufferGeometry | null;
}

const byFile = new Map<string, Promise<InfantryModel | null>>();
const byFaction = new Map<Faction, InfantryModel>();

/** The soldier model of a faction, or null while none loaded (then no soldiers are drawn). */
export function infantryModel(faction: Faction): InfantryModel | null {
  return byFaction.get(faction) ?? null;
}

/** Materials of all loaded infantry models (for GPU memory inspection). */
export function loadedInfantryMaterials(): THREE.Material[] {
  const mats: THREE.Material[] = [];
  for (const m of byFaction.values()) {
    mats.push(m.material, m.depthMaterial);
    if (m.lod) mats.push(m.lod.material);
  }
  return mats;
}

/** Bone-matrix DataTextures of all loaded infantry models (for GPU memory inspection). */
export function loadedInfantryTextures(): Array<{ texture: THREE.Texture; label: string }> {
  const out: Array<{ texture: THREE.Texture; label: string }> = [];
  for (const m of byFaction.values()) {
    out.push({ texture: m.bones, label: `${m.file}:bones` });
  }
  return out;
}

const SKIN_PARS = /* glsl */ `
attribute vec4 skinIndex;
attribute vec4 skinWeight;
attribute vec4 aAnim; // clip start row, frame count, seconds into the clip, loop flag
attribute vec4 aPrev; // the same for the clip being faded out
attribute float aFade; // weight of that previous clip, 1 -> 0 over the cross-fade
uniform sampler2D uBones;
mat4 boneAt(float row, float bone) {
  ivec2 p = ivec2(int(bone) * 4, int(row));
  return mat4(texelFetch(uBones, p, 0), texelFetch(uBones, p + ivec2(1, 0), 0), texelFetch(uBones, p + ivec2(2, 0), 0), texelFetch(uBones, p + ivec2(3, 0), 0));
}
mat4 skinClip(vec4 clip) {
  float f = clip.z * ${BAKE_FPS}.0;
  float n = clip.y;
  float f0;
  float f1;
  if (clip.w > 0.5) {
    f = mod(f, n);
    f0 = floor(f);
    f1 = mod(f0 + 1.0, n);
  } else {
    f = min(f, n - 1.0);
    f0 = floor(f);
    f1 = min(f0 + 1.0, n - 1.0);
  }
  float w = f - f0;
  float r0 = clip.x + f0;
  float r1 = clip.x + f1;
  mat4 m = mat4(0.0);
  for (int k = 0; k < 4; k++) {
    float wt = skinWeight[k];
    if (wt <= 0.0) continue;
    float b = skinIndex[k];
    mat4 a = boneAt(r0, b);
    #ifdef INF_BLEND
    a += (boneAt(r1, b) - a) * w;
    #endif
    m += a * wt;
  }
  return m;
}
mat4 infantrySkin() {
  mat4 m = skinClip(aAnim);
  if (aFade > 0.0) m += (skinClip(aPrev) - m) * aFade;
  return m;
}
`;

function patch(material: THREE.Material, bones: THREE.DataTexture, blend: boolean, withNormal: boolean, key: string): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uBones = { value: bones };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${blend ? '#define INF_BLEND\n' : ''}${SKIN_PARS}`);
    if (withNormal) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <beginnormal_vertex>', 'mat4 infSkin = infantrySkin();\nvec3 objectNormal = normalize(mat3(infSkin) * normal);')
        .replace('#include <begin_vertex>', 'vec3 transformed = (infSkin * vec4(position, 1.0)).xyz;');
    } else {
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = (infantrySkin() * vec4(position, 1.0)).xyz;');
    }
  };
  material.customProgramCacheKey = () => key + (blend ? 'b' : '');
  if (withNormal) soak(material, true);
}

/** Sample every clip into the bone-matrix texture. */
function bake(scene: THREE.Group, mesh: THREE.SkinnedMesh, animations: THREE.AnimationClip[]): { tex: THREE.DataTexture; clips: Partial<Record<ClipName, ClipInfo>>; speeds: Partial<Record<ClipName, number>> } {
  const skel = mesh.skeleton;
  const nb = skel.bones.length;
  const plan = animations.map((clip) => {
    const loop = !ONE_SHOT.has(clip.name as ClipName);
    const count = Math.max(2, Math.round(clip.duration * BAKE_FPS) + (loop ? 0 : 1));
    return { clip, loop, count };
  });
  const rows = plan.reduce((s, p) => s + p.count, 0);
  const data = new Float32Array(rows * nb * 16);
  const clips: Partial<Record<ClipName, ClipInfo>> = {};
  const speeds: Partial<Record<ClipName, number>> = {};
  const feet = skel.bones.filter((b) => /foot|toebase/i.test(b.name) && !/end/i.test(b.name));
  const footPos = new THREE.Vector3();
  const mixer = new THREE.AnimationMixer(scene);
  scene.updateMatrixWorld(true);
  // skinned position = meshWorld * bindInverse * (boneWorld * boneInverse) * bind * p, all in scene space
  const pre = new THREE.Matrix4();
  const post = new THREE.Matrix4();
  const tmp = new THREE.Matrix4();
  const boneM = new THREE.Matrix4();
  let row = 0;
  for (const p of plan) {
    clips[p.clip.name as ClipName] = { start: row, count: p.count, loop: p.loop, duration: p.clip.duration };
    const action = mixer.clipAction(p.clip);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
    const measure = GAIT.has(p.clip.name as ClipName) && feet.length > 0;
    const lastZ = new Map<THREE.Bone, number>();
    let travel = 0;
    let samples = 0;
    for (let f = 0; f < p.count; f++) {
      mixer.setTime(Math.min(f / BAKE_FPS, p.clip.duration));
      scene.updateMatrixWorld(true);
      skel.update();
      if (measure) {
        // the planted foot moves backwards under the hips at the ground speed the clip stands for
        for (const foot of feet) {
          foot.getWorldPosition(footPos);
          const prev = lastZ.get(foot);
          if (prev !== undefined && footPos.y < 0.1 && prev - footPos.z > 0.002) {
            travel += prev - footPos.z;
            samples++;
          }
          lastZ.set(foot, footPos.z);
        }
      }
      pre.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse);
      post.copy(mesh.bindMatrix);
      for (let b = 0; b < nb; b++) {
        boneM.fromArray(skel.boneMatrices as Float32Array, b * 16);
        tmp.multiplyMatrices(pre, boneM).multiply(post);
        tmp.toArray(data as unknown as number[], (row * nb + b) * 16);
      }
      row++;
    }
    action.stop();
    mixer.uncacheAction(p.clip);
    if (measure && samples > 0) {
      // each sample is a foot-step of 1/BAKE_FPS s; the planted foot is one of the feet sampled
      const v = (travel / samples) * BAKE_FPS;
      if (v > 0.15 && v < 9) speeds[p.clip.name as ClipName] = v;
    }
  }
  const tex = new THREE.DataTexture(data, nb * 4, rows, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return { tex, clips, speeds };
}

async function loadFile(
  file: string,
  loader: GLTFLoader,
  hasEnv: boolean,
  blend: boolean,
  budget?: TextureBudget,
): Promise<InfantryModel | null> {
  try {
    const gltf = await loader.loadAsync(BASE + file);
    const men: THREE.SkinnedMesh[] = [];
    const fullMen: THREE.SkinnedMesh[] = [];
    let lodMesh: THREE.SkinnedMesh | null = null;
    let atMesh: THREE.SkinnedMesh | null = null;
    let fullAtMesh: THREE.SkinnedMesh | null = null;
    gltf.scene.traverse((o) => {
      if (!(o as THREE.SkinnedMesh).isSkinnedMesh) return;
      if (/^lod/i.test(o.name)) lodMesh ??= o as THREE.SkinnedMesh;
      else if (o.name === 'at') atMesh ??= o as THREE.SkinnedMesh;
      else if (o.name === 'full_at') fullAtMesh ??= o as THREE.SkinnedMesh;
      else if (o.name.startsWith('full_')) fullMen.push(o as THREE.SkinnedMesh);
      else men.push(o as THREE.SkinnedMesh);
    });
    men.sort((a, b) => a.name.localeCompare(b.name));
    fullMen.sort((a, b) => a.name.localeCompare(b.name));
    const sm = men[0];
    const lm = lodMesh as THREE.SkinnedMesh | null;
    const am = atMesh as THREE.SkinnedMesh | null;
    const fam = fullAtMesh as THREE.SkinnedMesh | null;
    if (!sm || gltf.animations.length === 0) throw new Error('no skinned mesh or animations');
    const before = budget?.dropDetailMaps ? collectMaterialTextures(gltf.scene, file) : null;
    normaliseMaterials(gltf.scene, { hasEnv, dropDetailMaps: budget?.dropDetailMaps });
    if (before) disposeUnusedTextures(before, gltf.scene);
    if (budget) {
      await applyTextureBudget(gltf.scene, { ...budget, maxTextureSize: Math.max(budget.maxTextureSize, MIN_PICTURE) }, { label: file });
    }
    const pick = (m: THREE.SkinnedMesh) => (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
    const { tex, clips, speeds: measured } = bake(gltf.scene, sm, gltf.animations);
    const speeds = { ...Object.fromEntries(Object.entries(MORE_SPEED).filter(([c]) => c in clips)), ...measured };
    const material = pick(sm);
    patch(material, tex, blend, true, 'inf-std');
    warm(material, 0.9);
    const depthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    patch(depthMaterial, tex, blend, false, 'inf-depth');
    // all men share the skeleton and the material, so they read the same bone texture
    const own = (m: THREE.SkinnedMesh) => {
      const g = m.geometry.clone();
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 2);
      return g;
    };
    let lod: InfantryModel['lod'] = null;
    if (lm) {
      const lodMaterial = pick(lm);
      if (lodMaterial !== material) {
        patch(lodMaterial, tex, blend, true, 'inf-std');
        warm(lodMaterial, 0.9);
      }
      lod = { geometry: own(lm), material: lodMaterial };
    }
    const at = am ? own(am) : null;
    const full = fullMen.map(own);
    const fullAt = fam ? own(fam) : null;
    console.debug(`infantry ${file}: ${tex.image.width}x${tex.image.height} texels, ${Object.keys(clips).length} clips, ${men.length} men, full ${full.length}, fullAt ${fullAt ? 'yes' : 'no'}, lod ${lm ? 'yes' : 'no'}, at ${am ? 'yes' : 'no'}, foot speeds`, JSON.stringify(speeds));
    return { file, men: men.map(own), material, depthMaterial, clips, bones: tex, clipSpeeds: speeds, lod, at, full, fullAt };
  } catch (e) {
    console.warn(`infantry: cannot load ${file}`, e);
    return null;
  }
}

/**
 * Loads and bakes the soldier models and maps them to the factions. A missing file only logs a
 * warning; a faction left without a model draws no soldiers. Returns how many factions have one.
 */
export async function loadInfantryModels(
  renderer: THREE.WebGLRenderer,
  scene?: THREE.Scene,
  blend = true,
  factions?: readonly Faction[],
  budget?: TextureBudget,
): Promise<number> {
  const ktx2 = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`).detectSupport(renderer);
  const loader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  const hasEnv = Boolean(scene?.environment);
  const targetFactions = factions ?? (Object.keys(INFANTRY_FILES) as Faction[]);
  const ultra = budget?.preset === 'ultra';
  for (const faction of targetFactions) {
    for (const file of infantryFiles(faction, ultra)) {
      let p = byFile.get(file);
      if (!p) {
        p = loadFile(file, loader, hasEnv, blend, budget);
        byFile.set(file, p);
      }
      const model = await p;
      if (model) {
        byFaction.set(faction, model);
        break;
      }
    }
  }
  ktx2.dispose();
  return byFaction.size;
}
