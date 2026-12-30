// Fog of war. Every observer refreshes, in turn, which enemies it has a line of sight to and which
// of them it can actually make out: range scales with the target's signature, its cover, whether
// it moves and whether it has just fired. A side sees what any of its units sees.

import { BASE, DEPOT, FIELD, isIndirectWeapon, type Side } from '../config';
import { COVER } from '../map/gameMap';
import { garrisonWindow, RUBBLE_INFANTRY_SIG } from './garrison';
import type { Sim } from './sim';
import { smokeBlocks } from './support';
import type { Unit } from './unit';
import { droneSight, sightInWeather } from './weatherRules';
import { workAt } from './engineers';

/** Observers are refreshed over this many ticks (about 0.4 s at 30 Hz). */
export const SPOT_SLICES = 12;
/** A sighting counts for this long, so the slices overlap. */
const SIGHTING_HOLD_S = 0.9;
/** Enemies this close are always noticed when in line of sight. */
const POINT_BLANK_M = 120;

export function isVisuallySpotted(sim: Sim, t: Unit, side: Side): boolean {
  return sim.time - t.lastSpotted[side] < SIGHTING_HOLD_S;
}

export function isRevealedArtillery(sim: Sim, t: Unit, side: Side): boolean {
  return sim.time < t.revealedUntil[side] && t.weapons.some((w) => isIndirectWeapon(w.spec.kind));
}

export function isCounterBatteryReady(sim: Sim, t: Unit, side: Side): boolean {
  return isVisuallySpotted(sim, t, side) || sim.time >= t.counterBatteryReadyAt[side];
}

/** Warm-vehicle thermal persistence window after moving (s). */
const HOT_VEHICLE_S = 30;

export type SpotObserver = Unit | { thermal?: boolean } | boolean;

function isThermalObserver(observer?: SpotObserver): boolean {
  if (typeof observer === 'boolean') return observer;
  if (!observer) return false;
  return 'spec' in observer ? Boolean(observer.spec.thermal) : Boolean(observer.thermal);
}

export function signatureOf(sim: Sim, t: Unit, observer?: SpotObserver): number {
  const thermal = isThermalObserver(observer);
  let sig = t.spec.signature;
  if (!t.isAir) {
    if (t.isInfantry && t.garrison >= 0) {
      sig *= 0.15;
    } else if (sim.isRubbleAt(t.x, t.z)) {
      sig *= t.isInfantry ? RUBBLE_INFANTRY_SIG : 0.8;
    } else {
      const c = sim.map.coverAt(t.x, t.z);
      if (c === COVER.FOREST) sig *= t.isInfantry ? (thermal ? 0.45 : 0.22) : (thermal ? 0.75 : 0.5);
      else if (c === COVER.TOWN) sig *= t.isInfantry ? (thermal ? 0.45 : 0.3) : 0.6;
    }
    if (t.dugIn) sig *= 0.8;
    if (t.isInfantry && sim.works.length > 0 && workAt(sim, t.x, t.z)) sig *= FIELD.workSignature;
  }
  if (t.moving) sig *= t.marching ? (t.isInfantry ? 1.25 : 1.12) : t.isInfantry ? 1.6 : 1.3;
  if (thermal && !t.isInfantry && sim.time - t.movedAt < HOT_VEHICLE_S) sig *= 1.15;
  // a muzzle flash and its dust give the shooter away (a shot from inside a room shows far less flash/dust)
  if (sim.time - t.firedAt < 5) sig = Math.max(sig, t.isInfantry ? (t.garrison >= 0 ? 0.12 : 0.8) : 1.5);
  return sig;
}

export function detectionRange(sim: Sim, o: Unit, t: Unit): number {
  return Math.max(POINT_BLANK_M, sightInWeather(sim, o, t, o.spec.optics * signatureOf(sim, t, o)));
}

/** Longest distance at which `o` cares about line of sight: its optics or its longest weapon. */
function reachOf(o: Unit): number {
  let r = o.spec.optics * (o.spec.thermal ? 1.85 : 1.6);
  for (const w of o.weapons) r = Math.max(r, w.spec.range, w.spec.airRange);
  return r;
}

/** Overhead terrain-only line of sight for drones (above forests and buildings, still checked against hills and smoke). */
function droneLineOfSight(sim: Sim, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(len / 24));
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const x = ax + dx * t;
    const z = az + dz * t;
    const y = ay + (by - ay) * t;
    if (y < sim.map.heightAt(x, z)) return false;
  }
  return sim.smokes.length === 0 || !smokeBlocks(sim, ax, ay, az, bx, by, bz);
}

/** Men in a base's towers: outposts, and the camp from its second stage. */
function lookouts(sim: Sim): void {
  for (const d of sim.depots) {
    if (d.destroyed || sim.time < (d.readyAt ?? 0)) continue;
    if (d.kind !== 'outpost' && (d.kind !== 'hq' || (d.level ?? 1) < 2)) continue;
    const y = d.y + BASE.lookoutH;
    for (const t of sim.unitList) {
      if (t.side === d.side || !t.onMap || t.isAir) continue;
      const dist = Math.hypot(t.x - d.x, t.z - d.z);
      if (dist > BASE.lookoutM * 1.6) continue;
      if (dist > Math.max(POINT_BLANK_M, sightInWeather(sim, LOOKOUT, t, BASE.lookoutM * signatureOf(sim, t, false)))) continue;
      if (sim.clearLine(d.x, y, d.z, t.x, t.y + (t.isInfantry ? 1.2 : t.spec.size.h * 0.8), t.z, -1, t.garrison)) t.lastSpotted[d.side] = sim.time;
    }
  }
}

