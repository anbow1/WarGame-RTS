// What the weather and the hour do to a battle. The menu picks one condition for a skirmish; the
// campaign is always fought in clear daylight, so its balance does not depend on it. The look of
// each condition is in render/weather.ts.

import { FLARE } from '../config';
import type { Sim } from './sim';
import type { Unit } from './unit';

export type WeatherId = 'storm' | 'fair' | 'dusk' | 'rain' | 'fog' | 'night';

export interface WeatherRules {
  id: WeatherId;
  name: string;
  /** what the player is told at the start; empty when nothing changes */
  hint: string;
  /** false: a clear day, no rule below applies */
  on: boolean;
  night: boolean;
  /** spotting range multipliers and caps (m), by eye and with a thermal sight */
  optic: number;
  thermal: number;
  opticCap: number;
  thermalCap: number;
  /** view radius multipliers of drones with a day camera and with a thermal one */
  drone: number;
  droneThermal: number;
  /** chance that an FPV pilot loses the target in the last metres */
  fpvMiss: number;
  /** cross-country speed of wheels and of tracks and feet */
  mudWheels: number;
  mudTracks: number;
}

const DAY = {
  hint: '', on: false, night: false, optic: 1, thermal: 1, opticCap: Infinity, thermalCap: Infinity,
  drone: 1, droneThermal: 1, fpvMiss: 0, mudWheels: 1, mudTracks: 1,
};

export const WEATHER_RULES: Record<WeatherId, WeatherRules> = {
  storm: { ...DAY, id: 'storm', name: 'Front burzowy' },
  fair: { ...DAY, id: 'fair', name: 'Pogodnie' },
  dusk: { ...DAY, id: 'dusk', name: 'Zmierzch' },
  rain: {
    ...DAY, id: 'rain', name: 'Deszcz', on: true,
    hint: 'Deszcz: krótszy zasięg wzroku i dronów, błoto spowalnia pojazdy kołowe poza drogą.',
    optic: 0.65, thermal: 0.8, drone: 0.7, droneThermal: 0.8, fpvMiss: 0.2, mudWheels: 0.65, mudTracks: 0.85,
  },
  fog: {
    ...DAY, id: 'fog', name: 'Mgła', on: true,
    hint: 'Mgła: wzrokiem widać do 700 m, termowizją do 1700 m. Drony widzą słabo.',
    optic: 0.5, thermal: 0.65, opticCap: 700, thermalCap: 1700, drone: 0.45, droneThermal: 0.65, fpvMiss: 0.4, mudWheels: 0.9,
  },
  night: {
    ...DAY, id: 'night', name: 'Noc', on: true, night: true,
    hint: 'Noc: bez termowizji widać do 800 m. Strzał zdradza strzelca. Moździerze i haubice mogą oświetlić teren.',
    optic: 0.35, thermal: 0.85, opticCap: 800, drone: 0.45, fpvMiss: 0.3,
  },
};

export function parseWeather(v: string | null | undefined): WeatherId {
  return v && Object.hasOwn(WEATHER_RULES, v) ? (v as WeatherId) : 'storm';
}

/** An illumination round burning over the ground. */
export interface Flare {
  x: number;
  z: number;
  /** ground height under it */
  y: number;
  born: number;
  until: number;
}

export function flareHeight(sim: Sim, f: Flare): number {
  return f.y + Math.max(20, FLARE.height - (sim.time - f.born) * FLARE.sinkPerS);
}

/** True when a flare lights the ground at (x, z). */
export function isLit(sim: Sim, x: number, z: number): boolean {
  for (const f of sim.flares) if (f.until > sim.time && Math.hypot(f.x - x, f.z - z) < FLARE.radius) return true;
  return false;
}

/** At night a flare, a fire on board or a fresh muzzle flash shows a unit as if by day. */
function givenAway(sim: Sim, t: Unit): boolean {
  return sim.wx.night && (sim.time - t.firedAt < 5 || t.burning > 0 || isLit(sim, t.x, t.z));
}

/** The range at which `o` makes out `t` in the weather, from the range `clear` of a clear day. */
export function sightInWeather(sim: Sim, o: { spec: { thermal?: boolean; cls?: string } }, t: Unit, clear: number): number {
  const w = sim.wx;
  if (!w.on || givenAway(sim, t) || (t.isAir && o.spec.cls === 'aa')) return clear;
  return o.spec.thermal ? Math.min(clear * w.thermal, w.thermalCap) : Math.min(clear * w.optic, w.opticCap);
}

/** Whether the gunners of `u` can lay on `t` at `d` metres themselves; another unit's sighting does not help them see. */
export function canAimInWeather(sim: Sim, u: Unit, t: Unit, d: number): boolean {
  const w = sim.wx;
  if (!w.on || d <= (u.spec.thermal ? w.thermalCap : w.opticCap)) return true;
  return (t.isAir && u.spec.cls === 'aa') || givenAway(sim, t);
}

/** View radius of a drone over (x, z). */
export function droneSight(sim: Sim, radius: number, thermal: boolean, x: number, z: number): number {
  const w = sim.wx;
  if (!w.on || (w.night && isLit(sim, x, z))) return radius;
  return radius * (thermal ? w.droneThermal : w.drone);
}

/** Cross-country speed factor. */
export function mud(sim: Sim, u: Unit): number {
  return u.spec.mobility === 'wheeled' ? sim.wx.mudWheels : sim.wx.mudTracks;
}
