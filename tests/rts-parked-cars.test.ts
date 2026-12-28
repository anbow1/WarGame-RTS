import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { GameMap } from '../src/rts/map/gameMap';
import { KERB_OFFSET_M, placeParkedCars } from '../src/rts/map/carPlacement';
import { carDensity } from '../src/rts/render/parkedCars';
import { decalBudget } from '../src/rts/render/decals';

describe('parked cars', () => {
  const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

  it('lines the town streets, clear of houses, roads and each other, the same every time', () => {
    const cars = placeParkedCars(map, carDensity('high'));
    expect(cars.length).toBeGreaterThan(40);
    expect(cars.length).toBeLessThan(1500);
    expect(placeParkedCars(map, carDensity('high'))).toEqual(cars);
    for (const c of cars) {
      expect(map.buildingAt(c.x, c.z, 0.5)).toBe(-1);
      expect(map.heightAt(c.x, c.z)).toBeGreaterThan(0.5);
    }
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        expect(Math.hypot(cars[i]!.x - cars[j]!.x, cars[i]!.z - cars[j]!.z)).toBeGreaterThan(5);
      }
    }
    // parked at the kerb: on the asphalt (street half width 3.5 m), clear of the centre line
    expect(KERB_OFFSET_M + 0.95).toBeLessThan(4.5);
    expect(KERB_OFFSET_M - 0.95).toBeGreaterThan(2);
  });

  it('puts fewer cars on the lower presets', () => {
    const high = placeParkedCars(map, carDensity('high')).length;
    const minimal = placeParkedCars(map, carDensity('minimal')).length;
    expect(minimal).toBeLessThan(high / 2);
  });
});

describe('ground decal budget', () => {
  it('keeps only a few flat craters and scorch marks on the minimal preset (iPad 7)', () => {
    const min = decalBudget('minimal');
    expect(min.tracks).toBe(0);
    expect(min.relief).toBe(false);
    expect(min.craters).toBeLessThan(decalBudget('low').craters);
    expect(min.scorch).toBeLessThan(decalBudget('low').scorch);
    expect(decalBudget('high').tracks).toBeGreaterThan(decalBudget('low').tracks);
  });
});
