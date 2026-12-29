// Target selection and firing for every weapon of every unit: the gun lays with the Tanks
// fire-control solver (superelevation + lead), errors come from dispersion and from misjudging
// the target's speed; small arms are resolved statistically and drawn as tracers.

import { aimDirection, timeOfFlight } from '../../game/ballistics';
import { isIndirectWeapon, type Round } from '../config';
import { fireIndirect, noteThreat, popSmoke } from './support';
import { PINNED } from './cover';
import { isBaseKind } from './base';
import type { DepotState } from './depots';
import { asAttacker, SKILL } from './experience';
import { GARRISON_SMALLARMS_PROT, garrisonWindow } from './garrison';
import { handsCombat, handsOn, velocityOf } from './hands';
import { wrapPi } from './movement';
import { Projectile } from './projectiles';
import type { Sim } from './sim';
import { isCounterBatteryReady, isRevealedArtillery } from './spotting';
import { canAimInWeather } from './weatherRules';
import { type Unit, weaponCanEngage, weaponCanEngageDepot, type WeaponState } from './unit';

export const TURRET_RATE = 0.75;

/** Seconds between shots: a trained crew is faster, a damaged gun and enemy fire slow it down. */
export function reloadTime(u: Unit, w: WeaponState): number {
  return w.spec.reload * SKILL[u.rank].reload * (u.gunDamaged && w.spec.kind === 'gun' ? 2.5 : 1) * (1 + u.suppression);
}

function findDepot(sim: Sim, id: string): DepotState | undefined {
  return id ? sim.depots.find((d) => d.id === id) : undefined;
}

export function updateCombat(sim: Sim, u: Unit, dt: number): void {
  const skill = SKILL[u.rank];
  u.suppression = Math.max(0, u.suppression - dt * 0.12 * skill.calm);
  if (u.burning > 0) {
    u.burning -= dt;
    u.hp -= dt * 0.012;
    if (u.hp <= 0) asAttacker(sim, u.burnedBy, () => sim.destroy(u, true, 1 - u.side));
  }
  if (!u.onMap || u.rearmLeft > 0) return;
  const pinnedGarrison = u.garrison >= 0 && u.suppression >= PINNED;
  const forced = u.currentOrder?.kind === 'attack' ? u.currentOrder.targetId ?? -1 : -1;
  const forcedDepot = u.currentOrder?.kind === 'attack' ? u.currentOrder.targetDepotId ?? '' : '';
  const hands = handsOn(sim, u.id);
  let aimTarget: Unit | null = null;
  let aimDepot: DepotState | null = null;
  for (const w of u.weapons) {
    w.cooldown -= dt;
    if (hands && w.spec.kind !== 'smallarms') continue;
    if (pinnedGarrison) {
      w.burstLeft = 0;
      continue;
    }
    if (isIndirectWeapon(w.spec.kind)) {
      updateMortar(sim, u, w, dt, forced);
      continue;
    }
    if (w.burstLeft > 0) {
      w.burstTimer -= dt;
      if (w.targetDepotId !== '') {
        const d = findDepot(sim, w.targetDepotId);
        if (w.burstTimer <= 0) {
          w.burstLeft--;
          w.burstTimer = w.spec.burstGap;
          if (d && !d.destroyed && w.ammo > 0) fireAtDepot(sim, u, w, d);
        }
        continue;
      }
      const t = sim.units.get(w.targetId);
      if (w.burstTimer <= 0) {
        w.burstLeft--;
        w.burstTimer = w.spec.burstGap;
        if (t && t.onMap && w.ammo > 0) fire(sim, u, w, t);
      }
      continue;
    }
    if (w.guiding >= 0) {
      aimTarget ??= sim.units.get(w.targetId) ?? null;
      if (!aimTarget && w.targetDepotId) aimDepot ??= findDepot(sim, w.targetDepotId) ?? null;
      continue;
    }
    w.retargetIn -= dt;
    const curUnit = sim.units.get(w.targetId);
    const curDepot = findDepot(sim, w.targetDepotId);
    const unitOk = validTarget(sim, u, w, curUnit);
    const depotOk = !unitOk && validDepotTarget(sim, u, w, curDepot);
    if (w.retargetIn <= 0 || (!unitOk && !depotOk) || (forcedDepot !== '' && w.targetDepotId !== forcedDepot)) {
      w.retargetIn = 0.5 + sim.rng.next() * 0.4;
      if (forcedDepot !== '') {
        w.targetId = -1;
        w.targetDepotId = pickDepotTarget(sim, u, w, forcedDepot);
      } else {
        w.targetId = u.holdFire && forced < 0 ? -1 : pickTarget(sim, u, w, forced);
        w.targetDepotId = w.targetId < 0 && !u.holdFire ? pickDepotTarget(sim, u, w, '') : '';
      }
    }
    const target = sim.units.get(w.targetId);
    if (target && validTarget(sim, u, w, target)) {
      if (w.spec.kind !== 'smallarms') aimTarget ??= target;
      if (w.cooldown > 0 || w.ammo <= 0) continue;
      if (w.spec.movingFactor === 0 && (u.isAir ? u.speed > 4 : u.moving)) continue;
      if (!aligned(u, w, target)) continue;
      w.cooldown = reloadTime(u, w);
      w.burstLeft = w.spec.burst - 1;
      w.burstTimer = w.spec.burstGap;
      fire(sim, u, w, target);
      continue;
    }
    const depot = findDepot(sim, w.targetDepotId);
    if (!depot || !validDepotTarget(sim, u, w, depot)) continue;
    aimDepot ??= depot;
    if (w.cooldown > 0 || w.ammo <= 0) continue;
    if (w.spec.movingFactor === 0 && (u.isAir ? u.speed > 4 : u.moving)) continue;
    if (!alignedPoint(u, w, depot.x, depot.z)) continue;
    w.cooldown = reloadTime(u, w);
    w.burstLeft = w.spec.burst - 1;
    w.burstTimer = w.spec.burstGap;
    fireAtDepot(sim, u, w, depot);
  }
  if (hands) handsCombat(sim, u, hands, dt);
  else turnTurret(u, aimTarget, dt, aimDepot);
}

