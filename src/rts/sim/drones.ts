// Tactical drones: infantry squad recon quadcopters (60 m, 700 m vision, return and recover),
// infantry squad FPV strike drones (30 m, 5 km range, top-attack HEAT dive), and support-panel
// fixed-wing recon missions (4 per battle, 300 m, 900 m vision). AA engages all altitude bands;
// IFVs engage low drones normally and high non-mission drones at reduced autocannon effectiveness;
// infantry small arms/HMG engage low squad drones only.

import { DRONE, DRONE_NAMES, FPV_ROUND, LANCET_ROUND, MAP_HALF_M, type Round, type Side, WATER_LEVEL_M } from '../config';
import { tryApsInterceptDrone } from './aps';
import { PINNED } from './cover';
import { applyBlast, applyPenetration } from './damage';
import { garrisonWindow } from './garrison';
import { flyDrone, handsOn } from './hands';
import { wrapPi } from './movement';
import { asAttacker, DRONE_XP } from './experience';
import type { Sim } from './sim';
import { isCounterBatteryReady, isRevealedArtillery } from './spotting';
import { smokeBlocks } from './support';
import type { Unit } from './unit';
import { isLit } from './weatherRules';

export type DroneKind = 'recon' | 'fpv' | 'mission' | 'lancet';
export type DronePhase = 'fly' | 'loiter' | 'return' | 'dive';

export interface Drone {
  id: number;
  kind: DroneKind;
  side: Side;
  name: string;
  /** launching squad id (-1 for support recon missions) */
  ownerId: number;
  homeX: number;
  homeZ: number;
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  vx: number;
  vy: number;
  vz: number;
  heading: number;
  prevHeading: number;
  /** loiter centre or strike point */
  tx: number;
  tz: number;
  /** FPV target unit id (-1 for ground point) */
  targetId: number;
  /** cruise altitude above terrain (m) */
  alt: number;
  speed: number;
  visionRadius: number;
  thermal: boolean;
  phase: DronePhase;
  loiterLeft: number;
  orbitAngle: number;
  hp: number;
  shotDown: boolean;
  done: boolean;
  visibleTo: [boolean, boolean];
  /** seconds of flight left in one flown by hand (hands.ts) */
  battery?: number;
  /** inside an enemy jammer's reach this tick: no picture comes back */
  jammed?: boolean;
  /** flown over a fibre-optic cable (decided at the first jammer it meets) */
  fibre?: boolean;
  /** scripted strike drones: optical seeker range and target-class preference */
  seekerRange?: number;
  preferConvoy?: boolean;
}

const FPV_LETHAL_ROUND: Round = { ...FPV_ROUND, damage: 1.45 };
const LANCET_LETHAL_ROUND: Round = { ...LANCET_ROUND, damage: 1.6 };

/** Launches a squad's recon quadcopter toward (x, z) within 3 km. */
export function launchReconDrone(sim: Sim, squad: Unit, x: number, z: number): Drone | null {
  if (!squad.onMap || !squad.isInfantry || squad.reconDrones <= 0 || sim.winner >= 0) return null;
  const lim = MAP_HALF_M - 80;
  const tx = Math.max(-lim, Math.min(lim, x));
  const tz = Math.max(-lim, Math.min(lim, z));
  if (Math.hypot(tx - squad.x, tz - squad.z) > DRONE.reconRange) return null;
  squad.reconDrones--;
  const name = DRONE_NAMES[sim.factions[squad.side]].recon;
  const heading = Math.atan2(tx - squad.x, tz - squad.z);
  const sy = Math.max(sim.map.heightAt(squad.x, squad.z), WATER_LEVEL_M) + 2;
  const d: Drone = {
    id: sim.nextId++,
    kind: 'recon',
    side: squad.side,
    name,
    ownerId: squad.id,
    homeX: squad.x,
    homeZ: squad.z,
    x: squad.x,
    y: sy,
    z: squad.z,
    prevX: squad.x,
    prevY: sy,
    prevZ: squad.z,
    vx: 0,
    vy: 0,
    vz: 0,
    heading,
    prevHeading: heading,
    tx,
    tz,
    targetId: -1,
    alt: DRONE.reconAlt,
    speed: DRONE.reconSpeed,
    visionRadius: DRONE.reconVision,
    thermal: DRONE.reconThermal,
    phase: 'fly',
    loiterLeft: DRONE.reconLoiter,
    orbitAngle: 0,
    hp: 1,
    shotDown: false,
    done: false,
    visibleTo: [squad.side === 0, squad.side === 1],
  };
  sim.drones.push(d);
  sim.message(squad.side, `${name}: wysłany na rozpoznanie`);
  return d;
}

