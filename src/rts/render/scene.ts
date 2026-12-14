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

export interface CanvasMetrics {
  cssWidth: number;
  cssHeight: number;
  pixelRatio: number;
  bufferWidth: number;
  bufferHeight: number;
}

/** Computes CSS size, effective pixel ratio, and integer WebGL backing-buffer dimensions. */
export function computeCanvasMetrics(
  viewportWidth: number,
  viewportHeight: number,
  devicePixelRatio: number,
  pixelRatioCap: number,
): CanvasMetrics {
  const cssWidth = Math.max(1, Math.round(viewportWidth));
  const cssHeight = Math.max(1, Math.round(viewportHeight));
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const cap = Number.isFinite(pixelRatioCap) && pixelRatioCap > 0 ? pixelRatioCap : 1;
  const pixelRatio = Math.min(dpr, cap);
  return {
    cssWidth,
    cssHeight,
    pixelRatio,
    bufferWidth: Math.max(1, Math.floor(cssWidth * pixelRatio)),
    bufferHeight: Math.max(1, Math.floor(cssHeight * pixelRatio)),
  };
}

/** True on touch devices whose primary pointer is coarse and that have no fine pointer. */
export function isCoarseTouchDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  const hasTouch = (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) || 'ontouchstart' in window;
  if (!hasTouch) return false;
  const coarse = window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(any-pointer: coarse)').matches;
  const fine = window.matchMedia('(pointer: fine)').matches || window.matchMedia('(any-pointer: fine)').matches;
  return coarse && !fine;
}

/** Chooses the initial graphics preset: stored choice wins, else 'minimal' on iOS/coarse-touch tablets. */
export function resolveInitialQuality(
  stored: string | null | undefined,
  device: DeviceInfo = detectDeviceInfo(),
  coarseNoFine: boolean = isCoarseTouchDevice(),
): QualityPreset {
  if (stored === 'high' || stored === 'low' || stored === 'minimal') return stored;
  return isIosDevice(device) || coarseNoFine ? 'minimal' : 'high';
}

export interface ViewportMetricsInput {
  clientWidth?: number;
  clientHeight?: number;
  visualWidth?: number;
  visualHeight?: number;
  visualScale?: number;
  innerWidth: number;
  innerHeight: number;
  devicePixelRatio?: number;
}

/**
 * Resolves the logical CSS viewport size and devicePixelRatio from the layout viewport,
 * only using visualViewport when unzoomed (scale === 1).
 */
export function resolveViewportSize(input: ViewportMetricsInput): { width: number; height: number; dpr: number } {
  const visualUnzoomed = input.visualScale === undefined || Math.abs(input.visualScale - 1) < 1e-3;
  const width =
    visualUnzoomed && input.visualWidth && input.visualWidth > 0
      ? input.visualWidth
      : input.clientWidth && input.clientWidth > 0
        ? input.clientWidth
        : input.innerWidth;
  const height =
    visualUnzoomed && input.visualHeight && input.visualHeight > 0
      ? input.visualHeight
      : input.clientHeight && input.clientHeight > 0
        ? input.clientHeight
        : input.innerHeight;
  return {
    width,
    height,
    dpr: input.devicePixelRatio && input.devicePixelRatio > 0 ? input.devicePixelRatio : 1,
  };
}

/** Reads the current layout-safe viewport size and DPR without reading the canvas's own size. */
export function readViewportSize(_canvas?: HTMLCanvasElement): { width: number; height: number; dpr: number } {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  const docEl = typeof document !== 'undefined' ? document.documentElement : null;
  return resolveViewportSize({
    clientWidth: docEl?.clientWidth,
    clientHeight: docEl?.clientHeight,
    visualWidth: vv?.width,
    visualHeight: vv?.height,
    visualScale: vv?.scale,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio,
  });
}

let zoomResetPending = false;

/**
 * Resets iOS Safari page pinch-zoom when `visualViewport.scale !== 1` by briefly toggling the
 * viewport meta tag's `content` attribute and restoring it.
 */