/** True while a heavy weapon (not small arms) has a live target: attack-moves halt for this. */
export function isEngaging(sim: Sim, u: Unit): boolean {
  for (const w of u.weapons) {
    if (w.spec.kind === 'smallarms' || isIndirectWeapon(w.spec.kind) || w.ammo <= 0) continue;
    if (w.guiding >= 0) return true;
    if (w.targetId >= 0) {
      const t = sim.units.get(w.targetId);
      if (t && t.onMap && validTarget(sim, u, w, t)) return true;
    }
    if (w.targetDepotId !== '') {
      const d = findDepot(sim, w.targetDepotId);
      if (d && validDepotTarget(sim, u, w, d)) return true;
    }
  }
  return false;
}

// --- indirect fire ------------------------------------------------------------------------------

/** Indirect fire (mortars, howitzers, MLRS): a fire mission on a point, or salvos on what the side can see, from a halt. */
function updateMortar(sim: Sim, u: Unit, w: WeaponState, dt: number, forced: number): void {
  const spec = w.spec;
  if (w.burstLeft > 0) {
    w.burstTimer -= dt;
    if (w.burstTimer <= 0 && w.ammo > 0) {
      w.burstLeft--;
      w.burstTimer = spec.burstGap;
      w.ammo--;
      fireIndirect(sim, u, spec, w.aimX, w.aimZ, w.aimSmoke);
    }
    return;
  }
  const minAmmo = spec.kind === 'mlrs' ? spec.burst : 1;
  if (u.moving || w.ammo < minAmmo || w.cooldown > 0) return;
  const o = u.orders[0];
  let x: number;
  let z: number;
  let smoke = false;
  let light = false;
  if (o?.kind === 'fire') {
    // a `scoot` mission with every round away is only waiting to drive off
    if (o.rounds !== undefined && o.rounds <= 0) return;
    if ((o.smoke || o.light) && spec.kind === 'mlrs') {
      u.orders.shift();
      return;
    }
    const d = Math.hypot(o.x - u.x, o.z - u.z);
    if (d > spec.range || d < (spec.minRange ?? 0)) return;
    x = o.x;
    z = o.z;
    smoke = o.smoke === true;
    light = o.light === true;
    o.rounds = light ? 0 : (o.rounds ?? spec.burst) - spec.burst;
    if (o.rounds <= 0 && !o.scoot) u.orders.shift();
  } else {
    if (u.holdFire && forced < 0) return;
    w.retargetIn -= dt;
    if (w.retargetIn > 0) return;
    w.retargetIn = 1;
    const t = pickIndirect(sim, u, w, forced);
    if (t) {
      // lead a moving target by part of the flight time
      const d = Math.hypot(t.x - u.x, t.z - u.z);
      const tof = 6 + d / (spec.shellSpeed ?? 250);
      x = t.x + Math.sin(t.heading) * t.speed * tof * 0.6;
      z = t.z + Math.cos(t.heading) * t.speed * tof * 0.6;
      w.targetId = t.id;
    } else {
      const depot = pickIndirectDepot(sim, u, w);
      if (!depot) return;
      x = depot.x;
      z = depot.z;
      w.targetId = -1;
      w.targetDepotId = depot.id;
    }
  }
  w.cooldown = spec.reload * SKILL[u.rank].reload * (1 + u.suppression);
  w.burstLeft = light ? 0 : spec.burst - 1;
  w.burstTimer = spec.burstGap;
  w.aimX = x;
  w.aimZ = z;
  w.aimSmoke = smoke;
  w.ammo--;
  fireIndirect(sim, u, spec, x, z, smoke, light);
}