/**
 * Launches a squad's FPV strike drone toward a spotted enemy unit (or a ground point) within 5 km.
 * If `targetId` is supplied, that unit must currently be spotted by the squad's side.
 */
export function launchFpvDrone(sim: Sim, squad: Unit, x: number, z: number, targetId = -1): Drone | null {
  if (!squad.onMap || !squad.isInfantry || squad.fpvDrones <= 0 || sim.winner >= 0) return null;
  let tx = x;
  let tz = z;
  let lockId = -1;
  if (targetId >= 0) {
    const t = sim.units.get(targetId);
    if (!t || !t.onMap || t.side === squad.side || !t.visibleTo[squad.side]) return null;
    lockId = t.id;
    tx = t.x;
    tz = t.z;
  } else {
    // snap to a spotted enemy unit near the clicked point if present (prefer revealed artillery)
    let bestScore = 40;
    for (const u of sim.unitList) {
      if (!u.onMap || u.side === squad.side || !u.visibleTo[squad.side] || u.isAir) continue;
      const dist = Math.hypot(u.x - x, u.z - z);
      const score = isRevealedArtillery(sim, u, squad.side) ? dist - 25 : dist;
      if (dist < 40 && score < bestScore) {
        bestScore = score;
        lockId = u.id;
        tx = u.x;
        tz = u.z;
      }
    }
  }
  const lim = MAP_HALF_M - 80;
  tx = Math.max(-lim, Math.min(lim, tx));
  tz = Math.max(-lim, Math.min(lim, tz));
  if (Math.hypot(tx - squad.x, tz - squad.z) > DRONE.fpvRange) return null;
  squad.fpvDrones--;
  const name = DRONE_NAMES[sim.factions[squad.side]].fpv;
  const heading = Math.atan2(tx - squad.x, tz - squad.z);
  const sy = Math.max(sim.map.heightAt(squad.x, squad.z), WATER_LEVEL_M) + 2;
  const d: Drone = {
    id: sim.nextId++,
    kind: 'fpv',
    side: squad.side,
    name,
    ownerId: squad.id,
    homeX: squad.x,
    homeZ: squad.z,
    x: squad.x,
    y: sy,
    z: squad.z,
    prevX: squad.x,
    prevY: sy,
    prevZ: squad.z,
    vx: 0,
    vy: 0,
    vz: 0,
    heading,
    prevHeading: heading,
    tx,
    tz,
    targetId: lockId,
    alt: DRONE.fpvAlt,
    speed: DRONE.fpvSpeed,
    visionRadius: 0,
    thermal: false,
    phase: 'fly',
    loiterLeft: 0,
    orbitAngle: 0,
    hp: 1,
    shotDown: false,
    done: false,
    visibleTo: [squad.side === 0, squad.side === 1],
  };
  sim.drones.push(d);
  sim.message(squad.side, `${name}: leci na cel`);
  return d;
}

/** Launches an off-map FPV strike drone from `(fromX, fromZ)` toward `(tx, tz)` or a target unit. */
export function launchOffmapFpvDrone(
  sim: Sim,
  side: Side,
  fromX: number,
  fromZ: number,
  tx: number,
  tz: number,
  targetId = -1,
  opts?: { preferConvoy?: boolean; seekerRange?: number; lockWithoutSpot?: boolean },
): Drone | null {
  if (sim.winner >= 0) return null;
  const lim = MAP_HALF_M - 80;
  let goalX = Math.max(-lim, Math.min(lim, tx));
  let goalZ = Math.max(-lim, Math.min(lim, tz));
  let lockId = -1;
  if (targetId >= 0) {
    const t = sim.units.get(targetId);
    if (t && t.onMap && t.side !== side && (opts?.lockWithoutSpot || t.visibleTo[side])) {
      lockId = t.id;
      goalX = t.x;
      goalZ = t.z;
    }
  }
  const heading = Math.atan2(goalX - fromX, goalZ - fromZ);
  const sy = Math.max(sim.map.heightAt(fromX, fromZ), WATER_LEVEL_M) + DRONE.fpvAlt;
  const d: Drone = {
    id: sim.nextId++,
    kind: 'fpv',
    side,
    name: DRONE_NAMES[sim.factions[side]].fpv,
    ownerId: -1,
    homeX: fromX,
    homeZ: fromZ,
    x: fromX,
    y: sy,
    z: fromZ,
    prevX: fromX,
    prevY: sy,
    prevZ: fromZ,
    vx: 0,
    vy: 0,
    vz: 0,
    heading,
    prevHeading: heading,
    tx: goalX,
    tz: goalZ,
    targetId: lockId,
    alt: DRONE.fpvAlt,
    speed: DRONE.fpvSpeed,
    visionRadius: 0,
    thermal: false,
    phase: 'fly',
    loiterLeft: 0,
    orbitAngle: 0,
    hp: 1,
    shotDown: false,
    done: false,
    visibleTo: [side === 0, side === 1],
    ...(opts?.seekerRange !== undefined ? { seekerRange: opts.seekerRange } : {}),
    ...(opts?.preferConvoy ? { preferConvoy: true } : {}),
  };
  sim.drones.push(d);
  return d;
}

