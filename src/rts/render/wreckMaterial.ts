// Burnt-out hulls: soot, rust where the paint burned off, and pale ash on the upper faces.

import * as THREE from 'three';
import { isHeatInstalled } from './heat';

export function createWreckMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
  const withHeat = isHeatInstalled();
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = `varying vec3 vWreckPos;\nvarying float vWreckUp;\n${shader.vertexShader}`.replace(
      '#include <fog_vertex>',
      `#include <fog_vertex>
      // metres in the world, so every hull has the same grain whatever the scale of its model
      vWreckPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vWreckUp = normalize(mat3(modelMatrix) * objectNormal).y;`,
    );
    shader.fragmentShader = `varying vec3 vWreckPos;
      varying float vWreckUp;
      float wreckHash(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      float wreckNoise(vec3 p){
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(wreckHash(i), wreckHash(i + vec3(1,0,0)), f.x), mix(wreckHash(i + vec3(0,1,0)), wreckHash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(wreckHash(i + vec3(0,0,1)), wreckHash(i + vec3(1,0,1)), f.x), mix(wreckHash(i + vec3(0,1,1)), wreckHash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      ${shader.fragmentShader}`.replace(
      '#include <clipping_planes_fragment>',
      withHeat ? '#include <clipping_planes_fragment>\n      float tkWreckHeat = 0.0;' : '#include <clipping_planes_fragment>',
    ).replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      {
        float big = wreckNoise(vWreckPos * 0.9);
        float mid = wreckNoise(vWreckPos * 3.1 + 7.0);
        float fine = wreckNoise(vWreckPos * 11.0 + 3.0);
        vec3 soot = vec3(0.022, 0.020, 0.018) * (0.8 + 0.5 * fine);
        vec3 rust = mix(vec3(0.115, 0.045, 0.018), vec3(0.20, 0.090, 0.040), fine);
        vec3 ash = vec3(0.27, 0.255, 0.235) * (0.75 + 0.4 * fine);
        float r = smoothstep(0.42, 0.66, big * 0.6 + mid * 0.4);
        float a = smoothstep(0.35, 0.95, vWreckUp) * smoothstep(0.40, 0.72, mid * 0.55 + big * 0.25 + fine * 0.2);
        diffuseColor.rgb = mix(mix(soot, rust, r * 0.85), ash, a * 0.7);${withHeat ? '\n        tkWreckHeat = r;' : ''}
      }`,
    );
    if (withHeat) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <fog_fragment>',
        '#include <fog_fragment>\n      if (tkHeat.x > 0.5) gl_FragColor.rgb = vec3(0.30 + 0.15 * tkWreckHeat + 0.12 * max(normal.z, 0.0));',
      );
    }
  };
  m.customProgramCacheKey = () => 'wreck';
  return m;
}