function indirectValue(t: Unit): number {
  const c = t.spec.cls;
  return c === 'infantry' ? 10 : c === 'mortar' || c === 'artillery' ? 9 : c === 'supply' || c === 'truck' ? 7 : c === 'aa' ? 6 : c === 'ifv' ? 5 : c === 'tank' ? 1.5 : 0;
}

/** The best target the side can see in the indirect weapon's range, with no friends near it. */
function pickIndirect(sim: Sim, u: Unit, w: WeaponState, forced: number): Unit | null {
  const minR = w.spec.minRange ?? 0;
  const dangerClose = w.spec.kind === 'mortar' ? 70 : 130;
  let best: Unit | null = null;
  let bestScore = 0;
  for (const t of sim.unitList) {
    if (!t.onMap || t.side === u.side || t.isAir || !t.visibleTo[u.side]) continue;
    if (t.id !== forced && !isCounterBatteryReady(sim, t, u.side)) continue;
    const d = Math.hypot(t.x - u.x, t.z - u.z);
    if (d > w.spec.range || d < minR) continue;
    let nearby = 0;
    if (w.spec.kind !== 'mortar') {
      sim.hash.query(t.x, t.z, 110, (e) => {
        if (e !== t && e.onMap && e.side !== u.side && !e.isAir && e.visibleTo[u.side] && isCounterBatteryReady(sim, e, u.side) && Math.hypot(e.x - t.x, e.z - t.z) < 110) {
          nearby += indirectValue(e) * 0.5;
        }
      });
    }
    let score = (indirectValue(t) + nearby) / (1 + d / 3000);
    if (isRevealedArtillery(sim, t, u.side)) score *= 4;
    if (t.id === forced) score *= 100;
    if (score <= bestScore) continue;
    // danger close: no rounds where our own troops are
    let friends = false;
    sim.hash.query(t.x, t.z, dangerClose, (f) => {
      if (f.side === u.side && f.onMap && Math.hypot(f.x - t.x, f.z - t.z) < dangerClose) friends = true;
    });
    if (friends && t.id !== forced) continue;
    bestScore = score;
    best = t;
  }
  return best;
}

