// Shader patches shared by the forest materials: wind sway, alpha-coverage preservation for
// mipmapped cut-outs, thin-sheet translucency and the per-instance distance window that
// cross-fades between detail levels with a screen-door dither.

import * as THREE from 'three';
import { G, inject, type Patch } from '../../render/shaderPatch';

/** Uniforms shared by every forest material. */
export const FOLIAGE = {
  /** camera position, the origin of the distance windows */
  cam: { value: new THREE.Vector3() },
  /** pre-multiplied sun colour for translucency */
  sunIrr: { value: new THREE.Color(1, 1, 1) },
  /** 1: detail levels swap at once. At a low resolution the dither of the cross-fade shows as a mesh. */
  hardLod: { value: 0 },
};

/** Wind sway: bends with height, phase from the instance position. */
export function windPatch(strength: number): Patch {
  return {
    key: 'rtsWind',
    apply(shader) {
      shader.uniforms.uTime = G.uTime;
      shader.uniforms.uWind = G.uWind;
      shader.uniforms.uWindAmp = { value: strength };
      inject(shader, 'vertex', '#include <common>', 'uniform float uTime; uniform vec2 uWind; uniform float uWindAmp;', 'after');
      inject(
        shader,
        'vertex',
        '#include <begin_vertex>',
        `#ifdef USE_INSTANCING
          vec3 tkIp = instanceMatrix[3].xyz;
          float tkPh = tkIp.x * 0.071 + tkIp.z * 0.053;
          float tkBend = pow(max(position.y, 0.0) / 10.0, 1.6) * uWindAmp;
          float tkGust = sin(uTime * 1.3 + tkPh) * 0.6 + sin(uTime * 2.9 + tkPh * 1.7) * 0.25;
          transformed.xz += uWind * tkBend * (0.6 + tkGust);
        #endif`,
        'after',
      );
    },
  };
}

/** Keeps alpha-clipped foliage from thinning out in the distance as mip levels average alpha down. */
export const alphaCoveragePatch: Patch = {
  key: 'rtsAlphaCoverage',
  apply(shader) {
    inject(
      shader,
      'fragment',
      '#include <map_fragment>',
      `#ifdef USE_MAP
        vec2 tkTexel = fwidth(vMapUv) * vec2(textureSize(map, 0));
        diffuseColor.a *= 1.0 + 0.28 * max(0.0, log2(max(max(tkTexel.x, tkTexel.y), 1e-3)));
      #endif`,
      'after',
    );
  },
};

/** Thin-sheet translucency: sunlight scattered through leaves, strongest looking towards the sun. */
export function translucencyPatch(strength: number): Patch {
  return {
    key: 'rtsTranslucency',
    apply(shader) {
      shader.uniforms.uSunIrr = FOLIAGE.sunIrr;
      shader.uniforms.uSunDirT = G.uSunDir;
      shader.uniforms.uTransl = { value: strength };
      inject(shader, 'fragment', '#include <common>', 'uniform vec3 uSunIrr; uniform vec3 uSunDirT; uniform float uTransl;', 'after');
      inject(
        shader,
        'fragment',
        '#include <lights_fragment_end>',
        `{
          vec3 Lv = normalize((viewMatrix * vec4(uSunDirT, 0.0)).xyz);
          float back = pow(max(dot(-geometryViewDir, Lv), 0.0), 3.0);
          reflectedLight.directDiffuse += diffuseColor.rgb * uSunIrr * RECIPROCAL_PI * uTransl * (0.25 + 1.5 * back) * tkCloudSh;
        }`,
        'after',
      );
    },
  };
}

/**
 * Distance window per instance. `win` = (near, far, fadeNear, fadeFar) in metres from the camera:
 * the instance is fully drawn between near and far and dissolves over the fade bands. Two
 * materials whose windows touch cross-fade exactly (complementary dither; with `FOLIAGE.hardLod` they
 * swap in the middle of the band instead), and instances outside
 * the window are collapsed in the vertex shader.
 */
export function lodWindowPatch(win: THREE.IUniform<THREE.Vector4>): Patch {
  return {
    key: 'rtsLodWindow',
    apply(shader) {
      shader.uniforms.uFCam = FOLIAGE.cam;
      shader.uniforms.uLod = win;
      shader.uniforms.uHardLod = FOLIAGE.hardLod;
      inject(shader, 'vertex', '#include <common>', 'uniform vec3 uFCam; uniform vec4 uLod; uniform float uHardLod; varying float vLodIn; varying float vLodOut;', 'after');
      inject(shader, 'fragment', '#include <common>', 'varying float vLodIn; varying float vLodOut;', 'after');
      inject(
        shader,
        'vertex',
        '#include <begin_vertex>',
        `vLodIn = 1.0; vLodOut = 1.0;
        #ifdef USE_INSTANCING
          float tkD = distance(instanceMatrix[3].xyz, uFCam);
          if (uLod.x > 0.0) vLodIn = smoothstep(uLod.x - uLod.z, uLod.x + uLod.z, tkD);
          if (uLod.y < 1e5) vLodOut = 1.0 - smoothstep(uLod.y - uLod.w, uLod.y + uLod.w, tkD);
          if (uHardLod > 0.5) { vLodIn = step(0.5, vLodIn); vLodOut = 1.0 - step(0.5, 1.0 - vLodOut); }
        #endif`,
        'after',
      );
      inject(shader, 'vertex', '#include <project_vertex>', 'if (vLodIn * vLodOut < 0.004) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);', 'after');
      inject(
        shader,
        'fragment',
        '#include <clipping_planes_fragment>',
        `{
          float tkN = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          if (tkN < 1.0 - vLodIn || tkN >= vLodOut) discard;
        }`,
        'after',
      );
    },
  };
}
