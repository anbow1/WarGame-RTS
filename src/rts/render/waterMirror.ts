// The river mirrors its banks, trees, houses and the sky (ultra preset): the scene is drawn once
// more from below the water into a half-size picture, which the water shader (waterView.ts) looks
// up. Only while some of the river is in view and the camera is low enough to see a reflection.

import * as THREE from 'three';
import { CELL_M, GRID_N, MAP_HALF_M, WATER_LEVEL_M } from '../config';

/** Shared with the water material: the picture, how to look it up, and its share (0 = none). */
export const MIRROR = {
  map: { value: null as THREE.Texture | null },
  matrix: { value: new THREE.Matrix4() },
  on: { value: 0 },
};

/** camera height above the water: full reflection below the first, none above the second (m) */
const FADE_LOW_M = 260;
const FADE_HIGH_M = 480;
/** the picture starts this far below the surface, so no gap opens along the bank (m) */
const CLIP_BELOW_M = 0.25;
/** water is looked for in squares of this many height cells */
const BLOCK = 16;

/** 0..1 share of the reflection by the camera's height above the water and how steeply it looks down (-1 = straight). */
export function mirrorShare(height: number, lookY: number): number {
  if (height <= 0) return 0;
  const t = Math.min(1, Math.max(0, (height - FADE_LOW_M) / (FADE_HIGH_M - FADE_LOW_M)));
  // looking steeply down there is next to nothing to see
  const s = Math.min(1, Math.max(0, (lookY + 0.94) / 0.14));
  return (1 - t * t * (3 - 2 * t)) * s;
}

/** Spheres around every patch of open water, to know whether any is in view. */
export function waterPatches(heights: Float32Array): THREE.Sphere[] {
  const out: THREE.Sphere[] = [];
  const size = BLOCK * CELL_M;
  for (let bj = 0; bj < GRID_N - 1; bj += BLOCK) {
    for (let bi = 0; bi < GRID_N - 1; bi += BLOCK) {
      let wet = false;
      for (let j = bj; j <= Math.min(GRID_N - 1, bj + BLOCK) && !wet; j++) {
        for (let i = bi; i <= Math.min(GRID_N - 1, bi + BLOCK) && !wet; i++) wet = heights[j * GRID_N + i]! < WATER_LEVEL_M;
      }
      if (wet) out.push(new THREE.Sphere(new THREE.Vector3(-MAP_HALF_M + bi * CELL_M + size / 2, WATER_LEVEL_M, -MAP_HALF_M + bj * CELL_M + size / 2), size * 0.71));
    }
  }
  return out;
}

/** Sets `out` to the camera below the water that sees what the surface at height `level` reflects. */
export function mirrorCamera(cam: THREE.PerspectiveCamera, out: THREE.PerspectiveCamera, level: number): void {
  const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
  const look = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 2).negate();
  const pos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
  out.position.set(pos.x, 2 * level - pos.y, pos.z);
  out.up.set(up.x, -up.y, up.z);
  out.lookAt(pos.x + look.x, 2 * level - (pos.y + look.y), pos.z + look.z);
  out.far = cam.far;
  out.updateMatrixWorld();
  out.projectionMatrix.copy(cam.projectionMatrix);
  // the near plane is tilted into the water surface: the bed and the ground below it must not show
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(level - CLIP_BELOW_M)).applyMatrix4(out.matrixWorldInverse);
  const e = out.projectionMatrix.elements;
  const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  const q = new THREE.Vector4((Math.sign(clip.x) + e[8]!) / e[0]!, (Math.sign(clip.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!);
  clip.multiplyScalar(2 / clip.dot(q));
  e[2] = clip.x;
  e[6] = clip.y;
  e[10] = clip.z + 1;
  e[14] = clip.w;
  out.projectionMatrixInverse.copy(out.projectionMatrix).invert();
}

export class WaterMirror {
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  private readonly cam = new THREE.PerspectiveCamera();
  private readonly patches: THREE.Sphere[];
  private readonly frustum = new THREE.Frustum();
  private readonly m = new THREE.Matrix4();

  /** `hidden`: what the reflection leaves out (the water itself, grass, ground marks). */
  constructor(heights: Float32Array, private readonly hidden: THREE.Object3D[]) {
    this.patches = waterPatches(heights);
    MIRROR.map.value = this.target.texture;
  }

  setSize(w: number, h: number): void {
    this.target.setSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
  }

  render(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    MIRROR.on.value = 0;
    camera.updateMatrixWorld();
    const share = mirrorShare(camera.position.y - WATER_LEVEL_M, -camera.matrixWorld.elements[9]!);
    if (share <= 0) return;
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (!this.patches.some((p) => this.frustum.intersectsSphere(p))) return;
    mirrorCamera(camera, this.cam, WATER_LEVEL_M);
    MIRROR.matrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(this.cam.projectionMatrix)
      .multiply(this.cam.matrixWorldInverse);

    const shown = this.hidden.map((o) => o.visible);
    for (const o of this.hidden) o.visible = false;
    // the shadow maps of the last frame will do
    const shadows = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(scene, this.cam);
    r.setRenderTarget(null);
    r.shadowMap.autoUpdate = shadows;
    this.hidden.forEach((o, i) => (o.visible = shown[i]!));
    MIRROR.on.value = share;
  }

  dispose(): void {
    MIRROR.on.value = 0;
    MIRROR.map.value = null;
    this.target.dispose();
  }
}
