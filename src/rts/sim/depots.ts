// Supply depots (ammo and fuel dumps): destructible mission map objects with footprint blast
// damage, ammo cook-off secondary explosions, spotting persistence, and AI alarm notification.

import * as THREE from 'three';
import { segmentBox } from '../../game/damage';
import type { DepotKind } from '../campaign/types';
import { BASE, DEPOT, DEPOT_SECONDARY_ROUND, type Round, type Side } from '../config';
import { type BaseKind, isBaseKind, onBaseDestroyed } from './base';
import { applyBlast } from './damage';
import { creditAttacker, DEPOT_XP } from './experience';
import type { Sim } from './sim';
import { isVisuallySpotted } from './spotting';

export const DEPOT_ALARM_GUARD_RANGE_M = 300;
export const DEPOT_ALARM_INTRUDER_RANGE_M = 600;

export interface DepotState {
  id: string;
  kind: DepotKind | BaseKind;
  side: Side;
  x: number;
  y: number;
  z: number;
  rotation: number;
  hp: number;
  maxHp: number;
  destroyed: boolean;
  radius: number;
  label: string;
  /** True once a side has observed or destroyed this depot; stays known. */
  knownTo: [boolean, boolean];
  destroyedAt: number;
  /** When true, destroying this depot drops the campaign enemy supply factor for its kind. */
  campaignSupply?: boolean;
  /** Scheduled simulation times for ammo depot secondary cook-off explosions. */
  secondaryTimes?: number[];
  /** Base buildings (base.ts): stage, start and end of the work, end of the next stage's work (0: none), last hit. */
  level?: number;
  startedAt?: number;
  readyAt?: number;
  upgradeAt?: number;
  hitAt?: number;
  /** when its owner was last told of enemies closing in */
  warnedAt?: number;
  announced?: boolean;
  /** Supply runs (haul.ts): command points waiting for the next truck, the truck on its way (-1: none), when the next may come after a loss. */
  due?: number;
  truckId?: number;
  truckAt?: number;
}

export function depotRadius(kind: DepotState['kind']): number {
  if (isBaseKind(kind)) return BASE.buildings[kind].radius;
  return kind === 'ammo' ? DEPOT.ammoRadius : DEPOT.fuelRadius;
}

/** Boxes shots hit, narrower than the ground the buildings take up. */
const BASE_BOX: Record<BaseKind, { hx: number; hy: number; hz: number }> = {
  hq: { hx: 11, hy: 1.7, hz: 9 },
  supply: { hx: 7, hy: 1.1, hz: 6 },
  barracks: { hx: 8, hy: 1.6, hz: 8 },
  outpost: { hx: 5, hy: 1.5, hz: 5 },
};

export function depotHalfExtents(kind: DepotState['kind']): { hx: number; hy: number; hz: number } {
  if (isBaseKind(kind)) return BASE_BOX[kind];
  return kind === 'ammo'
    ? { hx: 6.0, hy: DEPOT.height * 0.5, hz: 4.0 }
    : { hx: 7.5, hy: DEPOT.height * 0.5, hz: 5.0 };
}

const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _c = new THREE.Vector3();
const _h = new THREE.Vector3();
const _n = new THREE.Vector3();

/** Segment `(a -> b)` intersection against an intact depot's 3D bounding box; returns `t` in [0, 1] or -1. */
export function segmentVsDepot(
  d: DepotState,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): number {
  const cos = Math.cos(d.rotation);
  const sin = Math.sin(d.rotation);
  const toLocal = (wx: number, wy: number, wz: number, out: THREE.Vector3) => {
    const dx = wx - d.x;
    const dz = wz - d.z;
    out.set(dx * cos - dz * sin, wy - d.y, dx * sin + dz * cos);
  };
  toLocal(ax, ay, az, _p0);
  toLocal(bx, by, bz, _p1);
  const ext = depotHalfExtents(d.kind);
  _c.set(0, ext.hy, 0);
  _h.set(ext.hx, ext.hy, ext.hz);
  return segmentBox(_p0, _p1, _c, _h, _n);
}

/** Records the first alarm timestamp and updates the threatened depot when appropriate. */
export function raiseDepotAlarm(sim: Sim, depot: DepotState): void {
  const m = sim.mission;
  if (!m) return;
  if (m.alarmAt === null) {
    m.alarmAt = sim.time;
    m.alarmDepotId = depot.id;
    return;
  }
  const cur = m.alarmDepotId ? sim.depots.find((d) => d.id === m.alarmDepotId) : undefined;
  if (!cur || cur.destroyed) {
    m.alarmDepotId = depot.id;
  }
}