function pickIndirectDepot(sim: Sim, u: Unit, w: WeaponState): DepotState | null {
  const minR = w.spec.minRange ?? 0;
  const dangerClose = w.spec.kind === 'mortar' ? 70 : 130;
  let best: DepotState | null = null;
  let bestDist = Infinity;
  for (const d of sim.depots) {
    if (d.destroyed || d.side === u.side || !d.knownTo[u.side]) continue;
    const dist = Math.hypot(d.x - u.x, d.z - u.z);
    if (dist > w.spec.range || dist < minR || dist >= bestDist) continue;
    let friends = false;
    sim.hash.query(d.x, d.z, dangerClose, (f) => {
      if (f.side === u.side && f.onMap && Math.hypot(f.x - d.x, f.z - d.z) < dangerClose) friends = true;
    });
    if (friends) continue;
    bestDist = dist;
    best = d;
  }
  return best;
}

function depotEyeOrigin(sim: Sim, u: Unit, tx: number, tz: number): { x: number; y: number; z: number } {
  return u.garrison >= 0 ? garrisonWindow(sim, u.garrison, tx, tz, 0.4) : { x: u.x, y: u.y + u.eyeHeight, z: u.z };
}

function validDepotTarget(sim: Sim, u: Unit, w: WeaponState, d: DepotState | undefined): d is DepotState {
  if (!d || d.destroyed || d.side === u.side || !d.knownTo[u.side]) return false;
  if (!weaponCanEngageDepot(w.spec)) return false;
  if (u.engageZone && Math.hypot(d.x - u.engageZone.x, d.z - u.engageZone.z) > u.engageZone.radius) return false;
  const dist = Math.hypot(d.x - u.x, d.z - u.z, d.y - u.y);
  if (dist > w.spec.range) return false;
  return hasLineToDepot(sim, u, d);
}

/** Height aimed at on a base building and on a depot of a mission, and that of the gun over the ground. */
const BASE_AIM_M = 1.5;
const DEPOT_AIM_M = 1.1;
/** For Sim.clearLine: standing in no house, yet one right in front counts (as a rule those within 30 m do not). */
const NO_HOUSE = 1e9;
export function muzzleHeight(u: Unit): number {
  return u.isInfantry ? 1.4 : u.isAir ? -0.5 : u.spec.size.h * 0.8;
}

/**
 * A building is seen and, if it belongs to a base, a shell can get there: the gun lies lower than the
 * eyes, a rise in the ground may stop it. (The missions are balanced with sight alone for their depots.)
 */
export function hasLineToDepot(sim: Sim, u: Unit, d: DepotState): boolean {
  const o = depotEyeOrigin(sim, u, d.x, d.z);
  if (!sim.clearLine(o.x, o.y, o.z, d.x, d.y + 1.8, d.z, u.garrison)) return false;
  if (u.garrison >= 0 || u.isAir || !isBaseKind(d.kind)) return true;
  return sim.clearLine(u.x, u.y + muzzleHeight(u), u.z, d.x, d.y + BASE_AIM_M, d.z, NO_HOUSE);
}

function pickDepotTarget(sim: Sim, u: Unit, w: WeaponState, forcedDepotId: string): string {
  if (!weaponCanEngageDepot(w.spec)) return '';
  let bestId = '';
  let bestDist = Infinity;
  for (const d of sim.depots) {
    if (forcedDepotId !== '' && d.id !== forcedDepotId) continue;
    if (!validDepotTarget(sim, u, w, d)) continue;
    const dist = Math.hypot(d.x - u.x, d.z - u.z);
    if (forcedDepotId === '' && w.spec.kind === 'rocket' && dist > w.spec.range * 0.6) continue;
    if (dist < bestDist) {
      bestDist = dist;
      bestId = d.id;
    }
  }
  return bestId;
}

export function validTarget(sim: Sim, u: Unit, w: WeaponState, t: Unit | undefined): t is Unit {
  if (!t || !t.onMap || t.side === u.side) return false;
  if (!t.visibleTo[u.side] || !u.los.has(t.id)) return false;
  if (!weaponCanEngage(w.spec, t)) return false;
  if (u.engageZone && Math.hypot(t.x - u.engageZone.x, t.z - u.engageZone.z) > u.engageZone.radius) return false;
  const range = t.isAir ? w.spec.airRange : w.spec.range;
  const d = Math.hypot(t.x - u.x, t.z - u.z, t.y - u.y);
  return d <= range && canAimInWeather(sim, u, t, d);
}

