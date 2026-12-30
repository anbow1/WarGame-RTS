// Ground and air movement: path following, steering with real turn rates, speed from road /
// cover / slope, separation between vehicles, floating amphibians and terrain-following helicopters.

import { BASE, EDGE_MARGIN_M, MAP_HALF_M, WATER_LEVEL_M } from '../config';
import { COVER, coverSpeedFactor } from '../map/gameMap';
import { isOnDestroyedBridgeSpan } from './bridges';
import { isEngaging } from './combat';
import { PINNED } from './cover';
import { clampFuel, FUEL_PER_M, isOutOfFuel, usesFuel } from './fuel';
import { driveTank, flyHeli, handsOn } from './hands';
import type { Sim } from './sim';
import type { Unit } from './unit';
import { mud } from './weatherRules';

const DECEL = 4;
/** speed of the march pace against full speed ("bieg") */
export const MARCH_PACE = 0.7;
/** seconds a ground unit must stay stationary (not garrisoned) to become dug in */
export const DIG_IN_SECONDS = 60;
/** anchor for detecting vehicles oscillating in place while wall-sliding */
const slideAnchor = new WeakMap<Unit, { x: number; z: number; t: number }>();
/** A vehicle that failed this often to find a way round the houses at one spot counts as wedged. */
const WEDGED_TRIES = 6;
/** Western campaign: about half a minute in one spot, so that only vehicles which would stay there for good are helped. */
const WEDGED_TRIES_WEST = 30;
/** A wedged vehicle with no other way out takes up less room between houses for a while. */
const SQUEEZE_S = 20;
const SQUEEZE = 0.75;

export function updateDigIn(u: Unit, dt: number): void {
  if (!u.alive || !u.onMap || u.isAir || u.garrison >= 0 || Math.abs(u.speed) > 0.05) {
    u.stillTime = 0;
    u.dugIn = false;
    return;
  }
  u.stillTime += dt;
  if (u.stillTime >= DIG_IN_SECONDS) u.dugIn = true;
}

export function updateMovement(sim: Sim, u: Unit, dt: number): void {
  if (u.garrison >= 0) {
    u.speed = 0;
    return;
  }
  const h = handsOn(sim, u.id);
  if (h) (u.isAir ? flyHeli : driveTank)(sim, u, h, dt);
  else if (u.isAir) updateHeli(sim, u, dt);
  else updateGround(sim, u, dt);
  if (u.moving) u.movedAt = sim.time;
}

/** Point the unit is driving to this tick, or null; advances path waypoints. */
function steerGoal(sim: Sim, u: Unit): { x: number; z: number; final: boolean; cap: number } | null {
  if (u.formationTarget) {
    const ft = u.formationTarget;
    const d = Math.hypot(ft.x - u.x, ft.z - u.z);
    // catch up at full speed when far behind the slot, match the group when in place
    const cap = d > 25 ? Infinity : Math.max(ft.speed, d * 0.25);
    // in its slot with the group halted: stand (and turn to face, see updateGround)
    if (ft.speed < 0.1 && d < 3) return null;
    return { x: ft.x, z: ft.z, final: ft.speed < 0.1, cap };
  }
  const path = u.path;
  if (!path) return null;
  // the path finder's cells reach past the edge strip no vehicle may enter: a point in there counts
  // as reached at the strip, or the vehicle would push against the edge for ever
  const lim = MAP_HALF_M - EDGE_MARGIN_M;
  const inside = (v: number) => Math.max(-lim, Math.min(lim, v));
  while (u.pathIdx < path.length - 1) {
    const wx = inside(path[u.pathIdx]![0]);
    const wz = inside(path[u.pathIdx]![1]);
    if (Math.hypot(wx - u.x, wz - u.z) > (u.isInfantry ? 4 : 14)) break;
    u.pathIdx++;
  }
  const x = inside(path[u.pathIdx]![0]);
  const z = inside(path[u.pathIdx]![1]);
  const final = u.pathIdx === path.length - 1;
  if (final && Math.hypot(x - u.x, z - u.z) < (u.isInfantry ? 2.5 : u.isAir ? 25 : 6)) {
    u.path = null;
    sim.pathArrived(u);
    return null;
  }
  return { x, z, final, cap: Infinity };
}

