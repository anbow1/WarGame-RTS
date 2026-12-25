// The river: one flat sheet whose shader reads the depth of the bed below it. Shallows are murky
// green-brown and see-through, the channel is dark, ripples drift downstream and a thin broken
// foam line follows the bank. One draw call, two ripple lookups, on every preset.

import * as THREE from 'three';
import { tileableFbm } from '../../core/noise';
import { G } from '../../render/shaderPatch';
import { CELL_M, GRID_N, MAP_HALF_M, MAP_SIZE_M, WATER_LEVEL_M } from '../config';
import type { GameMap } from '../map/gameMap';
import { MIRROR } from './waterMirror';

/** depth (m) that maps to the top of the depth texture's range */
const MAX_DEPTH_M = 4;

/** Water depth 0..255 (0 = dry, 255 = MAX_DEPTH_M or more) at every height-grid point. */
export function waterDepths(heights: Float32Array): Uint8Array {
  const out = new Uint8Array(heights.length);
  for (let i = 0; i < heights.length; i++) {
    out[i] = Math.round(255 * Math.max(0, Math.min(1, (WATER_LEVEL_M - heights[i]!) / MAX_DEPTH_M)));
  }
  return out;
}

/** Tileable ripple slopes in RG, height in B. */
function rippleTexture(): THREE.DataTexture {
  const S = 128;
  const f = tileableFbm(S, 8, 4, 911);
  const data = new Uint8Array(S * S * 4);
  const at = (x: number, y: number) => f[((y + S) % S) * S + ((x + S) % S)]!;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const k = (y * S + x) * 4;
      data[k] = Math.max(0, Math.min(255, 128 + (at(x + 1, y) - at(x - 1, y)) * 700));
      data[k + 1] = Math.max(0, Math.min(255, 128 + (at(x, y + 1) - at(x, y - 1)) * 700));
      data[k + 2] = Math.max(0, Math.min(255, at(x, y) * 255));
      data[k + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** `mirror`: the shader also reads the reflection of the banks (waterMirror.ts). */
export function buildWater(map: GameMap, mirror = false): THREE.Mesh {
  const depth = new THREE.DataTexture(waterDepths(map.heights), GRID_N, GRID_N, THREE.RedFormat, THREE.UnsignedByteType);
  depth.unpackAlignment = 1;
  depth.magFilter = depth.minFilter = THREE.LinearFilter;
  depth.needsUpdate = true;
  const ripple = rippleTexture();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2, metalness: 0, transparent: true, envMapIntensity: 1.5 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.wDepth = { value: depth };
    shader.uniforms.wRipple = { value: ripple };
    shader.uniforms.uTime = G.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWp;\nuniform sampler2D wDepth;\nuniform sampler2D wRipple;\nuniform float uTime;')
      .replace('#include <map_fragment>', `
        float wD = texture2D(wDepth, ((vWp + ${MAP_HALF_M.toFixed(1)}) / ${CELL_M.toFixed(1)} + 0.5) / ${GRID_N.toFixed(1)}).r * ${MAX_DEPTH_M.toFixed(1)};
        float wT = mod(uTime, 512.0);
        // two layers drifting downstream (+z) at different speeds
        vec3 wA = texture2D(wRipple, vWp / 11.0 + vec2(0.01, -0.045) * wT).xyz;
        vec3 wB = texture2D(wRipple, vWp.yx / 4.3 + vec2(-0.09, 0.03) * wT).xyz;
        float wDeep = smoothstep(0.15, 2.2, wD);
        diffuseColor.rgb = mix(vec3(0.085, 0.088, 0.052), vec3(0.026, 0.043, 0.045), wDeep);
        diffuseColor.a = mix(0.3, 0.94, smoothstep(0.0, 1.1, wD));
        // broken foam along the bank
        float wF = (1.0 - smoothstep(0.03, 0.34, wD)) * smoothstep(0.0, 0.03, wD) * smoothstep(0.46, 0.66, wA.z * 0.5 + wB.z * 0.5);
        diffuseColor = mix(diffuseColor, vec4(0.42, 0.42, 0.37, 0.75), wF * 0.7);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.8, wF);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // ripples flatten out with distance instead of turning into sparkle
          vec2 wS = (wA.xy - 0.5) * 0.9 + (wB.yx - 0.5) * 0.7;
          wS *= mix(0.35, 1.0, wDeep) / (1.0 + length(vViewPosition) * 0.006);
          normal = normalize((viewMatrix * vec4(-wS.x, 1.0, -wS.y, 0.0)).xyz);
        }`);
    if (mirror) {
      Object.assign(shader.uniforms, { wMirror: MIRROR.map, wMirrorM: MIRROR.matrix, wMirrorOn: MIRROR.on });
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D wMirror;\nuniform mat4 wMirrorM;\nuniform float wMirrorOn;')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        if (wMirrorOn > 0.0) {
          vec4 wM = wMirrorM * vec4(vWp.x, ${WATER_LEVEL_M.toFixed(3)}, vWp.y, 1.0);
          // the ripples bend the picture, less so far away where they are smaller than a pixel
          vec2 wBend = ((wA.xy - 0.5) * 0.9 + (wB.yx - 0.5) * 0.7) * 0.09 / (1.0 + length(vViewPosition) * 0.01);
          vec3 wSeen = min(texture2D(wMirror, clamp(wM.xy / wM.w + wBend, 0.002, 0.998)).rgb, vec3(8.0));
          float wFr = 0.05 + 0.95 * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 4.0);
          wFr *= 1.0 - wF * 0.8;
          reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, wSeen * wFr, wMirrorOn);
          // a shallow edge seen at a flat angle is a mirror too, not a window
          diffuseColor.a = max(diffuseColor.a, wFr * wMirrorOn * smoothstep(0.0, 0.12, wD));
        }`);
    }
  };
  if (mirror) mat.customProgramCacheKey = () => 'rts-water-mirror';
  mat.userData.__extraUniforms = [{ value: depth }, { value: ripple }];
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(MAP_SIZE_M, MAP_SIZE_M).rotateX(-Math.PI / 2), mat);
  mesh.position.y = WATER_LEVEL_M;
  mesh.receiveShadow = true;
  return mesh;
}