/** Value of shooting `t` with weapon `w`, before distance. */
function targetValue(w: WeaponState, t: Unit): number {
  const k = w.spec.kind;
  const cls = t.spec.cls;
  if (k === 'smallarms') return cls === 'infantry' ? 10 : cls === 'truck' || cls === 'supply' || cls === 'mortar' || cls === 'artillery' ? 4 : cls === 'heli' ? 1 : 0;
  if (k === 'sam') return cls === 'heli' ? 14 : 0;
  if (k === 'atgm' || k === 'rocket') return cls === 'tank' ? 10 : cls === 'ifv' ? 6 : cls === 'aa' ? 6 : cls === 'mortar' || cls === 'artillery' ? 4 : cls === 'heli' ? 3 : cls === 'truck' || cls === 'supply' ? 2 : 0;
  if (k === 'gun') return cls === 'tank' ? 10 : cls === 'ifv' ? 8 : cls === 'aa' ? 7 : cls === 'mortar' || cls === 'artillery' ? 6 : cls === 'truck' || cls === 'supply' ? 4 : cls === 'infantry' ? 3 : 0;
  // autocannons and AA guns
  if (cls === 'heli') return 12;
  return cls === 'ifv' ? 8 : cls === 'aa' ? 7 : cls === 'truck' || cls === 'supply' || cls === 'mortar' || cls === 'artillery' ? 6 : cls === 'infantry' ? 5 : 0.5;
}

function pickTarget(sim: Sim, u: Unit, w: WeaponState, forced: number): number {
  let best = -1;
  let bestScore = 0;
  for (const id of u.los) {
    const t = sim.units.get(id);
    if (!validTarget(sim, u, w, t)) continue;
    const d = Math.hypot(t.x - u.x, t.z - u.z);
    // hold unguided AT rockets until effective ambush range unless explicitly ordered
    if (t.id !== forced && w.spec.kind === 'rocket' && d > w.spec.range * 0.6) continue;
    let score = targetValue(w, t) / (1 + d / 800);
    // finish off what is already hurt, and answer whoever is shooting at us
    score *= 1 + (1 - t.strength()) * 0.5;
    // a missile or rocket is likely to be shot down by an active protection system
    if (t.apsLeft > 0 && w.spec.round?.apsKillable) score *= 0.8;
    if (t.id === forced) score *= 100;
    if (score > bestScore) {
      bestScore = score;
      best = t.id;
    }
  }
  return best;
}

/** Turreted weapons wait for the turret; hull weapons (helicopter, infantry) for the body. */
function aligned(u: Unit, w: WeaponState, t: Unit): boolean {
  return alignedPoint(u, w, t.x, t.z);
}

function alignedPoint(u: Unit, w: WeaponState, tx: number, tz: number): boolean {
  if (u.isInfantry || w.spec.kind === 'smallarms') return true;
  const want = Math.atan2(tx - u.x, tz - u.z);
  if (u.isAir) return Math.abs(wrapPi(want - u.heading)) < 0.35;
  return Math.abs(wrapPi(want - u.heading - u.turretYaw)) < 0.05;
}

function turnTurret(u: Unit, t: Unit | null, dt: number, depot: DepotState | null = null): void {
  if (u.isInfantry) return;
  const tx = t ? t.x : depot ? depot.x : null;
  const tz = t ? t.z : depot ? depot.z : null;
  if (u.isAir) {
    // a hovering helicopter yaws to bring its missiles to bear
    if (tx !== null && tz !== null && u.speed < 6) {
      const err = wrapPi(Math.atan2(tx - u.x, tz - u.z) - u.heading);
      u.heading = wrapPi(u.heading + Math.max(-u.spec.turnRate * dt, Math.min(u.spec.turnRate * dt, err)));
    }
    return;
  }
  const want = tx !== null && tz !== null ? wrapPi(Math.atan2(tx - u.x, tz - u.z) - u.heading) : 0;
  const err = wrapPi(want - u.turretYaw);
  const step = TURRET_RATE * dt;
  u.turretYaw = wrapPi(u.turretYaw + Math.max(-step, Math.min(step, err)));
}

