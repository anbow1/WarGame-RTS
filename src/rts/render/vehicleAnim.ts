// Vehicle animation: pure helpers (gun elevation, recoil, loading ramp, rotor spin, helicopter
// bank) and the vertex-shader patch that turns wheels, swings ramps and shifts track belts from the
// per-vertex `_ANIM` attribute that the model tools write. Render only: nothing here touches the sim.
//
// glTF attribute `_ANIM` arrives in three.js as geometry attribute `_anim` (GLTFLoader lower-cases
// custom attribute names and keeps the underscore): Uint8, itemSize 4, not normalized.
//   x = kind: 0 static, 1 wheel, 2 ramp, 3 left track belt (model -X), 4 right track belt (+X)
//   y = group index (0..63) for wheels and ramps; z, w unused
// The sidecar `anim.groups` lists [hubY, hubZ, radius (wheel) or max angle (ramp)] per group, in the
// hull mesh's local space. Lateral axis is local X, nose -Z, rear +Z.

import * as THREE from 'three';
import { addPatch, inject, type Patch } from '../../render/shaderPatch';
import type { WeaponKind } from '../config';

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Gun elevation rate (rad/s). */
export const ELEV_RATE = 25 * DEG;
/** Seconds a fire mission keeps the barrel raised after the last round. */
export const MISSION_HOLD_S = 6;
/** Animation runs only for vehicles this close to the camera (m). */
export const ANIM_RANGE_M = 900;

/** Direct fire: angle to the target plus a small ballistic lift, clamped to -8..+20 degrees (more for AA guns). */
export function directElevation(dy: number, dist: number, maxDeg = 20): number {
  const d = Math.max(dist, 1);
  const lift = Math.min(0.05, 0.004 + d * 1.1e-5);
  return clamp(Math.atan2(dy, d) + lift, -8 * DEG, maxDeg * DEG);
}

/** Indirect fire: a high angle, steeper at short range (65 degrees near, 35 degrees at 22 km and beyond). */
export function indirectElevation(range: number): number {
  const t = clamp((range - 2000) / 20000, 0, 1);
  return (65 - 30 * t) * DEG;
}

/** Move `cur` towards `target` by at most `maxDelta`. */
export function stepToward(cur: number, target: number, maxDelta: number): number {
  const d = target - cur;
  return Math.abs(d) <= maxDelta ? target : cur + Math.sign(d) * maxDelta;
}

const RECOIL_ATTACK_S = 0.04;
export const RECOIL_RETURN_S = 0.25;

/** Gun slide (m, backwards) `t` seconds after a shot: a quick kick back, then a smooth return. */
export function recoilOffset(t: number, peak: number): number {
  if (t < 0 || t >= RECOIL_ATTACK_S + RECOIL_RETURN_S) return 0;
  if (t < RECOIL_ATTACK_S) return peak * (t / RECOIL_ATTACK_S);
  const s = (t - RECOIL_ATTACK_S) / RECOIL_RETURN_S;
  return peak * (1 - s * s * (3 - 2 * s));
}

export interface Recoil {
  /** gun slide in metres; 0 = none */
  slide: number;
  /** hull pitch impulse (rad/s, nose up) */
  kick: number;
}

/** What a shot of this weapon kind does to the shooter; null = nothing (missiles, rockets, small arms). */
export function recoilFor(kind: WeaponKind): Recoil | null {
  switch (kind) {
    case 'gun': return { slide: 0.35, kick: 0.22 };
    case 'howitzer': return { slide: 0.35, kick: 0.3 };
    case 'autocannon':
    case 'aagun': return { slide: 0.15, kick: 0 };
    case 'mortar': return { slide: 0.15, kick: 0.08 };
    default: return null;
  }
}

export interface RampState {
  /** 0 closed .. 1 open, linear in time */
  t: number;
  /** seconds left before it closes again */
  hold: number;
}

export const RAMP_EASE_S = 1.2;
export const RAMP_HOLD_S = 3;

/** Advance the ramp: `trigger` (passengers changed, load or unload in progress) opens it, it closes `RAMP_HOLD_S` after. Returns the eased opening 0..1. */
export function stepRamp(s: RampState, dt: number, trigger: boolean): number {
  if (trigger) s.hold = RAMP_HOLD_S;
  const open = s.hold > 0;
  s.hold = Math.max(0, s.hold - dt);
  s.t = clamp(s.t + (open ? dt : -dt) / RAMP_EASE_S, 0, 1);
  return s.t * s.t * (3 - 2 * s.t);
}

export const ROTOR_IDLE = 0.3;
const ROTOR_RATE_PER_S = (1 - ROTOR_IDLE) / 4;

/** Rotor speed as a fraction of full: eases between idle (30 %) and full over about 4 s. */
export function stepRotor(rate: number, flying: boolean, dt: number): number {
  return stepToward(rate, flying ? 1 : ROTOR_IDLE, ROTOR_RATE_PER_S * dt);
}

/** A helicopter is spun up when it is off the ground or moving, and not on a rearm pad. */
export function rotorSpunUp(altitude: number, speed: number, rearmLeft: number): boolean {
  if (rearmLeft > 0) return false;
  return altitude > 0.5 || speed > 0.5;
}

/** Bank angle (rad, negative = left side down in this renderer's Euler order) into a turn, at most 25 degrees. */
export function bankTarget(yawRate: number, speed: number): number {
  return -clamp(Math.atan((speed * yawRate) / 9.81) * 1.5, -25 * DEG, 25 * DEG);
}

/** Nose-down pitch (rad, positive = nose down) from speed and acceleration: braking flares the nose up. */
export function heliPitchTarget(speed: number, accel: number): number {
  return clamp(Math.min(0.25, speed / 260) + accel * 0.012, -0.2, 0.35);
}

/** Wheel travel uniform value passed to `uWheelAngle` (negative so forward travel rolls top toward local -Z nose). */
export function wheelUniformTravel(dist: number): number {
  return -dist;
}

/** Wrapped track UV shift in `[0, 1)` for travel `dist` (m) and per-metre `scroll` rate. */
export function trackShiftUv(dist: number, scroll: number): number {
  return (((dist * scroll) % 1) + 1) % 1;
}

/** Exact CPU mirror of GLSL `vaRot`: rotates `(y, z)` about `(hubY, hubZ)` by `angle` (rad). */
export function rotateAnimYZ(y: number, z: number, hubY: number, hubZ: number, angle: number): [number, number] {
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  const dy = y - hubY;
  const dz = z - hubZ;
  return [hubY + dy * c - dz * s, hubZ + dy * s + dz * c];
}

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
