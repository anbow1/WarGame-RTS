// Mapping from abstract player force roles to concrete faction package ids.

import type { PlayerRole } from './types';

export const PLAYER_PKG: Record<PlayerRole, Record<'pl' | 'nato', string>> = {
  tank: { pl: 'p-tank', nato: 'n-tank' },
  ifv: { pl: 'p-ifv', nato: 'n-ifv' },
  truck: { pl: 'p-truck', nato: 'n-truck' },
  mortar: { pl: 'p-mortar', nato: 'n-mortar' },
  supply: { pl: 'p-supply', nato: 'n-supply' },
  aa: { pl: 'p-aa', nato: 'n-aa' },
  aaTeam: { pl: 'p-aainf', nato: 'n-aainf' },
};