/** Raises an alarm when an enemy guard within 300 m of an intact depot spots a player unit within 600 m of it. */
export function checkDepotSpottingAlarm(sim: Sim): void {
  if (!sim.mission || sim.depots.length === 0) return;
  for (const d of sim.depots) {
    if (d.destroyed) continue;
    const enemySide = d.side;
    const guards = sim.unitList.filter(
      (e) => e.onMap && e.side === enemySide && Math.hypot(e.x - d.x, e.z - d.z) <= DEPOT_ALARM_GUARD_RANGE_M,
    );
    if (guards.length === 0) continue;
    const intruders = sim.unitList.filter(
      (p) =>
        p.onMap &&
        p.side !== enemySide &&
        isVisuallySpotted(sim, p, enemySide) &&
        Math.hypot(p.x - d.x, p.z - d.z) <= DEPOT_ALARM_INTRUDER_RANGE_M,
    );
    if (intruders.length === 0) continue;
    if (guards.some((g) => intruders.some((p) => g.los.has(p.id)))) {
      raiseDepotAlarm(sim, d);
    }
  }
}

/** Applies damage to `d`, records mission `alarmAt` on first hit, and handles destruction at 0 HP. */
export function damageDepot(sim: Sim, d: DepotState, dmg: number, shooterSide: number): void {
  if (d.destroyed || dmg <= 0) return;
  raiseDepotAlarm(sim, d);
  d.hp = Math.max(0, d.hp - dmg);
  d.hitAt = sim.time;
  if (d.hp > 0) return;

  d.destroyed = true;
  d.destroyedAt = sim.time;
  if (shooterSide !== d.side) creditAttacker(sim, d.side, DEPOT_XP);
  d.knownTo[0] = true;
  d.knownTo[1] = true;
  if (d.kind === 'ammo') {
    const count = DEPOT.ammoSecondaryCount;
    const span = DEPOT.ammoSecondarySpanS;
    const times: number[] = [];
    for (let i = 0; i < count; i++) {
      times.push(sim.time + ((i + 0.6) / count) * span + sim.rng.next() * 0.25);
    }
    times.sort((a, b) => a - b);
    d.secondaryTimes = times;
  }
  sim.emit({ t: 'depotDestroyed', depotId: d.id, kind: d.kind, x: d.x, y: d.y, z: d.z });
  const playerSide = (1 - d.side) as Side;
  sim.message(playerSide, `Zniszczono: ${d.label}`);
  onBaseDestroyed(sim, d);
}

/** Applies HE/HEAT blast damage to any intact depot whose footprint overlaps `(x, z)`. */
export function applyBlastToDepots(sim: Sim, x: number, z: number, round: Round, shooterSide: number): void {
  if (sim.depots.length === 0 || round.effect === 'ke') return;
  const R = round.blastRadius;
  const base = round.damage * (1 + R / 6) * DEPOT.damageScale;
  if (base <= 0) return;
  for (const d of sim.depots) {
    if (d.destroyed) continue;
    const dist = Math.hypot(x - d.x, z - d.z);
    if (dist > d.radius + R) continue;
    const prox = dist <= d.radius ? 1 : Math.max(0, 1 - (dist - d.radius) / Math.max(1e-3, R));
    const mult = d.kind === 'fuel' ? DEPOT.fuelDamageMult : 1;
    damageDepot(sim, d, base * prox * mult, shooterSide);
  }
}

/** Triggers scheduled secondary explosions on destroyed ammo depots and checks depot guard spotting alarms. */
export function updateDepots(sim: Sim): void {
  if (sim.mission && sim.depots.length > 0 && sim.tick % 6 === 0) {
    checkDepotSpottingAlarm(sim);
  }
  for (const d of sim.depots) {
    if (!d.destroyed || !d.secondaryTimes || d.secondaryTimes.length === 0) continue;
    while (d.secondaryTimes.length > 0 && d.secondaryTimes[0]! <= sim.time) {
      d.secondaryTimes.shift();
      const ang = sim.rng.next() * Math.PI * 2;
      const r = Math.sqrt(sim.rng.next()) * d.radius * 0.65;
      const sx = d.x + Math.cos(ang) * r;
      const sz = d.z + Math.sin(ang) * r;
      const sy = Math.max(0, sim.map.heightAt(sx, sz));
      sim.emit({ t: 'impact', x: sx, y: sy, z: sz, size: 2.8, water: false });
      applyBlast(sim, sx, sy, sz, DEPOT_SECONDARY_ROUND, d.side, 25);

      // Ammo cook-offs also shake and damage armoured vehicles parked within 40 m.
      const rad = DEPOT.ammoSecondaryRadius;
      sim.hash.query(sx, sz, rad + 10, (u) => {
        if (!u.alive || u.isInfantry || (u.isAir && u.altitude > 6)) return;
        if (u.spec.armour.hullSide < 20) return; // soft skins already damaged by applyBlast
        const dist = Math.max(0, Math.hypot(u.x - sx, u.z - sz) - u.spec.size.w * 0.5);
        if (dist >= rad) return;
        u.hitAt = sim.time;
        u.hp -= DEPOT.ammoSecondaryArmourDmg * (1 - dist / rad);
        if (u.hp <= 0) sim.destroy(u, sim.rng.next() < 0.5, d.side);
      });
    }
  }
}
