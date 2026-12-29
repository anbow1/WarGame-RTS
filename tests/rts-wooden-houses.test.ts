import { describe, expect, it } from 'vitest';
import { fuelStations, houseStuff, placeHouses } from '../src/rts/map/housePlacement';
import { GameMap } from '../src/rts/map/gameMap';
import { HOUSE_CATALOG } from '../src/rts/most/map';

describe('wooden houses and filling stations', () => {
  for (const seed of [42, 2025]) {
    it(`map ${seed}: some farmhouses and barns are of wood, every town has one station`, () => {
      const map = new GameMap(seed);
      const placed = placeHouses(map, HOUSE_CATALOG);
      expect(placeHouses(map, HOUSE_CATALOG).map((h) => h.variant?.name)).toEqual(placed.map((h) => h.variant?.name));
      const stations = fuelStations(map);
      const towns = map.settlements.filter((s) => s.kind === 'town' || s.kind === 'smallTown').length;
      expect(stations.size).toBeGreaterThan(0);
      expect(stations.size).toBeLessThanOrEqual(towns);
      const count = { brick: 0, wood: 0, fuel: 0 };
      placed.forEach((h, i) => {
        const stuff = houseStuff(h.variant?.name);
        count[stuff]++;
        const kind = map.buildings[i]!.kind;
        // town houses, blocks and churches stay of brick
        if (stuff === 'wood') expect([0, 1]).toContain(kind);
        expect(stuff === 'fuel').toBe(stations.has(i));
      });
      expect(count.wood).toBeGreaterThan(50);
      expect(count.brick).toBeGreaterThan(count.wood);
    }, 30000);
  }
});
