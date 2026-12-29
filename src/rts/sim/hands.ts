// One tank, helicopter or drone in the player's own hands (docs/PLAN-GODOT.md, stage J8; only the PC
// version asks for it). The rules are those of every other unit: the same speeds, ammunition, reloading,
// scatter, armour, sight and jamming. The player decides where to go, where to look and when to fire.
// Without anyone at the controls (`sim.hands` null) nothing here runs, so other battles stay as they were.

import { aimDirection, timeOfFlight } from '../../game/ballistics';
import { DRONE, EDGE_MARGIN_M, isIndirectWeapon, MAP_HALF_M, type Round, type Side, WATER_LEVEL_M, type WeaponSpec } from '../config';
import { COVER, coverSpeedFactor } from '../map/gameMap';
import { besideBase } from './base';
import { fire, fireAtSpot, launchRound, muzzleHeight, reloadTime, TURRET_RATE } from './combat';
import { segmentVsDepot } from './depots';
import { detonateFpv, type Drone, launchFpvDrone, launchReconDrone } from './drones';
import { asAttacker } from './experience';
import { clampFuel, FUEL_PER_M, isOutOfFuel } from './fuel';
import { raycastBuildings } from './garrison';
import { leaveGroup } from './groups';
import { houseRadius, hullRadius, passable, wrapPi } from './movement';
import { orderFireMission } from './orders';
import type { Sim } from './sim';
import type { Unit, WeaponState } from './unit';
import { canAimInWeather, mud } from './weatherRules';

export type HandsKind = 'tank' | 'heli' | 'recon' | 'fpv';
type V3 = [number, number, number];

/** What the player's hands do now. The movement goes from -1 to 1. */
export interface Controls {
  /** ahead and back; half is an easy pace of a flying machine, 1 full speed */
  drive: number;
  /** a tank turns, a flying machine slides sideways (1 = right) */
  turn: number;
  climb: number;
  /** the line of sight: from where (the camera) and which way */
  o: V3;
  d: V3;
  fire: boolean;
  /** the rangefinder: takes the target under the cross */
  lase: boolean;
  /** place in the list of `rounds()` */
  weapon: number;
}

export interface Hands extends Controls {
  id: number;
  side: Side;
  kind: HandsKind;
  /** pressed since the last tick, however briefly */
  fired: boolean;
  lased: boolean;
  vx: number;
  vy: number;
  vz: number;
  /** height kept over the ground, trees and roofs below (flying) */
  alt: number;
  /** drones: seconds of battery left, and what a full one gives */
  left: number;
  full: number;
  /** what the cross lies on, how far it is, and the unit there (-1 none) */
  at: V3;
  range: number;
  under: number;
  /** the target the rangefinder follows, -1 none */
  lock: number;
  /** gun elevation (rad), for drawing */
  elev: number;
  /** where a guided missile would go now: an enemy (its number), the place under the cross (-1), nowhere (-2) */
  aimed: number;
  /** the gun or the missiles point where the player looks */
  laid: boolean;
  /** why it does not fire or fly as asked */
  note: string;
}

export const HANDS = {
  /** a target is taken by the rangefinder this near the cross (rad), and let go beyond this */
  takeRad: 0.045,
  dropRad: 0.12,
  sightM: 6000,
  heliStrafe: 15,
  heliBack: 14,
  heliLow: 5,
  heliHigh: 250,
  /** the chin gun turns this far from the nose (rad), its rounds are laid within this */
  chinRad: 1.5,
  /** missiles leave when the nose is this near the target, rockets when it is laid on it (rad) */
  noseRad: 0.35,
  podRad: 0.05,
  droneAccel: 9,
  droneClimb: 7,
  droneLow: 2,
  droneHigh: 120,
  /** battery of a recon quadcopter flown by hand (s): out, a look round and back */
  reconS: 240,
  fpvAccel: 26,
  fpvS: (DRONE.fpvRange / DRONE.fpvSpeed) * 1.2,
  canopyM: 14,
  /** a target marked from a drone stays known for this long (s) */
  markS: 30,
  /** part of the range after which the picture gets worse */
  weakAt: 0.85,
} as const;

export function handsOn(sim: Sim, id: number): Hands | null {
  return sim.hands !== null && sim.hands.id === id ? sim.hands : null;
}

/** Real movement over the ground: a machine flown by hand also slides sideways. */
export function velocityOf(sim: Sim, u: Unit): { x: number; z: number } {
  const h = handsOn(sim, u.id);
  return h?.kind === 'heli' ? { x: h.vx, z: h.vz } : { x: Math.sin(u.heading) * u.speed, z: Math.cos(u.heading) * u.speed };
}

export interface LoadedRound {
  w: WeaponState;
  round: Round;
  name: string;
}

