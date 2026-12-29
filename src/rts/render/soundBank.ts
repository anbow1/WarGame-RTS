// Which recording is heard for what: groups of cut recordings from public/sounds (tools/sounds,
// credits in public/sounds/CREDITS.md), how loud they are and how far they carry, and the mix of
// the steady sounds around the camera (engines, rotors, fire, rain, wind, birds). No WebAudio here.

import { AIRSTRIKE, MISSION_JETS } from '../config';
import type { Sim, SimEvent } from '../sim/sim';
import type { Unit } from '../sim/unit';
import type { WeatherId } from '../sim/weatherRules';

/** a loop file repeats this much of itself at both ends (s): play it between the two (PAD in tools/sounds/make_sounds.py) */
export const LOOP_PAD_S = 0.15;

/** recordings of each kind of one-off sound; one is picked at random */
export const SHOTS = {
  gun: ['gun1', 'gun2', 'gun3'],
  howitzer: ['howitzer1', 'howitzer2'],
  mortar: ['mortar1', 'mortar2'],
  cannon: ['cannon1', 'cannon2', 'cannon3'],
  aagun: ['aagun1'],
  mg: ['mg1', 'mg2', 'mg3', 'mg4'],
  rifle: ['rifle1', 'rifle2', 'rifle3'],
  hmg: ['hmg1', 'hmg2'],
  rocket: ['rocket1', 'rocket2'],
  blast: ['blast1', 'blast2', 'blast3'],
  shell: ['shell1', 'shell2', 'shell3'],
  bomb: ['bomb1'],
  wreck: ['wreck1', 'wreck2'],
  clang: ['clang1', 'clang2'],
  collapse: ['collapse1'],
  jet: ['jet1', 'jet2'],
  thunder: ['thunder1', 'thunder2'],
} as const;
export type ShotGroup = keyof typeof SHOTS;

export const LOOPS = ['tank', 'truck', 'heli', 'fire', 'rain', 'wind', 'birds', 'crickets'] as const;
export type LoopName = (typeof LOOPS)[number];

/** loudness, how far it carries (m, where it has faded to a third beyond the plain falloff) and playing order when voices run out */
export const GROUPS: Record<ShotGroup, { gain: number; carry: number; rank: number; vary: number }> = {
  gun: { gain: 1, carry: 5000, rank: 3, vary: 0.08 },
  howitzer: { gain: 1.1, carry: 7000, rank: 3, vary: 0.06 },
  mortar: { gain: 0.75, carry: 2600, rank: 2, vary: 0.08 },
  cannon: { gain: 0.55, carry: 2600, rank: 2, vary: 0.06 },
  aagun: { gain: 0.5, carry: 2600, rank: 1, vary: 0.05 },
  mg: { gain: 0.4, carry: 1500, rank: 1, vary: 0.07 },
  rifle: { gain: 0.36, carry: 1200, rank: 0, vary: 0.07 },
  hmg: { gain: 0.5, carry: 1900, rank: 1, vary: 0.05 },
  rocket: { gain: 0.7, carry: 2600, rank: 2, vary: 0.08 },
  blast: { gain: 0.8, carry: 3200, rank: 2, vary: 0.12 },
  shell: { gain: 1.1, carry: 6000, rank: 3, vary: 0.1 },
  bomb: { gain: 1.4, carry: 9000, rank: 4, vary: 0.06 },
  wreck: { gain: 1.2, carry: 6000, rank: 4, vary: 0.08 },
  clang: { gain: 0.45, carry: 1000, rank: 1, vary: 0.15 },
  collapse: { gain: 0.9, carry: 2000, rank: 3, vary: 0.1 },
  jet: { gain: 0.9, carry: 6000, rank: 4, vary: 0.04 },
  thunder: { gain: 0.35, carry: 1e9, rank: 0, vary: 0.12 },
};

/** Loudness at `d` metres: plain falloff from 220 m on, and the reach of the sound. */
export function gainAt(d: number, carry: number): number {
  return Math.min(1, 220 / Math.max(60, d)) * Math.exp(-Math.max(0, d - 220) / carry);
}

/** The air swallows the crack first: how high the pitches still reach (Hz) from `d` metres. */
export function airCutoff(d: number): number {
  return Math.max(500, 18000 / (1 + (d / 420) ** 1.3));
}

export interface Cue {
  group: ShotGroup;
  x: number;
  z: number;
  /** extra loudness of this one */
  gain: number;
  /** playing speed: under 1 is deeper and longer */
  rate: number;
}

/** What is heard of an event: none, one, or two recordings on top of each other. */
export function cuesFor(e: SimEvent, shooter: Unit | undefined): Cue[] {
  const cue = (group: ShotGroup, gain = 1, rate = 1): Cue => ({ group, x: (e as { x: number }).x, z: (e as { z: number }).z, gain, rate });
  switch (e.t) {
    case 'shot':
      switch (e.kind) {
        case 'gun': return [cue('gun')];
        case 'howitzer': return [cue('howitzer')];
        case 'mlrs': return [cue('rocket', 1.5, 0.75)];
        case 'mortar': return [cue('mortar')];
        case 'autocannon': return [cue('cannon')];
        case 'aagun': return [cue('aagun')];
        case 'atgm': case 'rocket': return [cue('rocket')];
        case 'sam': return [cue('rocket', 1.2, 0.85)];
        default:
          if (shooter?.isInfantry) return [cue('rifle')];
          return [cue(shooter?.spec.weapons.some((w) => w.hmg) ? 'hmg' : 'mg')];
      }
    case 'impact':
      if (e.size <= 0.5) return [];
      if (e.water) return [cue('blast', 0.5 * e.size, 0.7)];
      // 25-30 mm shells
      if (e.size < 0.8) return [cue('blast', 0.35, 1.5)];
      return e.size < 1.6 ? [cue('blast', 0.6 + 0.4 * e.size, 1.15 - 0.2 * e.size)] : [cue('shell', Math.min(1.3, 0.5 + 0.25 * e.size))];
    case 'hit': return e.pen ? [cue('clang', 1.2, 0.8), cue('blast', 0.6, 1.2)] : [cue('clang')];
    case 'aps': return [cue('blast', 0.9, 1.5)];
    case 'death': return e.catastrophic ? [cue('wreck')] : shooter?.isInfantry ? [] : [cue('blast', 0.9, 0.8)];
    case 'bomb': return [cue('bomb')];
    case 'depotDestroyed': return [cue('wreck', 1.2, 0.85)];
    case 'bridgeDestroyed': return [cue('bomb', 0.8, 1.1), cue('collapse', 1.2, 0.8)];
    case 'smoke': return [cue('mortar', 0.3, 1.5)];
    default: return [];
  }
}

