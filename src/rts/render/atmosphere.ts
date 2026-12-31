// Global atmosphere from the Tanks project: height fog with sun in-scattering and a drifting cloud
// layer that shades the ground. Both are patched into three's shared shader chunks, so every
// built-in material gets them without extra passes or draw calls. The sky dome draws the same
// cloud field, so the shadow on the ground belongs to a cloud above it.
//
// The uniforms are plain Float32Arrays. three clones a built-in material's uniforms per program,
// but typed arrays are copied by reference, so one write here reaches every material.

import * as THREE from 'three';
import { HEAT_FRAGMENT, HEAT_PARS_FRAGMENT, HEAT_UNIFORM, isHeatInstalled, markHeatInstalled } from './heat';
import type { Weather } from './weather';

const ATMO = {
  /** x fog density (1/m), y height falloff (1/m), z reference height (m), w sun in-scatter on/off */
  fog: new Float32Array([0, 1 / 260, 0, 1]),
  /** haze colour, linear (three's own fogColor is already output-encoded) */
  fogCol: new Float32Array([0, 0, 0, 1]),
  /** rgb: sun glow, a: Mie g */
  fogSun: new Float32Array([0, 0, 0, 0.76]),
  /** xyz sun direction, w unused */
  sunDir: new Float32Array([0, 1, 0, 0]),
  /** xy wind offset of the cloud field (m), z coverage 0..1, w ground shadow strength */
  cloud: new Float32Array([0, 0, 0, 0]),
  /** xy = sun.xz / sun.y (projects a ground point up to the cloud deck), z deck height (m), w 1/feature size */
  cloudP: new Float32Array([0, 0, 1400, 1 / 650]),
};

/** Lights of fires, flashes and flares (lightPools.ts): xyz + radius, rgb + softness; at most 12. */
export const POOLS = { pos: new Float32Array(12 * 4), col: new Float32Array(12 * 4) };
let poolSlots = 0;

/** GLSL of the light pools for custom materials, or '' by day: `tk_pools(world point, normal)`. */
export function poolGlsl(): string {
  if (poolSlots === 0) return '';
  return /* glsl */ `
${POOL_DECL()}
vec3 tk_pools(vec3 wp, vec3 n) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${poolSlots}; i++) {
    vec3 l = tkPoolP[i].xyz - wp;
    float d2 = dot(l, l);
    float r2 = tkPoolP[i].w * tkPoolP[i].w;
    if (d2 >= r2) continue;
    float k = 1.0 - d2 / r2;
    sum += tkPoolC[i].rgb * (k * k / (1.0 + d2 * tkPoolC[i].w)) * max(dot(n, l) / sqrt(d2 + 0.01), 0.0);
  }
  return sum;
}`;
}

const POOL_DECL = () => `uniform vec4 tkPoolP[${poolSlots}];\nuniform vec4 tkPoolC[${poolSlots}];`;

const UNIFORMS = {
  tkPoolP: { value: POOLS.pos },
  tkPoolC: { value: POOLS.col },
  tkFog: { value: ATMO.fog },
  tkFogCol: { value: ATMO.fogCol },
  tkFogSun: { value: ATMO.fogSun },
  tkSunDir: { value: ATMO.sunDir },
  tkCloud: { value: ATMO.cloud },
  tkCloudP: { value: ATMO.cloudP },
};

/** Uniform entries for custom ShaderMaterials that use GLSL_CLOUDS. */
export function atmosphereUniforms(): Record<string, THREE.IUniform> {
  return isHeatInstalled() ? { ...UNIFORMS, tkHeat: HEAT_UNIFORM } : { ...UNIFORMS };
}

/**
 * Cloud density field shared by the sky and the ground shadows. `octaves` 1..3: fewer on the weak
 * presets, since every lit pixel evaluates it (soft shadows do not show the difference much).
 */