/** Whether the unit can stand and drive on the ground at (x, z). */
export function passable(sim: Sim, u: Unit, x: number, z: number): boolean {
  const c = sim.effectiveCoverAt(x, z);
  const { mobility, amphibious } = u.spec;
  if (c === COVER.WATER && sim.map.onDeck(x, z) && !isOnDestroyedBridgeSpan(sim, x, z)) return true;
  if (c === COVER.ROAD || c === COVER.BRIDGE || coverSpeedFactor(mobility, amphibious, c, sim.map.slopeAt(x, z)) > 0) return true;
  // a short steep bit where the path finder leads across (it looks at the middle of a cell only) is
  // slow going, not a wall: a vehicle stopped there would be sent the same way for ever
  return coverSpeedFactor(mobility, amphibious, c, 0) > 0 && Number.isFinite(sim.map.navCost[sim.map.navClass(mobility, amphibious)][sim.map.nav.cellOf(x, z)]!);
}

/** Nearest ground the unit can drive on, for one that ended up in a river or on a steep bank. */
function wayOut(sim: Sim, u: Unit): { x: number; z: number } | null {
  for (let r = 6; r <= 120; r += 6) {
    const n = Math.max(8, Math.round(r / 3));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const x = u.x + Math.sin(a) * r;
      const z = u.z + Math.cos(a) * r;
      if (passable(sim, u, x, z) && (u.isInfantry || !sim.map.pushOutOfBuildings(x, z, hullRadius(u) * 0.8))) return { x, z };
    }
  }
  return null;
}

