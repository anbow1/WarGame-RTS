import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/rts/map/gameMap';
import { onAnyRoad } from '../src/rts/map/mapgen';
import { allTreeSites, ROAD_HALF_WIDTH_M } from '../src/rts/map/treePlacement';

describe('tree placement', () => {
  for (const seed of [2025, 7]) {
    it(`keeps trees off buildings and roads (seed ${seed})`, () => {
      const map = new GameMap(seed);
      const trees = allTreeSites(map);
      expect(trees.length).toBeGreaterThan(1000);
      let nearBuilding = 0;
      for (const t of trees) {
        for (const b of map.buildings) {
          if (Math.abs(t.x - b.x) > 60 || Math.abs(t.z - b.z) > 60) continue;
          const dx = t.x - b.x;
          const dz = t.z - b.z;
          const c = Math.cos(b.rot);
          const s = Math.sin(b.rot);
          const lx = Math.abs(dx * c - dz * s);
          const lz = Math.abs(dx * s + dz * c);
          // footprint + 2 m (the placement keeps 3 m)
          expect(lx <= b.w / 2 + 2 && lz <= b.d / 2 + 2, `tree at ${t.x.toFixed(1)},${t.z.toFixed(1)} inside building at ${b.x.toFixed(1)},${b.z.toFixed(1)}`).toBe(false);
          if (lx <= b.w / 2 + 12 && lz <= b.d / 2 + 12) nearBuilding++;
        }
        expect(onAnyRoad(map.roads, t.x, t.z, ROAD_HALF_WIDTH_M), `tree at ${t.x.toFixed(1)},${t.z.toFixed(1)} on a road`).toBe(false);
      }
      // sanity: the check really looks at trees around buildings (gardens exist)
      expect(nearBuilding).toBeGreaterThan(0);
    }, 120_000);
  }
});