export function cloudGlsl(octaves: number): string {
  const n = octaves >= 3
    ? '0.5714 * tk_n2(p) + 0.2857 * tk_n2(p * 2.03 + 5.1) + 0.1429 * tk_n2(p * 4.07 + 1.7)'
    : octaves === 2
      ? '0.64 * tk_n2(p) + 0.36 * tk_n2(p * 2.03 + 5.1)'
      : 'tk_n2(p)';
  return /* glsl */ `
uniform vec4 tkCloud;
uniform vec4 tkCloudP;
float tk_h2(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float tk_n2(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tk_h2(i), tk_h2(i + vec2(1.0, 0.0)), f.x), mix(tk_h2(i + vec2(0.0, 1.0)), tk_h2(i + vec2(1.0, 1.0)), f.x), f.y);
}
// p: metres on the cloud deck
float tk_cloudCov(vec2 p) {
  p = (p + tkCloud.xy) * tkCloudP.w;
  float n = ${n};
  return smoothstep(1.0 - tkCloud.z, 1.18 - tkCloud.z, n);
}
float tk_cloudShadow(vec3 wp) {
  if (tkCloud.w <= 0.0) return 1.0;
  return 1.0 - tkCloud.w * tk_cloudCov(wp.xz + tkCloudP.xy * (tkCloudP.z - wp.y));
}
`;
}

const FOG_PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogRel;
#endif`;

const FOG_VERTEX = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  // view space -> world space offset from the camera (rotation only: the view matrix is orthonormal)
  vFogRel = transpose(mat3(viewMatrix)) * mvPosition.xyz;
#endif`;

const FOG_PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogRel;
  uniform vec4 tkFog;
  uniform vec4 tkFogCol;
  uniform vec4 tkFogSun;
  uniform vec4 tkSunDir;
  // the haze is mixed in after tone mapping, so it takes the same output transform as the sky
  vec3 tkFogOut(vec3 c) {
    #ifdef TONE_MAPPING
      c = toneMapping(c);
    #endif
    return linearToOutputTexel(vec4(c, 1.0)).rgb;
  }
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif`;

const FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
{
  // Height fog: exp² distance falloff scaled by the mean density along the ray, so valleys and the
  // far plain sit in haze while the view straight down from high up stays clear.
  float atmL = length(vFogRel);
  vec3 atmRd = vFogRel / max(atmL, 1e-3);
  float atmFb = tkFog.y;
  float atmH0 = exp(-atmFb * max(cameraPosition.y - tkFog.z, -60.0));
  float atmFk = clamp(atmFb * atmRd.y * atmL, -60.0, 60.0);
  float atmMean = atmH0 * (abs(atmFk) > 1e-3 ? (1.0 - exp(-atmFk)) / atmFk : 1.0 - 0.5 * atmFk);
  float atmDd = tkFog.x * atmL;
  float fogFactor = 1.0 - exp(-atmDd * atmDd * atmMean);
  // sun in-scattering: the same Mie lobe as the sky's halo at the horizon
  float atmMu = dot(atmRd, tkSunDir.xyz);
  float atmG = tkFogSun.w;
  float atmMie = (1.0 - atmG * atmG) / pow(1.0 + atmG * atmG - 2.0 * atmG * atmMu, 1.5) * 0.08;
  gl_FragColor.rgb = mix(gl_FragColor.rgb, tkFogOut(tkFogCol.rgb + tkFogSun.rgb * atmMie * 1.35 * tkFog.w), fogFactor);
}
#endif`;

/** Lights a built-in material by every pool that reaches the fragment. */
const POOL_LIGHTS = (n: number) => /* glsl */ `
#if defined( RE_Direct )
for (int tkI = 0; tkI < ${n}; tkI++) {
  vec3 tkL = tkPoolP[tkI].xyz - tkWp;
  float tkD2 = dot(tkL, tkL);
  float tkR2 = tkPoolP[tkI].w * tkPoolP[tkI].w;
  if (tkD2 < tkR2) {
    float tkK = 1.0 - tkD2 / tkR2;
    directLight.direction = normalize((viewMatrix * vec4(tkL, 0.0)).xyz);
    directLight.color = tkPoolC[tkI].rgb * (tkK * tkK / (1.0 + tkD2 * tkPoolC[tkI].w));
    directLight.visible = true;
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
}
#endif`;

