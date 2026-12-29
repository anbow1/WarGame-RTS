// Every shell, cannon round, rocket and wire-guided missile in flight. Ballistic rounds use the
// Tanks integrator (gravity + quadratic drag); guided missiles fly at constant speed towards the
// point the gunner holds the sight on, as long as he can see the target and keeps still.

import * as THREE from 'three';
import { stepShell } from '../../game/ballistics';
import { segmentBox } from '../../game/damage';
import { MAP_HALF_M, type Round, WATER_LEVEL_M } from '../config';
import { tryApsIntercept } from './aps';
import { applyBlast, applyPenetration, resolveHit } from './damage';
import { segmentVsDepot } from './depots';
import { garrisonWindow, segmentVsBuilding } from './garrison';
import { noteThreat, popSmoke } from './support';
import { asAttacker } from './experience';
import type { Sim } from './sim';
import type { Unit } from './unit';

export class Projectile {
  alive = true;
  px: number;
  py: number;
  pz: number;
  flown = 0;
  age = 0;
  targetDepotId = '';
  /** guided missiles sent at a place and not at a target: the spot the laser lies on */
  spot: [number, number, number] | null = null;

  constructor(
    readonly id: number,
    readonly round: Round,
    readonly shooterId: number,
    readonly side: number,
    public x: number,
    public y: number,
    public z: number,
    public vx: number,
    public vy: number,
    public vz: number,
    public targetId: number,
    public guided: boolean,
    /** guided missiles: maximum wire length (m) */
    readonly maxRange: number,
  ) {
    this.px = x;
    this.py = y;
    this.pz = z;
  }
}

/** a round passing this close to a man (m) hits him */
const MAN_HIT_M = 1.0;
/** chance factor for a man lying still (small target) before cover is applied */
const MAN_HIT_STILL = 0.12;

const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _c = new THREE.Vector3();
const _h = new THREE.Vector3();
const _n = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _bestN = new THREE.Vector3();
const _bestDir = new THREE.Vector3();

export function updateProjectiles(sim: Sim, dt: number): void {
  for (const p of sim.projectiles) {
    if (!p.alive) continue;
    p.px = p.x;
    p.py = p.y;
    p.pz = p.z;
    if (p.guided) guide(sim, p, dt);
    if (p.guided) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
    } else {
      stepShell(p, p.round.k, dt);
    }
    const seg = Math.hypot(p.x - p.px, p.y - p.py, p.z - p.pz);
    p.flown += seg;
    p.age += dt;
    if (p.age > 35 || Math.abs(p.x) > MAP_HALF_M || Math.abs(p.z) > MAP_HALF_M || p.flown > p.maxRange) {
      p.alive = false;
      continue;
    }
    asAttacker(sim, p.shooterId, () => collide(sim, p, seg));
  }
  sim.projectiles = sim.projectiles.filter((p) => p.alive);
}

