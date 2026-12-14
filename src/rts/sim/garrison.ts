// Building garrisons: capacity by building kind, door and window geometry, entering/exiting,
// building HP and wrecking, and 3D ray/segment tests against building footprints.

import * as THREE from 'three';
import { segmentBox } from '../../game/damage';
import { isIndirectWeapon } from '../config';
import { COVER, type GameMap } from '../map/gameMap';
import type { Building } from '../map/mapgen';
import { leaveGroup } from './groups';
import type { Sim } from './sim';
import type { Unit } from './unit';

export const GARRISON_SMALLARMS_PROT = 0.35;
export const GARRISON_BLAST_PROT = 0.6;
export const GARRISON_ATGM_PROT = 0.8;
export const RUBBLE_COVER_PROT = 0.65;
export const RUBBLE_INFANTRY_COVER = 0.3;
export const RUBBLE_INFANTRY_SIG = 0.55;
export const WRECKED_HEIGHT_SCALE = 0.4;

export interface BuildingState {
  hp: number;
  maxHp: number;
  wrecked: boolean;
  /** bitmask (1 << side) of sides that have ever garrisoned this building */
  garrisonMask?: number;
}

/** Squad capacity by building kind: 0,1,3,7 -> 1; 2,4,5 -> 2; 6 (tower) -> 3. */
export function buildingCapacity(kind: number): number {
  if (kind === 6) return 3;
  if (kind === 2 || kind === 4 || kind === 5) return 2;
  return 1;
}

/** Initial HP of a building derived from its 3D volume. */
export function buildingMaxHp(b: Pick<Building, 'w' | 'd' | 'h'>): number {
  return 3.2 + Math.cbrt(b.w * b.d * b.h) * 0.6;
}

/** Only foot infantry without indirect-fire weapons may garrison buildings. */
export function canGarrison(u: Unit): boolean {
  return u.isInfantry && !u.weapons.some((w) => isIndirectWeapon(w.spec.kind));
}

/** Eye height above ground for a squad firing from a building's upper storeys. */
export function garrisonEyeHeight(b: Pick<Building, 'h'>): number {
  const storeys = Math.max(1, Math.floor(b.h / 2.8));
  return Math.max(1.5, Math.min(b.h - 1, storeys * 2.8));
}

/**
 * Window point on the building's footprint edge facing `(tx, tz)`, pushed outward by `pushOut` m,
 * at the garrison's elevated eye height.
 */
export function garrisonWindow(
  sim: Sim,
  bi: number,
  tx: number,
  tz: number,
  pushOut = 0.5,
): { x: number; y: number; z: number } {
  const b = sim.map.buildings[bi]!;
  const cos = Math.cos(b.rot);
  const sin = Math.sin(b.rot);
  const dx = tx - b.x;
  const dz = tz - b.z;
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  const hw = Math.max(0.5, b.w * 0.5);
  const hd = Math.max(0.5, b.d * 0.5);
  const s = Math.max(Math.abs(lx) / hw, Math.abs(lz) / hd, 1e-6);
  let wxL = lx / s;
  let wzL = lz / s;
  const len = Math.hypot(wxL, wzL) || 1;
  wxL += (wxL / len) * pushOut;
  wzL += (wzL / len) * pushOut;
  return {
    x: b.x + wxL * cos + wzL * sin,
    y: sim.map.heightAt(b.x, b.z) + garrisonEyeHeight(b),
    z: b.z - wxL * sin + wzL * cos,
  };
}

/** Closest passable door point on one of the four walls of building `bi` to `(fromX, fromZ)`. */
export function nearestDoorPoint(map: GameMap, bi: number, fromX: number, fromZ: number): [number, number] {
  const b = map.buildings[bi]!;
  const cos = Math.cos(b.rot);
  const sin = Math.sin(b.rot);
  const hx = b.w * 0.5 + 2.5;
  const hz = b.d * 0.5 + 2.5;
  const locals: [number, number][] = [
    [hx, 0],
    [-hx, 0],
    [0, hz],
    [0, -hz],
  ];
  let bestClear: [number, number] | null = null;
  let bestClearD = Infinity;
  let bestAny: [number, number] = [b.x + hx * cos, b.z - hx * sin];
  let bestAnyD = Infinity;
  for (const [lx, lz] of locals) {
    const wx = b.x + lx * cos + lz * sin;
    const wz = b.z - lx * sin + lz * cos;
    const d = Math.hypot(wx - fromX, wz - fromZ);
    const cov = map.coverAt(wx, wz);
    const blocked = cov === COVER.WATER || map.buildingAt(wx, wz, 0.2, bi) >= 0;
    if (!blocked && d < bestClearD) {
      bestClearD = d;
      bestClear = [wx, wz];
    }
    if (d < bestAnyD) {
      bestAnyD = d;
      bestAny = [wx, wz];
    }
  }
  if (bestClear) return bestClear;
  const pushed = map.pushOutOfBuildings(bestAny[0], bestAny[1], 1.0);
  return pushed ? [pushed.x, pushed.z] : bestAny;
}

/** Horizontal distance from `(x, z)` to building `b`'s footprint (0 when inside). */
export function distToBuildingFootprint(b: Building, x: number, z: number): number {
  const cos = Math.cos(b.rot);
  const sin = Math.sin(b.rot);
  const dx = x - b.x;
  const dz = z - b.z;
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  const ox = Math.max(0, Math.abs(lx) - b.w * 0.5);
  const oz = Math.max(0, Math.abs(lz) - b.d * 0.5);
  return Math.hypot(ox, oz);
}

const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _c = new THREE.Vector3();
const _h = new THREE.Vector3();
const _n = new THREE.Vector3();

