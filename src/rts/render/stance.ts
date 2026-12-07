// Pure math for vehicle ground-following stance, suspension pitch/roll spring-damper,
// and travel vibration bob. Angles follow Three.js Euler(..., 'YXZ') on a +Z-forward hull:
// negative X rotation lifts the nose (+Z), positive Z rotation lifts the left side (+X).

export interface StanceSamplePoints {
  frontX: number;
  frontZ: number;
  rearX: number;
  rearZ: number;
  leftX: number;
  leftZ: number;
  rightX: number;
  rightZ: number;
}

export interface SpringState {
  pos: number;
  vel: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Sample coordinates at ±0.4 × length along heading and ±0.4 × width across it. */
export function stanceSamplePoints(x: number, z: number, heading: number, length: number, width: number): StanceSamplePoints {
  const halfL = 0.4 * length;
  const halfW = 0.4 * width;
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  // local +X (left when facing +Z) rotated by `heading` around +Y
  const lx = Math.cos(heading);
  const lz = -Math.sin(heading);
  return {
    frontX: x + fx * halfL,
    frontZ: z + fz * halfL,
    rearX: x - fx * halfL,
    rearZ: z - fz * halfL,
    leftX: x + lx * halfW,
    leftZ: z + lz * halfW,
    rightX: x - lx * halfW,
    rightZ: z - lz * halfW,
  };
}

/** Pitch and roll (rad) derived from heights at the four ±0.4 span sample points. */
export function stanceFromHeights(
  hFront: number,
  hRear: number,
  hLeft: number,
  hRight: number,
  length: number,
  width: number,
): { pitch: number; roll: number } {
  const spanL = 0.8 * length;
  const spanW = 0.8 * width;
  return {
    pitch: spanL > 1e-4 ? -Math.atan2(hFront - hRear, spanL) || 0 : 0,
    roll: spanW > 1e-4 ? Math.atan2(hLeft - hRight, spanW) || 0 : 0,
  };
}

/** First-order exponential filter toward `target` with time constant `tau` (s). */
export function expSmooth(current: number, target: number, dt: number, tau: number): number {
  if (dt <= 0) return current;
  if (tau <= 0) return target;
  return current + (target - current) * (1 - Math.exp(-dt / tau));
}

/** Target suspension pitch (rad) from acceleration and roll (rad) from turn rate × speed. */
export function suspensionTargets(accel: number, yawRate: number, speed: number): { pitch: number; roll: number } {
  return {
    pitch: clamp(-accel * 0.012, -0.06, 0.06) || 0,
    roll: clamp(yawRate * speed * 0.004, -0.04, 0.04) || 0,
  };
}

/**
 * Advance a damped spring-damper toward `target` over `dt` (s).
 * Defaults (`omega = 6.5` rad/s, `zeta = 0.78`) settle with a ~0.25 s characteristic time.
 */
export function stepSpring(state: SpringState, target: number, dt: number, omega = 6.5, zeta = 0.78): number {
  if (dt <= 0) return state.pos;
  // substep large frames so semi-implicit Euler remains unconditionally stable
  const steps = Math.max(1, Math.ceil(dt / 0.02));
  const h = dt / steps;
  const k = omega * omega;
  const c = 2 * zeta * omega;
  for (let i = 0; i < steps; i++) {
    const a = (target - state.pos) * k - state.vel * c;
    state.vel += a * h;
    state.pos += state.vel * h;
  }
  return state.pos;
}

/** Vertical chassis vibration bob (m) while driving. */
export function suspensionBob(distance: number, speed: number, tracked: boolean): number {
  const amp = tracked ? 0.03 : 0.015;
  return amp * Math.sin(distance * 2.3) * Math.min(1, Math.abs(speed) / 5);
}
