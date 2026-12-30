// Field paint, grime and dirt on the vehicles: the light sister of godot/vehicle.gdshader. What a corner of a
// model needs for it was worked out beforehand (tools/godot/brud.py, brud_www.py -> public/models/rts/wear):
// how open the place is, and whether it is field paint, a window pane or neither. Three-colour paint is for the
// Polish models (and the Strykers and HIMARS), whose pictures are too coarse; dirt is for every vehicle.
// All random spots come from one small 3D picture, so the weakest preset pays two reads of it a pixel.

import * as THREE from 'three';
import { unzlibSync } from 'three/addons/libs/fflate.module.js';
import { inject, type Patch } from '../../render/shaderPatch';

/** Set before the models load. 0: paint, grime and dirt; 1: also streaks and ragged edges; 2: also fine spots. */
export const WEAR_LEVEL = { level: 2 as 0 | 1 | 2 };

type Badge = readonly [along: number, height: number, half: number, across: number];
const NOWHERE: Badge = [0, 0, 0.001, 99];
/** Models with field paint of their own, and where the white and red squares sit (metres; the same as godot/models.gd). */
export const PAINTED: Record<string, Badge> = {
  aa_narew: [-3.6, 1.85, 0.14, 0.8],
  aa_poprad: [-0.5, 1.3, 0.14, 1.2],
  apc_rosomak: [-1.5, 1.65, 0.14, 1.2],
  art_krab: [-1.4, 1.25, 0.14, 1.5],
  ifv_borsuk: [-1.0, 1.55, 0.14, 1.5],
  mbt_k2: [-0.7, 1.3, 0.14, 1.8],
  mlrs_homar: [-2.1, 1.6, 0.14, 0.95],
  mortar_rak: [-1.5, 1.65, 0.14, 1.2],
  truck_jelcz: [-2.6, 1.6, 0.14, 1.15],
  apc_stryker: NOWHERE,
  mortar_stryker: NOWHERE,
  mlrs_himars: NOWHERE,
};

/** One byte a corner for every primitive of a model file, in the order of the file. */
export function readWear(packed: Uint8Array): Uint8Array[] {
  const raw = unzlibSync(packed);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const out: Uint8Array[] = [];
  for (let at = 0; at < raw.length; ) {
    const n = view.getUint32(at, true);
    out.push(raw.subarray(at + 4, at + 4 + n));
    at += 4 + n;
  }
  return out;
}

/**
 * Gives a mesh `_wear`: its corners' places on the whole vehicle in centimetres (the mesh must sit where it
 * belongs, turret ahead) and the wear byte. False when the bytes are of another version of the model.
 */
export function addWear(mesh: THREE.Mesh, bytes: Uint8Array | undefined): boolean {
  const g = mesh.geometry;
  if (g.hasAttribute('_wear')) return true;
  const pos = g.getAttribute('position');
  if (!bytes || bytes.length !== pos.count) return false;
  const data = new Int16Array(pos.count * 4);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    data[i * 4] = Math.round(v.x * 100);
    data[i * 4 + 1] = Math.round(v.y * 100);
    data[i * 4 + 2] = Math.round(v.z * 100);
    data[i * 4 + 3] = bytes[i]!;
  }
  g.setAttribute('_wear', new THREE.BufferAttribute(data, 4));
  return true;
}

/** Two channels of cloudy noise that repeats, each spread evenly over 0..255. */
export function cloudData(size: number): Uint8Array<ArrayBuffer> {
  const n = size * size * size;
  const out = new Uint8Array(n * 2);
  let seed = 7;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let ch = 0; ch < 2; ch++) {
    const sum = new Float32Array(n);
    for (const [cells, weight] of [[4, 0.55], [8, 0.3], [16, 0.15]] as const) {
      const lattice = Float32Array.from({ length: cells ** 3 }, rnd);
      const lo = new Int32Array(size);
      const hi = new Int32Array(size);
      const part = new Float32Array(size);
      for (let i = 0; i < size; i++) {
        const f = (i / size) * cells;
        lo[i] = Math.floor(f);
        hi[i] = (lo[i]! + 1) % cells;
        const t = f - lo[i]!;
        part[i] = t * t * (3 - 2 * t);
      }
      const at = (x: number, y: number, z: number) => lattice[x + cells * (y + cells * z)]!;
      for (let z = 0, i = 0; z < size; z++) {
        const z0 = lo[z]!, z1 = hi[z]!, tz = part[z]!;
        for (let y = 0; y < size; y++) {
          const y0 = lo[y]!, y1 = hi[y]!, ty = part[y]!;
          for (let x = 0; x < size; x++, i++) {
            const x0 = lo[x]!, x1 = hi[x]!, tx = part[x]!;
            const a = at(x0, y0, z0) * (1 - tx) + at(x1, y0, z0) * tx;
            const b = at(x0, y1, z0) * (1 - tx) + at(x1, y1, z0) * tx;
            const c = at(x0, y0, z1) * (1 - tx) + at(x1, y0, z1) * tx;
            const d = at(x0, y1, z1) * (1 - tx) + at(x1, y1, z1) * tx;
            sum[i]! += weight * ((a * (1 - ty) + b * ty) * (1 - tz) + (c * (1 - ty) + d * ty) * tz);
          }
        }
      }
    }
    // by rank, so that "above 0.62" means the same share of the surface everywhere
    const bins = new Uint32Array(1025);
    for (let i = 0; i < n; i++) bins[1 + Math.min(1023, Math.floor(sum[i]! * 1024))]!++;
    for (let i = 1; i < 1025; i++) bins[i]! += bins[i - 1]!;
    for (let i = 0; i < n; i++) out[i * 2 + ch] = Math.round((bins[Math.min(1023, Math.floor(sum[i]! * 1024))]! / n) * 255);
  }
  return out;
}