/** Launches a high-altitude off-map Lancet loitering munition toward `(tx, tz)` or a target unit (preferring AA). */
export function launchLancetDrone(
  sim: Sim,
  side: Side,
  fromX: number,
  fromZ: number,
  tx: number,
  tz: number,
  targetId = -1,
): Drone | null {
  if (sim.winner >= 0) return null;
  const lim = MAP_HALF_M - 80;
  let goalX = Math.max(-lim, Math.min(lim, tx));
  let goalZ = Math.max(-lim, Math.min(lim, tz));
  let lockId = -1;
  if (targetId >= 0) {
    const t = sim.units.get(targetId);
    if (t && t.onMap && t.side !== side) {
      lockId = t.id;
      goalX = t.x;
      goalZ = t.z;
    }
  }
  const heading = Math.atan2(goalX - fromX, goalZ - fromZ);
  const sy = Math.max(sim.map.heightAt(fromX, fromZ), WATER_LEVEL_M) + DRONE.lancetAlt;
  const d: Drone = {
    id: sim.nextId++,
    kind: 'lancet',
    side,
    name: DRONE_NAMES[sim.factions[side]].lancet ?? DRONE_NAMES[sim.factions[side]].fpv,
    ownerId: -1,
    homeX: fromX,
    homeZ: fromZ,
    x: fromX,
    y: sy,
    z: fromZ,
    prevX: fromX,
    prevY: sy,
    prevZ: fromZ,
    vx: 0,
    vy: 0,
    vz: 0,
    heading,
    prevHeading: heading,
    tx: goalX,
    tz: goalZ,
    targetId: lockId,
    alt: DRONE.lancetAlt,
    speed: DRONE.lancetSpeed,
    visionRadius: 0,
    thermal: false,
    phase: 'fly',
    loiterLeft: 0,
    orbitAngle: 0,
    hp: 1,
    shotDown: false,
    done: false,
    visibleTo: [side === 0, side === 1],
    seekerRange: 1800,
  };
  sim.drones.push(d);
  return d;
}

/** Calls one of the side's 4 support-panel fixed-wing recon drone missions anywhere on the map. */
export function callReconMission(sim: Sim, side: Side, x: number, z: number): Drone | null {
  const st = sim.sides[side];
  if (st.reconMissions <= 0 || sim.winner >= 0) return null;
  st.reconMissions--;
  const lim = MAP_HALF_M - 100;
  const tx = Math.max(-lim, Math.min(lim, x));
  const tz = Math.max(-lim, Math.min(lim, z));
  const startX = side === 0 ? -MAP_HALF_M - 250 : MAP_HALF_M + 250;
  const startZ = Math.max(-lim, Math.min(lim, tz + (sim.rng.next() - 0.5) * 400));
  const startY = Math.max(sim.map.heightAt(startX, startZ), WATER_LEVEL_M) + DRONE.missionAlt;
  const heading = Math.atan2(tx - startX, tz - startZ);
  const name = DRONE_NAMES[sim.factions[side]].mission;
  const d: Drone = {
    id: sim.nextId++,
    kind: 'mission',
    side,
    name,
    ownerId: -1,
    homeX: startX,
    homeZ: startZ,
    x: startX,
    y: startY,
    z: startZ,
    prevX: startX,
    prevY: startY,
    prevZ: startZ,
    vx: Math.sin(heading) * DRONE.missionSpeed,
    vy: 0,
    vz: Math.cos(heading) * DRONE.missionSpeed,
    heading,
    prevHeading: heading,
    tx,
    tz,
    targetId: -1,
    alt: DRONE.missionAlt,
    speed: DRONE.missionSpeed,
    visionRadius: DRONE.missionVision,
    thermal: DRONE.missionThermal,
    phase: 'fly',
    loiterLeft: DRONE.missionLoiter,
    orbitAngle: 0,
    hp: 1,
    shotDown: false,
    done: false,
    visibleTo: [side === 0, side === 1],
  };
  sim.drones.push(d);
  sim.message(side, `${name}: wysłany na rozpoznanie (pozostało: ${st.reconMissions})`);
  return d;
}

