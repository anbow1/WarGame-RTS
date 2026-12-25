// Destructible bridges: opt-in per-sim bridge HP/state, HE blast damage, nav-cost blocking
// on destroyed spans (without mutating the shared GameMap), deck kills, and unit repathing.

import { BRIDGE, CELL_M, GRID_N, NAV_CELL_M, NAV_N, type Round } from '../config';
import { COVER, type GameMap } from '../map/gameMap';
import type { Bridge } from '../map/mapgen';
import { groupNavClass } from './groups';
import type { Sim } from './sim';
import { pathRole } from './threat';

export type BridgeDamageState = 'intact' | 'damaged' | 'destroyed';

export interface BridgeSimState {
  index: number;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  state: BridgeDamageState;
  destroyedAt: number;
}

/** Half-width (m) around a bridge segment for HE blast hits. */
const BRIDGE_BLAST_HALF_W_M = 6;
/** Half-width (m) around a bridge segment where ground units fall with a collapsed span. */
const BRIDGE_DECK_HALF_W_M = 8;
/** Distance (m) from each dry-land bridge endpoint considered safe bank approach. */
const BRIDGE_END_SAFE_M = 12;

/** Distance from point `(px, pz)` to 2D segment `(ax, az)-(bx, bz)`. */
export function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 <= 1e-9) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function segmentsIntersect(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, dx: number, dz: number,
): boolean {
  const cross = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number) =>
    (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
  const d1 = cross(cx, cz, dx, dz, ax, az);
  const d2 = cross(cx, cz, dx, dz, bx, bz);
  const d3 = cross(ax, az, bx, bz, cx, cz);
  const d4 = cross(ax, az, bx, bz, dx, dz);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return false;
}

function segmentToSegmentDist(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, dx: number, dz: number,
): number {
  if (segmentsIntersect(ax, az, bx, bz, cx, cz, dx, dz)) return 0;
  return Math.min(
    distToSegment(ax, az, cx, cz, dx, dz),
    distToSegment(bx, bz, cx, cz, dx, dz),
    distToSegment(cx, cz, ax, az, bx, bz),
    distToSegment(dx, dz, ax, az, bx, bz),
  );
}

/** True when `(x, z)` sits over the suspended span of `b` (within 8 m of the deck, > 12 m from either end). */
export function isOnBridgeSpan(x: number, z: number, b: Bridge): boolean {
  if (distToSegment(x, z, b.ax, b.az, b.bx, b.bz) > BRIDGE_DECK_HALF_W_M) return false;
  return Math.hypot(x - b.ax, z - b.az) > BRIDGE_END_SAFE_M && Math.hypot(x - b.bx, z - b.bz) > BRIDGE_END_SAFE_M;
}

/** True when `(x, z)` sits on the suspended span of any destroyed bridge in `sim`. */
export function isOnDestroyedBridgeSpan(sim: Sim, x: number, z: number): boolean {
  for (const bs of sim.bridges) {
    if (bs.state !== 'destroyed') continue;
    const b = sim.map.bridges[bs.index];
    if (b && isOnBridgeSpan(x, z, b)) return true;
  }
  return false;
}

/** Populates `sim.bridges` with one intact entry per map bridge. */
export function initDestructibleBridges(sim: Sim, hp: number = BRIDGE.hp): void {
  sim.bridges = sim.map.bridges.map((b, index) => ({
    index,
    x: (b.ax + b.bx) / 2,
    z: (b.az + b.bz) / 2,
    hp,
    maxHp: hp,
    state: 'intact',
    destroyedAt: -1,
  }));
  sim.invalidateNavCache();
}

/** Marks nav cells carrying destroyed bridge decks over water as impassable (`Infinity`) in `out`. */
export function blockDestroyedBridgeNav(map: GameMap, bridges: readonly BridgeSimState[], out: Float32Array): void {
  const n = NAV_N;
  const per = NAV_CELL_M / CELL_M;
  const coverN = GRID_N - 1;
  const origin = map.nav.origin;

  for (const bs of bridges) {
    if (bs.state !== 'destroyed') continue;
    const b = map.bridges[bs.index];
    if (!b) continue;
    const minX = Math.min(b.ax, b.bx) - NAV_CELL_M;
    const maxX = Math.max(b.ax, b.bx) + NAV_CELL_M;
    const minZ = Math.min(b.az, b.bz) - NAV_CELL_M;
    const maxZ = Math.max(b.az, b.bz) + NAV_CELL_M;
    const i0 = Math.max(0, Math.floor((minX - origin) / NAV_CELL_M));
    const i1 = Math.min(n - 1, Math.floor((maxX - origin) / NAV_CELL_M));
    const j0 = Math.max(0, Math.floor((minZ - origin) / NAV_CELL_M));
    const j1 = Math.min(n - 1, Math.floor((maxZ - origin) / NAV_CELL_M));

    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const cell = j * n + i;
        if (!Number.isFinite(out[cell]!)) continue;
        const cx = map.nav.centreX(cell);
        const cz = map.nav.centreZ(cell);
        if (distToSegment(cx, cz, b.ax, b.az, b.bx, b.bz) > NAV_CELL_M) continue;
        let hasBridge = false;
        let hasWater = false;
        for (let dy = 0; dy < per; dy++) {
          for (let dx = 0; dx < per; dx++) {
            const c = map.cover[(j * per + dy) * coverN + i * per + dx]!;
            if (c === COVER.BRIDGE) hasBridge = true;
            else if (c === COVER.WATER) hasWater = true;
          }
        }
        if (hasBridge && hasWater) {
          out[cell] = Infinity;
        }
      }
    }
  }
}

