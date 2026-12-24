// Night, rain and fog as conditions of the battle (sim/weatherRules.ts).
import { beforeAll, describe, expect, it } from 'vitest';
import { GameMap } from '../src/rts/map/gameMap';
import { launchFpvDrone } from '../src/rts/sim/drones';
import { orderFireMission } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';
import { detectionRange } from '../src/rts/sim/spotting';
import { canAimInWeather, droneSight, isLit, parseWeather, WEATHER_RULES } from '../src/rts/sim/weatherRules';

let map: GameMap;
let at: { x: number; z: number };

beforeAll(() => {
  map = new GameMap(2025);
  at = map.alongEntryRoad(map.entries[0]!, 900);
});

function pair(weather: Parameters<Sim['setWeather']>[0]) {
  const sim = new Sim(map, 5, ['pl', 'ru']);
  sim.setWeather(weather);
  sim.time = 100;
  const eye = sim.spawn('plAaInf', 0, at.x, at.z, 0); // no thermal sight
  const tank = sim.spawn('k2', 0, at.x + 20, at.z, 0); // thermal sight
  const target = sim.spawn('t90m', 1, at.x + 900, at.z, 0);
  return { sim, eye, tank, target };
}

describe('weather rules', () => {
  it('leaves clear days exactly as they were', () => {
    for (const id of ['storm', 'fair', 'dusk'] as const) {
      expect(WEATHER_RULES[id].on).toBe(false);
      const a = pair('storm');
      const b = pair(id);
      expect(detectionRange(b.sim, b.eye, b.target)).toBe(detectionRange(a.sim, a.eye, a.target));
    }
  });

  it('shortens sight by eye more than by thermal sight', () => {
    const day = pair('storm');
    for (const id of ['rain', 'fog', 'night'] as const) {
      const w = pair(id);
      const eye = detectionRange(w.sim, w.eye, w.target) / detectionRange(day.sim, day.eye, day.target);
      const tank = detectionRange(w.sim, w.tank, w.target) / detectionRange(day.sim, day.tank, day.target);
      expect(eye).toBeLessThan(0.7);
      expect(tank).toBeGreaterThan(eye);
      expect(tank).toBeLessThan(1);
      expect(droneSight(w.sim, 700, false, at.x, at.z)).toBeLessThan(700);
    }
  });

  it('a gunner without a thermal sight cannot aim beyond the darkness, unless the target shows itself', () => {
    const { sim, eye, tank, target } = pair('night');
    expect(canAimInWeather(sim, eye, target, 900)).toBe(false);
    expect(canAimInWeather(sim, tank, target, 3000)).toBe(true);
    target.firedAt = sim.time - 1;
    expect(canAimInWeather(sim, eye, target, 900)).toBe(true);
    expect(detectionRange(sim, eye, target)).toBeGreaterThan(1500);
  });

  it('an illumination round lights the ground under it for a while', () => {
    const sim = new Sim(map, 5, ['pl', 'ru']);
    sim.setWeather('night');
    const rak = sim.spawn('rak', 0, at.x, at.z, 0);
    const x = at.x + 2500;
    expect(orderFireMission(sim, [rak], x, at.z, false, 1, { light: true })).toBe(1);
    const ammo = rak.weapons[0]!.ammo;
    for (let i = 0; i < 30 * 40 && sim.flares.length === 0; i++) sim.step();
    expect(sim.flares.length).toBe(1);
    expect(rak.weapons[0]!.ammo).toBe(ammo - 1);
    expect(isLit(sim, x, at.z)).toBe(true);
    expect(droneSight(sim, 700, false, x, at.z)).toBe(700);
    for (let i = 0; i < 30 * 50; i++) sim.step();
    expect(isLit(sim, x, at.z)).toBe(false);
  });

  it('mud slows wheels more than tracks off the road', () => {
    expect(WEATHER_RULES.rain.mudWheels).toBeLessThan(WEATHER_RULES.rain.mudTracks);
    expect(WEATHER_RULES.night.mudWheels).toBe(1);
  });

  it('FPV pilots miss more often in fog', () => {
    const hits = (id: 'storm' | 'fog') => {
      let n = 0;
      for (let k = 0; k < 24; k++) {
        const sim = new Sim(map, 100 + k, ['pl', 'ru']);
        sim.setWeather(id);
        const sq = sim.spawn('plInf', 0, at.x, at.z, 0);
        const t = sim.spawn('kamaz', 1, at.x + 500, at.z, 0);
        t.visibleTo[0] = true;
        launchFpvDrone(sim, sq, t.x, t.z, t.id);
        for (let i = 0; i < 30 * 40 && sim.drones.length > 0; i++) {
          t.lastSpotted[0] = sim.time;
          sim.step();
        }
        if (!t.alive || t.hp < 1) n++;
      }
      return n;
    };
    expect(hits('fog')).toBeLessThan(hits('storm'));
  });

  it('knows its names and falls back to the storm front', () => {
    expect(parseWeather('night')).toBe('night');
    expect(parseWeather('snow')).toBe('storm');
    expect(parseWeather('toString')).toBe('storm');
    expect(parseWeather(null)).toBe('storm');
  });
});