/** What the player can fire: each weapon but the machine guns (their gunner minds them), a tank gun once per kind of round. */
export function rounds(u: Unit): LoadedRound[] {
  const out: LoadedRound[] = [];
  for (const w of u.weapons) {
    const s = w.spec;
    if (s.kind === 'smallarms' || !s.round || s.range <= 0) continue;
    out.push({ w, round: s.round, name: s.kind === 'gun' ? s.round.label : s.name });
    if (s.kind === 'gun' && s.roundSoft && s.roundSoft !== s.round) out.push({ w, round: s.roundSoft, name: s.roundSoft.label });
  }
  if (u.pods?.spec.round) out.push({ w: u.pods, round: u.pods.spec.round, name: u.pods.spec.name });
  return out;
}

// ---------------------------------------------------------------- taking over and giving back

function begin(sim: Sim, id: number, side: Side, kind: HandsKind, x: number, y: number, z: number, heading: number): Hands {
  const d: V3 = [Math.sin(heading), 0, Math.cos(heading)];
  return (sim.hands = {
    id, side, kind, drive: 0, turn: 0, climb: 0, o: [x, y, z], d, fire: false, lase: false, weapon: 0, fired: false, lased: false,
    vx: 0, vy: 0, vz: 0, alt: 0, left: 0, full: 1, at: [x, y, z], range: 0, under: -1, lock: -1, elev: 0, aimed: -2, laid: false, note: '',
  });
}

/** Can the player sit at the controls of this unit, or of a drone of this squad? */
export function canTake(sim: Sim, u: Unit, drone?: 'recon' | 'fpv'): boolean {
  if (!u.onMap || u.aiControlled || u.surrendered) return false;
  if (drone) return u.isInfantry && ((drone === 'recon' ? u.reconDrones : u.fpvDrones) > 0 || flying(sim, u, drone) !== undefined);
  return (u.spec.cls === 'tank' || u.spec.cls === 'heli') && !(u.isAir && u.rearmLeft > 0);
}

/** Takes the controls of a tank or a helicopter, or of a drone of a squad. Returns null and says why when it cannot. */
export function takeControls(sim: Sim, side: Side, u: Unit, drone?: 'recon' | 'fpv'): Hands | null {
  const say = (text: string) => {
    sim.message(side, text);
    return null;
  };
  releaseControls(sim);
  if (u.side !== side || !u.onMap || u.aiControlled || sim.winner >= 0) return null;
  if (u.isInfantry) return takeDrone(sim, u, drone ?? (u.reconDrones > 0 || flying(sim, u, 'recon') ? 'recon' : 'fpv'), say);
  if (u.spec.cls !== 'tank' && u.spec.cls !== 'heli') return null;
  if (u.isAir && u.rearmLeft > 0) return say(`${u.spec.short}: jeszcze uzupełnia amunicję`);
  if (u.groupId >= 0) leaveGroup(sim, u);
  halt(u);
  const h = begin(sim, u.id, side, u.isAir ? 'heli' : 'tank', u.x, u.y + muzzleHeight(u), u.z, u.heading + u.turretYaw);
  if (u.isAir) {
    h.vx = Math.sin(u.heading) * u.speed;
    h.vz = Math.cos(u.heading) * u.speed;
    h.alt = Math.max(HANDS.heliLow, u.y - floorUnder(sim, u.x, u.z));
  }
  return h;
}

const flying = (sim: Sim, squad: Unit, kind: 'recon' | 'fpv'): Drone | undefined =>
  sim.drones.find((d) => d.ownerId === squad.id && d.kind === kind && !d.done && !d.shotDown && d.phase !== 'dive' && (d.battery ?? 1) > 0);

function takeDrone(sim: Sim, squad: Unit, kind: 'recon' | 'fpv', say: (text: string) => null): Hands | null {
  let d = flying(sim, squad, kind);
  if (!d) {
    const x = squad.x + Math.sin(squad.heading) * 300;
    const z = squad.z + Math.cos(squad.heading) * 300;
    d = (kind === 'recon' ? launchReconDrone(sim, squad, x, z) : launchFpvDrone(sim, squad, x, z)) ?? undefined;
    if (!d) return say(kind === 'recon' ? 'Brak drona rozpoznawczego' : 'Brak drona FPV');
    d.vy = 4;
  }
  d.phase = 'fly';
  d.targetId = -1;
  const h = begin(sim, d.id, d.side, kind, d.x, d.y, d.z, d.heading);
  h.vx = d.vx;
  h.vy = d.vy;
  h.vz = d.vz;
  h.full = kind === 'recon' ? HANDS.reconS : HANDS.fpvS;
  h.left = d.battery ?? h.full;
  h.alt = Math.max(kind === 'recon' ? 25 : 12, d.y - floorUnder(sim, d.x, d.z));
  return h;
}