export function updateDrones(sim: Sim, dt: number): void {
  if (sim.drones.length === 0) return;
  const refreshVis = sim.tick % 6 === 0;
  for (const d of sim.drones) {
    d.prevX = d.x;
    d.prevY = d.y;
    d.prevZ = d.z;
    d.prevHeading = d.heading;
    updateDrone(sim, d, dt);
    if (!d.done && !d.shotDown) {
      if (refreshVis) updateDroneVisibility(sim, d);
      droneGroundFire(sim, d);
    }
  }
  sim.drones = sim.drones.filter((d) => !d.done);
}

function updateDrone(sim: Sim, d: Drone, dt: number): void {
  if (d.shotDown) {
    d.vy -= 14 * dt;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.z += d.vz * dt;
    d.heading = wrapPi(d.heading + 5.5 * dt);
    const ground = sim.map.heightAt(d.x, d.z);
    if (d.y <= Math.max(ground, WATER_LEVEL_M)) {
      sim.emit({ t: 'impact', x: d.x, y: Math.max(ground, WATER_LEVEL_M), z: d.z, size: 0.55, water: ground < WATER_LEVEL_M });
      d.done = true;
    }
    return;
  }

  const h = handsOn(sim, d.id);
  if (h) {
    flyDrone(sim, d, h, dt);
    return;
  }

  if (d.kind === 'fpv' || d.kind === 'lancet') {
    updateFpv(sim, d, dt);
    return;
  }

  const orbitR = d.kind === 'mission' ? DRONE.missionOrbitR : DRONE.reconOrbitR;
  const climbRate = d.kind === 'mission' ? 35 : 18;

  if (d.phase === 'fly') {
    const dx = d.tx - d.x;
    const dz = d.tz - d.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= orbitR + 8) {
      d.phase = 'loiter';
      d.orbitAngle = dist > 1 ? Math.atan2(d.x - d.tx, d.z - d.tz) : 0;
    } else {
      const step = Math.min(dist, d.speed * dt);
      d.vx = (dx / dist) * d.speed;
      d.vz = (dz / dist) * d.speed;
      d.x += (dx / dist) * step;
      d.z += (dz / dist) * step;
      d.heading = Math.atan2(dx, dz);
    }
    const wantY = Math.max(sim.map.heightAt(d.x, d.z), WATER_LEVEL_M) + d.alt;
    d.vy = Math.max(-climbRate, Math.min(climbRate, (wantY - d.y) / Math.max(dt, 1e-3)));
    d.y += d.vy * dt;
    return;
  }

  if (d.phase === 'loiter') {
    d.loiterLeft -= dt;
    const orbitSpeed = d.kind === 'mission' ? d.speed * 0.72 : d.speed * 0.55;
    d.orbitAngle += (orbitSpeed / orbitR) * dt;
    const ox = d.tx + Math.sin(d.orbitAngle) * orbitR;
    const oz = d.tz + Math.cos(d.orbitAngle) * orbitR;
    const dx = ox - d.x;
    const dz = oz - d.z;
    const dist = Math.hypot(dx, dz);
    const step = Math.min(dist, d.speed * dt);
    if (dist > 0.05) {
      d.vx = (dx / dist) * Math.min(d.speed, dist / Math.max(dt, 1e-3));
      d.vz = (dz / dist) * Math.min(d.speed, dist / Math.max(dt, 1e-3));
      d.x += (dx / dist) * step;
      d.z += (dz / dist) * step;
      d.heading = Math.atan2(dx, dz);
    }
    const wantY = Math.max(sim.map.heightAt(d.x, d.z), WATER_LEVEL_M) + d.alt;
    d.vy = Math.max(-climbRate, Math.min(climbRate, (wantY - d.y) / Math.max(dt, 1e-3)));
    d.y += d.vy * dt;
    if (d.loiterLeft <= 0) d.phase = 'return';
    return;
  }

  // return phase
  let gx = d.homeX;
  let gz = d.homeZ;
  const owner = d.ownerId >= 0 ? sim.units.get(d.ownerId) : undefined;
  if (d.kind === 'recon' && owner && owner.onMap) {
    gx = owner.x;
    gz = owner.z;
  }
  const dx = gx - d.x;
  const dz = gz - d.z;
  const dist = Math.hypot(dx, dz);
  if (dist > 0.1) {
    const step = Math.min(dist, d.speed * dt);
    d.vx = (dx / dist) * d.speed;
    d.vz = (dz / dist) * d.speed;
    d.x += (dx / dist) * step;
    d.z += (dz / dist) * step;
    d.heading = Math.atan2(dx, dz);
  }
  const ground = Math.max(sim.map.heightAt(d.x, d.z), WATER_LEVEL_M);
  const wantAlt = d.kind === 'recon' && dist < 80 ? Math.max(2, d.alt * (dist / 80)) : d.alt;
  const wantY = ground + wantAlt;
  d.vy = Math.max(-climbRate, Math.min(climbRate, (wantY - d.y) / Math.max(dt, 1e-3)));
  d.y += d.vy * dt;

  if (d.kind === 'recon') {
    if (dist <= 18) {
      if (owner && owner.alive) {
        owner.reconDrones = Math.min(owner.spec.reconDrones ?? 1, owner.reconDrones + 1);
        sim.message(d.side, `${d.name}: powrócił do drużyny`);
      }
      d.done = true;
    }
  } else if (dist <= 80 || Math.abs(d.x) > MAP_HALF_M + 200) {
    d.done = true;
  }
}