let cloud: THREE.Data3DTexture | null = null;
function cloudTexture(): THREE.Data3DTexture {
  if (cloud) return cloud;
  const size = WEAR_LEVEL.level > 0 ? 64 : 32;
  cloud = new THREE.Data3DTexture(cloudData(size), size, size, size);
  cloud.format = THREE.RGFormat;
  cloud.wrapS = cloud.wrapT = cloud.wrapR = THREE.RepeatWrapping;
  cloud.minFilter = cloud.magFilter = THREE.LinearFilter;
  cloud.needsUpdate = true;
  return cloud;
}

/** One vehicle's own: x how dirty (0..1), y which vehicle it is (0..1), z how wet the world is. */
export type Soil = { value: THREE.Vector3 };

const VARYINGS = /* glsl */ `
varying vec3 vRest; // place on the vehicle, metres
varying vec2 vWear; // openness 0..1, kind 0 bare, 1 pane, 2 field paint
varying vec4 vHub; // place on the wheel in radii, 1 on wheels, 1 on wheels and belts
`;

/** `rolls`: the material also has the wheels' patch of vehicleAnim.ts, added before this one. */
export function wearPatch(file: string, painted: boolean, tracked: boolean, rolls: boolean, soil: Soil): Patch {
  const level = WEAR_LEVEL.level;
  const badge = PAINTED[file] ?? NOWHERE;
  return {
    key: `wear${level}${painted ? 'p' : ''}${rolls ? 'r' : ''}`,
    apply(shader) {
      shader.uniforms.uCloud = { value: cloudTexture() };
      shader.uniforms.uSoil = soil;
      if (painted) {
        shader.uniforms.uBadge = { value: new THREE.Vector4(...badge) };
        shader.uniforms.uRubber = { value: tracked ? 0.87 : 0.64 };
      }
      inject(shader, 'vertex', '#include <common>', `attribute vec4 _wear;\n${VARYINGS}`, 'before');
      inject(
        shader,
        'vertex',
        '#include <begin_vertex>',
        `vRest = _wear.xyz * 0.01;
        { float wKind = floor(_wear.w / 64.0); vWear = vec2((_wear.w - 64.0 * wKind) / 63.0, wKind); }
        vHub = vec4(0.0);
        ${rolls ? 'if (_anim.x > 0.5 && _anim.x < 1.5) vHub = vec4((position.yz - vaHub()) / max(uAnimGroups[vaGroupIdx()].z, 0.05), 1.0, 1.0); else if (_anim.x > 2.5) vHub.w = 1.0;' : ''}`,
        'before',
      );
      inject(
        shader,
        'fragment',
        '#include <common>',
        `uniform highp sampler3D uCloud;\nuniform vec3 uSoil;\n${painted ? 'uniform vec4 uBadge;\nuniform float uRubber;\n' : ''}${VARYINGS}
        vec2 cloudAt(vec3 p) { return textureLod(uCloud, p, 0.0).rg; }`,
        'before',
      );
      inject(shader, 'fragment', '#include <normal_fragment_begin>', surface(level, painted), 'after');
      inject(
        shader,
        'fragment',
        '#include <aomap_fragment>',
        '{ float wAo = mix(0.55, 1.0, vWear.x); reflectedLight.indirectDiffuse *= wAo; reflectedLight.indirectSpecular *= wAo; }',
        'after',
      );
    },
  };
}

