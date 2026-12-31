// Renderer, lights, sky and the image-based light. The sun's shadow box follows the camera's
// ground target and grows with zoom; shadows switch off when the view is too high to see them.

import * as THREE from 'three';
import { applyAtmosphere, driftClouds, installAtmosphere, makeSky, thinFog } from './atmosphere';
import { setHeat as setHeatUniform, setHeatTime } from './heat';
import { type DeviceInfo, detectDeviceInfo, isIosDevice, isRich, type QualityPreset } from './textureBudget';
import { HDR_OUTPUT, PostProcess } from './post';
import { MIRROR, type WaterMirror } from './waterMirror';
import { weather } from './weather';

export interface RtsQuality {
  shadows: boolean;
  shadowMapSize: number;
  pixelRatioCap: number;
  antialias?: boolean;
  /** ambient occlusion and glow of bright spots (post.ts) */
  post?: boolean;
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
  /** villages beyond this are drawn as simple houses (m) */
  houseDistance: number;
  /** a second shadow map, for everything beyond the sharp one around the camera's target */
  farShadows?: boolean;
  /** the river mirrors its banks (waterMirror.ts) */
  mirror?: boolean;
  /** share of forest cells that also get a young tree between the big ones (looks only) */
  treeFill?: number;
  /** the picture is drawn at least this many times larger than the window, then scaled down (small screens only) */
  supersample?: number;
}

export const RTS_QUALITY: Record<QualityPreset, RtsQuality> = {
  ultra: {
    shadows: true, shadowMapSize: 6144, farShadows: true, pixelRatioCap: 2, supersample: 1.4, antialias: true, post: true, mirror: true,
    treeFull: 240, treeLite: 480, treeDistance: 7000, treeFill: 0.8, ground: 'full', grass: { radius: 130, density: 46 },
    bushes: { distance: 2600, density: 1 }, houseDistance: 2600,
  },
  high: { shadows: true, shadowMapSize: 4096, pixelRatioCap: 2, antialias: true, post: true, treeFull: 100, treeLite: 380, treeDistance: 4200, ground: 'full', grass: { radius: 75, density: 34 }, bushes: { distance: 1500, density: 1 }, houseDistance: 1100 },
  low: { shadows: false, shadowMapSize: 2048, pixelRatioCap: 1, antialias: false, treeFull: 50, treeLite: 220, treeDistance: 2600, ground: 'lite', grass: { radius: 38, density: 15 }, bushes: { distance: 800, density: 0.7 }, houseDistance: 350 },
  minimal: { shadows: false, shadowMapSize: 1024, pixelRatioCap: 0.75, antialias: false, treeFull: 25, treeLite: 120, treeDistance: 1500, ground: 'flat', grass: null, bushes: { distance: 400, density: 0.35 }, houseDistance: 90 },
};