function updateFpv(sim: Sim, d: Drone, dt: number): void {
  const hasSeeker = d.seekerRange !== undefined;
  if (d.targetId < 0 && d.ownerId < 0 && d.phase === 'fly') {
    const seekR = d.seekerRange ?? 500;
    let bestScore = seekR;
    for (const u of sim.unitList) {
      if (!u.onMap || u.side === d.side || u.isAir || u.isInfantry) continue;
      if (!hasSeeker && !u.visibleTo[d.side]) continue;
      if (!hasSeeker && !isCounterBatteryReady(sim, u, d.side)) continue;
      const dist = Math.hypot(u.x - d.x, u.z - d.z);
      if (dist >= seekR) continue;
      if (sim.smokes.length > 0 && smokeBlocks(sim, d.x, d.y, d.z, u.x, u.y + u.spec.size.hullH, u.z)) continue;
      let score = dist;
      if (d.kind === 'lancet' && u.spec.cls === 'aa') score -= 1200;
      else if (d.preferConvoy && u.spec.cls === 'truck') score -= 900;
      else if (isRevealedArtillery(sim, u, d.side)) score -= 250;
      if (score < bestScore) {
        bestScore = score;
        d.targetId = u.id;
      }
    }
  }
  const locked = d.targetId >= 0 ? sim.units.get(d.targetId) : undefined;
  if (locked && locked.onMap && (locked.visibleTo[d.side] || hasSeeker)) {
    const smoked = sim.smokes.length > 0 && smokeBlocks(sim, d.x, d.y, d.z, locked.x, locked.y + locked.spec.size.hullH, locked.z);
    if (!smoked) {
      d.tx = locked.x;
      d.tz = locked.z;
    }
  }
  const dx = d.tx - d.x;
  const dz = d.tz - d.z;
  const horiz = Math.hypot(dx, dz);
  const diveDist = d.kind === 'lancet' ? DRONE.lancetDiveDist : DRONE.fpvDiveDist;

  if (d.phase === 'fly') {
    if (horiz <= diveDist) {
      d.phase = 'dive';
      if (d.kind === 'fpv') loseSight(sim, d);
    } else {
      const step = Math.min(horiz, d.speed * dt);
      d.vx = (dx / horiz) * d.speed;
      d.vz = (dz / horiz) * d.speed;
      d.x += (dx / horiz) * step;
      d.z += (dz / horiz) * step;
      d.heading = Math.atan2(dx, dz);
      const wantY = Math.max(sim.map.heightAt(d.x, d.z), WATER_LEVEL_M) + d.alt;
      d.vy = Math.max(-18, Math.min(18, (wantY - d.y) / Math.max(dt, 1e-3)));
      d.y += d.vy * dt;
      return;
    }
  }

  // terminal dive
  const onTarget = locked && locked.onMap && Math.hypot(locked.x - d.tx, locked.z - d.tz) < 8;
  const groundAtT = Math.max(sim.map.heightAt(d.tx, d.tz), WATER_LEVEL_M);
  const targetY = onTarget ? locked.y + (locked.isInfantry ? 0.8 : locked.spec.size.hullH * 0.85) : groundAtT;
  const dy = targetY - d.y;
  const dist3 = Math.hypot(dx, dy, dz);
  const diveV = d.kind === 'lancet' ? DRONE.lancetDiveSpeed : DRONE.fpvDiveSpeed;
  if (dist3 <= Math.max(4, diveV * dt * 1.25) || d.y <= Math.max(sim.map.heightAt(d.x, d.z), WATER_LEVEL_M) + 0.5) {
    const vLen = Math.hypot(d.vx, d.vy, d.vz);
    const dirX = vLen > 0.1 ? d.vx / vLen : dist3 > 1e-3 ? dx / dist3 : 0;
    const dirY = vLen > 0.1 ? d.vy / vLen : dist3 > 1e-3 ? dy / dist3 : -1;
    const dirZ = vLen > 0.1 ? d.vz / vLen : dist3 > 1e-3 ? dz / dist3 : 0;
    d.x = d.tx;
    d.y = targetY;
    d.z = d.tz;
    asAttacker(sim, d.ownerId, () => detonateFpv(sim, d, d.tx, targetY, d.tz, dirX, dirY, dirZ));
    d.done = true;
    return;
  }
  d.vx = (dx / dist3) * diveV;
  d.vy = (dy / dist3) * diveV;
  d.vz = (dz / dist3) * diveV;
  d.x += d.vx * dt;
  d.y += d.vy * dt;
  d.z += d.vz * dt;
  if (horiz > 0.2) d.heading = Math.atan2(dx, dz);
}

