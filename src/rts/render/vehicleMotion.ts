// How the parts of a vehicle move: gun elevation, recoil, loading ramp, antenna mast, rotor spin, helicopter
// bank. Pure sums without three.js, so the rules' program can work them out for the Godot version too.
// Only what is drawn: nothing here touches the battle.

import { isIndirectWeapon, type WeaponKind } from '../config';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Gun elevation rate (rad/s). */
export const ELEV_RATE = 25 * DEG;
/** Seconds a fire mission keeps the barrel raised after the last round. */
export const MISSION_HOLD_S = 6;
/** Animation runs only for vehicles this close to the camera (m). */
export const ANIM_RANGE_M = 900;

/** Direct fire: angle to the target plus a small ballistic lift, clamped to -8..+20 degrees (more for AA guns). */
export function directElevation(dy: number, dist: number, maxDeg = 20): number {
  const d = Math.max(dist, 1);
  const lift = Math.min(0.05, 0.004 + d * 1.1e-5);
  return clamp(Math.atan2(dy, d) + lift, -8 * DEG, maxDeg * DEG);
}

/** Indirect fire: a high angle, steeper at short range (65 degrees near, 35 degrees at 22 km and beyond). */
export function indirectElevation(range: number): number {
  const t = clamp((range - 2000) / 20000, 0, 1);
  return (65 - 30 * t) * DEG;
}

/** Move `cur` towards `target` by at most `maxDelta`. */
export function stepToward(cur: number, target: number, maxDelta: number): number {
  const d = target - cur;
  return Math.abs(d) <= maxDelta ? target : cur + Math.sign(d) * maxDelta;
}

const RECOIL_ATTACK_S = 0.04;
export const RECOIL_RETURN_S = 0.25;

/** Gun slide (m, backwards) `t` seconds after a shot: a quick kick back, then a smooth return. */
export function recoilOffset(t: number, peak: number): number {
  if (t < 0 || t >= RECOIL_ATTACK_S + RECOIL_RETURN_S) return 0;
  if (t < RECOIL_ATTACK_S) return peak * (t / RECOIL_ATTACK_S);
  const s = (t - RECOIL_ATTACK_S) / RECOIL_RETURN_S;
  return peak * (1 - s * s * (3 - 2 * s));
}

export interface Recoil {
  /** gun slide in metres; 0 = none */
  slide: number;
  /** hull pitch impulse (rad/s, nose up) */
  kick: number;
}

/** What a shot of this weapon kind does to the shooter; null = nothing (missiles, rockets, small arms). */
export function recoilFor(kind: WeaponKind): Recoil | null {
  switch (kind) {
    case 'gun': return { slide: 0.35, kick: 0.22 };
    case 'howitzer': return { slide: 0.35, kick: 0.3 };
    case 'autocannon':
    case 'aagun': return { slide: 0.15, kick: 0 };
    case 'mortar': return { slide: 0.15, kick: 0.08 };
    default: return null;
  }
}

export interface RampState {
  /** 0 closed .. 1 open, linear in time */
  t: number;
  /** seconds left before it closes again */
  hold: number;
}

export const RAMP_EASE_S = 1.2;
export const RAMP_HOLD_S = 3;

/** Advance the ramp: `trigger` (passengers changed, load or unload in progress) opens it, it closes `RAMP_HOLD_S` after. Returns the eased opening 0..1. */
export function stepRamp(s: RampState, dt: number, trigger: boolean): number {
  if (trigger) s.hold = RAMP_HOLD_S;
  const open = s.hold > 0;
  s.hold = Math.max(0, s.hold - dt);
  s.t = clamp(s.t + (open ? dt : -dt) / RAMP_EASE_S, 0, 1);
  return s.t * s.t * (3 - 2 * s.t);
}

export const ROTOR_IDLE = 0.3;
const ROTOR_RATE_PER_S = (1 - ROTOR_IDLE) / 4;

/** Rotor speed as a fraction of full: eases between idle (30 %) and full over about 4 s. */
export function stepRotor(rate: number, flying: boolean, dt: number): number {
  return stepToward(rate, flying ? 1 : ROTOR_IDLE, ROTOR_RATE_PER_S * dt);
}

/** A helicopter is spun up when it is off the ground or moving, and not on a rearm pad. */
export function rotorSpunUp(altitude: number, speed: number, rearmLeft: number): boolean {
  if (rearmLeft > 0) return false;
  return altitude > 0.5 || speed > 0.5;
}

