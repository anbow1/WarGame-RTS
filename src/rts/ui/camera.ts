// RTS camera: looks at a ground point from a distance, tilting from an oblique view close in to
// nearly top-down far out. Pans with WASD / arrows / screen edges, zooms towards the cursor,
// rotates with Q/E or the middle mouse button.

import * as THREE from 'three';
import type { Area } from '../campaign/types';
import { MAP_HALF_M } from '../config';
import type { GameMap } from '../map/gameMap';

export const MIN_DIST = 18;
export const MAX_DIST = 9500;
const AREA_MARGIN_M = 150;

/** Clamps the camera look-at target to the map (and to `bounds` + 150 m margin when set). */
export function clampCameraTarget(tx: number, tz: number, bounds?: Area | null): [number, number] {
  const lim = MAP_HALF_M - 50;
  const minX = bounds ? Math.max(-lim, bounds.x0 - AREA_MARGIN_M) : -lim;
  const maxX = bounds ? Math.min(lim, bounds.x1 + AREA_MARGIN_M) : lim;
  const minZ = bounds ? Math.max(-lim, bounds.z0 - AREA_MARGIN_M) : -lim;
  const maxZ = bounds ? Math.min(lim, bounds.z1 + AREA_MARGIN_M) : lim;
  return [
    Math.max(minX, Math.min(maxX, tx)),
    Math.max(minZ, Math.min(maxZ, tz)),
  ];
}

/** Distance (m) below which the camera starts dropping towards a low, ground-level view. */
export const LOW_VIEW_START_M = 110;
/** Pitch (rad) the low view reaches at MIN_DIST before the player's tilt. */
export const LOW_VIEW_PITCH = 0.31;

/** 0 from LOW_VIEW_START_M outwards, rising smoothly to 1 at the closest zoom. */
function lowView(dist: number): number {
  const k = Math.max(0, Math.min(1, (LOW_VIEW_START_M - dist) / (LOW_VIEW_START_M - MIN_DIST)));
  return k * k * (3 - 2 * k);
}

/** How far (rad) the close view looks above its target, so the horizon and the sky come into frame. */
const LOW_VIEW_RAISE = 0.1;

/** Camera pitch above the horizon (rad) for a zoom distance and the player's tilt offset. */
export function cameraPitch(dist: number, tilt = 0): number {
  const t = Math.log(dist / MIN_DIST) / Math.log(MAX_DIST / MIN_DIST);
  const auto = 0.66 + t * 0.6;
  const base = auto + (LOW_VIEW_PITCH - auto) * lowView(dist);
  // the player may tilt a close view further down, towards the sky
  const minPitch = tilt < 0 ? Math.max(0.16, Math.min(0.45, 3.5 / dist)) : Math.max(0.25, Math.min(0.45, 5.5 / dist));
  return Math.min(1.5, Math.max(minPitch, base + tilt));
}

/**
 * Lowest camera height (m) at (cx, cz) from which the line down to the target (tx, ty, tz) clears
 * every roof on its outer three quarters by 1.5 m. Roofs right next to the target are ignored.
 */
export function roofClearY(map: GameMap, tx: number, ty: number, tz: number, cx: number, cz: number): number {
  const bh = (map as Partial<GameMap>).buildingHeightAt;
  if (!bh) return -Infinity;
  let need = -Infinity;
  for (const f of [0.3, 0.45, 0.6, 0.75, 0.9, 1]) {
    const px = tx + (cx - tx) * f;
    const pz = tz + (cz - tz) * f;
    const h = bh.call(map, px, pz);
    if (h <= 0) continue;
    const top = Math.max(0, map.heightAt(px, pz)) + h + 1.5;
    need = Math.max(need, ty + (top - ty) / f);
  }
  return need;
}

export class RtsCamera {
  tx = 0;
  tz = 0;
  ty = 0;
  dist = 1400;
  yaw = Math.PI / 2;
  /** player's tilt offset from the automatic pitch (rad) */
  tilt = 0;
  /** eased extra height that keeps the view over the roofs between camera and target (m) */
  private roofLift = 0;

  constructor(
    private readonly map: GameMap,
    private readonly bounds: Area | null = null,
  ) {}

  /**
   * Pitch above the horizon: ~72° zoomed far out, ~45° at 100 m, then down to ~17° at the closest
   * zoom, a low view along the ground with the horizon in sight.
   */
  get pitch(): number {
    return cameraPitch(this.dist, this.tilt);
  }

  forward(): [number, number] {
    return [Math.sin(this.yaw), Math.cos(this.yaw)];
  }

  right(): [number, number] {
    return [-Math.cos(this.yaw), Math.sin(this.yaw)];
  }

  pan(alongM: number, rightM: number): void {
    const [fx, fz] = this.forward();
    const [rx, rz] = this.right();
    this.tx += fx * alongM + rx * rightM;
    this.tz += fz * alongM + rz * rightM;
    this.clamp();
  }

  /** Zoom by `steps` wheel notches; zooming in moves towards the ground point under the cursor. */
  zoom(steps: number, towards: [number, number] | null): void {
    const before = this.dist;
    this.dist = Math.min(MAX_DIST, Math.max(MIN_DIST, this.dist * Math.pow(1.18, steps)));
    if (towards && this.dist < before) {
      const k = 1 - this.dist / before;
      this.tx += (towards[0] - this.tx) * k;
      this.tz += (towards[1] - this.tz) * k;
    }
    this.clamp();
  }

  lookAt(x: number, z: number): void {
    this.tx = x;
    this.tz = z;
    this.clamp();
  }

  apply(camera: THREE.PerspectiveCamera): void {
    this.ty += (Math.max(0, this.map.heightAt(this.tx, this.tz)) - this.ty) * 0.2;
    const p = this.pitch;
    const [fx, fz] = this.forward();
    const horiz = Math.cos(p) * this.dist;
    let x = this.tx - fx * horiz;
    let z = this.tz - fz * horiz;
    let y = this.ty + Math.sin(p) * this.dist;
    const clearance = Math.min(12, Math.max(5, this.dist * 0.22));
    const nearGround = Math.max(
      this.map.heightAt(x, z),
      this.map.heightAt(x + fx * 3, z + fz * 3),
      0,
    );
    const ground = nearGround + clearance;
    if (y < ground) y = ground;
    // the low close-in view must not end up behind a house: rise over any roof between the camera
    // and its target (eased, so panning along a street does not jump)
    const lift = Math.max(0, roofClearY(this.map, this.tx, this.ty, this.tz, x, z) - y);
    this.roofLift += (lift - this.roofLift) * (lift > this.roofLift ? 0.35 : 0.08);
    y += this.roofLift;
    x = Math.max(-MAP_HALF_M * 1.6, Math.min(MAP_HALF_M * 1.6, x));
    z = Math.max(-MAP_HALF_M * 1.6, Math.min(MAP_HALF_M * 1.6, z));
    camera.position.set(x, y, z);
    camera.lookAt(this.tx, this.ty, this.tz);
    camera.rotateX(LOW_VIEW_RAISE * lowView(this.dist));
    camera.far = Math.max(12000, this.dist * 4);
    camera.near = Math.max(0.5, this.dist / 400);
    camera.updateProjectionMatrix();
  }

  private clamp(): void {
    [this.tx, this.tz] = clampCameraTarget(this.tx, this.tz, this.bounds);
  }
}
