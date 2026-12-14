// Touch input for tablets and phones, laid out as in Marchland: one finger drags the map, two
// fingers pinch to zoom and twist to turn it, a tap selects or gives the order (a double tap
// runs), and a long press (a third of a second, with a short vibration) then a drag sets a front
// and its facing, as the right-button drag does with a mouse.

import { readViewportSize } from '../render/scene';
import type { RtsCamera } from './camera';
import type { Controls } from './controls';

const TAP_MOVE_PX = 12;
const TAP_MS = 350;
const LONG_PRESS_MS = 330;
export const DOUBLE_TAP_MS = 350;
export const DOUBLE_TAP_PX = 30;

export interface TapState {
  x: number;
  y: number;
  t: number;
  count: number;
}

/** Advances tap count (1 -> 2 -> 3 -> 1) within the double-tap window and distance. */
export function nextTapState(
  prev: TapState,
  x: number,
  y: number,
  now: number,
  maxMs = DOUBLE_TAP_MS,
  maxPx = DOUBLE_TAP_PX,
): TapState {
  const chained = prev.count > 0 && prev.count < 3 && now - prev.t < maxMs && Math.hypot(x - prev.x, y - prev.y) < maxPx;
  const count = chained ? prev.count + 1 : 1;
  return { x, y, t: count >= 3 ? 0 : now, count };
}

interface Finger {
  x: number;
  y: number;
  x0: number;
  y0: number;
  t0: number;
}

export class TouchInput {
  private readonly fingers = new Map<number, Finger>();
  /** the gesture in progress */
  private mode: 'none' | 'pan' | 'pinch' | 'front' | 'press' = 'none';
  private longTimer = 0;
  private pinch: { d: number; a: number } | null = null;
  private lastTap: TapState = { x: 0, y: 0, t: 0, count: 0 };

  constructor(
    canvas: HTMLCanvasElement,
    private readonly controls: Controls,
    private readonly cam: RtsCamera,
  ) {
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.cancel(e));
  }

  private down(e: PointerEvent): void {
    if (e.pointerType !== 'touch') return;
    e.preventDefault();
    this.controls.ignoreMouseUntil = performance.now() + 800;
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: e.timeStamp });
    if (this.fingers.size === 1) {
      this.mode = 'press';
      clearTimeout(this.longTimer);
      this.longTimer = window.setTimeout(() => this.longPress(), LONG_PRESS_MS);
    } else if (this.fingers.size === 2) {
      clearTimeout(this.longTimer);
      if (this.mode === 'front') this.controls.frontEnd();
      this.mode = 'pinch';
      this.pinch = this.measure();
    }
  }

  private longPress(): void {
    if (this.mode !== 'press' || this.fingers.size !== 1) return;
    const f = [...this.fingers.values()][0]!;
    if (this.controls.frontStart(f.x0, f.y0)) {
      this.mode = 'front';
      navigator.vibrate?.(25);
      this.controls.frontMove(f.x, f.y);
    }
  }

  private move(e: PointerEvent): void {
    if (e.pointerType !== 'touch') return;
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    this.controls.ignoreMouseUntil = performance.now() + 800;
    const dx = e.clientX - f.x;
    const dy = e.clientY - f.y;
    f.x = e.clientX;
    f.y = e.clientY;
    // on a slow frame the move can come before the long-press timer: the hold still counts
    if (this.mode === 'press' && e.timeStamp - f.t0 >= LONG_PRESS_MS) {
      clearTimeout(this.longTimer);
      this.longPress();
    }
    if (this.mode === 'press' && Math.hypot(f.x - f.x0, f.y - f.y0) > TAP_MOVE_PX) {
      clearTimeout(this.longTimer);
      this.mode = 'pan';
    }
    if (this.mode === 'pan') {
      // the ground follows the finger
      const k = (this.cam.dist * 1.3) / readViewportSize().height;
      this.cam.pan(dy * k, -dx * k);
    } else if (this.mode === 'front') {
      this.controls.frontMove(f.x, f.y);
    } else if (this.mode === 'pinch' && this.pinch) {
      const now = this.measure();
      if (!now) return;
      if (now.d > 1 && this.pinch.d > 1) {
        const steps = Math.log(this.pinch.d / now.d) / Math.log(1.18);
        const [cx, cy] = this.centre();
        this.cam.zoom(steps, this.controls.groundAt(cx, cy));
      }
      let da = now.a - this.pinch.a;
      if (da > Math.PI) da -= Math.PI * 2;
      if (da < -Math.PI) da += Math.PI * 2;
      this.cam.yaw += da;
      this.pinch = now;
    }
  }

  private up(e: PointerEvent): void {
    if (e.pointerType !== 'touch') return;
    const f = this.fingers.get(e.pointerId);
    this.fingers.delete(e.pointerId);
    this.controls.ignoreMouseUntil = performance.now() + 800;
    clearTimeout(this.longTimer);
    if (!f) return;
    if (this.mode === 'front') {
      this.controls.frontEnd();
      this.mode = 'none';
      return;
    }
    if (this.mode === 'press' && e.timeStamp - f.t0 < TAP_MS + LONG_PRESS_MS) {
      this.lastTap = nextTapState(this.lastTap, f.x, f.y, performance.now());
      this.controls.tap(f.x, f.y, this.lastTap.count);
    }
    if (this.fingers.size === 0) {
      this.mode = 'none';
      this.pinch = null;
    } else if (this.fingers.size === 1) {
      // one finger left after a pinch: carry on panning with it
      this.mode = 'pan';
      this.pinch = null;
    }
  }

  private cancel(e: PointerEvent): void {
    this.fingers.delete(e.pointerId);
    clearTimeout(this.longTimer);
    if (this.mode === 'front') {
      this.controls.rdrag = null;
      this.controls.front = null;
    }
    if (this.fingers.size === 0) this.mode = 'none';
  }

  private centre(): [number, number] {
    const fs = [...this.fingers.values()];
    return [fs.reduce((a, f) => a + f.x, 0) / fs.length, fs.reduce((a, f) => a + f.y, 0) / fs.length];
  }

  private measure(): { d: number; a: number } | null {
    const fs = [...this.fingers.values()];
    if (fs.length < 2) return null;
    const [a, b] = fs as [Finger, Finger];
    return { d: Math.hypot(b.x - a.x, b.y - a.y), a: Math.atan2(b.y - a.y, b.x - a.x) };
  }
}
