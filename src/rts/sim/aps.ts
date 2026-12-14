// Active protection (ASOP, like Trophy): a vehicle with charges left shoots down an incoming
// guided missile, rocket grenade, or shallow-diving FPV drone just before it reaches the hull.
// Kinetic rounds, autocannon rounds, top-attack rounds and steep top-down dives (> 60°) are not stopped.

import type { Round } from '../config';
import { wrapPi } from './movement';
import type { Sim } from './sim';
import type { Unit } from './unit';

/** the round is destroyed this far (m) from the hull */
const STANDOFF_M = 3;
/** fragments of the intercepted round and the countermeasure: radius (m) where nearby squads are suppressed */
const FRAGMENT_RADIUS_M = 25;
const FRAGMENT_SUPPRESSION = 0.2;
/** FPV drones diving steeper than 60° from horizontal are outside ASOP elevation coverage. */
const FPV_MAX_DIVE_RAD = Math.PI / 3;
const FPV_INTERCEPT_CHANCE = 0.6;

function canEngageArc(u: Unit, arc: number, dx: number, dz: number): boolean {
  if (arc >= Math.PI * 2 - 1e-6) return true;
  const from = Math.atan2(-dx, -dz);
  return Math.abs(wrapPi(from - u.heading)) <= arc / 2;
}

function commitApsIntercept(
  sim: Sim,
  u: Unit,
  attackerSide: number,
  hx: number,
  hy: number,
  hz: number,
  dx: number,
  dy: number,
  dz: number,
  chance: number,
  ownerMsg: string,
  attackerMsg: string,
): boolean {
  if (sim.rng.next() >= chance) return false;
  u.apsLeft--;
  const x = hx - dx * STANDOFF_M;
  const y = hy - dy * STANDOFF_M;
  const z = hz - dz * STANDOFF_M;
  sim.emit({ t: 'aps', x, y, z, unitId: u.id });
  sim.hash.query(x, z, FRAGMENT_RADIUS_M, (n) => {
    if (!n.isInfantry || !n.alive) return;
    const d = Math.hypot(n.x - x, n.z - z);
    if (d < FRAGMENT_RADIUS_M) n.suppression = Math.min(1, n.suppression + FRAGMENT_SUPPRESSION * (1 - d / FRAGMENT_RADIUS_M));
  });
  sim.message(u.side, ownerMsg);
  if (attackerSide !== u.side) sim.message(attackerSide, attackerMsg);
  return true;
}

/**
 * Called when `round` is about to hit `u` at (hx, hy, hz) flying along the unit vector (dx, dy, dz).
 * Returns true when it was shot down (one charge used, event and message emitted).
 */
export function tryApsIntercept(sim: Sim, round: Round, u: Unit, shooterSide: number, hx: number, hy: number, hz: number, dx: number, dy: number, dz: number): boolean {
  const aps = u.spec.aps;
  if (!aps || u.apsLeft <= 0 || !round.apsKillable || round.topAttack) return false;
  if (!canEngageArc(u, aps.arc, dx, dz)) return false;
  return commitApsIntercept(sim, u, shooterSide, hx, hy, hz, dx, dy, dz, aps.chance, 'ASOP przechwycił pocisk', 'Pocisk zestrzelony przez ASOP');
}

/**
 * Called when an FPV drone is about to hit `u` at (hx, hy, hz) flying along the unit vector (dx, dy, dz).
 * Steep top-down dives (> 60° from horizontal) are not stopped.
 */
export function tryApsInterceptDrone(sim: Sim, u: Unit, droneSide: number, hx: number, hy: number, hz: number, dx: number, dy: number, dz: number): boolean {
  const aps = u.spec.aps;
  if (!aps || u.apsLeft <= 0 || u.side === droneSide) return false;
  if (Math.atan2(-dy, Math.hypot(dx, dz)) > FPV_MAX_DIVE_RAD) return false;
  if (!canEngageArc(u, aps.arc, dx, dz)) return false;
  return commitApsIntercept(sim, u, droneSide, hx, hy, hz, dx, dy, dz, FPV_INTERCEPT_CHANCE, 'ASOP przechwycił drona', 'Dron zestrzelony przez ASOP');
}