/** SACLOS / fire-and-forget: missile steers towards its target. */
function guide(sim: Sim, p: Projectile, dt: number): void {
  const shooter = sim.units.get(p.shooterId);
  if (p.spot) {
    if (!p.round.fireAndForget && !shooter?.onMap) {
      p.guided = false;
      return;
    }
    const v = p.round.v0;
    const dx = p.spot[0] - p.x;
    const dy = p.spot[1] - p.y;
    const dz = p.spot[2] - p.z;
    const d = Math.max(1e-3, Math.hypot(dx, dy, dz));
    // the last step takes it into the spot, not round it
    const k = d < v * dt * 2 ? 1 : Math.min(1, 12 * dt);
    p.vx += ((dx / d) * v - p.vx) * k;
    p.vy += ((dy / d) * v - p.vy) * k;
    p.vz += ((dz / d) * v - p.vz) * k;
    const s = Math.hypot(p.vx, p.vy, p.vz) || 1;
    p.vx *= v / s;
    p.vy *= v / s;
    p.vz *= v / s;
    return;
  }
  if (p.targetDepotId !== '') {
    const depot = sim.depots.find((d) => d.id === p.targetDepotId);
    const trackerOk =
      p.round.fireAndForget ||
      (shooter && shooter.onMap && depot && depot.knownTo[p.side] && (shooter.isAir || !shooter.moving));
    if (!depot || depot.destroyed || !trackerOk) {
      p.guided = false;
      releaseLauncher(shooter, p.id);
      return;
    }
    const v = p.round.v0;
    const tx = depot.x;
    const tz = depot.z;
    const horiz = Math.hypot(tx - p.x, tz - p.z);
    const ty = p.round.topAttack && horiz > 130 ? depot.y + Math.min(45, horiz * 0.22) : depot.y + 1.2;
    const dx = tx - p.x;
    const dy = ty - p.y;
    const dz = tz - p.z;
    const d = Math.max(1e-3, Math.hypot(dx, dy, dz));
    const turn = v > 500 || (p.round.topAttack && horiz <= 150) ? 12 : 4;
    const k = Math.min(1, turn * dt);
    p.vx += ((dx / d) * v - p.vx) * k;
    p.vy += ((dy / d) * v - p.vy) * k;
    p.vz += ((dz / d) * v - p.vz) * k;
    const s = Math.hypot(p.vx, p.vy, p.vz);
    p.vx *= v / s;
    p.vy *= v / s;
    p.vz *= v / s;
    return;
  }
  const target = sim.units.get(p.targetId);
  const trackerOk = p.round.fireAndForget || (shooter && shooter.onMap && target && shooter.los.has(target.id) && (shooter.isAir || !shooter.moving));
  if (!target || !target.onMap || !trackerOk) {
    // wire cut or the gunner lost the target: the missile flies on unguided
    p.guided = false;
    releaseLauncher(shooter, p.id);
    return;
  }
  const v = p.round.v0;
  const distNow = Math.hypot(target.x - p.x, target.y - p.y, target.z - p.z);
  const lead = Math.min(0.3, distNow / Math.max(1, v));
  let tx = target.x + Math.sin(target.heading) * target.speed * lead;
  let tz = target.z + Math.cos(target.heading) * target.speed * lead;
  let ty = target.y + target.spec.size.hullH * 0.6;
  if (target.garrison >= 0) {
    const win = garrisonWindow(sim, target.garrison, p.x, p.z, 0);
    tx = win.x;
    tz = win.z;
    ty = win.y;
  }
  const horiz = Math.hypot(tx - p.x, tz - p.z);
  if (p.round.topAttack && !target.isAir && horiz > 130) {
    // climb to cruise above terrain/obstacles and dive onto the roof once close
    ty = target.y + Math.min(45, horiz * 0.22);
  }
  const dx = tx - p.x;
  const dy = ty - p.y;
  const dz = tz - p.z;
  const d = Math.max(1e-3, Math.hypot(dx, dy, dz));
  const turn = v > 500 || (p.round.topAttack && horiz <= 150) ? 12 : 4;
  const k = Math.min(1, turn * dt);
  p.vx += ((dx / d) * v - p.vx) * k;
  p.vy += ((dy / d) * v - p.vy) * k;
  p.vz += ((dz / d) * v - p.vz) * k;
  const s = Math.hypot(p.vx, p.vy, p.vz);
  p.vx *= v / s;
  p.vy *= v / s;
  p.vz *= v / s;
}

function releaseLauncher(shooter: Unit | undefined, missileId: number): void {
  if (!shooter) return;
  for (const w of shooter.weapons) if (w.guiding === missileId) w.guiding = -1;
}