function updateGround(sim: Sim, u: Unit, dt: number): void {
  const map = sim.map;
  const startX = u.x;
  const startZ = u.z;
  const order = u.orders[0];
  const noFuel = isOutOfFuel(u);
  if (noFuel) {
    u.speed = 0;
    if (order?.kind === 'move') {
      u.orders.shift();
      u.path = null;
    }
  }
  // an attack-move halts to fight whatever it has in its sights
  const halt = u.immobilized || noFuel || (order?.kind === 'move' && order.aggressive === true && isEngaging(sim, u));
  let goal = halt ? null : steerGoal(sim, u);
  // shoved into the water or onto a bank: crawl back to firm ground first
  const stranded = !passable(sim, u, u.x, u.z);
  if (stranded && !u.immobilized && !noFuel) {
    const out = wayOut(sim, u);
    if (out) {
      goal = { ...out, final: false, cap: 3 };
      u.detourPts = [];
      u.detourBackT = 0;
    }
  }
  if (!goal && u.detourBackT > 0) {
    u.detourBackT = 0;
    if (u.speed < 0) u.speed = 0;
  }
  const backingUp = !u.isInfantry && u.detourBackT > 0;
  const detouring = !backingUp && u.detourPts.length > 0;
  if (detouring && !u.isInfantry) {
    const pts = u.detourPts;
    while (u.detourIdx < pts.length - 1 && Math.hypot(pts[u.detourIdx]![0] - u.x, pts[u.detourIdx]![1] - u.z) < 5) u.detourIdx++;
    const [wx, wz] = pts[u.detourIdx]!;
    if (!goal || sim.time > u.detourUntil || (u.detourIdx === pts.length - 1 && Math.hypot(wx - u.x, wz - u.z) < 5)) {
      u.detourPts = [];
      u.detourStuck = 0;
      u.detourCheckT = 0;
      if (goal && sim.time <= u.detourUntil) u.detourFails = 0;
    } else {
      u.detourCheckT += dt;
      if (u.detourCheckT >= 4) {
        if (Math.hypot(u.x - u.detourRefX, u.z - u.detourRefZ) >= 2) {
          u.detourRefX = u.x;
          u.detourRefZ = u.z;
          u.detourCheckT = 0;
          u.detourFails = 0;
        } else {
          // detour made < 2 m progress in 4 s: drop it and retry, or back up as last resort
          u.detourPts = [];
          u.detourIdx = 0;
          u.detourCheckT = 0;
          u.detourFails++;
          if (u.detourFails >= 2) {
            u.detourBackT = 1.8;
            u.speed = Math.min(u.speed, 0);
            u.detourFails = 0;
            // caught between two corners, each pushing it back to the other: squeeze through
            // (the missions are balanced without it)
            if (!sim.mission) {
              u.squeezeUntil = sim.time + SQUEEZE_S;
              u.squeeze = SQUEEZE;
            }
          } else {
            u.detourStuck = 1;
          }
        }
      }
      if (u.detourPts.length > 0) goal = { x: wx, z: wz, final: false, cap: goal.cap };
    }
  }
  let targetSpeed = 0;
  const cover = map.coverAt(u.x, u.z);
  const onRoad = cover === COVER.ROAD || cover === COVER.BRIDGE;
  const factor = onRoad ? 1 : coverSpeedFactor(u.spec.mobility, u.spec.amphibious, cover, map.slopeAt(u.x, u.z));
  // march pace: an own move order without `fast`, or an explicit speedScale below 0.85, or a formation slot
  const explicitScale = order?.kind === 'move' ? order.speedScale : undefined;
  u.marching = u.formationTarget
    ? u.marching
    : (order?.kind === 'garrison' && order.fast === false) ||
      (order?.kind === 'move' && (order.fast === false || (explicitScale !== undefined && explicitScale < 0.85)));
  const paceScale = explicitScale !== undefined && !u.formationTarget ? explicitScale : u.marching && !u.formationTarget ? MARCH_PACE : 1;
  const maxV = (onRoad ? u.spec.roadSpeed : u.spec.offSpeed * (u.haul ? BASE.haul.fieldPace : 1) * mud(sim, u) * Math.max(factor, 0.15)) * paceScale;

  if (backingUp && goal) {
    u.detourBackT = Math.max(0, u.detourBackT - dt);
    targetSpeed = -4;
    u.wantHeading = null;
  } else if (goal) {
    const dx = goal.x - u.x;
    const dz = goal.z - u.z;
    const dist = Math.hypot(dx, dz);
    // own vehicles close by: steer away from them and keep a gap behind the one in front
    const sep = u.isInfantry ? null : separation(sim, u, goal.final ? dist : Infinity, dt);
    // (not on a bridge: two side by side would steer into the railings and stand there for ever)
    const want = sep && !detouring && dist > 1e-3 && cover !== COVER.BRIDGE ? Math.atan2(dx / dist + sep.sx * 1.5, dz / dist + sep.sz * 1.5) : Math.atan2(dx, dz);
    const err = wrapPi(want - u.heading);
    // wheeled vehicles steer with their speed, tracks and feet pivot
    const pivot = u.spec.mobility === 'wheeled' ? Math.min(1, 0.25 + Math.abs(u.speed) / 5) : 1;
    const turn = u.spec.turnRate * pivot * dt;
    u.heading = wrapPi(u.heading + Math.max(-turn, Math.min(turn, err)));
    targetSpeed = Math.min(maxV, goal.cap);
    if (Math.abs(err) > 0.5) targetSpeed *= u.spec.mobility === 'wheeled' ? 0.45 : 0.2;
    if (goal.final) targetSpeed = Math.min(targetSpeed, Math.sqrt(2 * DECEL * dist) * 0.8);
    if (sep) targetSpeed = Math.min(targetSpeed, sep.cap);
    // pinned down: crawl; a squad dashing for cover on its own only slows (hard pinned it crawls too)
    if (u.isInfantry && u.suppression > 0.7) targetSpeed *= u.seekingCover && u.orders.length === 0 && u.suppression < PINNED ? 0.7 : 0.35;
    u.wantHeading = null;
  } else if (u.wantHeading !== null && !u.immobilized && !noFuel) {
    // halted at the end of a front order: pivot (tracks, feet) or creep round (wheels) to face it
    const err = wrapPi(u.wantHeading - u.heading);
    if (Math.abs(err) < 0.04) u.wantHeading = null;
    else if (u.spec.mobility === 'wheeled') {
      if (Math.abs(err) < 0.5) u.wantHeading = null;
      else u.heading = wrapPi(u.heading + Math.sign(err) * u.spec.turnRate * 0.35 * dt);
    } else u.heading = wrapPi(u.heading + Math.max(-u.spec.turnRate * dt, Math.min(u.spec.turnRate * dt, err)));
  }
  const dv = targetSpeed - u.speed;
  u.speed += Math.max(-DECEL * dt, Math.min(u.spec.accel * dt, dv));
  if (noFuel) u.speed = 0;
  if (u.speed < 0.02 && targetSpeed === 0) u.speed = 0;

  let nx = u.x + Math.sin(u.heading) * u.speed * dt;
  let nz = u.z + Math.cos(u.heading) * u.speed * dt;
  if (!stranded && !passable(sim, u, nx, nz)) {
    // blocked (river bank, cliff): stop here and let the path finder take another way
    nx = u.x;
    nz = u.z;
    u.speed = 0;
    u.detourBackT = 0;
    if (u.path && goal?.final && order?.kind === 'move' && !u.formationTarget && Math.hypot(goal.x - u.x, goal.z - u.z) < 45) {
      // the place itself is on ground it cannot drive on: this is as near as it gets
      u.path = null;
      sim.pathArrived(u);
    } else if (u.path || u.formationTarget) sim.requestRepath(u);
  }
  const ownX = nx;
  const ownZ = nz;
  if (!u.isInfantry) {
    sim.hash.query(nx, nz, 24, (o) => {
      if (o === u || o.isAir || o.isInfantry) return;
      const minD = hullRadius(u) + hullRadius(o) + 1.5;
      const ox = nx - o.x;
      const oz = nz - o.z;
      const d = Math.hypot(ox, oz);
      if (d < minD) {
        // never overlap: both vehicles give way half of the overlap each tick
        const push = d > 1e-3 ? (minD - d) / d : 0;
        if (d > 1e-3) {
          nx += ox * push * 0.5;
          nz += oz * push * 0.5;
        } else {
          nx += (u.id % 2 === 0 ? 1 : -1) * minD * 0.5;
        }
      }
    });
  }
  if (!u.isInfantry) {
    // vehicles never overlap a house: slide along the wall and look for another way round
    const r = houseRadius(sim, u);
    const nxBefore = nx;
    const nzBefore = nz;
    const out = map.pushOutOfBuildings(nx, nz, r);
    if (out) {
      nx = out.x;
      nz = out.z;
      u.speed = Math.min(u.speed, 6);
      if (u.path || u.formationTarget) sim.requestRepath(u);
      if (backingUp) {
        slideAnchor.delete(u);
        if (u.speed < -0.5) {
          u.detourBackT = 0;
          u.speed = 0;
        }
      } else {
        // slide sideways along the wall in the direction of travel (or toward goal if head-on)
        const ox = out.x - nxBefore;
        const oz = out.z - nzBefore;
        const nLen = Math.hypot(ox, oz);
        // no slide close to the goal: there the detour planner finds the way in
        const nearGoal = goal ? Math.hypot(goal.x - startX, goal.z - startZ) < 40 : false;
        if (nLen >= 1e-6 && !nearGoal) {
          const tx = -oz / nLen;
          const tz = ox / nLen;
          const along = (nxBefore - startX) * tx + (nzBefore - startZ) * tz;
          let sign = 0;
          if (Math.abs(along) >= 1e-4) {
            sign = along > 0 ? 1 : -1;
          } else if (goal) {
            const gAlong = (goal.x - startX) * tx + (goal.z - startZ) * tz;
            if (Math.abs(gAlong) >= 1e-4) sign = gAlong > 0 ? 1 : -1;
          }
          if (sign === 0) sign = u.id % 2 === 0 ? 1 : -1;
          const slide = Math.max(Math.abs(u.speed), 2) * dt * sign;
          nx += tx * slide;
          nz += tz * slide;
          const out2 = map.pushOutOfBuildings(nx, nz, r);
          if (out2) {
            nx = out2.x;
            nz = out2.z;
          }
        }
        // count stuck time unless the slide made both single-tick and net progress
        let makingProgress = Math.hypot(nx - startX, nz - startZ) > 0.3 * Math.abs(u.speed) * dt;
        if (makingProgress) {
          const anchor = slideAnchor.get(u);
          if (!anchor) {
            slideAnchor.set(u, { x: nx, z: nz, t: sim.time });
          } else {
            const elapsed = sim.time - anchor.t;
            if (elapsed >= 0.4) {
              if (Math.hypot(nx - anchor.x, nz - anchor.z) < 0.3 * Math.max(Math.abs(u.speed), 2) * elapsed) {
                makingProgress = false;
              } else {
                anchor.x = nx;
                anchor.z = nz;
                anchor.t = sim.time;
              }
            }
          }
        }
        if (!makingProgress) {
          u.detourStuck += dt;
        }
        if (u.detourStuck > 1 && u.detourPts.length === 0 && goal) {
          if (!planDetour(sim, u, nx, nz, goal.x, goal.z, sim.time)) {
            u.detourFails++;
            if (u.detourFails >= 2) {
              u.detourBackT = 1.8;
              u.speed = Math.min(u.speed, 0);
              u.detourFails = 0;
            }
          }
          u.detourStuck = 0;
          slideAnchor.delete(u);
        }
      }
    } else {
      slideAnchor.delete(u);
      u.detourStuck = Math.max(0, u.detourStuck - dt);
      if (u.detourStuck === 0 && u.detourPts.length === 0 && !backingUp) u.detourFails = 0;
    }
  }
  // a neighbour or a wall must not shove the unit off a bridge or a bank
  if (!stranded && !passable(sim, u, nx, nz)) {
    // on a bridge it drives on as if nobody pushed
    const drive = cover === COVER.BRIDGE && passable(sim, u, ownX, ownZ);
    nx = drive ? ownX : startX;
    nz = drive ? ownZ : startZ;
  }
  const lim = MAP_HALF_M - EDGE_MARGIN_M;
  u.x = Math.max(-lim, Math.min(lim, nx));
  u.z = Math.max(-lim, Math.min(lim, nz));
  if (usesFuel(u)) {
    const moved = Math.hypot(u.x - startX, u.z - startZ);
    if (moved > 0) u.fuel = clampFuel(u.fuel - moved * FUEL_PER_M);
  }
  if (backingUp && u.detourBackT === 0) {
    u.speed = Math.max(0, u.speed);
    u.detourStuck = 0;
    if (goal) planDetour(sim, u, u.x, u.z, goal.x, goal.z, sim.time);
    if (u.path || u.formationTarget) sim.requestRepath(u);
  }
  const ground = map.groundY(u.x, u.z);
  // swimming hulls ride low in the water
  u.y = ground < WATER_LEVEL_M - 0.8 && !u.isInfantry ? WATER_LEVEL_M - u.spec.size.hullH * 0.55 : ground;
}