/** Segment `(a -> b)` intersection against building `bi`'s 3D box; returns `t` in [0, 1] or -1. */
export function segmentVsBuilding(
  map: GameMap,
  bi: number,
  wrecked: boolean,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): number {
  const b = map.buildings[bi];
  if (!b) return -1;
  const cos = Math.cos(b.rot);
  const sin = Math.sin(b.rot);
  const baseY = map.heightAt(b.x, b.z) - 1;
  const topH = Math.max(b.h, b.tower ?? 0) * (wrecked ? WRECKED_HEIGHT_SCALE : 1) + 1;
  const toLocal = (wx: number, wy: number, wz: number, out: THREE.Vector3) => {
    const dx = wx - b.x;
    const dz = wz - b.z;
    out.set(dx * cos - dz * sin, wy - baseY, dx * sin + dz * cos);
  };
  toLocal(ax, ay, az, _p0);
  toLocal(bx, by, bz, _p1);
  _c.set(0, topH * 0.5, 0);
  _h.set(b.w * 0.5, topH * 0.5, b.d * 0.5);
  return segmentBox(_p0, _p1, _c, _h, _n);
}

/** Raycast against all intact (non-wrecked) buildings; returns the nearest hit index and distance. */
export function raycastBuildings(
  sim: Sim,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist = 40000,
): { index: number; dist: number } | null {
  const ex = ox + dx * maxDist;
  const ey = oy + dy * maxDist;
  const ez = oz + dz * maxDist;
  let bestT = 2;
  let bestIdx = -1;
  const buildings = sim.map.buildings;
  for (let i = 0; i < buildings.length; i++) {
    if (sim.isBuildingWrecked(i)) continue;
    const b = buildings[i]!;
    const rx = b.x - ox;
    const rz = b.z - oz;
    const proj = rx * dx + rz * dz;
    const rad = Math.hypot(b.w, b.d) * 0.5 + b.h + 4;
    if (proj < -rad || proj > maxDist + rad) continue;
    const perp2 = rx * rx + rz * rz - proj * proj;
    if (perp2 > rad * rad * 1.5) continue;
    const t = segmentVsBuilding(sim.map, i, false, ox, oy, oz, ex, ey, ez);
    if (t >= 0 && t < bestT) {
      bestT = t;
      bestIdx = i;
    }
  }
  return bestIdx >= 0 ? { index: bestIdx, dist: bestT * maxDist } : null;
}

/** Puts squad `u` inside building `bi` if eligible, intact, and under capacity. */
export function enterBuilding(sim: Sim, u: Unit, bi: number): boolean {
  const b = sim.map.buildings[bi];
  if (!b || !u.alive || !canGarrison(u) || sim.isBuildingWrecked(bi)) return false;
  if (sim.buildingOccupants(bi).length >= buildingCapacity(b.kind)) return false;
  if (u.groupId >= 0) leaveGroup(sim, u);
  u.garrison = bi;
  const st = sim.buildings[bi];
  if (st) st.garrisonMask = (st.garrisonMask ?? 0) | (1 << u.side);
  u.orders = [];
  u.path = null;
  u.formationTarget = null;
  u.wantHeading = null;
  u.seekingCover = false;
  u.speed = 0;
  u.x = u.prevX = b.x;
  u.z = u.prevZ = b.z;
  u.y = u.prevY = sim.map.groundY(b.x, b.z);
  return true;
}

/** Exits squad `u` from its garrisoned building to the door point nearest `(destX, destZ)`. */
export function exitBuilding(sim: Sim, u: Unit, destX?: number, destZ?: number, scatterIdx = 0): void {
  const bi = u.garrison;
  if (bi < 0) return;
  const b = sim.map.buildings[bi];
  u.garrison = -1;
  if (!b) return;
  const tx = destX ?? b.x + Math.sin(u.heading) * 30;
  const tz = destZ ?? b.z + Math.cos(u.heading) * 30;
  const [dx, dz] = nearestDoorPoint(sim.map, bi, tx, tz);
  const spread = scatterIdx === 0 ? 0 : (scatterIdx % 2 === 1 ? 1 : -1) * Math.ceil(scatterIdx / 2) * 5;
  const ang = Math.atan2(dx - b.x, dz - b.z);
  const sx = dx + Math.cos(ang) * spread;
  const sz = dz - Math.sin(ang) * spread;
  u.x = u.prevX = sx;
  u.z = u.prevZ = sz;
  u.y = u.prevY = sim.map.groundY(sx, sz);
  u.heading = u.prevHeading = ang;
  u.speed = 0;
}

/** Reduces building `bi`'s HP and wrecks it at 0, damaging and ejecting any garrisoned squads. */
export function damageBuilding(sim: Sim, bi: number, dmg: number, shooterSide: number): void {
  const state = sim.buildings[bi];
  const b = sim.map.buildings[bi];
  if (!state || !b || state.wrecked || dmg <= 0) return;
  state.hp = Math.max(0, state.hp - dmg);
  if (state.hp > 0) return;
  state.wrecked = true;
  sim.emit({ t: 'impact', x: b.x, y: sim.map.heightAt(b.x, b.z) + 2, z: b.z, size: 3.0, water: false });
  const occ = sim.buildingOccupants(bi);
  occ.forEach((u, idx) => {
    u.suppression = 1;
    for (const s of u.soldiers) if (s.alive && sim.rng.next() < 0.45) s.alive = false;
    exitBuilding(sim, u, undefined, undefined, idx);
    u.orders = [];
    u.path = null;
    if (u.men === 0) {
      sim.destroy(u, false, shooterSide);
    }
  });
}