function fireAtDepot(sim: Sim, u: Unit, w: WeaponState, d: DepotState): void {
  const round: Round | undefined = w.spec.roundSoft ?? w.spec.round;
  if (!round || round.effect === 'ke') return;
  u.firedAt = sim.time;
  w.ammo--;
  const mh = muzzleHeight(u);
  const from = u.garrison >= 0 ? garrisonWindow(sim, u.garrison, d.x, d.z, 0.6) : { x: u.x, y: u.y + mh, z: u.z };
  const aimY = d.y + (isBaseKind(d.kind) ? BASE_AIM_M : DEPOT_AIM_M);
  if (round.guided) {
    const dist3 = Math.max(1, Math.hypot(d.x - from.x, aimY - from.y, d.z - from.z));
    const v = round.v0;
    const upBoost = round.topAttack ? Math.min(v * 0.4, 36) : 8;
    const p = new Projectile(
      sim.nextId++,
      round,
      u.id,
      u.side,
      from.x,
      from.y,
      from.z,
      ((d.x - from.x) / dist3) * v,
      ((aimY - from.y) / dist3) * v + upBoost,
      ((d.z - from.z) / dist3) * v,
      -1,
      true,
      w.spec.range * 1.05,
    );
    p.targetDepotId = d.id;
    if (!round.fireAndForget) w.guiding = p.id;
    sim.projectiles.push(p);
    sim.emit({ t: 'shot', x: from.x, y: from.y, z: from.z, kind: w.spec.kind, side: u.side, unitId: u.id });
    return;
  }
  const dir = { x: 0, y: 0, z: 1 };
  aimDirection(round, from, { x: d.x, y: aimY, z: d.z }, dir);
  launchRound(sim, u, w, round, from, dir, -1);
}

/** A guided missile sent at a place the shooter's laser lies on. */
export function fireAtSpot(sim: Sim, u: Unit, w: WeaponState, spot: [number, number, number]): void {
  const round = w.spec.round;
  if (!round?.guided) return;
  u.firedAt = sim.time;
  w.ammo--;
  const y = u.y + muzzleHeight(u);
  const d = Math.max(1, Math.hypot(spot[0] - u.x, spot[1] - y, spot[2] - u.z));
  const v = round.v0;
  const p = new Projectile(sim.nextId++, round, u.id, u.side, u.x, y, u.z,
    ((spot[0] - u.x) / d) * v, ((spot[1] - y) / d) * v + 8, ((spot[2] - u.z) / d) * v, -1, true, w.spec.range * 1.05);
  p.spot = [...spot];
  if (!round.fireAndForget) w.guiding = p.id;
  sim.projectiles.push(p);
  sim.emit({ t: 'shot', x: u.x, y, z: u.z, kind: w.spec.kind, side: u.side, unitId: u.id });
}

