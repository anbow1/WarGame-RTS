// Vehicle animation: the vertex-shader patch that turns wheels, swings ramps and shifts track belts from the
// per-vertex `_ANIM` attribute that the model tools write. How far they turn: vehicleMotion.ts.
// Render only: nothing here touches the sim.
//
// glTF attribute `_ANIM` arrives in three.js as geometry attribute `_anim` (GLTFLoader lower-cases
// custom attribute names and keeps the underscore): Uint8, itemSize 4, not normalized.
//   x = kind: 0 static, 1 wheel, 2 ramp, 3 left track belt (model -X), 4 right track belt (+X)
//   y = group index (0..63) for wheels and ramps; z, w unused
// The sidecar `anim.groups` lists [hubY, hubZ, radius (wheel) or max angle (ramp)] per group, in the
// hull mesh's local space. Lateral axis is local X, nose -Z, rear +Z.

import * as THREE from 'three';
import { addPatch, inject, type Patch } from '../../render/shaderPatch';

export * from './vehicleMotion';

// ---------------------------------------------------------------------------------------------
// shader patch

export const KIND_WHEEL = 1;
export const KIND_RAMP = 2;
export const KIND_TRACK_L = 3;
export const KIND_TRACK_R = 4;

export interface AnimUniforms {
  /** wheel travel in metres (rolling: the shader divides by the wheel's radius) */
  uWheelAngle: { value: number };
  uRampOpen: { value: number };
  /** left / right belt UV offset */
  uTrackShift: { value: THREE.Vector2 };
  /** which UV axis the belts run along */
  uTrackAxis: { value: THREE.Vector2 };
  /** per group: hub y, hub z, radius (wheel) or max angle (ramp) */
  uAnimGroups: { value: THREE.Vector3[] };
}

export const MAX_GROUPS = 64;
const groupCache = new WeakMap<object, THREE.Vector3[]>();

export function createAnimUniforms(groups: number[][], trackAxis: 'u' | 'v'): AnimUniforms {
  let arr = groupCache.get(groups);
  if (!arr) {
    arr = Array.from({ length: MAX_GROUPS }, (_, i) => new THREE.Vector3(groups[i]?.[0] ?? 0, groups[i]?.[1] ?? 0, groups[i]?.[2] ?? 1));
    groupCache.set(groups, arr);
  }
  return {
    uWheelAngle: { value: 0 },
    uRampOpen: { value: 0 },
    uTrackShift: { value: new THREE.Vector2() },
    uTrackAxis: { value: trackAxis === 'u' ? new THREE.Vector2(1, 0) : new THREE.Vector2(0, 1) },
    uAnimGroups: { value: arr },
  };
}

/** Bit mask of the kinds present in a geometry's `_anim` attribute (cached, 0 = none). */
export function animKinds(geometry: THREE.BufferGeometry): number {
  const cached = geometry.userData.animKinds as number | undefined;
  if (cached !== undefined) return cached;
  let mask = 0;
  const a = geometry.getAttribute('_anim');
  if (a && a.itemSize === 4) {
    for (let i = 0; i < a.count; i++) {
      const k = Math.round(a.getX(i));
      if (k >= 1 && k <= 4) mask |= 1 << k;
    }
  }
  geometry.userData.animKinds = mask;
  return mask;
}

const COMMON = /* glsl */ `
attribute vec4 _anim;
uniform float uWheelAngle;
uniform float uRampOpen;
uniform vec2 uTrackShift;
uniform vec2 uTrackAxis;
uniform vec3 uAnimGroups[64];
int vaGroupIdx() { return clamp(int(_anim.y + 0.5), 0, 63); }
float vaAngle() {
  float k = _anim.x;
  float a = 0.0;
  if (k > 0.5 && k < 1.5) a = uWheelAngle / max(uAnimGroups[vaGroupIdx()].z, 0.05);
  else if (k > 1.5 && k < 2.5) a = uAnimGroups[vaGroupIdx()].z * uRampOpen;
  return a;
}
vec2 vaHub() { return uAnimGroups[vaGroupIdx()].xy; }
vec3 vaRot(vec3 p, vec2 hub, float a) {
  float s = sin(a);
  float c = cos(a);
  vec2 d = p.yz - hub;
  p.yz = hub + vec2(d.x * c - d.y * s, d.x * s + d.y * c);
  return p;
}
`;

function animPatch(uni: AnimUniforms, depth: boolean): Patch {
  return {
    key: depth ? 'rtsVehicleAnimDepth' : 'rtsVehicleAnim',
    apply(shader) {
      Object.assign(shader.uniforms, uni);
      inject(shader, 'vertex', '#include <common>', COMMON, 'after');
      inject(shader, 'vertex', '#include <begin_vertex>', 'transformed = vaRot(transformed, vaHub(), vaAngle());', 'after');
      if (depth) return;
      inject(shader, 'vertex', '#include <beginnormal_vertex>', 'objectNormal = vaRot(objectNormal, vec2(0.0), vaAngle());', 'after');
      inject(
        shader,
        'vertex',
        '#include <uv_vertex>',
        `#ifdef USE_MAP
          float vaK = _anim.x;
          float vaShift = vaK > 2.5 && vaK < 3.5 ? uTrackShift.x : (vaK > 3.5 && vaK < 4.5 ? uTrackShift.y : 0.0);
          vMapUv += uTrackAxis * vaShift;
        #endif`,
        'after',
      );
    },
  };
}

/**
 * Give every mesh of one unit's model that has an `_anim` attribute its own clone of the material
 * (and a depth material for shadows) wired to the unit's uniforms. All clones share one shader
 * program through the stable cache key. Returns the kinds present (bit mask), 0 = nothing patched.
 */
export function patchAnimMaterials(root: THREE.Object3D, uni: AnimUniforms): number {
  const cloned = new Map<THREE.Material, THREE.Material>();
  let depthMat: THREE.MeshDepthMaterial | null = null;
  let all = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const kinds = animKinds(mesh.geometry);
    if (kinds === 0) return;
    all |= kinds;
    const one = (m: THREE.Material) => {
      let c = cloned.get(m);
      if (!c) {
        c = m.clone();
        addPatch(c, animPatch(uni, false));
        cloned.set(m, c);
      }
      return c;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(one) : one(mesh.material);
    if (!depthMat) {
      depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      addPatch(depthMat, animPatch(uni, true));
    }
    mesh.customDepthMaterial = depthMat;
  });
  return all;
}