/** Gives the machine back: a tank stands, a helicopter hovers, a quadcopter circles there, a strike drone goes for the place looked at. */
export function releaseControls(sim: Sim): void {
  const h = sim.hands;
  if (!h) return;
  sim.hands = null;
  const u = sim.units.get(h.id);
  if (u) {
    halt(u);
    if (u.isAir) u.speed = Math.max(0, h.vx * Math.sin(u.heading) + h.vz * Math.cos(u.heading));
    return;
  }
  const d = sim.drones.find((k) => k.id === h.id);
  if (!d || d.shotDown || d.done) return;
  if (d.phase !== 'return') d.phase = 'fly';
  const lim = MAP_HALF_M - 80;
  const [x, z] = h.kind === 'fpv' ? [h.at[0], h.at[2]] : [d.x, d.z];
  d.tx = Math.max(-lim, Math.min(lim, x));
  d.tz = Math.max(-lim, Math.min(lim, z));
  if (h.kind === 'fpv' && h.under >= 0) d.targetId = h.under;
}

function halt(u: Unit): void {
  u.orders = [];
  u.path = null;
  u.formationTarget = null;
  u.wantHeading = null;
  u.detourPts = [];
  u.detourBackT = 0;
  u.marching = false;
}

/** The latest movement of the player's hands. */
export function setControls(h: Hands, c: Controls): void {
  const num = (v: number) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
  h.drive = num(c.drive);
  h.turn = num(c.turn);
  h.climb = num(c.climb);
  if (c.o.length === 3 && c.o.every(Number.isFinite)) h.o = [...c.o];
  const n = c.d.length === 3 ? Math.hypot(...c.d) : 0;
  if (Number.isFinite(n) && n > 1e-6) h.d = [c.d[0] / n, c.d[1] / n, c.d[2] / n];
  h.weapon = Number.isInteger(c.weapon) && c.weapon >= 0 ? c.weapon : h.weapon;
  if (c.fire === true) h.fired = true;
  if (c.lase === true && !h.lase) h.lased = true;
  h.fire = c.fire === true;
  h.lase = c.lase === true;
}

/** At the start of a tick: is there still something to steer, and what does the player look at? */
export function updateHands(sim: Sim): void {
  const h = sim.hands;
  if (!h) return;
  const u = sim.units.get(h.id);
  const d = u ? undefined : sim.drones.find((k) => k.id === h.id);
  if (sim.winner >= 0 || (u ? !u.onMap || u.surrendered : !d || d.done || d.shotDown)) {
    sim.hands = null;
    return;
  }
  h.note = '';
  if (u) halt(u);
  const eye: V3 = u ? [u.x, u.y + (u.isAir ? 0 : muzzleHeight(u)), u.z] : [d!.x, d!.y, d!.z];
  // the camera stands behind or in the machine; from anywhere else the look counts from the machine itself
  if (Math.hypot(h.o[0] - eye[0], h.o[1] - eye[1], h.o[2] - eye[2]) > 80) h.o = eye;
  look(sim, h, eye);
  if (h.lased) {
    h.lased = false;
    const t = nearCross(sim, h, HANDS.takeRad);
    h.lock = t && t.id !== h.lock ? t.id : -1;
    if (h.kind === 'recon' && t) mark(sim, h, t);
  }
  const t = h.lock >= 0 ? sim.units.get(h.lock) : undefined;
  if (h.lock >= 0 && (!t || !t.onMap || !t.visibleTo[h.side] || offCross(h, t) > HANDS.dropRad)) h.lock = -1;
}

/** Marks a target from above: the whole side knows where it is for a while. */
function mark(sim: Sim, h: Hands, t: Unit): void {
  if (sim.time + HANDS.markS - 1 > t.revealedUntil[h.side]) sim.message(h.side, `Cel oznaczony: ${t.spec.short}`);
  t.revealedUntil[h.side] = Math.max(t.revealedUntil[h.side], sim.time + HANDS.markS);
}

const middle = (t: Unit): V3 => [t.x, t.y + (t.isInfantry ? 0.9 : t.spec.size.hullH * 0.6), t.z];

/** Angle between the cross and a unit. */
function offCross(h: Hands, t: Unit): number {
  const [x, y, z] = middle(t);
  const dx = x - h.o[0];
  const dy = y - h.o[1];
  const dz = z - h.o[2];
  const n = Math.hypot(dx, dy, dz) || 1;
  return Math.acos(Math.max(-1, Math.min(1, (dx * h.d[0] + dy * h.d[1] + dz * h.d[2]) / n)));
}

/** The enemy in sight nearest to the cross. */
function nearCross(sim: Sim, h: Hands, within: number): Unit | null {
  let best: Unit | null = null;
  let bestA = within;
  for (const t of sim.unitList) {
    if (t.side === h.side || !t.onMap || !t.visibleTo[h.side]) continue;
    // a near one covers more of the sight
    const reach = Math.atan2(Math.max(t.spec.size.l, 4) * 0.5, Math.hypot(t.x - h.o[0], t.z - h.o[2]));
    const a = Math.max(0, offCross(h, t) - reach);
    if (a < bestA) {
      bestA = a;
      best = t;
    }
  }
  return best;
}