export function fire(sim: Sim, u: Unit, w: WeaponState, t: Unit): void {
  u.firedAt = sim.time;
  if (w.spec.kind === 'smallarms') {
    fireSmallArms(sim, u, w, t);
    return;
  }
  const round: Round | undefined = t.armoured || t.isAir ? w.spec.round : w.spec.roundSoft ?? w.spec.round;
  if (!round) return;
  w.ammo--;
  const mh = u.isInfantry ? 1.4 : u.isAir ? -0.5 : u.spec.size.h * 0.8;
  const from = u.garrison >= 0 ? garrisonWindow(sim, u.garrison, t.x, t.z, 0.6) : { x: u.x, y: u.y + mh, z: u.z };
  let aimY = t.isInfantry ? t.y + 0.7 : t.y + t.spec.size.hullH * 0.55;
  // a squad is a string of men: the gunner lays on one of the living ones, not on the squad's centre
  // (which is a single man's spot, and empty once he is down)
  let tx = t.x;
  let tz = t.z;
  if (t.garrison >= 0) {
    const twin = garrisonWindow(sim, t.garrison, from.x, from.z, 0);
    tx = twin.x;
    aimY = twin.y;
    tz = twin.z;
  } else if (t.isInfantry) {
    const alive = t.soldiers.filter((m) => m.alive);
    const man = alive[Math.floor(sim.rng.next() * alive.length)];
    if (man) {
      const c = Math.cos(t.heading);
      const sn = Math.sin(t.heading);
      tx = t.x + man.ox * c + man.oz * sn;
      tz = t.z - man.ox * sn + man.oz * c;
    }
  }
  const dist = Math.hypot(tx - from.x, tz - from.z);

  if (round.guided) {
    const d = Math.max(1, Math.hypot(t.x - from.x, aimY - from.y, t.z - from.z));
    // launch slightly up (higher for top-attack ATGMs) so the missile clears the ground
    const v = round.v0;
    const upBoost = round.topAttack ? Math.min(v * 0.4, 36) : 8;
    const maxRange = (t.isAir ? w.spec.airRange : w.spec.range) * 1.05;
    const p = new Projectile(sim.nextId++, round, u.id, u.side, from.x, from.y, from.z,
      ((t.x - from.x) / d) * v, ((aimY - from.y) / d) * v + upBoost, ((t.z - from.z) / d) * v, t.id, true, maxRange);
    if (!round.fireAndForget) w.guiding = p.id;
    sim.projectiles.push(p);
    // a crew that sees the launch pops smoke to break the gunner's sight
    const seesLaunch = t.los.has(u.id) && (u.garrison < 0 || u.visibleTo[t.side]);
    if (seesLaunch) noteThreat(sim, t, u.x, u.z);
    if (t.autoSmoke && t.smokeLeft > 0 && seesLaunch && sim.rng.next() < 0.7) popSmoke(sim, t);
    sim.emit({ t: 'shot', x: from.x, y: from.y, z: from.z, kind: w.spec.kind, side: u.side, unitId: u.id });
    return;
  }

  // Lead: the gunner estimates the target's speed with a ~15 % error, an old hand with less.
  const tof = timeOfFlight(round, dist, aimY - from.y);
  const judged = t.speed * (1 + sim.rng.gauss() * SKILL[u.rank].leadError);
  const to = {
    x: tx + Math.sin(t.heading) * judged * tof,
    y: aimY,
    z: tz + Math.cos(t.heading) * judged * tof,
  };
  const slide = handsOn(sim, t.id)?.kind === 'heli' ? velocityOf(sim, t) : null;
  if (slide && t.speed > 0) {
    // a helicopter flown by hand also goes sideways, which its heading does not tell
    to.x = tx + slide.x * (judged / t.speed) * tof;
    to.z = tz + slide.z * (judged / t.speed) * tof;
  }
  if (t.isAir) to.y = t.y;
  const dir = { x: 0, y: 0, z: 1 };
  aimDirection(round, from, to, dir);
  launchRound(sim, u, w, round, from, dir, t.id);
}

/** A shell leaves the barrel laid along `dir`, with the scatter of the gun, the crew and the drive. */
export function launchRound(
  sim: Sim, u: Unit, w: WeaponState, round: Round,
  from: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, targetId: number,
): void {
  const sdRad = (w.spec.dispersionMil / 1000) * SKILL[u.rank].scatter * (u.moving ? w.spec.movingFactor : 1) * (1 + u.suppression) * (u.gunDamaged ? 2 : 1);
  const yawErr = sim.rng.gauss() * sdRad;
  const pitchErr = sim.rng.gauss() * sdRad;
  const cy = Math.cos(yawErr);
  const sy = Math.sin(yawErr);
  let dx = dir.x * cy - dir.z * sy;
  let dz = dir.x * sy + dir.z * cy;
  let dy = dir.y + pitchErr;
  const n = Math.hypot(dx, dy, dz);
  dx /= n;
  dy /= n;
  dz /= n;
  const muzzle = u.garrison >= 0 ? 0 : u.isAir ? 2 : u.spec.size.l * 0.5;
  const v = round.v0;
  sim.projectiles.push(new Projectile(sim.nextId++, round, u.id, u.side, from.x + dx * muzzle, from.y + dy * muzzle, from.z + dz * muzzle, dx * v, dy * v, dz * v, targetId, false, 1e9));
  sim.emit({ t: 'shot', x: from.x + dx * muzzle, y: from.y + dy * muzzle, z: from.z + dz * muzzle, kind: w.spec.kind, side: u.side, unitId: u.id });
}