function collide(sim: Sim, p: Projectile, seg: number): void {
  // nearest vehicle struck along this step
  let best: Unit | null = null;
  let bestT = 2;
  let bestPart: 'hull' | 'turret' = 'hull';
  const mx = (p.x + p.px) / 2;
  const mz = (p.z + p.pz) / 2;
  sim.hash.query(mx, mz, seg / 2 + 12, (u) => {
    if (u.id === p.shooterId || !u.alive || u.isInfantry) return;
    for (const part of u.spec.mobility === 'wheeled' || u.isAir ? (['hull'] as const) : (['hull', 'turret'] as const)) {
      const t = segmentVsUnit(u, part, p);
      if (t >= 0 && t < bestT) {
        bestT = t;
        best = u;
        bestPart = part;
        _bestN.copy(_n);
        _bestDir.copy(_dir);
      }
    }
  });

  // enemy soldiers on foot: a round that passes within a metre of a man hits him
  let manT = 2;
  let manAt: { x: number; y: number; z: number } | null = null;
  let manOf: Unit | null = null;
  let manIdx = -1;
  sim.hash.query(mx, mz, seg / 2 + 30, (u) => {
    if (!u.isInfantry || !u.alive || u.side === p.side || u.garrison >= 0) return;
    const c = Math.cos(u.heading);
    const sn = Math.sin(u.heading);
    const sx = p.x - p.px;
    const sy = p.y - p.py;
    const sz = p.z - p.pz;
    const len2 = sx * sx + sy * sy + sz * sz;
    if (len2 < 1e-9) return;
    u.soldiers.forEach((man, k) => {
      if (!man.alive) return;
      const qx = u.x + man.ox * c + man.oz * sn;
      const qz = u.z - man.ox * sn + man.oz * c;
      const qy = u.y + 0.7;
      const t = Math.max(0, Math.min(1, ((qx - p.px) * sx + (qy - p.py) * sy + (qz - p.pz) * sz) / len2));
      const d = Math.hypot(p.px + sx * t - qx, p.py + sy * t - qy, p.pz + sz * t - qz);
      if (d < MAN_HIT_M && t < manT && sim.rng.next() < sim.coverProtectionAt(qx, qz) * (u.moving ? 1 : MAN_HIT_STILL) * (u.dugIn ? 0.6 : 1)) {
        manT = t;
        manAt = { x: p.px + sx * t, y: p.py + sy * t, z: p.pz + sz * t };
        manOf = u;
        manIdx = k;
      }
    });
  });

  // intact buildings along the step
  let buildingT = 2;
  let buildingHitIdx = -1;
  const shooter = sim.units.get(p.shooterId);
  const target = p.targetId >= 0 ? sim.units.get(p.targetId) : undefined;
  for (const bi of sim.map.buildingsNear(mx, mz, seg * 0.5 + 35)) {
    if (sim.isBuildingWrecked(bi)) continue;
    if (shooter && shooter.garrison === bi) continue;
    const minClear = shooter && shooter.garrison >= 0 ? 4 : 30;
    if (p.flown <= minClear && target?.garrison !== bi) continue;
    const t = segmentVsBuilding(sim.map, bi, false, p.px, p.py, p.pz, p.x, p.y, p.z);
    if (t >= 0 && t < buildingT) {
      buildingT = t;
      buildingHitIdx = bi;
    }
  }

  // intact depots along the step
  let depotT = 2;
  let depotHit = false;
  for (const d of sim.depots) {
    if (d.destroyed) continue;
    if (Math.hypot(d.x - mx, d.z - mz) > seg * 0.5 + d.radius + 10) continue;
    const t = segmentVsDepot(d, p.px, p.py, p.pz, p.x, p.y, p.z);
    if (t >= 0 && t < depotT) {
      depotT = t;
      depotHit = true;
    }
  }

  // terrain (and the water surface) along the step
  let groundT = 2;
  const steps = Math.max(1, Math.ceil(seg / 8));
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const x = p.px + (p.x - p.px) * t;
    const z = p.pz + (p.z - p.pz) * t;
    const y = p.py + (p.y - p.py) * t;
    if (y <= Math.max(sim.map.heightAt(x, z), WATER_LEVEL_M)) {
      groundT = t;
      break;
    }
  }

  if (depotHit && depotT < bestT && depotT < manT && depotT < buildingT && depotT < groundT) {
    const hx = p.px + (p.x - p.px) * depotT;
    const hy = p.py + (p.y - p.py) * depotT;
    const hz = p.pz + (p.z - p.pz) * depotT;
    p.alive = false;
    releaseLauncher(shooter, p.id);
    sim.emit({ t: 'impact', x: hx, y: hy, z: hz, size: p.round.effect === 'ke' ? 0.5 : Math.max(0.7, p.round.blastRadius / 4), water: false });
    if (p.round.effect !== 'ke') applyBlast(sim, hx, hy, hz, p.round, p.side, 0);
    return;
  }
  if (buildingHitIdx >= 0 && buildingT < bestT && buildingT < manT && buildingT < groundT) {
    const hx = p.px + (p.x - p.px) * buildingT;
    const hy = p.py + (p.y - p.py) * buildingT;
    const hz = p.pz + (p.z - p.pz) * buildingT;
    p.alive = false;
    releaseLauncher(shooter, p.id);
    sim.emit({ t: 'impact', x: hx, y: hy, z: hz, size: p.round.effect === 'ke' ? 0.5 : Math.max(0.7, p.round.blastRadius / 4), water: false });
    if (p.round.effect !== 'ke') applyBlast(sim, hx, hy, hz, p.round, p.side, 0, buildingHitIdx);
    return;
  }
  if (manAt && manOf && manT < bestT && manT < groundT) {
    const at = manAt as { x: number; y: number; z: number };
    const sq = manOf as Unit;
    p.alive = false;
    releaseLauncher(sim.units.get(p.shooterId), p.id);
    sim.emit({ t: 'impact', x: at.x, y: at.y, z: at.z, size: p.round.effect === 'ke' ? 0.4 : Math.max(0.6, p.round.blastRadius / 4), water: false });
    if (p.round.effect === 'ke') {
      // a solid round through a man
      sq.suppression = Math.min(1, sq.suppression + 0.3);
      if (sim.rng.next() < 0.7) sq.soldiers[manIdx]!.alive = false;
      if (sq.men === 0) sim.destroy(sq, false, p.side);
    } else {
      applyBlast(sim, at.x, at.y, at.z, p.round, p.side);
    }
    return;
  }
  if (best && bestT < groundT) {
    const u = best as Unit;
    const hx = p.px + (p.x - p.px) * bestT;
    const hy = p.py + (p.y - p.py) * bestT;
    const hz = p.pz + (p.z - p.pz) * bestT;
    p.alive = false;
    releaseLauncher(sim.units.get(p.shooterId), p.id);
    if (tryApsIntercept(sim, p.round, u, p.side, hx, hy, hz, _bestDir.x, _bestDir.y, _bestDir.z)) return;
    const res = resolveHit(p.round, u.spec.armour, bestPart, _bestN, _bestDir, p.flown, sim.rng.next());
    if (res.outcome === 'pen') {
      sim.emit({ t: 'hit', x: hx, y: hy, z: hz, pen: true });
      const wasAlive = u.alive;
      applyPenetration(sim, u, p.round, p.side);
      if (wasAlive && !u.alive && u.isAir) sim.mission?.creditAirKill(sim.units.get(p.shooterId), true);
    } else {
      sim.emit({ t: 'hit', x: hx, y: hy, z: hz, pen: false });
      u.hitAt = sim.time;
      if (u.isInfantry) u.suppression = 1;
    }
    // a crew that survives a hit hides behind its smoke
    const shooter = sim.units.get(p.shooterId);
    if (shooter) noteThreat(sim, u, shooter.x, shooter.z);
    else {
      const sp = Math.hypot(p.vx, p.vz) || 1;
      noteThreat(sim, u, hx - (p.vx / sp) * 200, hz - (p.vz / sp) * 200);
    }
    if (u.alive && u.autoSmoke && u.smokeLeft > 0 && sim.rng.next() < 0.6) popSmoke(sim, u);
    if (p.round.effect !== 'ke') applyBlast(sim, hx, hy, hz, p.round, p.side);
    return;
  }
  if (groundT <= 1) {
    const x = p.px + (p.x - p.px) * groundT;
    const z = p.pz + (p.z - p.pz) * groundT;
    const y = Math.max(sim.map.heightAt(x, z), WATER_LEVEL_M);
    p.alive = false;
    releaseLauncher(sim.units.get(p.shooterId), p.id);
    sim.emit({ t: 'impact', x, y, z, size: p.round.effect === 'ke' ? 0.4 : Math.max(0.6, p.round.blastRadius / 4), water: y <= WATER_LEVEL_M + 0.01 });
    if (p.round.effect !== 'ke') applyBlast(sim, x, y, z, p.round, p.side);
  }
}