/** Own guns, mortars and launchers that reach what the player looks at fire there; the nearest three with nothing better to do. */
export function callFire(sim: Sim): number {
  const h = sim.hands;
  if (!h || h.range >= HANDS.sightM) return 0;
  const [x, , z] = h.at;
  const guns: { u: Unit; d: number }[] = [];
  for (const u of sim.unitList) {
    if (u.side !== h.side || !u.onMap || u.aiControlled || u.orders.some((o) => o.kind === 'fire')) continue;
    const w = u.weapons.find((k) => isIndirectWeapon(k.spec.kind));
    const d = Math.hypot(x - u.x, z - u.z);
    if (w && w.ammo >= (w.spec.kind === 'mlrs' ? w.spec.burst : 1) && d <= w.spec.range * 0.95 && d >= (w.spec.minRange ?? 0)) guns.push({ u, d });
  }
  guns.sort((a, b) => a.d - b.d || a.u.id - b.u.id);
  const n = orderFireMission(sim, guns.slice(0, 3).map((g) => g.u), x, z, false, undefined, { scoot: true });
  sim.message(h.side, n > 0 ? `Ogień na wskazane miejsce: ${n === 1 ? '1 działo' : `${n} działa`}` : 'Żadne wolne działo ani moździerz tam nie sięga');
  return n;
}

/** Follows the line of sight to the first thing it meets: a unit the player sees, a house, a base building or the ground. */
function look(sim: Sim, h: Hands, eye: V3): void {
  const [ox, oy, oz] = h.o;
  const [dx, dy, dz] = h.d;
  let far: number = HANDS.sightM;
  // what stands between the camera and the machine does not count
  const from = Math.max(0, (eye[0] - ox) * dx + (eye[1] - oy) * dy + (eye[2] - oz) * dz);
  const g = sim.map.raycast(ox + dx * from, oy + dy * from, oz + dz * from, dx, dy, dz, HANDS.sightM);
  if (g) far = Math.min(far, Math.hypot(g[0] - ox, g[1] - oy, g[2] - oz));
  const b = raycastBuildings(sim, ox + dx * from, oy + dy * from, oz + dz * from, dx, dy, dz, HANDS.sightM);
  if (b) far = Math.min(far, b.dist + from);
  for (const d of sim.depots) {
    if (d.destroyed || (d.side !== h.side && !d.knownTo[h.side])) continue;
    const t = segmentVsDepot(d, ox, oy, oz, ox + dx * HANDS.sightM, oy + dy * HANDS.sightM, oz + dz * HANDS.sightM);
    if (t >= 0) far = Math.min(far, Math.max(from, t * HANDS.sightM));
  }
  h.under = -1;
  for (const t of sim.unitList) {
    if (t.id === h.id || !t.onMap || !t.visibleTo[h.side]) continue;
    const [x, y, z] = middle(t);
    const along = (x - ox) * dx + (y - oy) * dy + (z - oz) * dz;
    if (along < from || along > far + 3) continue;
    const miss = Math.hypot(ox + dx * along - x, oy + dy * along - y, oz + dz * along - z);
    if (miss > (t.isInfantry ? 3 : Math.max(1.2, t.spec.size.h * 0.6))) continue;
    far = along;
    h.under = t.id;
  }
  h.range = far;
  h.at = [ox + dx * far, oy + dy * far, oz + dz * far];
}

/** Machines stay on the map, and on the ground of a mission. */
function within(sim: Sim, x: number, z: number): [number, number] {
  const lim = MAP_HALF_M - EDGE_MARGIN_M;
  const a = sim.area ?? { x0: -lim, x1: lim, z0: -lim, z1: lim };
  return [Math.max(-lim, a.x0, Math.min(lim, a.x1, x)), Math.max(-lim, a.z0, Math.min(lim, a.z1, z))];
}

// ---------------------------------------------------------------- the tank