function pathCrossesBridge(startX: number, startZ: number, path: readonly [number, number][], startIdx: number, b: Bridge): boolean {
  let px = startX;
  let pz = startZ;
  for (let i = startIdx; i < path.length; i++) {
    const [qx, qz] = path[i]!;
    if (segmentToSegmentDist(px, pz, qx, qz, b.ax, b.az, b.bx, b.bz) <= NAV_CELL_M) return true;
    px = qx;
    pz = qz;
  }
  return false;
}

function killUnitsOnBridge(sim: Sim, b: Bridge, shooterSide: number): void {
  const onDeck = sim.unitList.filter(
    (u) => u.onMap && !u.isAir && u.garrison < 0 && isOnBridgeSpan(u.x, u.z, b),
  );
  for (const u of onDeck) {
    if (!u.alive) continue;
    u.hp = 0;
    if (u.isInfantry) {
      for (const s of u.soldiers) s.alive = false;
    }
    sim.destroy(u, false, shooterSide);
  }
  // Any passengers that bailed out onto the collapsed span also go down with the deck.
  for (const u of sim.unitList) {
    if (u.onMap && u.isInfantry && u.garrison < 0 && isOnBridgeSpan(u.x, u.z, b)) {
      u.hp = 0;
      for (const s of u.soldiers) s.alive = false;
      sim.destroy(u, false, shooterSide);
    }
  }
}

function repathAcrossBridge(sim: Sim, b: Bridge): void {
  for (const u of sim.unitList) {
    if (!u.onMap || u.isAir || !u.path || u.path.length === 0) continue;
    if (!pathCrossesBridge(u.x, u.z, u.path, u.pathIdx, b)) continue;
    const [gx, gz] = u.path[u.path.length - 1]!;
    sim.setPath(u, gx, gz);
  }
  for (const g of sim.groups.values()) {
    if (!g.path || g.path.length === 0) continue;
    if (!pathCrossesBridge(g.ax, g.az, g.path, g.pathIdx, b)) continue;
    const units = g.units(sim);
    const [gx, gz] = g.path[g.path.length - 1]!;
    const next = units.length > 0
      ? sim.findPath(groupNavClass(units), g.side, pathRole(units), g.ax, g.az, gx, gz, g.fast)
      : null;
    g.path = next;
    g.pathIdx = 0;
  }
}

/** Drops the bridge into the river with everyone on it. */
export function destroyBridge(sim: Sim, bs: BridgeSimState, shooterSide = -1): void {
  const b = sim.map.bridges[bs.index];
  if (!b || bs.state === 'destroyed') return;
  bs.hp = 0;
  bs.state = 'destroyed';
  bs.destroyedAt = sim.time;
  sim.invalidateNavCache();
  sim.emit({ t: 'bridgeDestroyed', index: bs.index, x: bs.x, z: bs.z });
  sim.message(0, 'Zniszczono most');
  sim.message(1, 'Zniszczono most');
  killUnitsOnBridge(sim, b, shooterSide);
  repathAcrossBridge(sim, b);
}

/** Applies HE/HEAT blast damage to any non-destroyed destructible bridge within `blastRadius + 6` m. */
export function applyBlastToBridges(sim: Sim, x: number, z: number, round: Round, shooterSide = -1): void {
  if (sim.bridges.length === 0 || round.effect === 'ke') return;
  const R = round.blastRadius;
  const base = round.damage * (1 + R / 6) * BRIDGE.damageScale;
  if (base <= 0) return;

  for (const bs of sim.bridges) {
    if (bs.state === 'destroyed') continue;
    const b = sim.map.bridges[bs.index];
    if (!b) continue;
    const dist = distToSegment(x, z, b.ax, b.az, b.bx, b.bz);
    if (dist > BRIDGE_BLAST_HALF_W_M + R) continue;
    const prox = dist <= BRIDGE_BLAST_HALF_W_M ? 1 : Math.max(0, 1 - (dist - BRIDGE_BLAST_HALF_W_M) / Math.max(1e-3, R));
    const dmg = base * prox;
    if (dmg <= 0) continue;

    bs.hp = Math.max(0, bs.hp - dmg);
    if (bs.hp <= 0) {
      destroyBridge(sim, bs, shooterSide);
    } else if (bs.state === 'intact' && bs.hp <= bs.maxHp * BRIDGE.damagedAt) {
      bs.state = 'damaged';
      sim.emit({ t: 'bridgeDamaged', index: bs.index, x: bs.x, z: bs.z });
    }
  }
}