/** Plans a short exact detour starting from a point pushed clear of buildings at the route radius. */
function planDetour(sim: Sim, u: Unit, x: number, z: number, gx: number, gz: number, time: number): boolean {
  const map = sim.map;
  const r = houseRadius(sim, u) + 0.15;
  const start = map.pushOutOfBuildings(x, z, r) ?? { x, z };
  const sameSpot = u.wedgedN > 0 && Math.hypot(u.wedgedX - x, u.wedgedZ - z) < 15;
  // after many vain tries at one spot any way out that leads closer will do (the western campaign is
  // balanced without it: there it would send vehicles out of a dead end straight into the enemy's fire,
  // and a vehicle has to be stuck for longer before it looks for a way to the points after the next one)
  const anyWayOut = !sim.mission || sim.playerSide === 1;
  let route = map.routeAroundBuildings(start.x, start.z, gx, gz, r, anyWayOut && sameSpot && u.wedgedN >= WEDGED_TRIES);
  if (sameSpot && !route?.length && (anyWayOut || u.wedgedN >= WEDGED_TRIES_WEST)) route = wayAhead(sim, u, x, z, gx, gz);
  if (!route || route.length === 0) {
    if (sameSpot) u.wedgedN++;
    else {
      u.wedgedX = x;
      u.wedgedZ = z;
      u.wedgedN = 1;
    }
    return false;
  }
  u.wedgedN = 0;
  u.detourPts = route;
  u.detourIdx = 0;
  u.detourUntil = time + 20;
  u.detourRefX = x;
  u.detourRefZ = z;
  u.detourCheckT = 0;
  return true;
}