/** Drives a tank: the speeds, the ground, houses and other vehicles are those of `updateGround` in movement.ts. */
export function driveTank(sim: Sim, u: Unit, h: Hands, dt: number): void {
  const map = sim.map;
  const startX = u.x;
  const startZ = u.z;
  const stuck = u.immobilized || isOutOfFuel(u);
  if (stuck) h.note = u.immobilized ? 'GĄSIENICA ZERWANA' : 'BRAK PALIWA';
  const cover = map.coverAt(u.x, u.z);
  const onRoad = cover === COVER.ROAD || cover === COVER.BRIDGE;
  const factor = onRoad ? 1 : coverSpeedFactor(u.spec.mobility, u.spec.amphibious, cover, map.slopeAt(u.x, u.z));
  const maxV = onRoad ? u.spec.roadSpeed : u.spec.offSpeed * mud(sim, u) * Math.max(factor, 0.15);
  const want = stuck ? 0 : h.drive * maxV * (h.drive < 0 ? 0.45 : 1);
  if (!stuck) u.heading = wrapPi(u.heading - h.turn * u.spec.turnRate * dt);
  const slowing = Math.abs(want) < Math.abs(u.speed) || want * u.speed < 0;
  const step = (slowing ? 4 : u.spec.accel) * dt;
  u.speed += Math.max(-step, Math.min(step, want - u.speed));
  if (want === 0 && Math.abs(u.speed) < 0.05) u.speed = 0;

  let x = u.x + Math.sin(u.heading) * u.speed * dt;
  let z = u.z + Math.cos(u.heading) * u.speed * dt;
  sim.hash.query(x, z, 24, (o) => {
    if (o === u || o.isAir || o.isInfantry) return;
    const min = hullRadius(u) + hullRadius(o) + 0.5;
    const d = Math.hypot(x - o.x, z - o.z);
    if (d >= min || d < 1e-3) return;
    x = o.x + ((x - o.x) / d) * min;
    z = o.z + ((z - o.z) / d) * min;
    u.speed *= 0.9;
  });
  const wall = map.pushOutOfBuildings(x, z, houseRadius(sim, u)) ?? besideBase(sim, x, z, hullRadius(u) * 0.8);
  if (wall) {
    ({ x, z } = wall);
    u.speed = Math.max(-3, Math.min(3, u.speed));
  }
  // from a bank or a river it may crawl anywhere, or it would stand there for good
  if (!passable(sim, u, x, z) && passable(sim, u, startX, startZ)) {
    x = startX;
    z = startZ;
    u.speed = 0;
    if (h.drive !== 0) h.note = 'TĘDY NIE PRZEJEDZIE';
  }
  [u.x, u.z] = within(sim, x, z);
  u.fuel = clampFuel(u.fuel - Math.hypot(u.x - startX, u.z - startZ) * FUEL_PER_M);
  u.y = map.groundY(u.x, u.z);
}

// ---------------------------------------------------------------- flying

/** What must stay below a flying machine: the ground or water, the crowns of a wood, roofs. */
function floorUnder(sim: Sim, x: number, z: number): number {
  const g = Math.max(sim.map.heightAt(x, z), WATER_LEVEL_M);
  if (sim.map.coverAt(x, z) === COVER.FOREST) return g + HANDS.canopyM;
  return g + Math.max(0, sim.map.buildingHeightAt(x, z));
}

/** Speed towards what is asked, no faster than the engine allows. */
function push(h: Hands, vx: number, vz: number, accel: number, dt: number): void {
  const dx = vx - h.vx;
  const dz = vz - h.vz;
  const n = Math.hypot(dx, dz);
  const k = n > accel * dt ? (accel * dt) / n : 1;
  h.vx += dx * k;
  h.vz += dz * k;
}

/**
 * Flies a helicopter with its computer's help: the nose follows the look, let go it hovers, and the
 * height over the ground is kept, so a hill or a wood ahead lifts it in time.
 */
export function flyHeli(sim: Sim, u: Unit, h: Hands, dt: number): void {
  const err = wrapPi(Math.atan2(h.d[0], h.d[2]) - u.heading);
  const turn = u.spec.turnRate * dt;
  u.heading = wrapPi(u.heading + Math.max(-turn, Math.min(turn, err)));
  const s = Math.sin(u.heading);
  const c = Math.cos(u.heading);
  const ahead = h.drive * (h.drive < 0 ? HANDS.heliBack : u.spec.roadSpeed);
  // to the right of (s, c) is (-c, s)
  const side = h.turn * HANDS.heliStrafe;
  push(h, s * ahead - c * side, c * ahead + s * side, u.spec.accel, dt);
  u.speed = Math.hypot(h.vx, h.vz);
  [u.x, u.z] = within(sim, u.x + h.vx * dt, u.z + h.vz * dt);
  h.alt = Math.max(HANDS.heliLow, Math.min(HANDS.heliHigh, h.alt + h.climb * (h.climb < 0 ? 8 : 9) * dt));
  let floor = floorUnder(sim, u.x, u.z);
  for (const t of [0.8, 1.6, 2.6]) floor = Math.max(floor, floorUnder(sim, u.x + h.vx * t, u.z + h.vz * t));
  const climb = Math.max(-9 * dt, Math.min(12 * dt, floor + h.alt - u.y));
  u.y = Math.max(floorUnder(sim, u.x, u.z) + 2, u.y + climb);
  u.altitude = u.y - sim.map.heightAt(u.x, u.z);
}