/** Darkness, rain or fog in the last metres: the pilot may lose the target and hit the ground beside it. */
function loseSight(sim: Sim, d: Drone): void {
  const miss = sim.wx.fpvMiss;
  if (miss <= 0 || (sim.wx.night && isLit(sim, d.tx, d.tz)) || sim.rng.next() >= miss) return;
  const a = sim.rng.next() * Math.PI * 2;
  const r = 9 + sim.rng.next() * 12;
  d.targetId = -1;
  d.tx += Math.sin(a) * r;
  d.tz += Math.cos(a) * r;
}

export function detonateFpv(sim: Sim, d: Drone, x: number, y: number, z: number, dirX: number, dirY: number, dirZ: number): void {
  // find struck vehicle directly under the dive
  let victim: Unit | null = null;
  let bestD = 6;
  sim.hash.query(x, z, 12, (u) => {
    if (!u.alive || !u.onMap || u.isInfantry || u.isAir) return;
    const dist = Math.max(0, Math.hypot(u.x - x, u.z - z) - Math.max(u.spec.size.w, u.spec.size.l) * 0.45);
    const score = u.id === d.targetId ? dist - 1.5 : dist;
    if (dist < 5.5 && score < bestD) {
      bestD = score;
      victim = u;
    }
  });
  const hitUnit = victim as Unit | null;
  if (hitUnit && tryApsInterceptDrone(sim, hitUnit, d.side, x, y, z, dirX, dirY, dirZ)) {
    d.hp = 0;
    d.shotDown = true;
    return;
  }
  const basePen = d.kind === 'lancet' ? DRONE.lancetPen : DRONE.fpvPen;
  const round = d.kind === 'lancet' ? LANCET_ROUND : FPV_ROUND;
  const lethalRound = d.kind === 'lancet' ? LANCET_LETHAL_ROUND : FPV_LETHAL_ROUND;
  const ground = sim.map.heightAt(x, z);
  sim.emit({ t: 'impact', x, y: Math.max(y, ground), z, size: d.kind === 'lancet' ? 1.35 : 1.15, water: ground < WATER_LEVEL_M });
  if (hitUnit) {
    const u = hitUnit;
    const pen = basePen * (0.9 + sim.rng.next() * 0.2);
    if (pen >= u.spec.armour.top) {
      sim.emit({ t: 'hit', x: u.x, y: u.y + u.spec.size.hullH, z: u.z, pen: true });
      if (u.spec.cls === 'tank') {
        applyPenetration(sim, u, round, d.side);
        if (u.alive) {
          const r = sim.rng.next();
          if (r < 0.35) u.immobilized = true;
          else if (r < 0.65) u.gunDamaged = true;
          else if (r < 0.8) {
            u.burning = Math.max(u.burning, 25);
            u.burnedBy = d.ownerId;
          }
        }
      } else {
        // top-attack HEAT into thin vehicle roof kills IFVs, trucks, artillery, AA and supply
        applyPenetration(sim, u, lethalRound, d.side);
      }
    } else {
      sim.emit({ t: 'hit', x: u.x, y: u.y + u.spec.size.hullH, z: u.z, pen: false });
      u.hitAt = sim.time;
    }
  }
  // small blast against infantry and nearby soft skins (topPen = 0 so the direct victim is not double-penned)
  applyBlast(sim, x, y, z, round, d.side, 0);
}

