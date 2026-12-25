// Mapping from abstract player force roles to concrete faction package ids.

import { type Faction, PACKAGES, type Package, type Side, type UnitKey } from '../config';
import type { ForceDef, PlayerRole, WestFaction } from './types';

export const PLAYER_PKG: Record<PlayerRole, Record<Faction, string>> = {
  tank: { pl: 'p-tank', nato: 'n-tank', ru: 'r-tank2' },
  ifv: { pl: 'p-ifv', nato: 'n-ifv', ru: 'r-ifv' },
  truck: { pl: 'p-truck', nato: 'n-truck', ru: 'r-truck' },
  mortar: { pl: 'p-mortar', nato: 'n-mortar', ru: 'r-mortar' },
  supply: { pl: 'p-supply', nato: 'n-supply', ru: 'r-supply' },
  aa: { pl: 'p-aa', nato: 'n-aa', ru: 'r-aa' },
  aaTeam: { pl: 'p-aainf', nato: 'n-aainf', ru: 'r-aainf' },
  engineers: { pl: 'p-eng', nato: 'n-eng', ru: 'r-eng' },
};

/** The faction fighting on `side` of a mission (the east is always Russia). */
export function factionOnSide(side: Side, west: WestFaction): Faction {
  return side === 1 ? 'ru' : west;
}

/**
 * Resolves a ForceDef into its package (if any), unit keys, and passengers. `west` picks between the
 * Polish and NATO variants; `roleFaction` is the player's faction, whose packages the roles stand for.
 */
export function resolveForceSpec(
  force: ForceDef,
  west: WestFaction,
  roleFaction: Faction = west,
): { pkg: Package | null; units: UnitKey[]; passengers: UnitKey[] } {
  const pkgId = force.role
    ? PLAYER_PKG[force.role][roleFaction]
    : force.pkgFor
      ? force.pkgFor[west]
      : force.pkg;
  const explicitPassengers = force.passengersFor ? force.passengersFor[west] : force.passengers;
  if (pkgId) {
    const pkg = PACKAGES.find((p) => p.id === pkgId);
    if (!pkg) throw new Error(`mission: unknown package ${pkgId}`);
    return { pkg, units: pkg.units, passengers: explicitPassengers ?? pkg.passengers };
  }
  const units = force.unitsFor ? force.unitsFor[west] : (force.units ?? []);
  return { pkg: null, units, passengers: explicitPassengers ?? [] };
}
