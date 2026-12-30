// Indirect fire, smoke and resupply.
// Shells from mortars and artillery are not flown: each lands at a scheduled time on a
// point scattered about its aim point (the scatter grows with range). Smoke clouds (grenade
// salvos, smoke shells) block lines of sight while they last, so they also cut the wire of a
// guided missile. Supply vehicles that stand still rearm the units around them and refill near
// their own map edge.

import { FLARE, isIndirectWeapon, type Round, type Side, SMOKE, SUPPLY, type WeaponSpec } from '../config';
import { applyBlast } from './damage';
import { asAttacker, SKILL } from './experience';
import { clampFuel, REFUEL_PER_S, REFUEL_SUPPLY_PER_TANK, usesFuel } from './fuel';
import type { Sim } from './sim';
import type { Unit } from './unit';

export interface Shell {
  /** landing point */
  x: number;
  z: number;
  /** sim time of landing */
  t: number;
  side: Side;
  /** null: a smoke shell */
  round: Round | null;
  /** top-attack penetration on a direct hit */
  topPen: number;
  /** 0..1 how big the burst looks and sounds */
  size: number;
  warned: boolean;
  /** an illumination round: bursts high and hangs under a parachute */
  light?: boolean;
  /** the unit that fired it, for its experience */
  shooterId?: number;
}

export interface SmokeCloud {
  x: number;
  z: number;
  /** ground height under the cloud */
  y: number;
  radius: number;
  born: number;
  until: number;
}

// --- smoke ------------------------------------------------------------------------------------

export function addSmoke(sim: Sim, x: number, z: number, radius: number, life: number): void {
  sim.smokes.push({ x, z, y: Math.max(0, sim.map.heightAt(x, z)), radius, born: sim.time, until: sim.time + life });
}

/** Radius of a cloud now: it blooms in a few seconds and thins out over its last ten. */
export function smokeRadius(sim: Sim, c: SmokeCloud): number {
  const age = sim.time - c.born;
  const left = c.until - sim.time;
  if (left <= 0) return 0;
  return c.radius * Math.min(1, 0.25 + age / SMOKE.bloom) * Math.min(1, left / 10);
}

/** True when the segment from a to b passes through a smoke cloud. */
export function smokeBlocks(sim: Sim, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  for (const c of sim.smokes) {
    const r = smokeRadius(sim, c) * 0.9;
    if (r < 2) continue;
    // the cloud as a sphere sitting on the ground
    const cy = c.y + r * 0.55;
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len2 = dx * dx + dy * dy + dz * dz;
    let t = len2 > 0 ? ((c.x - ax) * dx + (cy - ay) * dy + (c.z - az) * dz) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = ax + dx * t - c.x;
    const py = ay + dy * t - cy;
    const pz = az + dz * t - c.z;
    if (px * px + py * py * 1.6 + pz * pz < r * r) return true;
  }
  return false;
}

/** Remembers where enemy fire at `u` came from (smoke is then laid towards it). */
export function noteThreat(sim: Sim, u: Unit, x: number, z: number): void {
  u.threatX = x;
  u.threatZ = z;
  u.threatAt = sim.time;
}

/** A vehicle fires a smoke grenade salvo towards the latest threat (under 20 s old), else the turret. */
export function popSmoke(sim: Sim, u: Unit): boolean {
  if (!u.onMap || u.smokeLeft <= 0 || sim.time - u.smokeAt < 8) return false;
  u.smokeLeft--;
  u.smokeAt = sim.time;
  let a = u.heading + u.turretYaw;
  if (sim.time - u.threatAt < 20 && Math.hypot(u.threatX - u.x, u.threatZ - u.z) > 1) a = Math.atan2(u.threatX - u.x, u.threatZ - u.z);
  const x = u.x + Math.sin(a) * SMOKE.salvoAhead;
  const z = u.z + Math.cos(a) * SMOKE.salvoAhead;
  addSmoke(sim, x, z, SMOKE.salvoRadius, SMOKE.salvoLife);
  sim.emit({ t: 'smoke', x, y: sim.map.heightAt(x, z), z, big: false });
  return true;
}

// --- indirect fire ----------------------------------------------------------------------------