/** the loudest part of a jet's fly-by recording comes this long after its start (s) */
const JET_PEAK_S = 2.4;
export const SPEED_OF_SOUND = 343;

/**
 * The roar of a strike jet, timed so that it is loudest as the jet passes the listener: null while it is
 * still too early, `cue` null when it is too late. The cue plays without the delay of distance.
 */
export function jetCue(sim: Sim, s: Sim['airstrikes'][number], me: Listener): { cue: Cue | null } | null {
  const spec = s.aircraft ? MISSION_JETS[s.aircraft] : AIRSTRIKE[sim.factions[s.side]];
  const { t, d } = passesIn(s.x, s.z, s.dx, s.dz, spec.speed, me);
  if (t + d / SPEED_OF_SOUND > JET_PEAK_S) return null;
  if (t <= -2) return { cue: null };
  return { cue: { group: 'jet', x: me.x + (s.x - me.x) * 0.2 + s.dx * d * 0.5, z: me.z + (s.z - me.z) * 0.2 + s.dz * d * 0.5, gain: gainAt(d, 3000) / Math.max(0.05, gainAt(d * 0.5, 6000)), rate: 1 } };
}

export type LoopMix = Record<LoopName, { gain: number; rate: number }>;

export interface Listener {
  x: number;
  z: number;
  /** camera height over the ground it looks at (m) */
  h: number;
}

/** Loudness and speed of every steady sound around the listener. Enemy engines are heard only from vehicles in sight. */
export function loopMix(sim: Sim, side: number, me: Listener, weather: WeatherId): LoopMix {
  const mix = Object.fromEntries(LOOPS.map((k) => [k, { gain: 0, rate: 1 }])) as LoopMix;
  let moving = 0;
  let tracked = 0;
  for (const u of sim.units.values()) {
    if (u.side !== side && !(u.alive ? u.visibleTo[side as 0 | 1] : true)) continue;
    const d = Math.hypot(u.x - me.x, u.z - me.z, me.h);
    if (!u.alive) {
      // a wreck burns for some minutes
      if (d < 500 && !u.isInfantry && sim.time - u.diedAt < 150) mix.fire.gain += near(d, 40, 160) * 0.5;
      continue;
    }
    if (!u.onMap || u.isInfantry) continue;
    if (u.burning > 0) mix.fire.gain += near(d, 40, 160) * 0.4;
    if (u.isAir) {
      // on the pad the rotor stands still
      if (u.altitude > 1) mix.heli.gain += near(d, 120, 520) * 0.7;
      continue;
    }
    const v = Math.min(1, Math.abs(u.speed) / Math.max(1, u.spec.roadSpeed));
    const g = near(d, 50, 190) * (0.18 + 0.55 * Math.sqrt(v));
    const k = u.spec.mobility === 'wheeled' ? 'truck' : 'tank';
    mix[k].gain += g;
    if (k === 'tank') {
      tracked += g;
      moving += g * v;
    }
  }
  const cap = { tank: 0.9, truck: 0.55, heli: 1, fire: 0.6 };
  for (const k of ['tank', 'truck', 'heli', 'fire'] as const) mix[k].gain = cap[k] * (1 - Math.exp(-mix[k].gain / cap[k]));
  mix.tank.rate = 0.82 + (tracked > 0 ? moving / tracked : 0) * 0.35;
  mix.truck.rate = 1.05;

  const night = weather === 'night';
  const rain = weather === 'rain';
  // the higher the camera, the more wind and the less of the ground
  const high = Math.min(1, me.h / 900);
  const low = near(me.h, 60, 260);
  mix.wind.gain = (weather === 'storm' ? 0.34 : weather === 'fog' ? 0.1 : 0.2) * (0.45 + 0.55 * high);
  mix.rain.gain = rain ? 0.55 * (1 - 0.4 * high) : 0;
  mix.birds.gain = weather === 'fair' || weather === 'fog' || weather === 'dusk' ? 0.4 * low : weather === 'storm' ? 0.16 * low : 0;
  mix.crickets.gain = night ? 0.45 * low : weather === 'dusk' ? 0.2 * low : 0;
  return mix;
}

/** 1 up to `full` metres, then falling to a third every `fade` metres. */
function near(d: number, full: number, fade: number): number {
  return Math.exp(-Math.max(0, d - full) / fade);
}

/** Seconds until a jet at (x, z) flying along (dx, dz) at `v` m/s passes closest to the listener; negative once it is past. */
export function passesIn(x: number, z: number, dx: number, dz: number, v: number, me: Listener): { t: number; d: number } {
  const ahead = (me.x - x) * dx + (me.z - z) * dz;
  return { t: ahead / v, d: Math.hypot(me.x - x - dx * ahead, me.z - z - dz * ahead, me.h) };
}
