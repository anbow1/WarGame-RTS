// Western coalition helpers: side 0 may combine Poland and NATO in a skirmish while keeping a
// single main faction (`sim.factions[0]`) for airstrikes, drones and bombs.

import { ALLIED_START, type Faction, FACTION_NAME, FACTION_SHORT, type Package, packagesFor, type Side, START_FORCE, type UnitKey } from '../config';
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

/** Western unit keys appearing in exactly one army's shop packages (units or passengers). */
const WEST_KEY_ARMY: Partial<Record<UnitKey, Faction>> = (() => {
  const seen = new Map<UnitKey, Faction | 'both'>();
  for (const faction of ['pl', 'nato'] as const) {
    for (const pkg of packagesFor(faction)) {
      for (const key of [...pkg.units, ...pkg.passengers]) {
        const prev = seen.get(key);
        if (!prev) seen.set(key, faction);
        else if (prev !== faction) seen.set(key, 'both');
      }
    }
  }
  const out: Partial<Record<UnitKey, Faction>> = {};
  for (const [key, owner] of seen) if (owner !== 'both') out[key] = owner;
  return out;
})();

/** Which army a unit of `side` belongs to (falls back to the main army for shared or unknown keys). */
export function armyOf(sim: Sim, side: Side, key: UnitKey): Faction {
  if (!allyOf(sim, side)) return sim.factions[side];
  return WEST_KEY_ARMY[key] ?? sim.factions[side];
}

/** Display name of a side, naming the western coalition when both armies fight together. */
export function sideName(main: Faction, ally?: Faction | null): string {
  return resolveAlly(main, ally) ? 'Polska i NATO' : FACTION_NAME[main];
}

/** Short label of a side for the score bar. */
export function sideShort(main: Faction, ally?: Faction | null): string {
  return resolveAlly(main, ally) ? 'PL+NATO' : FACTION_SHORT[main];
}

/** Parses a western skirmish menu selection into main faction and optional ally. */
export function parseWestChoice(value: string): { main: 'pl' | 'nato'; ally: Faction | null } {
  if (value === 'pl+nato') return { main: 'pl', ally: 'nato' };
  if (value === 'nato') return { main: 'nato', ally: null };
  return { main: 'pl', ally: null };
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