/** Flies a drone as far as its battery and its radio link go. */
export function flyDrone(sim: Sim, d: Drone, h: Hands, dt: number): void {
  // jammed: it goes home by itself
  if (d.phase === 'return') {
    sim.hands = null;
    return;
  }
  h.left -= dt * (h.drive > 0.6 || h.climb > 0 ? 1.25 : 1);
  d.battery = h.left;
  const owner = sim.units.get(d.ownerId);
  const reach = d.kind === 'recon' ? DRONE.reconRange : DRONE.fpvRange;
  const gone = signalOf(sim, d) <= 0;
  if (h.left <= 0 || gone || !owner?.onMap) {
    sim.hands = null;
    if (d.kind === 'recon') {
      d.phase = 'return';
      sim.message(d.side, `${d.name}: ${h.left <= 0 ? 'słaba bateria' : 'koniec zasięgu'}, wraca`);
    } else {
      d.shotDown = true;
      sim.message(d.side, `${d.name}: ${h.left <= 0 ? 'bateria pusta' : 'utracono łączność'}`);
    }
    return;
  }
  if (Math.hypot(d.x - owner.x, d.z - owner.z) > reach * HANDS.weakAt) h.note = 'SŁABY SYGNAŁ';
  else if (h.left < h.full * 0.15) h.note = 'SŁABA BATERIA';
  if (d.jammed) h.note = 'ZAKŁÓCANIE';
  if (d.kind === 'recon') flyRecon(sim, d, h, dt);
  else flyFpv(sim, d, h, dt);
}

/** What is left of the radio link, 1 near the squad, 0 at the end of the range. */
export function signalOf(sim: Sim, d: Drone): number {
  const o = sim.units.get(d.ownerId);
  if (!o?.onMap) return 0;
  return Math.max(0, 1 - Math.hypot(d.x - o.x, d.z - o.z) / (d.kind === 'recon' ? DRONE.reconRange : DRONE.fpvRange));
}

function bounded(d: Drone): void {
  const lim = MAP_HALF_M - 60;
  d.x = Math.max(-lim, Math.min(lim, d.x));
  d.z = Math.max(-lim, Math.min(lim, d.z));
}

function flyRecon(sim: Sim, d: Drone, h: Hands, dt: number): void {
  const yaw = Math.atan2(h.d[0], h.d[2]);
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  const n = Math.max(1, Math.hypot(h.drive, h.turn));
  const v = d.speed / n;
  push(h, (s * h.drive - c * h.turn) * v, (c * h.drive + s * h.turn) * v, HANDS.droneAccel, dt);
  d.heading = wrapPi(d.heading + Math.max(-3 * dt, Math.min(3 * dt, wrapPi(yaw - d.heading))));
  h.alt = Math.max(HANDS.droneLow, Math.min(HANDS.droneHigh, h.alt + h.climb * HANDS.droneClimb * dt));
  d.x += h.vx * dt;
  d.z += h.vz * dt;
  bounded(d);
  const floor = Math.max(floorUnder(sim, d.x, d.z), floorUnder(sim, d.x + h.vx * 1.2, d.z + h.vz * 1.2));
  h.vy = Math.max(-9, Math.min(12, (floor + h.alt - d.y) * 2));
  d.y = Math.max(floorUnder(sim, d.x, d.z) + 1, d.y + h.vy * dt);
  d.vx = h.vx;
  d.vy = h.vy;
  d.vz = h.vz;
}

/** A strike drone flies where it looks and goes off on the first thing it touches. */
function flyFpv(sim: Sim, d: Drone, h: Hands, dt: number): void {
  const v = h.drive > 0.6 ? DRONE.fpvDiveSpeed : h.drive > 0 ? d.speed : h.drive < 0 ? 6 : d.speed * 0.5;
  const [dx, dy, dz] = h.d;
  const flat = Math.hypot(dx, dz) || 1;
  const wx = dx * v - (dz / flat) * h.turn * 10;
  const wz = dz * v + (dx / flat) * h.turn * 10;
  const wy = dy * v + h.climb * 8;
  const ax = wx - h.vx;
  const ay = wy - h.vy;
  const az = wz - h.vz;
  const n = Math.hypot(ax, ay, az);
  const k = n > HANDS.fpvAccel * dt ? (HANDS.fpvAccel * dt) / n : 1;
  h.vx += ax * k;
  h.vy += ay * k;
  h.vz += az * k;
  const from: V3 = [d.x, d.y, d.z];
  d.x += h.vx * dt;
  d.y += h.vy * dt;
  d.z += h.vz * dt;
  bounded(d);
  d.vx = h.vx;
  d.vy = h.vy;
  d.vz = h.vz;
  d.heading = Math.atan2(dx, dz);
  const ceiling = Math.max(sim.map.heightAt(d.x, d.z), WATER_LEVEL_M) + HANDS.droneHigh;
  if (d.y > ceiling) d.y = ceiling;
  const hit = touched(sim, d, from);
  if (!hit) return;
  const speed = Math.max(0.1, Math.hypot(h.vx, h.vy, h.vz));
  d.x = hit[0];
  d.y = hit[1];
  d.z = hit[2];
  sim.hands = null;
  d.done = true;
  asAttacker(sim, d.ownerId, () => detonateFpv(sim, d, hit[0], hit[1], hit[2], h.vx / speed, h.vy / speed, h.vz / speed));
  // shot apart by the target's active protection: the pieces fall
  if (d.shotDown) d.done = false;
}

