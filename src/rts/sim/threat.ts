// What a side knows about the enemy's guns, for route planning and for infantry looking for cover.
// Sources are enemy ground units seen (or seen lately: their ghost position); every few seconds
// they are splatted onto a nav-sized grid as an extra cost, strongest next to the gun and fading
// out at its anti-armour range. Combat vehicles under threat plan over road-free costs plus this
// penalty; supply vehicles keep the roads but add the penalty.

import { isIndirectWeapon, NAV_CELL_M, NAV_N } from '../config';
import type { NavClass } from '../map/gameMap';
import type { Sim } from './sim';
import type { Unit } from './unit';

export interface ThreatSource {
  x: number;
  z: number;
  /** longest direct-fire range, m (0 = unarmed) */
  range: number;
  /** longest direct-fire range of a weapon that hurts armour, m */
  aaRange: number;
}

const REFRESH_S = 3;
/** a sighting older than this is forgotten */
const KNOWN_S = 60;
/** ranges beyond this are not worth planning around (line of sight ends them first) */
const MAX_RADIUS_M = 2800;
const MAX_PENALTY = 0.6;

export class ThreatMap {
  private readonly builtAt = [-1e9, -1e9];
  private readonly sources: ThreatSource[][] = [[], []];
  private readonly armourSources: ThreatSource[][] = [[], []];
  private readonly penalty: (Float32Array | null)[] = [null, null];
  private readonly cache = new Map<string, Float32Array>();

  /** Rebuilds the known-enemy list and penalty grid of `side` when they are a few seconds old. */
  refresh(sim: Sim, side: number): void {
    if (sim.time - this.builtAt[side]! < REFRESH_S) return;
    this.builtAt[side] = sim.time;
    for (const k of [...this.cache.keys()]) if (k.startsWith(`${side}:`)) this.cache.delete(k);
    const all: ThreatSource[] = [];
    const armour: ThreatSource[] = [];
    for (const e of sim.unitList) {
      if (!e.alive || e.side === side || e.isAir || e.carrierId >= 0) continue;
      const g = e.ghost[side as 0 | 1];
      if (!g || sim.time - g.time > KNOWN_S) continue;
      let range = 0;
      let aaRange = 0;
      for (const w of e.weapons) {
        if (w.ammo <= 0 || w.spec.range <= 0 || isIndirectWeapon(w.spec.kind)) continue;
        range = Math.max(range, w.spec.range);
        if (w.spec.vsArmour) aaRange = Math.max(aaRange, w.spec.range);
      }
      if (range <= 0) continue;
      const s = { x: g.x, z: g.z, range, aaRange };
      all.push(s);
      if (aaRange > 0) armour.push(s);
    }
    this.sources[side] = all;
    this.armourSources[side] = armour;
    this.penalty[side] = armour.length > 0 ? this.splat(armour) : null;
  }

  /** Known armed enemies (direct fire) of `side`. */
  known(sim: Sim, side: number): ThreatSource[] {
    this.refresh(sim, side);
    return this.sources[side]!;
  }

  /** True when known anti-armour weapons are within `within` m of the straight route a to b. */
  nearRoute(sim: Sim, side: number, ax: number, az: number, bx: number, bz: number, within: number): boolean {
    this.refresh(sim, side);
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    for (const s of this.armourSources[side]!) {
      const t = len2 > 1 ? Math.max(0, Math.min(1, ((s.x - ax) * dx + (s.z - az) * dz) / len2)) : 0;
      if (Math.hypot(s.x - (ax + dx * t), s.z - (az + dz * t)) < within) return true;
    }
    return false;
  }

  hasThreat(sim: Sim, side: number): boolean {
    this.refresh(sim, side);
    return this.penalty[side] !== null;
  }

  /** Clears cached combined cost grids (e.g. when a bridge is destroyed). */
  invalidateCache(): void {
    this.cache.clear();
  }

  /** Nav cost for `cls` plus the threat penalty of `side`; road-free base when `tactical`. */
  costFor(sim: Sim, side: number, cls: NavClass, tactical: boolean): Float32Array {
    this.refresh(sim, side);
    const base = tactical ? sim.tacticalNavCostFor(cls) : sim.navCostFor(cls);
    const pen = this.penalty[side];
    if (!pen) return base;
    const key = `${side}:${cls}:${tactical ? 1 : 0}`;
    let out = this.cache.get(key);
    if (!out) {
      out = new Float32Array(base.length);
      for (let k = 0; k < base.length; k++) out[k] = base[k]! + pen[k]!;
      this.cache.set(key, out);
    }
    return out;
  }

  private splat(sources: ThreatSource[]): Float32Array {
    const n = NAV_N;
    const pen = new Float32Array(n * n);
    const origin = (-n * NAV_CELL_M) / 2;
    for (const s of sources) {
      const r = Math.min(s.aaRange, MAX_RADIUS_M) * 0.9;
      const w = 0.1 + 0.15 * Math.min(1, s.aaRange / 3500);
      const ci = Math.floor((s.x - origin) / NAV_CELL_M);
      const cj = Math.floor((s.z - origin) / NAV_CELL_M);
      const rc = Math.ceil(r / NAV_CELL_M) + 1;
      for (let j = Math.max(0, cj - rc); j <= Math.min(n - 1, cj + rc); j++) {
        const z = origin + (j + 0.5) * NAV_CELL_M;
        for (let i = Math.max(0, ci - rc); i <= Math.min(n - 1, ci + rc); i++) {
          const d = Math.hypot(origin + (i + 0.5) * NAV_CELL_M - s.x, z - s.z);
          if (d >= r) continue;
          const k = j * n + i;
          pen[k] = Math.min(MAX_PENALTY, pen[k]! + w * (1 - d / r));
        }
      }
    }
    return pen;
  }
}

export type PathRole = 'combat' | 'logistic' | 'other';
/** How a set of units plans routes: any combat vehicle makes it combat, else supply vehicles are logistic. */
export function pathRole(units: Unit[]): PathRole {
  let role: PathRole = 'other';
  for (const u of units) {
    switch (u.spec.cls) {
      case 'tank': case 'ifv': case 'aa': case 'artillery': case 'mortar':
        return 'combat';
      case 'truck': case 'supply': case 'ew':
        role = 'logistic';
    }
  }
  return role;
}