const MORTAR_REVEAL_S = 25;
const ARTILLERY_REVEAL_S = 40;
const RADAR_WARN_THROTTLE_S = 30;
const COUNTER_BATTERY_DELAY_MIN_S = 8;
const COUNTER_BATTERY_DELAY_MAX_S = 15;

/** Indirect shell/rocket: lands after a flight time that grows with range, scattered about (x, z). */
export function fireIndirect(sim: Sim, u: Unit, w: WeaponSpec, x: number, z: number, smoke: boolean, light = false): void {
  const d = Math.hypot(x - u.x, z - u.z);
  const sd = (8 + ((w.sdPerKm ?? 10) * d) / 1000) * SKILL[u.rank].scatter;
  const t = sim.time + 6 + d / (w.shellSpeed ?? 250);
  const size = w.kind === 'mlrs' ? 1.8 : w.kind === 'howitzer' ? 1.5 : 0.9;
  const topPen = smoke || light ? 0 : w.kind === 'mortar' ? 25 : w.round?.pen0 ?? 65;
  sim.shells.push({
    x: x + sim.rng.gauss() * sd, z: z + sim.rng.gauss() * sd, t, side: u.side,
    round: smoke || light ? null : w.round ?? null, topPen, size, warned: light, shooterId: u.id, ...(light ? { light: true } : {}),
  });
  u.firedAt = sim.time;
  // indirect shots give away the shooter's position to the enemy side as artillery radar would
  if (isIndirectWeapon(w.kind)) {
    const enemy = (1 - u.side) as Side;
    const duration = w.kind === 'mortar' ? MORTAR_REVEAL_S : ARTILLERY_REVEAL_S;
    if (sim.time >= u.revealedUntil[enemy]) {
      u.counterBatteryReadyAt[enemy] =
        sim.time + COUNTER_BATTERY_DELAY_MIN_S + sim.rng.next() * (COUNTER_BATTERY_DELAY_MAX_S - COUNTER_BATTERY_DELAY_MIN_S);
    }
    u.revealedUntil[enemy] = Math.max(u.revealedUntil[enemy], sim.time + duration);
    u.visibleTo[enemy] = true;
    u.ghost[enemy] = { x: u.x, z: u.z, time: sim.time };
    if (sim.time - sim.radarWarnAt[u.side] >= RADAR_WARN_THROTTLE_S) {
      sim.radarWarnAt[u.side] = sim.time;
      sim.message(u.side, 'Nasza artyleria namierzona przez radar wroga');
    }
  }
  sim.emit({ t: 'shot', x: u.x, y: u.y + 2, z: u.z, kind: w.kind, side: u.side, unitId: u.id });
}

// --- per-tick upkeep ----------------------------------------------------------------------------

export function updateSupport(sim: Sim, dt: number): void {
  if (sim.shells.length > 0) {
    const left: Shell[] = [];
    for (const s of sim.shells) {
      if (!s.warned && s.t - sim.time < 2.2) {
        s.warned = true;
        sim.emit({ t: 'incoming', x: s.x, z: s.z, size: s.size });
      }
      if (s.t > sim.time) {
        left.push(s);
        continue;
      }
      const g = sim.map.heightAt(s.x, s.z);
      if (s.light) {
        sim.flares.push({ x: s.x, z: s.z, y: Math.max(g, 0), born: sim.time, until: sim.time + FLARE.life });
      } else if (s.round) {
        sim.emit({ t: 'impact', x: s.x, y: Math.max(g, 0), z: s.z, size: s.size * 1.3, water: g < 0 });
        const round = s.round;
        asAttacker(sim, s.shooterId ?? -1, () => applyBlast(sim, s.x, Math.max(g, 0), s.z, round, s.side, s.topPen));
      } else {
        addSmoke(sim, s.x, s.z, SMOKE.shellRadius, SMOKE.shellLife);
        sim.emit({ t: 'smoke', x: s.x, y: Math.max(g, 0), z: s.z, big: true });
      }
    }
    sim.shells = left;
  }
  if (sim.flares.length > 0 && sim.tick % 30 === 0) sim.flares = sim.flares.filter((f) => f.until > sim.time);
  if (sim.smokes.length > 0 && sim.tick % 30 === 0) sim.smokes = sim.smokes.filter((c) => c.until > sim.time);
  if (sim.tick % 30 === 0) resupply(sim, dt * 30);
}