/**
 * A burst of rifle / MG fire resolved statistically: each round hits with a probability that
 * falls with range, cover, the firers' movement and suppression.
 */
function fireSmallArms(sim: Sim, u: Unit, w: WeaponState, t: Unit): void {
  const spec = w.spec;
  const men = u.isInfantry ? u.men : 1;
  const isRifles = spec.name.startsWith('karabinki');
  const firers = u.isInfantry ? (isRifles ? Math.max(0, men - 2) : men >= 3 ? 1 : 0) : spec.firers ?? 1;
  if (firers === 0) return;
  const d = Math.max(30, Math.hypot(t.x - u.x, t.z - u.z, t.y - u.y));
  const rounds = Math.round(firers * (spec.roundsPerSec ?? 1) * spec.reload);
  let p = (spec.hitAt100 ?? 0.05) * Math.min(1.5, (100 / d) ** 1.2) * SKILL[u.rank].smallArms;
  p *= u.moving ? 0.35 : 1;
  p *= 1 - u.suppression * 0.6;
  if (t.isInfantry) {
    const prot = t.garrison >= 0 ? GARRISON_SMALLARMS_PROT : sim.coverProtectionAt(t.x, t.z);
    p *= prot * (t.moving ? 1 : 0.6) * (t.dugIn ? 0.6 : 1);
  }
  let hits = 0;
  for (let i = 0; i < rounds; i++) if (sim.rng.next() < p) hits++;
  if (t.isInfantry) {
    const suppScale = (t.garrison >= 0 ? GARRISON_SMALLARMS_PROT : 1) * (t.dugIn ? 0.6 : 1);
    t.suppression = Math.min(1, t.suppression + (0.08 + hits * 0.12) * suppScale);
    for (let i = 0; i < hits; i++) {
      if (sim.rng.next() > 0.6) continue;
      const alive = t.soldiers.filter((s) => s.alive);
      if (alive.length === 0) break;
      alive[Math.floor(sim.rng.next() * alive.length)]!.alive = false;
    }
    if (t.men === 0) asAttacker(sim, u.id, () => sim.destroy(t, false, u.side));
  } else if (!t.armoured || t.isAir) {
    t.hitAt = sim.time;
    noteThreat(sim, t, u.x, u.z);
    t.hp -= hits * (t.isAir ? 0.004 : 0.012) * (t.dugIn ? 0.8 : 1);
    if (t.hp <= 0) {
      asAttacker(sim, u.id, () => sim.destroy(t, sim.rng.next() < 0.3, u.side));
      if (t.isAir) sim.mission?.creditAirKill(u, t.spec.cls === 'heli');
    }
  }
  const tracers = Math.min(6, 1 + Math.floor(rounds / 6));
  const origin = u.garrison >= 0
    ? garrisonWindow(sim, u.garrison, t.x, t.z, 0.2)
    : { x: u.x, y: u.y + (u.isInfantry ? 1.2 : u.spec.size.h * 0.85), z: u.z };
  const targetPt = t.garrison >= 0
    ? garrisonWindow(sim, t.garrison, origin.x, origin.z, 0)
    : { x: t.x, y: t.y + 0.6, z: t.z };
  for (let i = 0; i < tracers; i++) {
    sim.emit({
      t: 'tracer', x: origin.x, y: origin.y, z: origin.z,
      tx: targetPt.x + (sim.rng.next() - 0.5) * 10, ty: targetPt.y + (sim.rng.next() - 0.5) * 2, tz: targetPt.z + (sim.rng.next() - 0.5) * 10,
      delay: sim.rng.next() * spec.reload * 0.8, side: u.side,
    });
  }
  sim.emit({ t: 'shot', x: origin.x, y: origin.y, z: origin.z, kind: 'smallarms', side: u.side, unitId: u.id });
}