/** Where the drone's way of this tick ends on something, or null. */
function touched(sim: Sim, d: Drone, [px, py, pz]: V3): V3 | null {
  const sx = d.x - px;
  const sy = d.y - py;
  const sz = d.z - pz;
  const len = Math.hypot(sx, sy, sz);
  if (len < 1e-6) return null;
  let at = 2;
  let on: Unit | null = null;
  sim.hash.query(d.x, d.z, len + 12, (u) => {
    if (!u.onMap || u.id === d.ownerId || u.garrison >= 0) return;
    const { l, w, h } = u.isInfantry ? { l: 1.6, w: 1.6, h: 1.8 } : u.spec.size;
    const c = Math.cos(u.heading);
    const s = Math.sin(u.heading);
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const rx = px + sx * t - u.x;
      const ry = py + sy * t - u.y;
      const rz = pz + sz * t - u.z;
      const across = Math.abs(rx * c - rz * s);
      const along = Math.abs(rx * s + rz * c);
      if (across > w / 2 + 0.5 || along > l / 2 + 0.5 || ry < -0.5 || ry > h + 0.5 || t >= at) continue;
      at = t;
      on = u;
    }
  });
  const b = raycastBuildings(sim, px, py, pz, sx / len, sy / len, sz / len, len);
  if (b && b.dist / len < at) {
    at = b.dist / len;
    on = null;
  }
  for (const dep of sim.depots) {
    if (dep.destroyed) continue;
    const t = segmentVsDepot(dep, px, py, pz, d.x, d.y, d.z);
    if (t >= 0 && t < at) {
      at = t;
      on = null;
    }
  }
  const g = Math.max(sim.map.heightAt(d.x, d.z), WATER_LEVEL_M);
  // between the trunks of a wood there is no way through
  const wood = sim.map.coverAt(d.x, d.z) === COVER.FOREST && d.y < g + HANDS.canopyM * 0.7;
  if (at > 1 && (d.y <= g + 0.4 || wood)) return [d.x, Math.max(g, d.y), d.z];
  if (at > 1) return null;
  if (on) d.targetId = (on as Unit).id;
  return [px + sx * at, py + sy * at, pz + sz * at];
}

// ---------------------------------------------------------------- firing

/** Lays and fires the weapon chosen; the machine guns are left to updateCombat. */
export function handsCombat(sim: Sim, u: Unit, h: Hands, dt: number): void {
  const list = rounds(u);
  const fired = h.fired || h.fire;
  h.fired = false;
  h.laid = false;
  h.aimed = -2;
  // the other weapons are timed by updateCombat
  if (u.pods) u.pods.cooldown -= dt;
  if (list.length === 0) return;
  h.weapon = Math.min(h.weapon, list.length - 1);
  const { w, round } = list[h.weapon]!;
  const lock = h.lock >= 0 ? sim.units.get(h.lock) : undefined;
  // rounds of a burst under way go where the player looks now
  if (w.burstLeft > 0) {
    w.burstTimer -= dt;
    if (w.burstTimer <= 0) {
      w.burstLeft--;
      w.burstTimer = w.spec.burstGap;
      if (w.ammo > 0) shoot(sim, u, h, w, pickRound(sim, h, w, round), lock);
    }
  }
  if (round.guided) missile(sim, u, h, w, fired);
  else gun(sim, u, h, w, pickRound(sim, h, w, round), lock, dt, fired);
}

/** A cannon loads for what it is laid on; a tank gun fires what the player has chosen. */
function pickRound(sim: Sim, h: Hands, w: WeaponState, chosen: Round): Round {
  if (w.spec.kind === 'gun') return chosen;
  const t = sim.units.get(h.lock >= 0 ? h.lock : h.under);
  return t && !t.armoured && !t.isAir ? w.spec.roundSoft ?? chosen : chosen;
}

const reaches = (w: WeaponSpec, h: Hands) => h.range <= w.range * 1.15;

function gun(sim: Sim, u: Unit, h: Hands, w: WeaponState, round: Round, lock: Unit | undefined, dt: number, fired: boolean): void {
  const dir = lay(sim, u, h, round, lock);
  const want = wrapPi(Math.atan2(dir.x, dir.z) - u.heading);
  h.elev = Math.max(-0.17, Math.min(0.35, Math.asin(Math.max(-1, Math.min(1, dir.y)))));
  const pods = w === u.pods;
  if (u.isAir) h.laid = Math.abs(want) < (pods ? HANDS.podRad : HANDS.chinRad);
  else {
    const step = TURRET_RATE * dt;
    u.turretYaw = wrapPi(u.turretYaw + Math.max(-step, Math.min(step, wrapPi(want - u.turretYaw))));
    h.laid = Math.abs(wrapPi(want - u.turretYaw)) < 0.02;
  }
  if (w.ammo <= 0) h.note ||= pods ? 'BRAK RAKIET' : 'BRAK AMUNICJI';
  else if (!h.laid) h.note ||= pods ? NOSE : u.isAir ? 'CEL POZA KĄTEM DZIAŁKA' : '';
  else if (h.range < HANDS.sightM && !reaches(w.spec, h)) h.note ||= 'ZA DALEKO';
  if (!fired || !h.laid || w.cooldown > 0 || w.ammo <= 0 || w.burstLeft > 0) return;
  w.cooldown = reloadTime(u, w);
  w.burstLeft = w.spec.burst - 1;
  w.burstTimer = w.spec.burstGap;
  shoot(sim, u, h, w, round, lock);
}

