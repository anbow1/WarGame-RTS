// Falling rain: one draw call of short line segments in a box that travels with the camera. The
// drops are placed by the vertex shader from fixed seeds and the time, so nothing is uploaded.

import * as THREE from 'three';
import { WIND } from './effects';

const BOX_M = 46;
const FALL_MPS = 13;

const VERT = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform vec3 uFall;
varying float vA;
void main() {
  const float B = ${BOX_M.toFixed(1)};
  vec3 c = cameraPosition;
  vec3 v = uFall * (0.85 + 0.3 * aSeed.x);
  vec3 p = mod(aSeed.xyz * B + v * uTime - c, B) - 0.5 * B;
  vec4 mv = viewMatrix * vec4(p + c + v * 0.045 * aSeed.w, 1.0);
  float d = -mv.z;
  vA = smoothstep(1.5, 6.0, d) * (1.0 - smoothstep(0.32 * B, 0.5 * B, length(p))) * mix(1.0, 0.25, aSeed.w);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform vec4 uCol;
varying float vA;
void main() {
  gl_FragColor = vec4(uCol.rgb, uCol.a * vA);
  #include <colorspace_fragment>
}`;

export class Rain {
  readonly lines: THREE.LineSegments;
  private readonly time = { value: 0 };

  constructor(drops: number, brightness: number) {
    const seeds = new Float32Array(drops * 8);
    let s = 1234567;
    const rnd = () => {
      s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
      return s / 0x7fffffff;
    };
    for (let i = 0; i < drops; i++) {
      const a = [rnd(), rnd(), rnd()];
      seeds.set([...a, 0, ...a, 1] as number[], i * 8);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    // three needs a position attribute to count the vertices
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(drops * 6), 3));
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uTime: this.time,
        uFall: { value: new THREE.Vector3(WIND.x * 1.1, -FALL_MPS, WIND.z * 1.1) },
        uCol: { value: new THREE.Vector4(brightness * 0.92, brightness * 0.96, brightness, 0.26) },
      },
      transparent: true,
      depthWrite: false,
    });
    this.lines = new THREE.LineSegments(g, mat);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 3;
  }

  update(dt: number): void {
    // the period keeps the shader's numbers small; a jump once in ten minutes is not seen in rain
    this.time.value = (this.time.value + dt) % 600;
  }
}