/** Applies iOS/iPadOS renderer caps (pixel ratio, shadow map size, antialias) for a quality preset. */
export function qualityForDevice(preset: QualityPreset, device: DeviceInfo = detectDeviceInfo()): RtsQuality {
  if (!isIosDevice(device)) return RTS_QUALITY[preset];
  const base = RTS_QUALITY[preset === 'ultra' ? 'high' : preset];
  return {
    ...base,
    shadowMapSize: Math.min(base.shadowMapSize, 1024),
    pixelRatioCap: Math.min(base.pixelRatioCap, isRich(preset) ? 1.5 : 1),
    antialias: isRich(preset),
    post: false,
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

/** Supersampling stops at this many pixels (4K): beyond it the screen is fine enough by itself. */
const SUPERSAMPLE_MAX_PIXELS = 3840 * 2160;

/** Computes CSS size, effective pixel ratio, and integer WebGL backing-buffer dimensions. */
export function computeCanvasMetrics(
  viewportWidth: number,
  viewportHeight: number,
  devicePixelRatio: number,
  pixelRatioCap: number,
  supersample = 0,
): CanvasMetrics {
  const cssWidth = Math.max(1, Math.round(viewportWidth));
  const cssHeight = Math.max(1, Math.round(viewportHeight));
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const cap = Number.isFinite(pixelRatioCap) && pixelRatioCap > 0 ? pixelRatioCap : 1;
  let pixelRatio = Math.min(dpr, cap);
  if (supersample > pixelRatio) {
    const most = Math.sqrt(SUPERSAMPLE_MAX_PIXELS / (cssWidth * cssHeight));
    pixelRatio = Math.max(pixelRatio, Math.min(supersample, cap, most));
  }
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

/** Tablets and phones are not offered the ultra preset at all. */
export function ultraAllowed(device: DeviceInfo = detectDeviceInfo(), coarseNoFine: boolean = isCoarseTouchDevice()): boolean {
  return !isIosDevice(device) && !coarseNoFine;
}

/** Chooses the initial graphics preset: stored choice wins, else 'minimal' on iOS/coarse-touch tablets. */
export function resolveInitialQuality(
  stored: string | null | undefined,
  device: DeviceInfo = detectDeviceInfo(),
  coarseNoFine: boolean = isCoarseTouchDevice(),
): QualityPreset {
  if (stored === 'high' || stored === 'low' || stored === 'minimal') return stored;
  if (stored === 'ultra' && ultraAllowed(device, coarseNoFine)) return stored;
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

export const SUN_DIR = new THREE.Vector3(-0.45, 0.72, 0.52).normalize();

/** depth range of the sun's shadow camera (m) */
const SHADOW_NEAR = 10;
const SHADOW_FAR = 6000;
/** size of the ultra preset's wide map */
const FAR_SHADOW_MAP = 4096;
const HEAT_BG = new THREE.Color(0x050505);

/**
 * Shadow offsets for a given texel size (m). They must follow the texel: too large and a vehicle's
 * shadow disappears close up, too small and flat ground shadows itself when zoomed out.
 */
export function shadowBias(texel: number, range = SHADOW_FAR - SHADOW_NEAR): { bias: number; normalBias: number } {
  return { bias: -(0.03 + texel * 0.6) / range, normalBias: 0.02 + texel * 0.8 };
}

/** Half side (m) of the shadow box around the camera's target: small shadows (vehicles, men) exist only in it. */
function nearShadowBox(viewDist: number): number {
  return Math.min(2600, Math.max(160, viewDist * 1.1));
}

/** Half sides of the ultra preset's two shadow boxes and how far the wide one is pushed ahead (m). */
export function shadowBoxes(viewDist: number): { near: number; far: number; ahead: number } {
  const near = nearShadowBox(viewDist);
  const far = Math.min(4200, Math.max(1300, viewDist * 2.6));
  // pushed ahead, it must still hold all of the near box, which it takes over from
  return { near, far, ahead: Math.min(far * 0.55, far - near) };
}

export class RtsScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 2, 30000);
  readonly weather = weather();
  readonly sun = new THREE.DirectionalLight(this.weather.sunColor, this.weather.sunIntensity);
  readonly hemi = new THREE.HemisphereLight(this.weather.hemiSky, this.weather.hemiGround, this.weather.hemiIntensity);
  /** sun direction (towards the sun) */
  readonly sunDir = (this.weather.sun ? SUN_DIR.set(...this.weather.sun).normalize() : SUN_DIR).clone();

  private sunFar: THREE.DirectionalLight | null = null;
  private frame = 0;
  /** the river's mirror image, on the ultra preset (set by main.ts) */
  mirror: WaterMirror | null = null;
  /** rain lines hidden while thermal view is active (set by main.ts) */
  rain: THREE.Object3D | null = null;

  onContextLost?: () => void;
  onContextRestored?: () => void;

  private readonly isIos = isIosDevice(detectDeviceInfo());
  private post: PostProcess | null = null;
  private heat = false;
  private savedShadows = false;
  private savedRainVisible = true;
  private savedBg: THREE.Color | THREE.Texture | null = null;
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
    const initial = computeCanvasMetrics(vp.width, vp.height, vp.dpr, this.quality.pixelRatioCap, this.quality.supersample);
    // Size the canvas before WebGL context creation so Safari does not lock a 300x150 backing store;
    // keep CSS layout driven by #view { position: fixed; inset: 0; width: 100%; height: 100% }.
    canvas.width = initial.bufferWidth;
    canvas.height = initial.bufferHeight;
    canvas.style.width = '';
    canvas.style.height = '';

    // patches three's shader chunks, so it must come before the first material compiles
    const usePost = Boolean(this.quality.post && !this.isIos);
    setHeatUniform(false);
    installAtmosphere(this.quality.ground === 'full' ? 3 : this.quality.ground === 'lite' ? 2 : 1, this.poolSlots, this.quality.farShadows, usePost);
    applyAtmosphere(this.weather, this.sunDir);
    if (usePost) this.post = new PostProcess(this.quality.farShadows === true);
    // with post-processing the scene target is the multisampled one
    const antialias = !this.post && (this.quality.antialias ?? this.quality.shadows);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias, powerPreference: 'high-performance' });
    // several passes make one frame: the counters are reset per frame in render()
    this.renderer.info.autoReset = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.weather.exposure * (this.post ? 1.08 : 1);
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.renderer.shadowMap.autoUpdate = this.quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    HDR_OUTPUT.value = this.post ? 1 : 0;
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
      this.savedShadows = this.quality.shadows;
      this.renderer.shadowMap.autoUpdate = this.heat ? false : this.quality.shadows;
      this.renderer.shadowMap.needsUpdate = this.heat ? false : this.quality.shadows;
      this.resize();
    });

    const sky = makeSky(this.weather, this.sunDir, true);
    // last of the opaque objects: only the pixels left free by the terrain are shaded
    sky.renderOrder = 1000;
    this.scene.add(sky);
    // switches the fog code on in every material; its values live in atmosphere.ts
    this.scene.fog = new THREE.FogExp2(this.weather.horizon, this.weather.fogDensity);
    this.scene.environment = this.makeEnvironment();
    this.scene.environmentIntensity = this.weather.envIntensity;

    this.sun.castShadow = this.quality.shadows;
    if (this.quality.shadows) {
      const size = Math.min(this.quality.shadowMapSize, this.renderer.capabilities.maxTextureSize);
      this.sun.shadow.mapSize.set(size, size);
    }
    this.scene.add(this.sun, this.sun.target, this.hemi);
    if (this.quality.shadows && this.quality.farShadows) {
      // black: it only carries the second shadow map, which the sun's own light reads (atmosphere.ts)
      const far = new THREE.DirectionalLight(0x000000, 0);
      far.castShadow = true;
      far.shadow.mapSize.set(FAR_SHADOW_MAP, FAR_SHADOW_MAP);
      far.shadow.autoUpdate = false;
      this.sunFar = far;
      this.scene.add(far, far.target);
    }
  }

  setQuality(q: RtsQuality): void {
    const capped = capIosQuality(q, this.isIos);
    this.quality = capped;
    this.renderer.shadowMap.enabled = capped.shadows;
    this.savedShadows = capped.shadows;
    this.renderer.shadowMap.autoUpdate = this.heat ? false : capped.shadows;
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
    const m = computeCanvasMetrics(width, height, dpr, this.quality.pixelRatioCap, this.quality.supersample);
    this.lastViewportW = m.cssWidth;
    this.lastViewportH = m.cssHeight;
    this.lastDpr = dpr;
    this.lastCap = this.quality.pixelRatioCap;
    // Update size and pixelRatio in one step without overriding CSS width/height 100%.
    this.renderer.setDrawingBufferSize(m.cssWidth, m.cssHeight, m.pixelRatio);
    this.post?.setSize(this.canvas.width, this.canvas.height);
    this.mirror?.setSize(this.canvas.width, this.canvas.height);
    this.renderer.setScissor(0, 0, m.cssWidth, m.cssHeight);
    this.renderer.setScissorTest(false);
    this.camera.aspect = m.cssWidth / m.cssHeight;
    this.camera.updateProjectionMatrix();
  }

  /** Places the shadow box around the point the camera looks at. */
  followTarget(x: number, y: number, z: number, viewDist: number): void {
    thinFog(this.weather, viewDist);
    if (this.heat) return;
    if (!this.quality.shadows) {
      this.sun.castShadow = false;
      return;
    }
    const cast = viewDist < 3500;
    this.sun.castShadow = cast;
    if (!this.sunFar) {
      this.placeShadowBox(this.sun, x, y, z, nearShadowBox(viewDist));
      return;
    }
    // two maps: a sharp one around the target and a wide, coarse one ahead of the camera
    const boxes = shadowBoxes(viewDist);
    this.placeShadowBox(this.sun, x, y, z, boxes.near);
    this.sunFar.castShadow = cast;
    // the wide map moves little from frame to frame: a third of the frames is enough
    if (this.frame++ % 3 !== 0) return;
    const ahead = new THREE.Vector2(x - this.camera.position.x, z - this.camera.position.z);
    const len = ahead.length();
    // looking straight down there is no "ahead"
    const push = len > 1 ? (boxes.ahead * Math.min(1, len / Math.max(1, viewDist))) / len : 0;
    this.placeShadowBox(this.sunFar, x + ahead.x * push, y, z + ahead.y * push, boxes.far, 7000);
    this.sunFar.shadow.needsUpdate = true;
  }

  /** Centres a light's square shadow box (half side `extent`) on a ground point, seen from `dist` metres towards the sun. */
  private placeShadowBox(light: THREE.DirectionalLight, x: number, y: number, z: number, extent: number, dist = SHADOW_FAR / 2): void {
    const cam = light.shadow.camera;
    cam.left = -extent;
    cam.right = extent;
    cam.top = extent;
    cam.bottom = -extent;
    cam.near = SHADOW_NEAR;
    cam.far = dist * 2;
    cam.updateProjectionMatrix();
    // snap to shadow texels so the shadows do not shimmer while panning
    const texel = (extent * 2) / light.shadow.mapSize.x;
    Object.assign(light.shadow, shadowBias(texel, dist * 2 - SHADOW_NEAR));
    const sx = Math.round(x / texel) * texel;
    const sz = Math.round(z / texel) * texel;
    light.target.position.set(sx, y, sz);
    light.position.set(sx + this.sunDir.x * dist, y + this.sunDir.y * dist, sz + this.sunDir.z * dist);
  }

  /** Night lights (fires, flashes, flares) this preset can afford; none by day. */
  get poolSlots(): number {
    return !this.weather.night ? 0 : this.quality.ground === 'full' ? 10 : this.quality.ground === 'lite' ? 6 : 4;
  }

  /** Leaves out the dearest parts of the ultra preset; false when there is nothing left to leave out. */
  easeUltra(): boolean {
    if (!this.quality.supersample && !this.mirror) return false;
    this.quality = { ...this.quality, supersample: 0 };
    this.mirror?.dispose();
    this.mirror = null;
    this.resize();
    return true;
  }

  /** True while ambient occlusion and glow are on. */
  get postOn(): boolean {
    return this.post !== null;
  }

  /** True while thermal view is active. */
  get heatOn(): boolean {
    return this.heat;
  }

  /** Switches thermal view on or off; returns false when post-processing is unavailable. */
  setHeat(on: boolean): boolean {
    if (on && !this.post) return false;
    if (on === this.heat) return this.heat;
    this.heat = on;
    setHeatUniform(on);
    if (on) {
      this.savedShadows = this.renderer.shadowMap.autoUpdate;
      this.renderer.shadowMap.autoUpdate = false;
      this.savedBg = this.scene.background;
      this.scene.background = HEAT_BG;
      if (this.rain) {
        this.savedRainVisible = this.rain.visible;
        this.rain.visible = false;
      }
      MIRROR.on.value = 0;
    } else {
      this.renderer.shadowMap.autoUpdate = this.savedShadows;
      this.scene.background = this.savedBg;
      this.savedBg = null;
      if (this.rain) this.rain.visible = this.savedRainVisible;
    }
    return this.heat;
  }

  /** Falls back to drawing straight to the screen (materials compile once more). */
  dropPost(): void {
    if (!this.post) return;
    this.setHeat(false);
    this.post.dispose();
    this.post = null;
    HDR_OUTPUT.value = 0;
    this.renderer.setRenderTarget(null);
  }

  /** Compiles every material in the scene, or only in `part` of it, for the target it will be drawn to. */
  compile(part: THREE.Object3D = this.scene): void {
    this.renderer.setRenderTarget(this.post?.scene ?? null);
    this.renderer.compile(part, this.camera, this.scene);
    this.renderer.setRenderTarget(null);
    if (part === this.scene) this.post?.compile(this.renderer);
  }

  render(): void {
    if (this.contextLost || this.renderer.getContext().isContextLost()) return;
    const { width, height, dpr } = readViewportSize();
    const m = computeCanvasMetrics(width, height, dpr, this.quality.pixelRatioCap, this.quality.supersample);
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
    const nowSec = performance.now() / 1000;
    driftClouds(nowSec);
    if (this.heat) setHeatTime(nowSec);
    this.renderer.info.reset();
    if (!this.heat) this.mirror?.render(this.renderer, this.scene, this.camera);
    if (this.post) this.post.render(this.renderer, this.scene, this.camera, this.heat);
    else this.renderer.render(this.scene, this.camera);
  }

  /** Prefiltered environment from the cloudless sky, for reflections and ambient. */
  private makeEnvironment(): THREE.Texture {
    const skyScene = new THREE.Scene();
    const sky = makeSky(this.weather, this.sunDir, false);
    skyScene.add(sky);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const pmremSize = this.isIos ? 64 : 256;
    const env = pmrem.fromScene(skyScene, 0.02, 0.1, 100, { size: pmremSize }).texture;
    pmrem.dispose();
    sky.geometry.dispose();
    sky.material.dispose();
    return env;
  }
}