function droneDetectRange(u: Unit, d: Drone): number {
  if (u.spec.cls === 'aa') {
    return d.kind === 'mission'
      ? Math.min(u.spec.optics, 6000)
      : d.kind === 'lancet'
        ? Math.min(u.spec.optics, 4000)
        : Math.min(u.spec.optics * 0.7, 3200);
  }
  return d.kind === 'mission' ? 1800 : d.kind === 'lancet' ? 900 : d.kind === 'recon' ? 750 : 500;
}

function updateDroneVisibility(sim: Sim, d: Drone): void {
  const enemy = (1 - d.side) as Side;
  d.visibleTo[d.side] = true;
  let seen = false;
  for (const u of sim.unitList) {
    if (!u.onMap || u.side !== enemy) continue;
    const maxD = droneDetectRange(u, d) * (u.spec.cls === 'aa' || !sim.wx.on ? 1 : u.spec.thermal ? sim.wx.thermal : sim.wx.optic);
    const dist = Math.hypot(d.x - u.x, d.z - u.z);
    if (dist > maxD) continue;
    const origin = u.garrison >= 0 ? garrisonWindow(sim, u.garrison, d.x, d.z, 0.3) : { x: u.x, y: u.y + u.eyeHeight, z: u.z };
    if (sim.clearLine(origin.x, origin.y, origin.z, d.x, d.y, d.z, u.garrison)) {
      seen = true;
      break;
    }
  }
  d.visibleTo[enemy] = seen;
}

/**
 * Counter-drone fire:
 * - AA (cls 'aa', plus any 'sam' or 'aagun' weapon including infantry MANPADS): low and high bands
 * - IFVs (cls 'ifv'): low band (autocannon, coax, HMG); high band only with autocannon at ~1/3 hitP (not vs 'mission')
 * - Infantry (small arms, HMG): low band only, low effectiveness
 * - All other units (tanks, trucks, supply, artillery, mortars, helis): do not fire at drones
 */