/** The computer's answer: which way to point so that the round falls on the cross, ahead of a target that is followed. */
function lay(sim: Sim, u: Unit, h: Hands, round: Round, lock: Unit | undefined): { x: number; y: number; z: number } {
  const from = { x: u.x, y: u.y + muzzleHeight(u), z: u.z };
  let [x, y, z] = h.at;
  if (lock) {
    // the cross keeps its place on the target, at the target's distance
    const [tx, ty, tz] = middle(lock);
    const d = Math.hypot(tx - h.o[0], ty - h.o[1], tz - h.o[2]);
    x = h.o[0] + h.d[0] * d;
    y = h.o[1] + h.d[1] * d;
    z = h.o[2] + h.d[2] * d;
    const v = velocityOf(sim, lock);
    const t = timeOfFlight(round, Math.hypot(x - from.x, z - from.z), y - from.y);
    x += v.x * t;
    z += v.z * t;
  }
  const dir = { x: 0, y: 0, z: 1 };
  aimDirection(round, from, { x, y, z }, dir);
  return dir;
}

function shoot(sim: Sim, u: Unit, h: Hands, w: WeaponState, round: Round, lock: Unit | undefined): void {
  u.firedAt = sim.time;
  w.ammo--;
  // rockets leave the pods under the left and the right wing in turn
  const off = w === u.pods ? (w.ammo % 2 === 0 ? 2.2 : -2.2) : 0;
  launchRound(sim, u, w, round, { x: u.x - Math.cos(u.heading) * off, y: u.y + muzzleHeight(u), z: u.z + Math.sin(u.heading) * off }, lay(sim, u, h, round, lock), lock?.id ?? h.under);
}

const NOSE = 'OBRÓĆ NOS W STRONĘ CELU';

/** Why a guided missile cannot be sent at this enemy, or '' when it can. By hand any target on the ground will do, also a house or a lorry's crew. */
function blocked(sim: Sim, u: Unit, w: WeaponState, t: Unit): string {
  const d = Math.hypot(t.x - u.x, t.z - u.z, t.y - u.y);
  if (d > w.spec.range) return 'ZA DALEKO';
  if (!u.los.has(t.id)) return 'CEL ZASŁONIĘTY';
  return canAimInWeather(sim, u, t, d) ? '' : 'POGODA ZASŁANIA CEL';
}

/**
 * A guided missile goes for the enemy followed or the one nearest to the cross; with none there, for the
 * place under the cross, which the laser lights: a house, a base, a wood where somebody hides. Flown by
 * hand the helicopter need not stop for it.
 */
function missile(sim: Sim, u: Unit, h: Hands, w: WeaponState, fired: boolean): void {
  // one that rides the beam goes where the cross goes
  const flying = w.guiding >= 0 ? sim.projectiles.find((p) => p.id === w.guiding) : undefined;
  if (flying?.spot && h.range < HANDS.sightM) flying.spot = [...h.at];
  if (w.guiding >= 0 && !flying) w.guiding = -1;
  if (w.ammo <= 0) h.note ||= 'BRAK RAKIET';
  if (w.guiding >= 0) h.note ||= 'PROWADZĘ RAKIETĘ';
  if (w.ammo <= 0 || w.guiding >= 0) return;
  const t = (h.lock >= 0 ? sim.units.get(h.lock) : undefined) ?? nearCross(sim, h, HANDS.takeRad);
  const why = !t ? '' : t.isAir ? 'TA RAKIETA NIE RAZI ŚMIGŁOWCÓW' : blocked(sim, u, w, t);
  const aim = t && !why ? middle(t) : h.at;
  if (t && !why) h.aimed = t.id;
  else if (h.range >= HANDS.sightM) h.note ||= why || 'WYCELUJ W CEL ALBO W ZIEMIĘ';
  else if (h.range > w.spec.range) h.note ||= 'ZA DALEKO';
  else if (h.under >= 0 && sim.units.get(h.under)?.side === h.side) h.note ||= 'TO SWOI';
  else {
    h.aimed = -1;
    h.note ||= why;
  }
  if (h.aimed === -2) return;
  h.laid = Math.abs(wrapPi(Math.atan2(aim[0] - u.x, aim[2] - u.z) - u.heading - u.turretYaw)) < HANDS.noseRad;
  if (!h.laid) h.note ||= NOSE;
  if (!fired || !h.laid || w.cooldown > 0) return;
  w.cooldown = reloadTime(u, w);
  w.targetId = h.aimed;
  if (t && h.aimed >= 0) fire(sim, u, w, t);
  else fireAtSpot(sim, u, w, h.at);
}