/** Once a second: supply vehicles at a halt rearm the units around them. */
function resupply(sim: Sim, dt: number): void {
  for (const s of sim.unitList) {
    if (!s.onMap || s.spec.supply === undefined || s.haul) continue;
    const cap = s.spec.supply;
    // refill near the own map edge
    const home = sim.map.entries.some((e) => e.side === s.side && Math.hypot(e.x - s.x, e.z - s.z) < SUPPLY.refillRange);
    if (home) s.supplyLeft = Math.min(cap, s.supplyLeft + SUPPLY.refillPerSec * dt);
    if (s.moving || s.supplyLeft <= 0) continue;
    sim.hash.query(s.x, s.z, SUPPLY.radius, (u) => {
      if (u === s || u.side !== s.side || !u.onMap || u.isAir || u.moving || u.cutOff || s.supplyLeft <= 0) return;
      if (Math.hypot(u.x - s.x, u.z - s.z) > SUPPLY.radius) return;
      giveSupplies(sim, s, SKILL[s.rank].supply, u, dt);
    });
  }
}

/** One second's worth of ammunition, fuel and stores from `s` to `u`. */
export function giveSupplies(sim: Sim, s: { supplyLeft: number }, skill: number, u: Unit, dt: number): void {
  let missing = 0;
  for (const w of u.weapons) if (w.spec.ammo < 9999) missing += 1 - w.ammo / w.spec.ammo;
  const smokeMissing = (u.spec.smoke ?? 0) - u.smokeLeft;
  const apsMissing = (u.spec.aps?.charges ?? 0) - u.apsLeft;
  const reconMissing = (u.spec.reconDrones ?? 0) - u.reconDrones;
  const fpvMissing = (u.spec.fpvDrones ?? 0) - u.fpvDrones;
  const fuelMissing = usesFuel(u) ? Math.max(0, 1 - u.fuel) : 0;
  const needsRearm = missing > 0.001 || smokeMissing > 0 || apsMissing > 0 || reconMissing > 0 || fpvMissing > 0;
  if (!needsRearm && fuelMissing <= 1e-4) return;
  if (needsRearm) {
    const n = u.weapons.filter((w) => w.spec.ammo < 9999).length || 1;
    // percent points of the unit's loadout this second
    const pts = Math.min(SUPPLY.ratePerSec * skill * dt, s.supplyLeft, (missing / n) * 100 + (smokeMissing > 0 ? 5 : 0) + (apsMissing > 0 ? 5 : 0) + (reconMissing + fpvMissing) * 8);
    if (pts > 0) {
      s.supplyLeft -= pts;
      for (const w of u.weapons) {
        if (w.spec.ammo >= 9999) continue;
        w.ammo = Math.min(w.spec.ammo, w.ammo + Math.max(1, Math.round((w.spec.ammo * pts) / 100)));
      }
      if (u.pods) u.pods.ammo = Math.min(u.pods.spec.ammo, u.pods.ammo + Math.max(1, Math.round((u.pods.spec.ammo * pts) / 100)));
      if (smokeMissing > 0 && sim.rng.next() < 0.3) u.smokeLeft++;
      if (apsMissing > 0 && sim.rng.next() < 0.3) u.apsLeft++;
      if (reconMissing > 0 && sim.rng.next() < 0.3) u.reconDrones++;
      if (fpvMissing > 0 && sim.rng.next() < 0.3) u.fpvDrones++;
    }
  }
  if (fuelMissing > 1e-4 && s.supplyLeft > 0) {
    const wantFuel = Math.min(fuelMissing, REFUEL_PER_S * skill * dt);
    const fuelPts = Math.min(wantFuel * REFUEL_SUPPLY_PER_TANK, s.supplyLeft);
    if (fuelPts > 0) {
      s.supplyLeft -= fuelPts;
      u.fuel = clampFuel(u.fuel + fuelPts / REFUEL_SUPPLY_PER_TANK);
    }
  }
}