const HAUL_SIGHT_M = 500;
const LOOKOUT = { spec: { thermal: false } };

export function updateSpotting(sim: Sim, tick: number): void {
  const slice = tick % SPOT_SLICES;
  for (const o of sim.unitList) {
    if (!o.onMap || o.id % SPOT_SLICES !== slice) continue;
    o.los.clear();
    // a driver on a supply run watches the road
    const reach = o.haul ? HAUL_SIGHT_M : reachOf(o);
    const oEyeY = o.y + o.eyeHeight;
    for (const t of sim.unitList) {
      if (t.side === o.side || !t.onMap) continue;
      const d = Math.hypot(t.x - o.x, t.z - o.z);
      if (d > reach) continue;
      let ox = o.x;
      let oy = oEyeY;
      let oz = o.z;
      if (o.garrison >= 0) {
        const win = garrisonWindow(sim, o.garrison, t.x, t.z, 0.4);
        ox = win.x;
        oy = win.y;
        oz = win.z;
      }
      let tx = t.x;
      let topY = t.y + (t.isInfantry ? 1.2 : t.spec.size.h * 0.8);
      let tz = t.z;
      if (t.garrison >= 0) {
        const twin = garrisonWindow(sim, t.garrison, ox, oz, 0.2);
        tx = twin.x;
        topY = twin.y;
        tz = twin.z;
      }
      if (!sim.clearLine(ox, oy, oz, tx, topY, tz, o.garrison, t.garrison)) continue;
      o.los.add(t.id);
      if (d <= detectionRange(sim, o, t)) t.lastSpotted[o.side] = sim.time;
    }
  }
  // recon and mission drones act as high-optics overhead observers
  for (const dr of sim.drones) {
    if (dr.done || dr.shotDown || dr.jammed || dr.visionRadius <= 0 || dr.id % SPOT_SLICES !== slice) continue;
    const r = dr.visionRadius;
    for (const t of sim.unitList) {
      if (t.side === dr.side || !t.onMap) continue;
      const dist = Math.hypot(t.x - dr.x, t.z - dr.z);
      if (dist > r || (sim.wx.on && dist > droneSight(sim, r, dr.thermal, t.x, t.z))) continue;
      // high overhead optics: vehicles seen out to full radius even in light cover; infantry in deep woods closer
      const effRange = Math.min(r, Math.max(200, r * 2.2 * signatureOf(sim, t, dr)));
      if (dist > effRange) continue;
      const topY = t.y + (t.isInfantry ? 1.2 : t.spec.size.h * 0.8);
      if (!droneLineOfSight(sim, dr.x, dr.y, dr.z, t.x, topY, t.z)) continue;
      t.lastSpotted[dr.side] = sim.time;
    }
  }
  if (sim.bases && slice === 0) lookouts(sim);
  for (const u of sim.unitList) {
    if (!u.onMap) continue;
    for (const s of [0, 1] as const) {
      if (s === u.side) {
        u.visibleTo[s] = true;
        continue;
      }
      u.visibleTo[s] = sim.time - u.lastSpotted[s] < SIGHTING_HOLD_S || sim.time < u.revealedUntil[s];
      if (u.visibleTo[s]) u.ghost[s] = { x: u.x, z: u.z, time: sim.time };
    }
  }
  // depots: visible once any unit or drone of a side has seen their position, and stay known
  for (const d of sim.depots) {
    const cov = sim.map.coverAt(d.x, d.z);
    for (const s of [0, 1] as const) {
      if (d.knownTo[s]) continue;
      if (s === d.side) {
        d.knownTo[s] = true;
        continue;
      }
      const topY = d.y + DEPOT.height;
      for (const o of sim.unitList) {
        if (!o.onMap || o.side !== s || o.id % SPOT_SLICES !== slice) continue;
        const dist = Math.hypot(d.x - o.x, d.z - o.z);
        const covF = cov === COVER.FOREST ? (o.spec.thermal ? 0.75 : 0.55) : cov === COVER.TOWN ? 0.65 : 1;
        const maxD = Math.max(POINT_BLANK_M, o.spec.optics * DEPOT.signature * covF);
        if (dist > maxD) continue;
        let ox = o.x;
        let oy = o.y + o.eyeHeight;
        let oz = o.z;
        if (o.garrison >= 0) {
          const win = garrisonWindow(sim, o.garrison, d.x, d.z, 0.4);
          ox = win.x;
          oy = win.y;
          oz = win.z;
        }
        if (sim.clearLine(ox, oy, oz, d.x, topY, d.z, o.garrison)) {
          d.knownTo[s] = true;
          break;
        }
      }
      if (d.knownTo[s]) continue;
      for (const dr of sim.drones) {
        if (dr.done || dr.shotDown || dr.side !== s || dr.visionRadius <= 0 || dr.id % SPOT_SLICES !== slice) continue;
        const dist = Math.hypot(d.x - dr.x, d.z - dr.z);
        if (dist > dr.visionRadius) continue;
        if (droneLineOfSight(sim, dr.x, dr.y, dr.z, d.x, topY, d.z)) {
          d.knownTo[s] = true;
          break;
        }
      }
    }
  }
}
