// Post-processing for the high preset, in as few passes as possible: the scene goes into a
// multisampled HDR target; ambient occlusion is worked out from its depth at half size; bright
// spots (fire, sun glints) are blurred at quarter and eighth size; one last pass puts these
// together, tone-maps and writes to the screen. No second scene render.

import * as THREE from 'three';
import { HEAT_UNIFORM } from './heat';

/**
 * 1 while the scene is drawn into the HDR target. Particles write finished screen colours, so
 * they undo the coming tone mapping then.
 */
export const HDR_OUTPUT = { value: 0 };

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const DEPTH = /* glsl */ `
uniform highp sampler2D tDepth; uniform mat4 uInvProj;
vec3 viewPos(vec2 uv) {
  vec4 p = uInvProj * vec4(vec3(uv, texture2D(tDepth, uv).r) * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}`;

const AO_FRAG = (samples: number) => /* glsl */ `
varying vec2 vUv; uniform vec2 uTexel; uniform float uProjY;
${DEPTH}
void main() {
  vec3 p = viewPos(vUv);
  float dist = -p.z;
  if (dist > 1500.0) { gl_FragColor = vec4(1.0); return; }
  // normal from the depth, taking the nearer neighbour on each side so edges stay clean
  vec3 l = p - viewPos(vUv - vec2(uTexel.x, 0.0)), r = viewPos(vUv + vec2(uTexel.x, 0.0)) - p;
  vec3 d = p - viewPos(vUv - vec2(0.0, uTexel.y)), u = viewPos(vUv + vec2(0.0, uTexel.y)) - p;
  vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(d.z) < abs(u.z) ? d : u));
  float R = clamp(dist * 0.03, 0.9, 7.0);
  float px = min(uProjY * R / dist, 0.12); // radius on screen, share of the height
  float ang = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float occ = 0.0;
  for (int i = 0; i < ${samples}; i++) {
    float f = (float(i) + 0.5) / ${samples.toFixed(1)};
    float a = ang + float(i) * 2.3999632;
    vec2 o = vec2(cos(a) * uTexel.x / uTexel.y, sin(a)) * px * f;
    vec3 v = viewPos(vUv + o) - p;
    float len = length(v);
    occ += max(0.0, dot(v / max(len, 1e-3), n) - 0.12) * (1.0 - smoothstep(R * 0.6, R * 1.4, len));
  }
  float ao = clamp(1.0 - occ * ${(3 / samples).toFixed(4)}, 0.0, 1.0);
  gl_FragColor = vec4(mix(ao, 1.0, smoothstep(700.0, 1500.0, dist)), 0.0, 0.0, 1.0);
}`;

const AO_BLUR_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel;
${DEPTH}
void main() {
  float z = viewPos(vUv).z;
  float s = 0.0, w = 0.0;
  for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
    vec2 q = vUv + (vec2(float(x), float(y)) - 0.5) * uTexel;
    float k = max(0.0, 1.0 - abs(viewPos(q).z - z) / (0.02 * -z + 0.15)) + 1e-3;
    s += texture2D(tMap, q).r * k; w += k;
  }
  gl_FragColor = vec4(s / w, 0.0, 0.0, 1.0);
}`;

const BRIGHT_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel;
vec3 tap(vec2 o) {
  // capped before averaging: one sun glint must not flicker over the whole picture
  vec3 c = min(texture2D(tMap, vUv + o * uTexel).rgb, vec3(12.0));
  float m = max(c.r, max(c.g, c.b));
  return c * smoothstep(1.5, 3.0, m) / (1.0 + 0.15 * m);
}
void main() { gl_FragColor = vec4((tap(vec2(-1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0))) * 0.25, 1.0); }`;

const BLUR_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uDir;
void main() {
  vec3 c = texture2D(tMap, vUv).rgb * 0.227027;
  c += (texture2D(tMap, vUv + uDir * 1.384615).rgb + texture2D(tMap, vUv - uDir * 1.384615).rgb) * 0.316216;
  c += (texture2D(tMap, vUv + uDir * 3.230769).rgb + texture2D(tMap, vUv - uDir * 3.230769).rgb) * 0.070270;
  gl_FragColor = vec4(c, 1.0);
}`;

const OUT_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D tMap; uniform sampler2D tAo; uniform sampler2D tBloomA; uniform sampler2D tBloomB;
void main() {
  vec3 c = texture2D(tMap, vUv).rgb;
  float ao = texture2D(tAo, vUv).r;
  // fire and the sky are light sources of their own: occlusion only darkens what is lit
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c *= mix(ao, 1.0, smoothstep(1.0, 3.0, lum));
  c += texture2D(tBloomA, vUv).rgb * 0.16 + texture2D(tBloomB, vUv).rgb * 0.2;
  // a touch of lens falloff towards the corners
  vec2 q = vUv - 0.5;
  c *= 1.0 - 0.32 * dot(q, q);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Thermal output pass: writes display values directly, with no tone mapping, occlusion or bloom. */
export const HEAT_OUT_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D tMap; uniform vec4 uHeat; uniform float uLines;
float tk_hrnd(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
void main() {
  float g = clamp(texture2D(tMap, vUv).r, 0.0, 1.0);
  // gentle S-curve for crisper separation between cool surroundings and warm targets
  g = mix(g, g * g * (3.0 - 2.0 * g), 0.35);
  float t = uHeat.y;
  g += (tk_hrnd(vUv * vec2(917.0, 613.0) + fract(t * 7.31) * 91.0) - 0.5) * 0.04;
  g += (tk_hrnd(vec2(floor(vUv.y * uLines), floor(t * 24.0))) - 0.5) * 0.012;
  g = clamp(g, 0.0, 1.0);
  vec2 q = vUv - 0.5;
  g *= 1.0 - 0.35 * dot(q, q);
  gl_FragColor = vec4(g * 0.97, g, g * 0.96, 1.0);
}`;

