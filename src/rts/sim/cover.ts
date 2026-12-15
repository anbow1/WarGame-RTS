// Infantry look for cover. A squad with nothing to do (no order, no path), standing in the open,
// walks a short way to the best nearby cover: houses and their yards, woods, a tree line. Under
// fire it looks further and breaks for the nearest cover; a squad pinned hard stays down.

import { CELL_M, MAP_HALF_M } from '../config';
import { COVER, coverSpeedFactor } from '../map/gameMap';
import type { Sim } from './sim';
import type { Unit } from './unit';

/** cover this good counts as "in cover" */
export const GOOD_COVER = 0.4;
const SEARCH_M = 60;
/** the player's own idle squads stay near where they were sent */
const SEARCH_PLAYER_M = 25;
const SEARCH_UNDER_FIRE_M = 120;
const UNDER_FIRE = 0.25;
/** suppression at which a squad is pinned and does not move */
export const PINNED = 0.95;
const CHECK_TICKS = 30;
const KNOWN_ENEMY_M = 1800;

export function updateInfantryCover(sim: Sim): void {
  for (const u of sim.unitList) {
    if (!u.isInfantry || !u.onMap || u.garrison >= 0) continue;
    if (u.seekingCover && (u.orders.length > 0 || !u.path)) u.seekingCover = false;
    if (u.orders.length > 0 || u.path || u.formationTarget || u.wantHeading !== null) continue;
    if ((sim.tick + u.id * 7) % CHECK_TICKS !== 0 || sim.time < u.coverCheckAt) continue;
    const underFire = u.suppression > UNDER_FIRE;
    if (u.suppression >= PINNED) continue;
    // a squad that is fighting (a target picked, or just fired) and not being shot at stays put:
    // moving spoils its aim and its missile guidance
    if (!underFire && (sim.time - u.firedAt < 8 || u.weapons.some((w) => w.targetId >= 0))) continue;
    const here = sim.infantryCoverAt(u.x, u.z);
    if (here >= GOOD_COVER) {
      u.coverCheckAt = sim.time + 4;
      continue;
    }
    const spot = findCover(sim, u, underFire ? SEARCH_UNDER_FIRE_M : u.side === sim.playerSide ? SEARCH_PLAYER_M : SEARCH_M, here);
    if (!spot) {
      u.coverCheckAt = sim.time + (underFire ? 3 : 12);
      continue;
    }
    if (sim.setPath(u, spot.x, spot.z)) u.seekingCover = true;
    else u.coverCheckAt = sim.time + 8;
  }
}

/** Best cover cell within `radius` m of the squad that beats where it stands, or null. */
export function findCover(sim: Sim, u: Unit, radius: number, here: number): { x: number; z: number } | null {
  const map = sim.map;
  const cost = sim.navCostFor('foot');
  const enemy = nearestKnownEnemy(sim, u);
  const r2 = radius * radius;
  const i0 = Math.floor((u.x - radius + MAP_HALF_M) / CELL_M);
  const i1 = Math.floor((u.x + radius + MAP_HALF_M) / CELL_M);
  const j0 = Math.floor((u.z - radius + MAP_HALF_M) / CELL_M);
  const j1 = Math.floor((u.z + radius + MAP_HALF_M) / CELL_M);
  const found: { x: number; z: number; score: number }[] = [];
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const x = -MAP_HALF_M + (i + 0.5) * CELL_M;
      const z = -MAP_HALF_M + (j + 0.5) * CELL_M;
      const d2 = (x - u.x) ** 2 + (z - u.z) ** 2;
      if (d2 > r2 || Math.abs(x) > MAP_HALF_M - 200 || Math.abs(z) > MAP_HALF_M - 200) continue;
      const q = sim.infantryCoverAt(x, z);
      if (q < GOOD_COVER * 0.6 || q <= here + 0.1) continue;
      const c = map.coverAt(x, z);
      if (c === COVER.WATER || c === COVER.SHALLOW || !Number.isFinite(cost[map.nav.cellOf(x, z)]!)) continue;
      // inside a house wall is not a place to stand
      if (map.buildingHeightAt(x, z) > 0) continue;
      if (coverSpeedFactor('foot', false, c, map.slopeAt(x, z)) <= 0) continue;
      let score = q - (Math.sqrt(d2) / radius) * 0.4;
      if (enemy) {
        // cover on the enemy's side of the squad shields it as it faces them
        const dx = enemy.x - u.x;
        const dz = enemy.z - u.z;
        const dl = Math.hypot(dx, dz) || 1;
        const d = Math.sqrt(d2) || 1;
        score += 0.1 * (((x - u.x) * dx + (z - u.z) * dz) / (dl * d));
      }
      found.push({ x, z, score });
    }
  }
  if (found.length === 0) return null;
  found.sort((a, b) => b.score - a.score);
  let best: { x: number; z: number } | null = null;
  let bestScore = -Infinity;
  for (const f of found.slice(0, 12)) {
    if (crowded(sim, u, f.x, f.z)) continue;
    let score = f.score;
    // terrain, wood or houses between the enemy and the spot
    if (enemy && !map.lineOfSight(enemy.x, map.heightAt(enemy.x, enemy.z) + 2, enemy.z, f.x, map.heightAt(f.x, f.z) + 1.2, f.z)) score += 0.25;
    if (score > bestScore) {
      bestScore = score;
      best = f;
    }
  }
  return best;
}

function crowded(sim: Sim, u: Unit, x: number, z: number): boolean {
  let hit = false;
  sim.hash.query(x, z, 14, (o) => {
    if (o !== u && o.isInfantry && o.side === u.side && Math.hypot(o.x - x, o.z - z) < 14) hit = true;
  });
  return hit;
}

function nearestKnownEnemy(sim: Sim, u: Unit): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null;
  let bd = KNOWN_ENEMY_M;
  for (const s of sim.threat.known(sim, u.side)) {
    const d = Math.hypot(s.x - u.x, s.z - u.z);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}