/**
 * Segment (previous → current position) against one box of a unit, in the unit's frame.
 * On a hit leaves the entry face normal in `_n` and the local direction in `_dir`.
 */
function segmentVsUnit(u: Unit, part: 'hull' | 'turret', p: Projectile): number {
  const sz = u.spec.size;
  const yaw = u.heading + (part === 'turret' ? u.turretYaw : 0);
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const toLocal = (wx: number, wy: number, wz: number, out: THREE.Vector3) => {
    const dx = wx - u.x;
    const dz = wz - u.z;
    // inverse of the unit's yaw (forward = +z)
    out.set(dx * c - dz * s, wy - u.y, dx * s + dz * c);
  };
  toLocal(p.px, p.py, p.pz, _p0);
  toLocal(p.x, p.y, p.z, _p1);
  if (part === 'hull') {
    _c.set(0, sz.hullH / 2, 0);
    _h.set(sz.w / 2, sz.hullH / 2, sz.l / 2);
  } else {
    const th = Math.max(0.4, sz.h - sz.hullH);
    _c.set(0, sz.hullH + th / 2, -sz.l * 0.05);
    _h.set(sz.w * 0.33, th / 2, sz.l * 0.24);
  }
  const t = segmentBox(_p0, _p1, _c, _h, _n);
  if (t >= 0) _dir.subVectors(_p1, _p0).normalize();
  return t;
}