function droneGroundFire(sim: Sim, d: Drone): void {
  const ground = Math.max(sim.map.heightAt(d.x, d.z), WATER_LEVEL_M);
  const isLow = d.y - ground < DRONE.lowBandAlt;
  const highBandOnly = d.kind === 'mission' || d.kind === 'lancet';

  for (const u of sim.unitList) {
    if (!u.onMap || u.side === d.side || u.holdFire || u.rearmLeft > 0) continue;
    if (u.garrison >= 0 && u.suppression >= PINNED) continue;
    const isAa = u.spec.cls === 'aa';
    const isIfv = u.spec.cls === 'ifv';
    if (!isAa && !isIfv && !u.isInfantry) continue;
    const horiz = Math.hypot(d.x - u.x, d.z - u.z);
    const dist3 = Math.hypot(d.x - u.x, d.y - u.y, d.z - u.z);

    for (const w of u.weapons) {
      if (w.cooldown > 0 || w.ammo <= 0 || w.burstLeft > 0 || w.guiding >= 0) continue;
      const k = w.spec.kind;
      const isAaWeapon = isAa || k === 'sam' || k === 'aagun';
      // do not pull a weapon away from an active higher-priority target (AA still shoots drones if not busy with a heli)
      if (w.targetId >= 0) {
        if (!isAaWeapon) continue;
        const cur = sim.units.get(w.targetId);
        if (cur && cur.onMap && cur.isAir) continue;
      }

      let effRange = 0;
      let hitP = 0;
      let tracerCount = 2;
      let ammoUse = 1;

      if (k === 'sam') {
        // a small drone is hard to find from afar: radar systems pick up high ones at 5 km, MANPADS-class at 3 km
        effRange = Math.min(w.spec.airRange, highBandOnly ? (w.spec.airRange > 8000 ? DRONE.radarSamRange : DRONE.manpadsSamRange) : 2800);
        if (dist3 > effRange) continue;
        if (w.spec.movingFactor === 0 && u.moving) continue;
        hitP = 0.78 * (1 - 0.35 * (dist3 / effRange));
        tracerCount = 1;
        ammoUse = 1;
      } else if (k === 'aagun' || (isAa && w.spec.airRange > 0)) {
        effRange = Math.min(w.spec.airRange, highBandOnly ? w.spec.airRange : 2200);
        if (dist3 > effRange) continue;
        hitP = (k === 'aagun' ? 0.48 : 0.38) * (1 - 0.45 * (dist3 / effRange));
        tracerCount = 3;
        ammoUse = Math.min(w.ammo, w.spec.burst);
      } else if (isIfv && k === 'autocannon' && w.spec.airRange > 0 && !highBandOnly) {
        effRange = Math.min(w.spec.airRange, 1000);
        if (dist3 > effRange) continue;
        const baseHit = isLow ? 0.22 : 0.09;
        hitP = baseHit * (w.spec.droneFcs ?? 1) * (1 - 0.55 * (dist3 / effRange));
        tracerCount = 2;
        ammoUse = Math.min(w.ammo, w.spec.burst);
      } else if (isLow && k === 'smallarms' && w.spec.hmg && !highBandOnly) {
        effRange = DRONE.hmgRange;
        if (horiz > effRange) continue;
        const scale = u.isInfantry ? u.men / u.spec.hp : 1;
        hitP = 0.12 * scale * (1 - 0.5 * (horiz / effRange)) * (u.moving ? 0.4 : 1) * (1 - u.suppression * 0.6);
        tracerCount = 3;
        ammoUse = 0;
      } else if (isLow && k === 'smallarms' && !highBandOnly) {
        if (horiz > DRONE.smallArmsRange) continue;
        const scale = u.isInfantry ? u.men / u.spec.hp : 1;
        hitP = (u.isInfantry ? 0.055 * scale : 0.06) * (1 - 0.6 * (horiz / DRONE.smallArmsRange)) * (u.moving ? 0.4 : 1) * (1 - u.suppression * 0.6);
        tracerCount = 2;
        ammoUse = 0;
      } else {
        continue;
      }

      const origin = u.garrison >= 0 ? garrisonWindow(sim, u.garrison, d.x, d.z, 0.3) : { x: u.x, y: u.y + u.eyeHeight, z: u.z };
      if (!sim.clearLine(origin.x, origin.y, origin.z, d.x, d.y, d.z, u.garrison)) continue;

      u.firedAt = sim.time;
      if (!u.isInfantry) u.turretYaw = wrapPi(Math.atan2(d.x - u.x, d.z - u.z) - u.heading);
      if (sim.wx.on && !isAa) hitP *= 0.5 + 0.5 * (u.spec.thermal ? sim.wx.thermal : sim.wx.optic);
      if (ammoUse > 0) w.ammo = Math.max(0, w.ammo - ammoUse);
      w.cooldown = w.spec.reload * (1 + u.suppression);
      sim.emit({ t: 'shot', x: origin.x, y: origin.y, z: origin.z, kind: k, side: u.side, unitId: u.id });
      const spread = k === 'sam' ? 0 : 12;
      for (let i = 0; i < tracerCount; i++) {
        sim.emit({
          t: 'tracer',
          x: origin.x,
          y: origin.y,
          z: origin.z,
          tx: d.x + (sim.rng.next() - 0.5) * spread,
          ty: d.y + (sim.rng.next() - 0.5) * spread * 0.5,
          tz: d.z + (sim.rng.next() - 0.5) * spread,
          delay: i * 0.06,
          side: u.side,
        });
      }

      const fireKey = w.spec.hmg ? 'hmg' : k;
      const fs = (sim.droneFire[fireKey] ??= { shots: 0, hits: 0 });
      fs.shots++;
      if (sim.rng.next() < hitP) {
        fs.hits++;
        d.hp = 0;
        d.shotDown = true;
        d.vx *= 0.45;
        d.vz *= 0.45;
        d.vy = -4;
        sim.emit({ t: 'hit', x: d.x, y: d.y, z: d.z, pen: true });
        sim.emit({ t: 'impact', x: d.x, y: d.y, z: d.z, size: 0.7, water: false });
        sim.mission?.creditAirKill(u);
        u.xp += DRONE_XP;
        sim.message(u.side, 'Zestrzelono dron nieprzyjaciela');
        sim.message(d.side, `${d.name} zestrzelony`);
        return;
      }
    }
  }
}
