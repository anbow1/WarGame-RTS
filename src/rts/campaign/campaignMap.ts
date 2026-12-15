// Fixed campaign map layout: one river town (Mostki) and eleven surrounding settlements.

import type { MapLayout } from './types';

export const CAMPAIGN_LAYOUT: MapLayout = {
  seed: 2025,
  settlements: [
    { name: 'Mostki', z: 0, dxRiver: 0, r: 550, kind: 'town' },
    { name: 'Lipnik', z: 300, dxRiver: -2600, r: 300, kind: 'smallTown' },
    { name: 'Grabowo', z: -1300, dxRiver: -900, r: 200, kind: 'village' },
    { name: 'Kamionka', z: 1300, dxRiver: -900, r: 200, kind: 'village' },
    { name: 'Borowa', z: -2600, dxRiver: -1300, r: 180, kind: 'village' },
    { name: 'Rudnik', z: 2600, dxRiver: -1300, r: 180, kind: 'village' },
    { name: 'Wólka', z: 1900, dxRiver: -3100, r: 150, kind: 'village' },
    { name: 'Stara Wieś', z: -3200, dxRiver: -3000, r: 140, kind: 'village' },
    { name: 'Olszyny', z: -1500, dxRiver: 1500, r: 220, kind: 'smallTown' },
    { name: 'Zalesie', z: 1600, dxRiver: 1800, r: 200, kind: 'village' },
    { name: 'Jodłówka', z: 0, dxRiver: 2900, r: 170, kind: 'village' },
    { name: 'Wierzbno', z: 3300, dxRiver: 2600, r: 140, kind: 'village' },
  ],
  entries: [
    { side: 0, z: -1200 },
    { side: 0, z: 1200 },
    { side: 1, z: -1200 },
    { side: 1, z: 1200 },
  ],
  // mission 3: the convoy road from the west entry Z1 (z = -1200) south-east to Stara Wieś
  extraRoads: [{ fromEntry: 0, toSite: 'Stara Wieś' }],
};
