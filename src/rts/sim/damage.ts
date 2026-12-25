// Terminal effects: armour check at the plate (same t / cos θ rule and ricochet cut-off as Tanks),
// damage and critical hits after a penetration, and blast/fragments against men and soft skins.

import * as THREE from 'three';
import { penetrationAt } from '../../game/ballistics';
import { type Face, faceFromNormal } from '../../game/damage';
import type { Armour, Round } from '../config';
import { COVER } from '../map/gameMap';
import {
  damageBuilding, distToBuildingFootprint, GARRISON_ATGM_PROT, GARRISON_BLAST_PROT, GARRISON_SMALLARMS_PROT,
} from './garrison';
import { applyBlastToBridges } from './bridges';
import { applyBlastToDepots } from './depots';
import type { Sim } from './sim';
import type { Unit } from './unit';

export type HitOutcome = 'ricochet' | 'nopen' | 'pen';

export interface HitResult {
  outcome: HitOutcome;
  angleDeg: number;
  effective: number;
  penetration: number;
  face: Face;
}

export function plateArmour(a: Armour, part: 'hull' | 'turret', face: Face): number {
  if (face === 'top') return a.top;
  if (part === 'hull') return face === 'front' ? a.hullFront : face === 'side' ? a.hullSide : a.hullRear;
  return face === 'front' ? a.turretFront : face === 'side' ? a.turretSide : a.turretRear;
}

/**
 * Armour check in the target's frame: `normal` is the struck face's outward normal, `dir` the
 * round's unit direction, `flown` metres travelled, `roll` in [0,1) gives ±8 % penetration scatter.
 */
export function resolveHit(round: Round, armour: Armour, part: 'hull' | 'turret', normal: THREE.Vector3, dir: THREE.Vector3, flown: number, roll: number): HitResult {
  const penetration = penetrationAt(round, flown) * (0.92 + roll * 0.16);
  if (round.topAttack) {
    const effective = armour.top;
    return { outcome: penetration >= effective ? 'pen' : 'nopen', angleDeg: 0, effective, penetration, face: 'top' };
  }
  const cos = Math.min(1, Math.max(0, -normal.dot(dir)));
  const angleDeg = (Math.acos(cos) * 180) / Math.PI;
  const face = faceFromNormal(normal);
  const effective = plateArmour(armour, part, face) / Math.max(cos, 0.17);
  if (angleDeg > round.ricochetDeg) return { outcome: 'ricochet', angleDeg, effective, penetration, face };
  return { outcome: penetration >= effective ? 'pen' : 'nopen', angleDeg, effective, penetration, face };
}

/** Damage and critical effects of a penetration. Returns true when the vehicle was destroyed. */
export function applyPenetration(sim: Sim, target: Unit, round: Round, shooterSide: number): boolean {
  const rng = sim.rng;
  target.hitAt = sim.time;
  target.hp -= round.damage * (0.75 + rng.next() * 0.5) * (target.dugIn ? 0.8 : 1);
  for (const pid of target.passengers) {
    const sq = sim.units.get(pid);
    if (sq) for (const s of sq.soldiers) if (s.alive && rng.next() < 0.25) s.alive = false;
  }
  if (target.hp <= 0) {
    // shaped charges and long rods into the ammunition: a fraction cook off at once
    const catastrophic = rng.next() < (target.spec.cls === 'tank' ? 0.45 : 0.6);
    sim.destroy(target, catastrophic, shooterSide);
    return true;
  }
  const r = rng.next();
  if (!target.isAir && r < 0.16) target.immobilized = true;
  else if (r < 0.32) target.gunDamaged = true;
  else if (r < 0.42) {
    target.burning = Math.max(target.burning, 25);
    target.burnedBy = sim.attackerId;
  }
  if (target.isAir && target.hp < 0.35) {
    // a badly hit helicopter goes down
    sim.destroy(target, true, shooterSide);
    return true;
  }
  return false;
}

/** Cover factor for a man at a point: woods and houses stop most fragments. */
export function coverProtection(cover: number): number {
  return cover === COVER.TOWN ? 0.35 : cover === COVER.FOREST ? 0.55 : 1;
}

/**
 * HE / HEAT blast at a point: fragments against every soldier within the lethal radius,
 * suppression on squads nearby, and blast damage to unarmoured or lightly armoured vehicles.
 * `topPen` > 0 adds a top-attack penetration for vehicles within 5 m (bombs).
 */