/**
 * Way out for a vehicle wedged between houses whose next point is walled in (the path finder's cells
 * are coarse): a route to one of the points after it, and if there is none squeezing through.
 */
function wayAhead(sim: Sim, u: Unit, x: number, z: number, gx: number, gz: number): [number, number][] | null {
  const way = (u.formationTarget ? u.slotPath : u.path) ?? [];
  const at = u.formationTarget ? u.slotPathIdx : u.pathIdx;
  for (const squeeze of [1, SQUEEZE]) {
    const r = hullRadius(u) * 0.8 * squeeze + 0.15;
    const start = sim.map.pushOutOfBuildings(x, z, r) ?? { x, z };
    for (let k = at; k < Math.max(at + 1, Math.min(way.length, at + 6)); k++) {
      const [tx, tz] = k === at ? [gx, gz] : way[k]!;
      const route = sim.map.routeAroundBuildings(start.x, start.z, tx, tz, r);
      if (!route?.length) continue;
      u.squeezeUntil = sim.time + SQUEEZE_S;
      u.squeeze = squeeze;
      if (k > at && u.formationTarget) {
        u.slotPathIdx = k;
        u.slotPathAt = sim.time + SQUEEZE_S;
      } else if (k > at) u.pathIdx = k;
      return route;
    }
  }
  return null;
}

