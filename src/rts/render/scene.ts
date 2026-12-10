// Renderer, lights, sky and the image-based light. The sun's shadow box follows the camera's
// ground target and grows with zoom; shadows switch off when the view is too high to see them.

import * as THREE from 'three';
import { type DeviceInfo, detectDeviceInfo, isIosDevice, type QualityPreset } from './textureBudget';

export interface RtsQuality {
  shadows: boolean;
  shadowMapSize: number;
  pixelRatioCap: number;
  antialias?: boolean;
  /** trees closer than this get full branch cards (m) */
  treeFull: number;
  /** closer than this: lite cards; beyond: impostors (m) */
  treeLite: number;
  /** trees are not drawn beyond this (m) */
  treeDistance: number;
  /** ground look: photo textures + normals, photo at 512 px, or the colour map only */
  ground: 'full' | 'lite' | 'flat';
  /** 3D grass around the camera focus (radius m, blades per m2 nearest), or null for none */
  grass: { radius: number; density: number } | null;
  /** bushes: draw distance (m) and share of the high-preset count */
  bushes: { distance: number; density: number };
}

export const RTS_QUALITY: Record<'high' | 'low' | 'minimal', RtsQuality> = {
  high: { shadows: true, shadowMapSize: 4096, pixelRatioCap: 2, antialias: true, treeFull: 100, treeLite: 380, treeDistance: 4200, ground: 'full', grass: { radius: 70, density: 22 }, bushes: { distance: 1500, density: 1 } },
  low: { shadows: false, shadowMapSize: 2048, pixelRatioCap: 1, antialias: false, treeFull: 50, treeLite: 220, treeDistance: 2600, ground: 'lite', grass: { radius: 35, density: 11 }, bushes: { distance: 800, density: 0.7 } },
  minimal: { shadows: false, shadowMapSize: 1024, pixelRatioCap: 0.75, antialias: false, treeFull: 25, treeLite: 120, treeDistance: 1500, ground: 'flat', grass: null, bushes: { distance: 400, density: 0.35 } },
};

/** Applies iOS/iPadOS renderer caps (pixel ratio, shadow map size, antialias) for a quality preset. */
export function qualityForDevice(preset: QualityPreset, device: DeviceInfo = detectDeviceInfo()): RtsQuality {
  const base = RTS_QUALITY[preset];
  if (!isIosDevice(device)) return base;
  return {
    ...base,
    shadowMapSize: Math.min(base.shadowMapSize, 1024),
    pixelRatioCap: Math.min(base.pixelRatioCap, preset === 'high' ? 1.5 : 1),
    antialias: preset === 'high',
  };
}

function capIosQuality(q: RtsQuality, isIos: boolean): RtsQuality {
  if (!isIos) return q;
  return {
    ...q,
    shadowMapSize: Math.min(q.shadowMapSize, 1024),
    pixelRatioCap: Math.min(q.pixelRatioCap, q.shadows ? 1.5 : 1),
  };
}

export const SUN_COLOR = 0xfff1dc;
export const SUN_INTENSITY = 3.1;
export const SUN_DIR = new THREE.Vector3(-0.45, 0.72, 0.52).normalize();

const SKY_TOP = new THREE.Color(0x5d86b8);
const SKY_HORIZON = new THREE.Color(0xc9d6df);

export class RtsScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 2, 30000);
  readonly sun = new THREE.DirectionalLight(SUN_COLOR, SUN_INTENSITY);
  readonly hemi = new THREE.HemisphereLight(0xbcd2ea, 0x55513f, 0.9);
  /** sun direction (towards the sun) */
  readonly sunDir = SUN_DIR.clone();

  private readonly isIos = isIosDevice(detectDeviceInfo());

  constructor(
    readonly canvas: HTMLCanvasElement,
    public quality: RtsQuality,
  ) {
    this.quality = capIosQuality(quality, this.isIos);
    const antialias = this.quality.antialias ?? this.quality.shadows;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene.background = this.makeSkyTexture();
    this.scene.fog = new THREE.Fog(SKY_HORIZON.clone(), 6000, 22000);
    this.scene.environment = this.makeEnvironment();
    this.scene.environmentIntensity = 0.45;

    this.sun.castShadow = this.quality.shadows;
    this.sun.shadow.mapSize.set(this.quality.shadowMapSize, this.quality.shadowMapSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.sun, this.sun.target, this.hemi);
    this.resize();
  }

  setQuality(q: RtsQuality): void {
    const capped = capIosQuality(q, this.isIos);
    this.quality = capped;
    this.renderer.shadowMap.enabled = capped.shadows;
    this.sun.castShadow = capped.shadows;
    this.sun.shadow.mapSize.set(capped.shadowMapSize, capped.shadowMapSize);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.resize();
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality.pixelRatioCap));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Places the shadow box around the point the camera looks at. */
  followTarget(x: number, y: number, z: number, viewDist: number): void {
    const extent = Math.min(2600, Math.max(160, viewDist * 1.1));
    const cam = this.sun.shadow.camera;
    cam.left = -extent;
    cam.right = extent;
    cam.top = extent;
    cam.bottom = -extent;
    cam.near = 10;
    cam.far = 6000;
    cam.updateProjectionMatrix();
    // snap to shadow texels so the shadows do not shimmer while panning
    const texel = (extent * 2) / this.quality.shadowMapSize;
    const sx = Math.round(x / texel) * texel;
    const sz = Math.round(z / texel) * texel;
    this.sun.target.position.set(sx, y, sz);
    this.sun.position.set(sx + this.sunDir.x * 3000, y + this.sunDir.y * 3000, sz + this.sunDir.z * 3000);
    this.sun.castShadow = this.quality.shadows && viewDist < 3500;
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  private makeSkyTexture(): THREE.Texture {
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 256;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, `#${SKY_TOP.getHexString()}`);
    grad.addColorStop(0.62, `#${SKY_HORIZON.getHexString()}`);
    grad.addColorStop(1, '#b7c0b8');
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /** Prefiltered environment from a gradient sky with a sun glow, for reflections and ambient. */
  private makeEnvironment(): THREE.Texture {
    const skyScene = new THREE.Scene();
    const geo = new THREE.SphereGeometry(100, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { top: { value: SKY_TOP }, horizon: { value: SKY_HORIZON }, sun: { value: this.sunDir } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: `
        uniform vec3 top; uniform vec3 horizon; uniform vec3 sun; varying vec3 vDir;
        void main(){
          float h = clamp(vDir.y, -1., 1.);
          vec3 c = mix(horizon, top, pow(max(h, 0.), 0.6));
          c = mix(c, vec3(0.32, 0.31, 0.27), smoothstep(0.0, -0.15, h));
          c += vec3(1.0, 0.9, 0.7) * pow(max(dot(normalize(vDir), sun), 0.), 64.) * 6.;
          gl_FragColor = vec4(c, 1.);
        }`,
    });
    skyScene.add(new THREE.Mesh(geo, mat));
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = pmrem.fromScene(skyScene, 0.02).texture;
    pmrem.dispose();
    geo.dispose();
    mat.dispose();
    return env;
  }
}