/**
 * The sun's shadow from two maps (ultra preset): the sharp one inside its box, the wide one of the
 * black second light beyond it, with a soft change between them and a fade at the outer edge.
 */
const TWO_MAPS = /* glsl */ `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
float tkSunShadow() {
  vec2 a = abs(vDirectionalShadowCoord[0].xy / vDirectionalShadowCoord[0].w - 0.5) * 2.0;
  float k = smoothstep(0.84, 0.97, max(a.x, a.y));
  float sharp = 1.0;
  float wide = 1.0;
  DirectionalLightShadow s;
  if (k < 1.0) {
    s = directionalLightShadows[0];
    sharp = getShadow(directionalShadowMap[0], s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[0]);
  }
  if (k > 0.0) {
    s = directionalLightShadows[1];
    wide = getShadow(directionalShadowMap[1], s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[1]);
    vec2 b = abs(vDirectionalShadowCoord[1].xy / vDirectionalShadowCoord[1].w - 0.5) * 2.0;
    wide = mix(wide, 1.0, smoothstep(0.85, 0.99, max(b.x, b.y)));
  }
  return mix(sharp, wide, k);
}
#endif`;

/** Makes the first directional light read both maps and skips the lighting of the second one. */
function twoShadowMaps(C: Record<string, string>): void {
  const lights = C.lights_fragment_begin!;
  const from = lights.indexOf('DirectionalLight directionalLight;');
  const loopEnd = lights.indexOf('#pragma unroll_loop_end', from);
  const loop = lights.slice(from, loopEnd);
  const shadow = /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? (getShadow\( directionalShadowMap[^;]*vDirectionalShadowCoord\[ i \] \)) : 1\.0;/;
  const direct = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
  if (from < 0 || !shadow.test(loop) || !loop.includes(direct)) throw new Error('directional shadow anchor missing');
  const patched = loop
    .replace(shadow, `#if NUM_DIR_LIGHT_SHADOWS > 1
		directLight.color *= ( UNROLLED_LOOP_INDEX == 0 && directLight.visible && receiveShadow ) ? tkSunShadow() : 1.0;
		#else
		$&
		#endif`)
    .replace(direct, `#if UNROLLED_LOOP_INDEX == 0\n\t\t${direct}\n\t\t#endif`);
  C.lights_fragment_begin = lights.slice(0, from) + patched + lights.slice(loopEnd);
  C.shadowmap_pars_fragment = `${C.shadowmap_pars_fragment}\n${TWO_MAPS}`;
}

let installed = false;