/** Room a hull needs beside a house, m. */
export function houseRadius(sim: Sim, u: Unit): number {
  return hullRadius(u) * 0.8 * (sim.time < u.squeezeUntil ? u.squeeze : 1);
}

/** Radius of the circle a hull takes up on the ground, m. */
export function hullRadius(u: Unit): number {
  return Math.max(u.spec.size.l, u.spec.size.w) * 0.45;
}

/** The gap a column keeps between vehicles, m (centre to centre). */
export const COLUMN_GAP_M = 25;

/**
 * Local steering between vehicles. Returns a push-away vector from friendly vehicles closer than
 * two vehicle lengths (added to the heading wanted), and a speed cap: behind a friendly vehicle
 * that moves the same way the gap is held at COLUMN_GAP_M by slowing; behind a parked one the
 * vehicle slows to a stop just short of it (and after a few seconds creeps past, so one parked
 * vehicle cannot block a street for ever). `goalDist` is the distance left when the point is the
 * final one: a vehicle already at its place is never held back by one that is still arriving.
 */
function separation(sim: Sim, u: Unit, goalDist: number, dt: number): { sx: number; sz: number; cap: number } | null {
  let sx = 0;
  let sz = 0;
  let cap = Infinity;
  let held = false;
  const fx = Math.sin(u.heading);
  const fz = Math.cos(u.heading);
  sim.hash.query(u.x, u.z, 48, (o) => {
    if (o === u || o.isAir || o.isInfantry || o.side !== u.side) return;
    const dx = o.x - u.x;
    const dz = o.z - u.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) {
      sx += u.id % 2 === 0 ? 0.5 : -0.5;
      return;
    }
    const sepR = u.spec.size.l + o.spec.size.l;
    if (d < sepR) {
      const w = (sepR - d) / sepR;
      sx -= (dx / d) * w;
      sz -= (dz / d) * w;
    }
    const ahead = (dx * fx + dz * fz) / d;
    if (ahead < 0.5 || d > 45) return;
    const side = Math.abs(dx * fz - dz * fx);
    if (side > (u.spec.size.w + o.spec.size.w) * 0.5 + 4) return;
    const same = Math.cos(o.heading - u.heading) > 0.3;
    if (o.speed > 0.8 && same) {
      // the unit in front moves our way: keep the column gap
      cap = Math.min(cap, Math.max(0, o.speed + (d - COLUMN_GAP_M) * 0.5));
    } else if (o.speed <= 0.8) {
      const stop = hullRadius(u) + hullRadius(o) + 4;
      if (goalDist > d) {
        held = true;
        cap = Math.min(cap, Math.max(0, (d - stop) * 0.5));
      }
    }
  });
  u.blockedT = held && cap < 0.5 ? u.blockedT + dt : 0;
  if (u.blockedT > 4) cap = Math.max(cap, 1.5);
  return sx === 0 && sz === 0 && cap === Infinity ? null : { sx, sz, cap };
}