/** Bank angle (rad, negative = left side down in this renderer's Euler order) into a turn, at most 25 degrees. */
export function bankTarget(yawRate: number, speed: number): number {
  return -clamp(Math.atan((speed * yawRate) / 9.81) * 1.5, -25 * DEG, 25 * DEG);
}

/** Nose-down pitch (rad, positive = nose down) from speed and acceleration: braking flares the nose up. */
export function heliPitchTarget(speed: number, accel: number): number {
  return clamp(Math.min(0.25, speed / 260) + accel * 0.012, -0.2, 0.35);
}

/** Wheel travel uniform value passed to `uWheelAngle` (negative so forward travel rolls top toward local -Z nose). */
export function wheelUniformTravel(dist: number): number {
  return -dist;
}

/** Wrapped track UV shift in `[0, 1)` for travel `dist` (m) and per-metre `scroll` rate. */
export function trackShiftUv(dist: number, scroll: number): number {
  return (((dist * scroll) % 1) + 1) % 1;
}

/** Exact CPU mirror of GLSL `vaRot`: rotates `(y, z)` about `(hubY, hubZ)` by `angle` (rad). */
export function rotateAnimYZ(y: number, z: number, hubY: number, hubZ: number, angle: number): [number, number] {
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  const dy = y - hubY;
  const dz = z - hubZ;
  return [hubY + dy * c - dz * s, hubZ + dy * s + dz * c];
}

/** Seconds a jammer's telescopic mast takes to rise. */
const MAST_S = 6;

/** The moving parts of one vehicle that follow what it is doing. */
export class VehiclePose {
  /** gun or launcher elevation now (rad) */
  elev = 0;
  /** jammer antenna: 0 up, 1 down */
  mast = 1;
  /** loading ramp: 0 closed .. 1 open */
  ramp = 0;
  /** time of the latest fire mission activity, and its range */
  missionAt = -100;
  private missionRange = 3000;
  private readonly rampState: RampState = { t: 0, hold: 0 };
  private lastPassengers: number;

  constructor(u: Unit) {
    this.lastPassengers = u.passengers.length;
  }

  /** What is the barrel laid on? The gun follows at its own rate; `lays` is false for models without a gun that rises. */
  lay(sim: Sim, u: Unit, dt: number, time: number, lays = true): void {
    this.elev = stepToward(this.elev, lays ? this.elevationTarget(sim, u, time) : 0, ELEV_RATE * dt);
  }

  /** The telescopic antenna goes up while the vehicle sets up and is down on the move. */
  raiseMast(u: Unit, dt: number): void {
    this.mast = stepToward(this.mast, u.spec.jammer && u.jamOn && !u.moving ? 0 : 1, dt / MAST_S);
  }

  /** `boarding`: a squad is on its way in. */
  moveRamp(u: Unit, dt: number, boarding: boolean): void {
    const n = u.passengers.length;
    const trigger = n !== this.lastPassengers || boarding || u.orders.some((o) => o.kind === 'unload' || o.kind === 'embark');
    this.lastPassengers = n;
    this.ramp = stepRamp(this.rampState, dt, trigger);
  }

  private elevationTarget(sim: Sim, u: Unit, time: number): number {
    if (sim.hands?.id === u.id) return sim.hands.elev;
    let indirect = false;
    for (const w of u.weapons) {
      if (!isIndirectWeapon(w.spec.kind)) continue;
      indirect = true;
      const fire = u.orders.length > 0 && u.orders[0]!.kind === 'fire' ? u.orders[0]! : null;
      if (u.speed < 1 && (fire || w.burstLeft > 0)) {
        this.missionAt = time;
        const ax = fire ? fire.x : w.aimX;
        const az = fire ? fire.z : w.aimZ;
        if (ax !== 0 || az !== 0) this.missionRange = Math.hypot(ax - u.x, az - u.z);
      }
    }
    if (indirect) return time - this.missionAt < MISSION_HOLD_S ? indirectElevation(this.missionRange) : 0;
    for (const w of u.weapons) {
      const k = w.spec.kind;
      if ((k !== 'gun' && k !== 'autocannon' && k !== 'aagun') || w.targetId < 0) continue;
      const t = sim.units.get(w.targetId);
      if (!t || !t.alive) continue;
      const dist = Math.hypot(t.x - u.x, t.z - u.z);
      const tgtY = t.isAir ? t.y : t.y + t.spec.size.hullH * 0.6;
      return directElevation(tgtY - (u.y + u.spec.size.hullH), dist, k === 'aagun' ? 60 : 20);
    }
    return 0;
  }
}