export function resetIosPageZoom(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const vv = window.visualViewport;
  if (!vv || Math.abs(vv.scale - 1) < 1e-3 || zoomResetPending) return;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  const original = meta.getAttribute('content');
  if (!original) return;
  zoomResetPending = true;
  const bumped = original.includes('maximum-scale=1')
    ? original.replace(/maximum-scale=1(?:\.\d+)?/, 'maximum-scale=1.0001')
    : `${original}, maximum-scale=1`;
  meta.setAttribute('content', bumped);
  void document.documentElement.clientWidth;
  window.setTimeout(() => {
    meta.setAttribute('content', original);
    zoomResetPending = false;
  }, 0);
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

  onContextLost?: () => void;
  onContextRestored?: () => void;

  private readonly isIos = isIosDevice(detectDeviceInfo());
  private contextLost = false;
  private lastViewportW = 0;
  private lastViewportH = 0;
  private lastDpr = 0;
  private lastCap = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    public quality: RtsQuality,
  ) {
    this.quality = capIosQuality(quality, this.isIos);
    const vp = readViewportSize();
    const initial = computeCanvasMetrics(vp.width, vp.height, vp.dpr, this.quality.pixelRatioCap);
    // Size the canvas before WebGL context creation so Safari does not lock a 300x150 backing store;
    // keep CSS layout driven by #view { position: fixed; inset: 0; width: 100%; height: 100% }.
    canvas.width = initial.bufferWidth;
    canvas.height = initial.bufferHeight;
    canvas.style.width = '';
    canvas.style.height = '';

    const antialias = this.quality.antialias ?? this.quality.shadows;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.renderer.shadowMap.autoUpdate = this.quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.resize();

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.onContextLost?.();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      if (this.onContextRestored) {
        this.onContextRestored();
        return;
      }
      const oldEnv = this.scene.environment;
      this.scene.environment = this.makeEnvironment();
      oldEnv?.dispose();
      this.renderer.shadowMap.enabled = this.quality.shadows;
      this.renderer.shadowMap.autoUpdate = this.quality.shadows;
      this.renderer.shadowMap.needsUpdate = this.quality.shadows;
      this.resize();
    });

    this.scene.background = this.makeSkyTexture();
    this.scene.fog = new THREE.Fog(SKY_HORIZON.clone(), 6000, 22000);
    this.scene.environment = this.makeEnvironment();
    this.scene.environmentIntensity = 0.45;

    this.sun.castShadow = this.quality.shadows;
    if (this.quality.shadows) {
      this.sun.shadow.mapSize.set(this.quality.shadowMapSize, this.quality.shadowMapSize);
      this.sun.shadow.bias = -0.0004;
      this.sun.shadow.normalBias = 0.6;
    }
    this.scene.add(this.sun, this.sun.target, this.hemi);
  }

  setQuality(q: RtsQuality): void {
    const capped = capIosQuality(q, this.isIos);
    this.quality = capped;
    this.renderer.shadowMap.enabled = capped.shadows;
    this.renderer.shadowMap.autoUpdate = capped.shadows;
    this.sun.castShadow = capped.shadows;
    if (capped.shadows) {
      this.sun.shadow.mapSize.set(capped.shadowMapSize, capped.shadowMapSize);
    }
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.resize();
  }

  resize(): void {
    const { width, height, dpr } = readViewportSize();
    const m = computeCanvasMetrics(width, height, dpr, this.quality.pixelRatioCap);
    this.lastViewportW = m.cssWidth;
    this.lastViewportH = m.cssHeight;
    this.lastDpr = dpr;
    this.lastCap = this.quality.pixelRatioCap;
    // Update size and pixelRatio in one step without overriding CSS width/height 100%.
    this.renderer.setDrawingBufferSize(m.cssWidth, m.cssHeight, m.pixelRatio);
    this.renderer.setScissor(0, 0, m.cssWidth, m.cssHeight);
    this.renderer.setScissorTest(false);
    this.camera.aspect = m.cssWidth / m.cssHeight;
    this.camera.updateProjectionMatrix();
  }

  /** Places the shadow box around the point the camera looks at. */
  followTarget(x: number, y: number, z: number, viewDist: number): void {
    if (!this.quality.shadows) {
      this.sun.castShadow = false;
      return;
    }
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
    this.sun.castShadow = viewDist < 3500;
  }

  render(): void {
    if (this.contextLost || this.renderer.getContext().isContextLost()) return;
    const { width, height, dpr } = readViewportSize();
    const m = computeCanvasMetrics(width, height, dpr, this.quality.pixelRatioCap);
    if (
      m.cssWidth !== this.lastViewportW ||
      m.cssHeight !== this.lastViewportH ||
      dpr !== this.lastDpr ||
      this.quality.pixelRatioCap !== this.lastCap ||
      this.canvas.width !== m.bufferWidth ||
      this.canvas.height !== m.bufferHeight
    ) {
      this.resize();
    }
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
    const pmremSize = this.isIos ? 64 : 256;
    const env = pmrem.fromScene(skyScene, 0.02, 0.1, 100, { size: pmremSize }).texture;
    pmrem.dispose();
    geo.dispose();
    mat.dispose();
    return env;
  }
}
