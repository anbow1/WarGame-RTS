// The air under a low helicopter: how hard it blows, and the two nearest places where it does, for the
// grass. The dust and the spray are particles (Effects.downwash).

import * as THREE from 'three';

/** 0..1 by height above the ground or water: full at 6 m, nothing from 45 m up. */
export function blowing(height: number): number {
  const t = Math.min(1, Math.max(0, (height - 6) / 39));
  return 1 - t * t * (3 - 2 * t);
}

/** x, z, height, strength of the two nearest helicopters that blow */
export const WASH = { value: [new THREE.Vector4(), new THREE.Vector4()] };

let near: { d: number; x: number; z: number; h: number; k: number }[] = [];

export function beginWash(): void {
  near = [];
}

export function addWash(x: number, z: number, h: number, k: number, d: number): void {
  near.push({ d, x, z, h, k });
}

export function endWash(): void {
  near.sort((a, b) => a.d - b.d);
  WASH.value.forEach((v, i) => {
    const w = near[i];
    if (w) v.set(w.x, w.z, w.h, w.k);
    else v.set(0, 0, 0, 0);
  });
}

/** `wash_at(place, own)`: which way and how hard the air drives a thing there; needs `uTime`. */
export const WASH_GLSL = /* glsl */ `
uniform vec4 uWash[2];
vec2 wash_at(vec2 p, float own) {
  vec2 sum = vec2(0.0);
  for (int i = 0; i < 2; i++) {
    vec4 w = uWash[i];
    if (w.w <= 0.0) continue;
    vec2 d = p - w.xy;
    float r = length(d);
    float far = r / (13.0 + 0.5 * w.z);
    sum += d / max(r, 0.01) * w.w * smoothstep(0.0, 4.0, r) * exp(-far * far) * (0.75 + 0.35 * sin(uTime * 15.0 - r * 0.8 + own * 6.3));
  }
  return sum;
}
`;