/** Patches three's shader chunks. Must run before the first material compiles. */
export function installAtmosphere(octaves: number, pools = 0, farShadows = false, heat = false): void {
  if (installed) return;
  installed = true;
  poolSlots = pools;
  markHeatInstalled(heat);
  const C = THREE.ShaderChunk as Record<string, string>;
  C.fog_pars_vertex = FOG_PARS_VERTEX;
  C.fog_vertex = FOG_VERTEX;
  C.fog_pars_fragment = heat ? `${FOG_PARS_FRAGMENT}\n${HEAT_PARS_FRAGMENT}` : FOG_PARS_FRAGMENT;
  C.fog_fragment = heat ? `${FOG_FRAGMENT}\n${HEAT_FRAGMENT}` : FOG_FRAGMENT;

  // cloud shadow on the sun (the only directional light): computed once per fragment
  C.lights_pars_begin = `${C.lights_pars_begin}\n${cloudGlsl(octaves)}\n${pools > 0 ? POOL_DECL() : ''}`;
  const anchor = 'getDirectionalLightInfo( directionalLight, directLight );';
  const block = '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )';
  if (!C.lights_fragment_begin!.includes(anchor) || !C.lights_fragment_begin!.includes(block)) throw new Error('lights_fragment_begin anchor missing');
  C.lights_fragment_begin = C.lights_fragment_begin!
    .replace(block, `vec3 tkWp = cameraPosition + transpose(mat3(viewMatrix)) * (-vViewPosition);
float tkCloudSh = tk_cloudShadow(tkWp);
${pools > 0 ? POOL_LIGHTS(pools) : ''}
${block}`)
    .replace(anchor, `${anchor}\n\t\tdirectLight.color *= tkCloudSh;`);
  if (farShadows) twoShadowMaps(C);

  const extra = heat ? { ...UNIFORMS, tkHeat: HEAT_UNIFORM } : UNIFORMS;
  for (const lib of Object.values(THREE.ShaderLib)) {
    if ('fogColor' in lib.uniforms || 'directionalLights' in lib.uniforms) Object.assign(lib.uniforms, extra);
  }
}

/** Writes the weather into the shared uniforms. */
export function applyAtmosphere(w: Weather, sunDir: THREE.Vector3): void {
  const glow = sunGlow(w);
  const sy = Math.max(sunDir.y, 0.12);
  ATMO.fog[0] = w.fogDensity;
  ATMO.fog[1] = 1 / (w.fogHeight ?? 260);
  const haze = new THREE.Color(w.horizon);
  ATMO.fogCol.set([haze.r, haze.g, haze.b, 1]);
  ATMO.fogSun.set([glow.r, glow.g, glow.b, 0.76 - 0.16 * w.haze]);
  ATMO.sunDir.set([sunDir.x, sunDir.y, sunDir.z, 0]);
  ATMO.cloud[2] = w.cover;
  ATMO.cloud[3] = w.cloudShadow;
  ATMO.cloudP.set([sunDir.x / sy, sunDir.z / sy, 1400, 1 / w.cloudSize]);
}

/** Thins a thick ground fog as the camera zooms out. */
export function thinFog(w: Weather, viewDist: number): void {
  if (w.fogNear) ATMO.fog[0] = w.fogDensity * Math.min(1, (w.fogNear / Math.max(1, viewDist)) ** 0.9);
}

/** Drifts the clouds with the wind; `t` in seconds. */
export function driftClouds(t: number): void {
  ATMO.cloud[0] = t * 7;
  ATMO.cloud[1] = t * 3;
}

