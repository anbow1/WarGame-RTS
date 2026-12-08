// Safe spawn-spot search for mission unit placement.

import { MAP_HALF_M, type Mobility } from '../config';
import { COVER, coverSpeedFactor, type GameMap, type NavClass } from '../map/gameMap';
import type { Building } from '../map/mapgen';

const STEP_M = 8;
const MAX_RADIUS_M = 250;
const MIN_UNIT_CLEAR_M = 12;
const BUILDING_PAD_M = 2.5;
const EDGE_LIMIT_M = MAP_HALF_M - 60;

function insideBuilding(b: Building, x: number, z: number): boolean {
  const reach = (b.w + b.d) * 0.5 + BUILDING_PAD_M;
  const dx = x - b.x;
  const dz = z - b.z;
  if (Math.abs(dx) > reach || Math.abs(dz) > reach) return false;
  const cos = Math.cos(b.rot);
  const sin = Math.sin(b.rot);
  const lx = Math.abs(dx * cos - dz * sin);
  const lz = Math.abs(dx * sin + dz * cos);
  return lx <= b.w * 0.5 + BUILDING_PAD_M && lz <= b.d * 0.5 + BUILDING_PAD_M;
}

function isSpotValid(
  map: GameMap,
  x: number,
  z: number,
  navClass: NavClass,
  mobility: Mobility,
  occupied: readonly { x: number; z: number }[],
): boolean {
  if (Math.abs(x) > EDGE_LIMIT_M || Math.abs(z) > EDGE_LIMIT_M) return false;
  const cover = map.coverAt(x, z);
  if (cover === COVER.WATER || cover === COVER.SHALLOW) return false;
  const cell = map.nav.cellOf(x, z);
  if (!Number.isFinite(map.navCost[navClass][cell]!)) return false;
  if (cover !== COVER.ROAD && cover !== COVER.BRIDGE) {
    if (coverSpeedFactor(mobility, navClass === 'amphib', cover, map.slopeAt(x, z)) <= 0) return false;
  }
  for (const b of map.buildings) {
    if (insideBuilding(b, x, z)) return false;
  }
  for (const o of occupied) {
    if (Math.hypot(x - o.x, z - o.z) < MIN_UNIT_CLEAR_M) return false;
  }
  return true;
}

/**
 * Spiral search in ~8 m steps up to 250 m for a passable, dry spot clear of buildings
 * and other already placed units.
 */
export function findFreeSpot(
  map: GameMap,
  x: number,
  z: number,
  navClass: NavClass,
  occupied: readonly { x: number; z: number }[] = [],
  /** infantry: take a spot in cover (houses, woods) within 60 m when there is one */
  preferCover = false,
): { x: number; z: number } {
  const mobility: Mobility = navClass === 'foot' ? 'foot' : navClass === 'wheeled' ? 'wheeled' : 'tracked';
  if (preferCover) {
    const spot = findCoverSpot(map, x, z, navClass, mobility, occupied);
    if (spot) return spot;
  }
  if (isSpotValid(map, x, z, navClass, mobility, occupied)) return { x, z };
  for (let r = STEP_M; r <= MAX_RADIUS_M; r += STEP_M) {
    const steps = Math.max(8, Math.ceil((2 * Math.PI * r) / STEP_M));
    for (let k = 0; k < steps; k++) {
      const ang = (k / steps) * Math.PI * 2;
      const cx = x + Math.cos(ang) * r;
      const cz = z + Math.sin(ang) * r;
      if (isSpotValid(map, cx, cz, navClass, mobility, occupied)) return { x: cx, z: cz };
    }
  }
  return { x, z };
}

const COVER_SEARCH_M = 60;
const GOOD_COVER = 0.4;

/** Nearest free spot within 60 m that is in good cover (the point itself first), or null. */
function findCoverSpot(
  map: GameMap,
  x: number,
  z: number,
  navClass: NavClass,
  mobility: Mobility,
  occupied: readonly { x: number; z: number }[],
): { x: number; z: number } | null {
  const ok = (cx: number, cz: number) => map.infantryCoverAt(cx, cz) >= GOOD_COVER && isSpotValid(map, cx, cz, navClass, mobility, occupied);
  if (ok(x, z)) return { x, z };
  for (let r = STEP_M; r <= COVER_SEARCH_M; r += STEP_M) {
    const steps = Math.max(8, Math.ceil((2 * Math.PI * r) / STEP_M));
    for (let k = 0; k < steps; k++) {
      const ang = (k / steps) * Math.PI * 2;
      const cx = x + Math.cos(ang) * r;
      const cz = z + Math.sin(ang) * r;
      if (ok(cx, cz)) return { x: cx, z: cz };
    }
  }
  return null;
}
