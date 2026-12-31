// Thermal view ("termowizja") shared state, material helpers and GLSL snippets.
// Only active when the scene runs with post-processing (high/ultra, non-iOS).

import * as THREE from 'three';

/**
 * Shared uniform array across every shader.
 * x: 1 while thermal view is on, 0 otherwise; y: clock in seconds for sensor noise.
 */
export const HEAT = new Float32Array([0, 0, 0, 0]);
export const HEAT_UNIFORM: THREE.IUniform<Float32Array> = { value: HEAT };

export function setHeat(on: boolean): void {
  HEAT[0] = on ? 1 : 0;
}

export function setHeatTime(seconds: number): void {
  HEAT[1] = seconds;
}

let installed = false;

export function markHeatInstalled(on: boolean): void {
  installed = on;
}

export function isHeatInstalled(): boolean {
  return installed;
}

/**
 * Marks a built-in material as warm (0..1) via the TK_WARM GLSL define.
 * Call after any material.clone(), as MeshStandardMaterial.copy() resets defines.
 */
export function warm<T extends THREE.Material>(material: T, level: number): T {
  const value = Math.max(0, Math.min(1, level)).toFixed(3);
  if (material.defines?.TK_WARM === value) return material;
  material.defines = { ...material.defines, TK_WARM: value };
  material.needsUpdate = true;
  return material;
}

/** Marks every material on meshes under `root` as warm (0..1). */
export function warmTree(root: THREE.Object3D, level: number): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) if (m) warm(m, level);
  });
}

/** Marks tree/bush crown materials so they read slightly lighter than the ground in thermal view. */
export function foliage<T extends THREE.Material>(material: T): T {
  if (material.defines?.TK_FOLIAGE) return material;
  material.defines = { ...material.defines, TK_FOLIAGE: 1 };
  material.needsUpdate = true;
  return material;
}

export const HEAT_PARS_FRAGMENT = /* glsl */ `
uniform vec4 tkHeat;`;

/**
 * Placed after fog_fragment on built-in materials (outside #ifdef USE_FOG so fog: false still works).
 * Writes a finished grey 0..1 directly into the linear HDR target, ignoring sun, shadows and fog.
 * Uses max(tkLum, 1e-4) because pow(0.0, y) is undefined in GLSL ES 3.00.
 */
export const HEAT_FRAGMENT = /* glsl */ `
if (tkHeat.x > 0.5) {
  float tkLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  #ifdef TK_WARM
    float tkG = 0.38 + 0.48 * float(TK_WARM);
    tkG += (clamp(pow(max(tkLum, 1e-4), 0.6), 0.0, 1.0) - 0.2) * 0.45;
    #if defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG )
      float tkUp = clamp(dot(normal, viewMatrix[1].xyz), -1.0, 1.0);
      tkG += 0.16 * max(normal.z, 0.0) - 0.14 * max(tkUp, 0.0);
    #endif
    tkG = clamp(tkG, 0.5, 1.0);
  #else
    float tkG = 0.05 + 0.58 * clamp(pow(max(tkLum, 1e-4), 0.55), 0.0, 1.0);
    #ifdef TK_FOLIAGE
      tkG = 0.14 + 0.48 * clamp(pow(max(tkLum, 1e-4), 0.55), 0.0, 1.0);
    #endif
    #if defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG )
      float tkUp = clamp(dot(normal, viewMatrix[1].xyz), -1.0, 1.0);
      tkG *= 0.82 + 0.12 * abs(normal.z) + 0.08 * max(tkUp, 0.0);
    #endif
    tkG = clamp(tkG, 0.04, 0.48);
  #endif
  gl_FragColor.rgb = vec3(tkG);
}`;