function sunGlow(w: Weather): THREE.Color {
  return new THREE.Color(w.sunColor).multiplyScalar(w.sunIntensity * 0.035 * (1 + w.haze));
}

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  // rotation only: the dome is always centred on the camera and sits on the far plane
  gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww;
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uSun; uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGround;
uniform vec3 uSunDisk; uniform vec3 uGlow; uniform float uHaze;
uniform float uCloudOn; uniform vec3 uCloudLit; uniform vec3 uCloudDark; uniform float uStars; uniform vec2 uDisk;
varying vec3 vDir;
${cloudGlsl(3)}
// the sky gets extra octaves on top of the shadow field, so outlines stay crisp
float tk_cloudSky(vec2 p) {
  p = (p + tkCloud.xy) * tkCloudP.w;
  float n = 0.5714 * tk_n2(p) + 0.2857 * tk_n2(p * 2.03 + 5.1) + 0.1429 * tk_n2(p * 4.07 + 1.7);
  n += (tk_n2(p * 8.3 + 9.2) - 0.5) * 0.1 + (tk_n2(p * 17.1 + 3.3) - 0.5) * 0.05;
  return smoothstep(1.0 - tkCloud.z, 1.18 - tkCloud.z, n);
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), mix(0.45, 0.9, uHaze)));
  col = h < 0.0 ? mix(uHorizon, uGround, smoothstep(0.0, -0.08, h)) : col;
  float mu = dot(d, uSun);
  float g = mix(0.76, 0.6, uHaze);
  float mie = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5) * 0.08;
  col += uGlow * mie * (0.35 + exp(-abs(h) * mix(9.0, 3.0, uHaze)));
  if (uStars > 0.0 && h > 0.0) {
    vec3 sp = d * 190.0;
    vec3 sc = floor(sp);
    float sr = fract(sin(dot(sc, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    float sd = length(fract(sp) - 0.5);
    col += uStars * step(0.985, sr) * smoothstep(0.32, 0.05, sd) * (0.25 + 0.75 * fract(sr * 913.0)) * smoothstep(0.02, 0.25, h);
  }
  float cloud = 0.0;
  if (uCloudOn > 0.5 && h > 0.0) {
    // intersect the view ray with the cloud deck; the ground shadows use the same field
    float t = max(tkCloudP.z - cameraPosition.y, 200.0) / max(h, 0.015);
    vec2 cp = cameraPosition.xz + d.xz * t;
    cloud = tk_cloudSky(cp) * smoothstep(0.0, mix(0.1, 0.035, uHaze * 2.0), h) * exp(-t / mix(30000.0, 90000.0, uHaze * 2.0));
    if (cloud > 0.0) {
      // thicker cloud towards the sun reads as a darker base; thin edges catch a silver lining
      float toward = tk_cloudSky(cp + uSun.xz / max(uSun.y, 0.12) * 140.0);
      // slow variation of the base, so a closed deck is not one flat tone
      float body = tk_n2((cp + tkCloud.xy) * tkCloudP.w * 1.7 + 31.0);
      vec3 cc = mix(uCloudLit, uCloudDark, toward * mix(0.45, 1.0, body));
      cc += uGlow * mie * 2.5 * (1.0 - toward);
      col = mix(col, cc, cloud * 0.96);
    }
  }
  col += uSunDisk * smoothstep(uDisk.x, uDisk.y, mu) * step(-0.01, h) * (1.0 - cloud);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Sky dome; `clouds` off for the environment map, which is built once. */
export function makeSky(w: Weather, sunDir: THREE.Vector3, clouds: boolean): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const withHeat = clouds && isHeatInstalled();
  const fragmentShader = withHeat
    ? SKY_FRAG
        .replace('varying vec3 vDir;', 'varying vec3 vDir;\nuniform vec4 tkHeat;')
        .replace('#include <tonemapping_fragment>', 'if (tkHeat.x > 0.5) { gl_FragColor = vec4(vec3(0.02), 1.0); return; }\n  #include <tonemapping_fragment>')
    : SKY_FRAG;
  const mat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader,
    uniforms: {
      uSun: { value: sunDir.clone() },
      uZenith: { value: new THREE.Color(w.zenith) },
      uHorizon: { value: new THREE.Color(w.horizon) },
      uGround: { value: new THREE.Color(0.32, 0.31, 0.27).multiplyScalar((clouds ? 0.6 : 1) * (w.night ? 0.05 : 1)) },
      uSunDisk: { value: clouds ? new THREE.Color(w.sunColor).multiplyScalar(w.night ? 1.6 : 20) : new THREE.Color(0, 0, 0) },
      uGlow: { value: sunGlow(w) },
      uHaze: { value: w.haze },
      uStars: { value: clouds && w.night ? 0.9 : 0 },
      // the moon is drawn a little larger than life
      uDisk: { value: w.night ? new THREE.Vector2(0.99984, 0.99989) : new THREE.Vector2(0.99992, 0.99996) },
      uCloudOn: { value: clouds ? 1 : 0 },
      uCloudLit: { value: new THREE.Color(w.cloudLit) },
      uCloudDark: { value: new THREE.Color(w.cloudDark) },
      ...atmosphereUniforms(),
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
  sky.frustumCulled = false;
  return sky;
}