function updateHeli(sim: Sim, u: Unit, dt: number): void {
  const map = sim.map;
  const goal = steerGoal(sim, u);
  let targetSpeed = 0;
  if (goal) {
    const dx = goal.x - u.x;
    const dz = goal.z - u.z;
    const dist = Math.hypot(dx, dz);
    const err = wrapPi(Math.atan2(dx, dz) - u.heading);
    const turn = u.spec.turnRate * dt;
    u.heading = wrapPi(u.heading + Math.max(-turn, Math.min(turn, err)));
    targetSpeed = Math.min(u.spec.roadSpeed, Math.sqrt(2 * 3 * dist)) * (Math.abs(err) > 0.8 ? 0.4 : 1);
  }
  // hover to guide a missile
  if (u.weapons.some((w) => w.guiding >= 0)) targetSpeed = 0;
  const dv = targetSpeed - u.speed;
  u.speed += Math.max(-u.spec.accel * dt, Math.min(u.spec.accel * dt, dv));
  const lim = MAP_HALF_M - EDGE_MARGIN_M;
  u.x = Math.max(-lim, Math.min(lim, u.x + Math.sin(u.heading) * u.speed * dt));
  u.z = Math.max(-lim, Math.min(lim, u.z + Math.cos(u.heading) * u.speed * dt));

  const landing = u.rearmLeft > 0;
  let wantAlt = 0;
  if (!landing) {
    // clear the ground (and canopy) under and ahead of the rotor
    const ahead = Math.max(80, u.speed * 4);
    let clearance = map.heightAt(u.x, u.z);
    for (const k of [0.5, 1]) {
      const ax = u.x + Math.sin(u.heading) * ahead * k;
      const az = u.z + Math.cos(u.heading) * ahead * k;
      clearance = Math.max(clearance, map.heightAt(ax, az) + (map.coverAt(ax, az) === COVER.FOREST ? 17 : 0));
    }
    wantAlt = Math.max(clearance, WATER_LEVEL_M) + (u.spec.flightAlt ?? 35);
  } else {
    wantAlt = map.heightAt(u.x, u.z);
  }
  const climb = Math.max(-6 * dt, Math.min(9 * dt, wantAlt - u.y));
  u.y = Math.max(map.heightAt(u.x, u.z), u.y + climb);
  u.altitude = u.y - map.heightAt(u.x, u.z);
}

export function wrapPi(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
