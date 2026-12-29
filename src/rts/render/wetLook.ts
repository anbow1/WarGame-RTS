// Rain on things: a film of water on what faces the sky, runs of it down the sides. The colour goes
// darker and the surface shines. Patched into the materials of the downloaded models when the weather
// is wet; in dry weather nothing is touched.

import * as THREE from 'three';
import { weather } from './weather';

/** Set before the models load: without spots and runs of water on the weakest preset. */
export const WET_DETAIL = { on: true };

const VERTEX = /* glsl */ `#include <begin_vertex>
  vWetAt = transformed * length(modelMatrix[0].xyz);`;

const NOISE = /* glsl */ `
varying vec3 vWetAt;
float wetHash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float wetNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(wetHash(i), wetHash(i + vec3(1,0,0)), f.x), mix(wetHash(i + vec3(0,1,0)), wetHash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(wetHash(i + vec3(0,0,1)), wetHash(i + vec3(1,0,1)), f.x), mix(wetHash(i + vec3(0,1,1)), wetHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
`;

/** Makes a material wet as the weather says; `cloth` only soaks darker and does not shine. */
export function soak(m: THREE.Material, cloth = false): void {
  const wet = weather().wet;
  if (wet <= 0 || !(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) return;
  const detail = WET_DETAIL.on && !cloth;
  const before = m.onBeforeCompile;
  const key = Object.hasOwn(m, 'customProgramCacheKey') ? m.customProgramCacheKey() : '';
  const sky = new THREE.Color(weather().horizon).multiplyScalar(0.5 + 0.25 * weather().hemiIntensity);
  m.onBeforeCompile = (shader, renderer) => {
    before.call(m, shader, renderer);
    shader.uniforms.uWet = { value: wet };
    shader.uniforms.uWetSky = { value: sky };
    if (detail) shader.vertexShader = `varying vec3 vWetAt;\n${shader.vertexShader.replace('#include <begin_vertex>', VERTEX)}`;
    shader.fragmentShader = `uniform float uWet;\nuniform vec3 uWetSky;\n${detail ? NOISE : ''}${shader.fragmentShader}`.replace(
      '#include <normal_fragment_maps>',
      cloth
        ? '#include <normal_fragment_maps>\n  diffuseColor.rgb *= 1.0 - 0.28 * uWet;\n  roughnessFactor = mix(roughnessFactor, 0.6, uWet);'
        : /* glsl */ `#include <normal_fragment_maps>
  {
    float wUp = dot(normal, viewMatrix[1].xyz);
    float wSpots = ${detail ? 'wetNoise(vWetAt * 2.1)' : '0.5'};
    float wRuns = ${detail ? 'wetNoise(vWetAt * vec3(5.0, 0.5, 5.0))' : '0.5'};
    float wFilm = uWet * mix(smoothstep(0.35, 0.75, wRuns) * 0.9, 0.8 + 0.2 * smoothstep(0.3, 0.6, wSpots), smoothstep(0.15, 0.7, wUp));
    diffuseColor.rgb *= 1.0 - 0.32 * uWet * (0.45 + 0.55 * wFilm);
    roughnessFactor = mix(roughnessFactor, 0.12 + 0.22 * wSpots, wFilm * 0.85);
    #ifndef USE_ENVMAP
      // no picture of the sky to mirror: a plain sheen of it at flat angles
      float wF = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
      totalEmissiveRadiance += uWetSky * wFilm * max(wUp, 0.0) * (0.03 + 0.4 * wF * wF * wF * wF);
    #endif
  }`,
    );
  };
  m.customProgramCacheKey = () => `${key}|wet${cloth ? 'c' : detail ? 'd' : ''}`;
}
