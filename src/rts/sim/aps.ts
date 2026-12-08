// Active protection (ASOP, like Trophy): a vehicle with charges left shoots down an incoming
// guided missile or rocket grenade just before it reaches the hull. Kinetic rounds, autocannon
// rounds and top-attack rounds are not stopped.

import type { Round } from '../config';
import { wrapPi } from './movement';
import type { Sim } from './sim';
import type { Unit } from './unit';

/** the round is destroyed this far (m) from the hull */
const STANDOFF_M = 3;
/** fragments of the intercepted round and the countermeasure: radius (m) where nearby squads are suppressed */
const FRAGMENT_RADIUS_M = 25;
const FRAGMENT_SUPPRESSION = 0.2;

/**
 * Called when `round` is about to hit `u` at (hx, hy, hz) flying along the unit vector (dx, dy, dz).
 * Returns true when it was shot down (one charge used, event and message emitted).
 */
export function tryApsIntercept(sim: Sim, round: Round, u: Unit, shooterSide: number, hx: number, hy: number, hz: number, dx: number, dy: number, dz: number): boolean {
  const aps = u.spec.aps;
  if (!aps || u.apsLeft <= 0 || !round.apsKillable || round.topAttack) return false;
  // arc: the incoming round must come from inside the covered sector (centred on the hull's front)
  if (aps.arc < Math.PI * 2 - 1e-6) {
    const from = Math.atan2(-dx, -dz);
    if (Math.abs(wrapPi(from - u.heading)) > aps.arc / 2) return false;
  }
  if (sim.rng.next() >= aps.chance) return false;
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
  sim.message(u.side, 'ASOP przechwycił pocisk');
  if (shooterSide !== u.side) sim.message(shooterSide, 'Pocisk zestrzelony przez ASOP');
  return true;
}