function pass(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false });
}

function target(type: THREE.TextureDataType): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
}

export class PostProcess {
  /** the scene is drawn into this one, in linear HDR colour */
  readonly scene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1) });
  private readonly ao = target(THREE.UnsignedByteType);
  private readonly aoBlur = target(THREE.UnsignedByteType);
  private readonly half = [target(THREE.HalfFloatType), target(THREE.HalfFloatType)] as const;
  private readonly quarter = [target(THREE.HalfFloatType), target(THREE.HalfFloatType)] as const;
  private readonly bright = target(THREE.HalfFloatType);
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.Camera();
  private readonly invProj = { value: new THREE.Matrix4() };
  private readonly projY = { value: 1 };
  private readonly aoTexel = { value: new THREE.Vector2() };
  private readonly aoMat: THREE.ShaderMaterial;
  private readonly aoBlurMat: THREE.ShaderMaterial;
  private readonly brightMat: THREE.ShaderMaterial;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly outMat: THREE.ShaderMaterial;
  private readonly heatMat: THREE.ShaderMaterial;

  /** `fine`: occlusion at full size with more samples, for the ultra preset */
  constructor(private readonly fine = false) {
    const depth = { value: this.scene.depthTexture };
    this.aoMat = pass(AO_FRAG(fine ? 18 : 10), { tDepth: depth, uInvProj: this.invProj, uProjY: this.projY, uTexel: this.aoTexel });
    this.aoBlurMat = pass(AO_BLUR_FRAG, { tDepth: depth, uInvProj: this.invProj, tMap: { value: this.ao.texture }, uTexel: this.aoTexel });
    this.brightMat = pass(BRIGHT_FRAG, { tMap: { value: this.scene.texture }, uTexel: { value: new THREE.Vector2() } });
    this.blurMat = pass(BLUR_FRAG, { tMap: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.outMat = pass(OUT_FRAG, {
      tMap: { value: this.scene.texture }, tAo: { value: this.aoBlur.texture },
      tBloomA: { value: this.half[0].texture }, tBloomB: { value: this.quarter[0].texture },
    });
    this.heatMat = pass(HEAT_OUT_FRAG, { tMap: { value: this.scene.texture }, uHeat: HEAT_UNIFORM, uLines: { value: 720 } });
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  /** Pre-compiles the thermal output pass so toggling it on causes no hitch. */
  compile(r: THREE.WebGLRenderer): void {
    const prev = this.quad.material;
    this.quad.material = this.heatMat;
    r.compile(this.quadScene, this.quadCam);
    this.quad.material = prev;
  }

  setSize(w: number, h: number): void {
    const s = (k: number) => [Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k))] as const;
    this.scene.setSize(w, h);
    const k = this.fine ? 1 : 2;
    this.ao.setSize(...s(k));
    this.aoBlur.setSize(...s(k));
    this.aoTexel.value.set(k / w, k / h);
    for (const t of [this.bright, ...this.half]) t.setSize(...s(4));
    for (const t of this.quarter) t.setSize(...s(8));
    (this.brightMat.uniforms.uTexel!.value as THREE.Vector2).set(1 / w, 1 / h);
    this.heatMat.uniforms.uLines!.value = Math.max(1, h);
  }

  private draw(r: THREE.WebGLRenderer, mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    r.setRenderTarget(to);
    r.render(this.quadScene, this.quadCam);
  }

  private blur(r: THREE.WebGLRenderer, from: THREE.Texture, pair: readonly [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]): void {
    const u = this.blurMat.uniforms;
    const dir = u.uDir!.value as THREE.Vector2;
    u.tMap!.value = from;
    dir.set(1 / pair[0].width, 0);
    this.draw(r, this.blurMat, pair[1]);
    u.tMap!.value = pair[1].texture;
    dir.set(0, 1 / pair[0].height);
    this.draw(r, this.blurMat, pair[0]);
  }

  render(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, heat = false): void {
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    // the full-screen passes have no shadows to update
    const shadows = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    if (heat) {
      this.draw(r, this.heatMat, null);
    } else {
      this.invProj.value.copy(camera.projectionMatrixInverse);
      this.projY.value = camera.projectionMatrix.elements[5]! * 0.5;
      this.draw(r, this.aoMat, this.ao);
      this.draw(r, this.aoBlurMat, this.aoBlur);
      this.draw(r, this.brightMat, this.bright);
      this.blur(r, this.bright.texture, this.half);
      this.blur(r, this.half[0].texture, this.quarter);
      this.draw(r, this.outMat, null);
    }
    r.shadowMap.autoUpdate = shadows;
  }

  dispose(): void {
    this.scene.depthTexture?.dispose();
    for (const t of [this.scene, this.ao, this.aoBlur, this.bright, ...this.half, ...this.quarter]) t.dispose();
    for (const m of [this.aoMat, this.aoBlurMat, this.brightMat, this.blurMat, this.outMat, this.heatMat]) m.dispose();
    this.quad.geometry.dispose();
  }
}

/**
 * Watches the frame time and says when post-processing should be dropped: `limitMs` on average
 * over `frames` frames in a row of play.
 */
export class FrameWatch {
  private sum = 0;
  private n = 0;
  constructor(private readonly limitMs = 45, private readonly frames = 150) {}

  /** Returns true once the average is over the limit. Long gaps (tab in the background) are ignored. */
  add(ms: number): boolean {
    if (ms > 1000) return false;
    this.sum += ms;
    if (++this.n < this.frames) return false;
    const slow = this.sum / this.n > this.limitMs;
    this.sum = 0;
    this.n = 0;
    return slow;
  }
}