/** The sums of vehicle.gdshader without the edges rubbed bare (they need a mesh split along every edge). */
function surface(level: number, painted: boolean): string {
  return /* glsl */ `{
    vec3 wP = vec3(vRest.x, vRest.y, vRest.z);
    float wSeed = uSoil.y * 37.0, wSky = dot(normal, viewMatrix[1].xyz);
    float wPx = length(fwidth(vRest)), wFar = 1.0 - smoothstep(0.02, 0.08, wPx);
    vec2 wBig = cloudAt(wP / 5.3 + wSeed);
    vec2 wMid = ${level > 0 ? 'cloudAt(wP / 1.7 + wSeed)' : 'wBig.yx'};
    vec2 wFine = vec2(0.5);
    ${level > 1 ? 'if (wFar > 0.0) wFine = mix(wFine, cloudAt(wP / 0.43 + wSeed), wFar);' : ''}
    float wGap = smoothstep(0.75, 0.15, vWear.x), wPane = 0.0;
    ${painted ? /* glsl */ `{
      // three colours sprayed by hand: wide bands leaning back
      vec3 q = vec3(wP.x * 0.8, wP.y * 1.25, wP.z * 0.62 + wP.y * 0.3)${level > 0 ? ' + (wMid.xyx - 0.5) * 0.16 + (wFine.yxy - 0.5) * 0.03' : ''};
      vec2 wAb = ${level > 0 ? 'vec2(cloudAt(q / 7.1 + 0.37).x, cloudAt(q.zyx / 6.3 + 0.71).x)' : 'cloudAt(q / 6.8 + 0.37)'};
      float wSoft = 0.012 + wPx * 0.12;
      vec3 wPaint = mix(vec3(0.056, 0.074, 0.030), vec3(0.088, 0.058, 0.034), smoothstep(0.62 - wSoft, 0.62 + wSoft, wAb.x));
      wPaint = PAINT_GAIN * mix(wPaint, vec3(0.019, 0.021, 0.018), smoothstep(0.66 - wSoft, 0.66 + wSoft, wAb.y));
      float wField = step(1.5, vWear.y) * (1.0 - vHub.z * smoothstep(uRubber - 0.01, uRubber + 0.01, length(vHub.xy)));
      vec3 wOwn = diffuseColor.rgb;
      diffuseColor.rgb = mix(mix(wOwn, vec3(0.022, 0.021, 0.020), vHub.z), wPaint * (0.88 + 0.24 * wBig.y), wField);
      roughnessFactor = mix(roughnessFactor, 0.72, wField);
      metalnessFactor *= 1.0 - wField;
      // the white and red squares of the Polish forces
      vec2 k = vec2((uBadge.x - wP.z) * sign(wP.x), wP.y - uBadge.y) / uBadge.z;
      float wIn = max(abs(k.x), abs(k.y));
      if (wIn < 1.0 && abs(wP.x) > uBadge.w && abs(wSky) < 0.6 && wField > 0.5) {
        bool wWhite = (k.x < 0.0) == (k.y > 0.0);
        if (wIn > 0.82) wWhite = !wWhite;
        diffuseColor.rgb = mix(diffuseColor.rgb, wWhite ? vec3(0.62, 0.61, 0.57) : vec3(0.42, 0.022, 0.030), 0.85);
      }
      // panes: marked in the wear file or blue in the picture
      wPane = max(1.0 - smoothstep(0.1, 0.4, abs(vWear.y - 1.0)), step(vWear.y, 0.02) * smoothstep(1.15, 1.5, wOwn.b / max(max(wOwn.r, wOwn.g), 0.002)));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.016, 0.018), wPane);
      roughnessFactor = mix(roughnessFactor, 0.08, wPane);
    }` : ''}
    // paint bleached from above, grime in the corners${level > 0 ? ' and running down from them' : ''}
    diffuseColor.rgb *= 1.0 + 0.10 * wSky * wMid.x;
    float wGrime = 0.45 * wGap;
    ${level > 0 ? 'if (wFar > 0.0) wGrime += 0.30 * uSoil.x * smoothstep(0.55, 0.85, cloudAt(vec3(wP.x, wP.y * 0.09, wP.z) / 0.62 + wSeed).y) * smoothstep(0.5, 0.1, abs(wSky)) * wFar;' : ''}
    diffuseColor.rgb *= 1.0 - wGrime;
    // mud thrown up from below, more on wheels and belts, and dust on what faces the sky and in the corners
    float wHigh = 0.35 + 1.25 * uSoil.x;
    float wLow = 1.0 - smoothstep(0.1, wHigh, wP.y + (wBig.y - 0.5) * 0.7 + (wMid.x - 0.5) * 0.5);
    float wMud = clamp(wLow * 1.35 - 0.25 + 0.25 * vHub.w + (wFine.y - 0.5) * 0.7, 0.0, 1.0) * uSoil.x;
    wMud = min(smoothstep(0.12, 0.42, wMud), 0.90 - 0.24 * vHub.z) * (1.0 - 0.7 * wPane);
    float wDust = clamp((0.26 * smoothstep(0.35, 0.95, wSky) + 0.30 * wGap * (0.4 + 0.6 * max(wSky, 0.0)) + 0.16 * smoothstep(2.4, 0.4, wP.y)) * (0.45 + 1.1 * wMid.y), 0.0, 0.75) * uSoil.x * (1.0 - 0.85 * uSoil.z);
    vec3 wClay = vec3(0.190, 0.142, 0.092) * (0.75 + 0.5 * mix(wMid.x, wFine.x, 0.5)) * (1.0 - 0.45 * uSoil.z);
    diffuseColor.rgb = mix(mix(diffuseColor.rgb, vec3(0.330, 0.280, 0.205), wDust), wClay, wMud);
    float wCover = max(wDust, wMud);
    roughnessFactor = mix(roughnessFactor, 0.95, wCover);
    metalnessFactor *= 1.0 - wCover;
  }`.replaceAll('PAINT_GAIN', '2.1');
}
