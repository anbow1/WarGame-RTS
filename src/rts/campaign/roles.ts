// Mapping from abstract player force roles to concrete faction package ids.

import { PACKAGES, type Package, type UnitKey } from '../config';
import type { ForceDef, PlayerRole } from './types';

export const PLAYER_PKG: Record<PlayerRole, Record<'pl' | 'nato', string>> = {
  tank: { pl: 'p-tank', nato: 'n-tank' },
  ifv: { pl: 'p-ifv', nato: 'n-ifv' },
  truck: { pl: 'p-truck', nato: 'n-truck' },
  mortar: { pl: 'p-mortar', nato: 'n-mortar' },
  supply: { pl: 'p-supply', nato: 'n-supply' },
  aa: { pl: 'p-aa', nato: 'n-aa' },
  aaTeam: { pl: 'p-aainf', nato: 'n-aainf' },
};

/** Resolves a ForceDef for `playerFaction` into its package (if any), unit keys, and passengers. */
export function resolveForceSpec(
  force: ForceDef,
  playerFaction: 'pl' | 'nato',
): { pkg: Package | null; units: UnitKey[]; passengers: UnitKey[] } {
  const pkgId = force.role
    ? PLAYER_PKG[force.role][playerFaction]
    : force.pkgFor
      ? force.pkgFor[playerFaction]
      : force.pkg;
  const explicitPassengers = force.passengersFor ? force.passengersFor[playerFaction] : force.passengers;
  if (pkgId) {
    const pkg = PACKAGES.find((p) => p.id === pkgId);
    if (!pkg) throw new Error(`mission: unknown package ${pkgId}`);
    return { pkg, units: pkg.units, passengers: explicitPassengers ?? pkg.passengers };
  }
  const units = force.unitsFor ? force.unitsFor[playerFaction] : (force.units ?? []);
  return { pkg: null, units, passengers: explicitPassengers ?? [] };
}