export function applyBlast(
  sim: Sim,
  x: number,
  y: number,
  z: number,
  round: Round,
  shooterSide: number,
  topPen = 0,
  directBuilding = -1,
): void {
  const L = round.lethalRadius;
  const R = round.blastRadius;
  const rng = sim.rng;
  const isHeatRocket = round.guided || /PG|Carl-Gustaf|RPG/i.test(round.label);
  const isAutocannon = !isHeatRocket && L > 0 && L <= 5;
  const bReach = Math.max(L, R, 2) + 45;
  for (const bi of sim.map.buildingsNear(x, z, bReach)) {
    const b = sim.map.buildings[bi]!;
    const df = distToBuildingFootprint(b, x, z);
    if (bi !== directBuilding && df > Math.max(1.5, R, L)) continue;
    if (!sim.isBuildingWrecked(bi) && (bi === directBuilding || df <= Math.max(1.5, R))) {
      const baseDmg = round.damage * Math.max(0.25, R / 5) * (isAutocannon ? 0.15 : 1);
      const prox = bi === directBuilding || df <= 1.5 ? 1 : Math.max(0, 1 - df / Math.max(1, R));
      damageBuilding(sim, bi, baseDmg * prox, shooterSide);
    }
    if (sim.isBuildingWrecked(bi) || L <= 0 || df >= L) continue;
    const prot = isHeatRocket ? GARRISON_ATGM_PROT : isAutocannon ? GARRISON_SMALLARMS_PROT : GARRISON_BLAST_PROT;
    const directScale = bi === directBuilding && isAutocannon ? 0.15 : L < 8 ? Math.min(1, L / 7) : 1;
    const dEff = Math.max(df + Math.min(b.w, b.d) * 0.25, L * 0.45);
    if (dEff >= L) continue;
    for (const u of sim.buildingOccupants(bi)) {
      if (df < L * 2 + 15) {
        u.suppression = Math.min(1, u.suppression + 0.5 * (1 - df / (L * 2 + 15)) * prot * directScale * 0.4);
      }
      const exposure = prot * 0.16 * directScale;
      for (const man of u.soldiers) {
        if (!man.alive) continue;
        if (rng.next() < 0.45 * (1 - dEff / L) ** 1.3 * exposure) man.alive = false;
      }
      if (u.men === 0) sim.destroy(u, false, shooterSide);
    }
  }
  const reach = Math.max(L * 2, R) + 12;
  const hit: Unit[] = [];
  sim.hash.query(x, z, reach, (u) => hit.push(u));
  for (const u of hit) {
    if (!u.alive) continue;
    if (u.isInfantry) {
      if (u.garrison >= 0) continue;
      const dugF = u.dugIn ? 0.6 : 1;
      const dSquad = Math.hypot(u.x - x, u.z - z);
      if (dSquad < L * 2 + 15) u.suppression = Math.min(1, u.suppression + 0.5 * (1 - dSquad / (L * 2 + 15)) * dugF);
      if (L <= 0) continue;
      const c = Math.cos(u.heading);
      const s = Math.sin(u.heading);
      for (const man of u.soldiers) {
        if (!man.alive) continue;
        const mx = u.x + man.ox * c + man.oz * s;
        const mz = u.z - man.ox * s + man.oz * c;
        const d = Math.hypot(mx - x, mz - z, (u.y - y) * 0.5);
        if (d >= L) continue;
        const exposure = sim.coverProtectionAt(mx, mz) * (u.moving ? 1 : 0.6) * dugF;
        if (rng.next() < 0.45 * (1 - d / L) ** 1.3 * exposure) man.alive = false;
      }
      if (u.men === 0) sim.destroy(u, false, shooterSide);
      continue;
    }
    if (u.isAir && u.altitude > 6) continue;
    const d = Math.max(0, Math.hypot(u.x - x, u.z - z, u.y + u.spec.size.hullH * 0.5 - y) - u.spec.size.w * 0.5);
    if (topPen > 0 && d < 5 && topPen * (0.9 + rng.next() * 0.2) > u.spec.armour.top) {
      applyPenetration(sim, u, round, shooterSide);
      continue;
    }
    if (R <= 0 || d >= R) continue;
    // fragments only matter to thin skins: trucks, AA radars, helicopters on the pad
    const soft = u.spec.armour.hullSide < 20;
    if (!soft) continue;
    u.hitAt = sim.time;
    u.hp -= round.damage * 1.6 * (1 - d / R) * (u.spec.armour.hullSide < 8 ? 1 : 0.4) * (u.dugIn ? 0.5 : 1);
    if (u.hp <= 0) sim.destroy(u, rng.next() < 0.4, shooterSide);
  }
  applyBlastToDepots(sim, x, z, round, shooterSide);
  applyBlastToBridges(sim, x, z, round, shooterSide);
}
