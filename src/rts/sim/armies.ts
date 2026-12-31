// Western coalition helpers: side 0 may combine Poland and NATO in a skirmish while keeping a
// single main faction (`sim.factions[0]`) for names, airstrikes, drones and voices.

import { ALLIED_START, type Faction, type Package, packagesFor, type Side, START_FORCE } from '../config';
import type { Sim } from './sim';

/** Returns a valid western ally for `main`, or null when the pairing is disallowed. */
export function resolveAlly(main: Faction, ally?: Faction | null): Faction | null {
  if (!ally || ally === 'ru' || main === 'ru' || ally === main) return null;
  return ally === 'pl' || ally === 'nato' ? ally : null;
}

/** Active ally faction for `side` (only side 0 in a skirmish may have one). */
export function allyOf(sim: Sim, side: Side): Faction | null {
  if (side !== 0 || sim.mission) return null;
  return resolveAlly(sim.factions[0], sim.ally);
}

/** Shop packages available to `side`: main army first, then its ally. */
export function packagesOf(sim: Sim, side: Side): Package[] {
  const main = packagesFor(sim.factions[side]);
  const ally = allyOf(sim, side);
  return ally ? [...main, ...packagesFor(ally)] : main;
}

/** Opening force for `side`: the shared coalition list when side 0 has an ally. */
export function startForceOf(sim: Sim, side: Side): Package[] {
  return allyOf(sim, side) ? ALLIED_START : START_FORCE[sim.factions[side]];
}
