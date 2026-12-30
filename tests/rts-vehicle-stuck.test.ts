import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { SIM_HZ } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { orderMove } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';

describe('wheeled vehicle stuck against house', () => {
  it('clears the house along the campaign road and keeps driving east', () => {
    const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
    const sim = new Sim(map, CAMPAIGN_LAYOUT.seed, ['pl', 'ru']);
    const u = sim.spawn('rosomak', 0, -2930, 303, Math.PI / 2);
    orderMove(sim, [u], -1666, 515, { fast: true, aggressive: true });

    for (let i = 0; i < 90 * SIM_HZ; i++) {
      sim.step();
      sim.events.length = 0;
    }

    expect(u.x).toBeGreaterThan(-2600);
  }, 20000);
});

describe('vehicle on a short steep slope', () => {
  // the path finder looks at the slope in the middle of a 32 m cell; a steeper spot inside one used to
  // stop the vehicle, and every new path led over the same spot
  it.each([
    ['bmp2m', -52, -1085, -462, -1389],
    ['bmp2m', 27, -1190, -427, -1446],
    ['bmp2m', -248, -1084, -781, -1616],
  ] as const)('%s at %i, %i drives on', (key, x, z, tx, tz) => {
    const sim = new Sim(steep(), 1, ['pl', 'ru']);
    const u = sim.spawn(key, 1, x, z, -2.2);
    orderMove(sim, [u], tx, tz);
    for (let i = 0; i < 60 * SIM_HZ; i++) {
      sim.step();
      sim.events.length = 0;
    }
    expect(Math.hypot(u.x - x, u.z - z)).toBeGreaterThan(150);
  });

  it('a route along the very edge of the map does not hold vehicles there', () => {
    const map = new GameMap(2025);
    const sim = new Sim(map, 1, ['pl', 'ru']);
    const us = [0, 1, 2].map((k) => sim.spawn('borsuk', 0, -3936, -1850 - k * 14, -2.9));
    for (const u of us) {
      orderMove(sim, [u], -3606, -1646);
      // the waypoints that held up whole columns in a test battle
      u.path = [[-3952, -1936], [-3920, -1904], [-3952, -1776], [u.path!.at(-1)![0], u.path!.at(-1)![1]]];
      u.pathIdx = 0;
    }
    for (let i = 0; i < 90 * SIM_HZ; i++) {
      sim.step();
      sim.events.length = 0;
    }
    for (const u of us) expect(Math.hypot(u.x + 3606, u.z + 1646)).toBeLessThan(80);
  }, 20000);

  it('two tanks side by side on a bridge do not wedge each other', () => {
    const map = new GameMap(2025);
    const sim = new Sim(map, 1, ['pl', 'ru']);
    const a = sim.spawn('m1a2pl', 0, 820.9947, -2888.0001, 1.3637);
    const b = sim.spawn('m1a2pl', 0, 814.5597, -2895.9996, 2.1234);
    expect(map.coverAt(a.x, a.z)).toBe(COVER.BRIDGE);
    orderMove(sim, [a], 1633, -1958);
    orderMove(sim, [b], 1561, -2091);
    a.path = [[880, -2896], [1648, -2160], [1633, -1958]];
    b.path = [[880, -2896], [1552, -2128], [1561, -2091]];
    for (let i = 0; i < 40 * SIM_HZ; i++) {
      sim.step();
      sim.events.length = 0;
    }
    for (const u of [a, b]) expect(Math.hypot(u.x - 818, u.z + 2892)).toBeGreaterThan(100);
  }, 20000);

  it('a goal on ground too steep to drive on ends the move beside it', () => {
    const map = new GameMap(2025);
    const sim = new Sim(map, 1, ['pl', 'ru']);
    const u = sim.spawn('jelczS', 0, -1560, -747, 1.37);
    orderMove(sim, [u], -1504.7, -736);
    for (let i = 0; i < 60 * SIM_HZ; i++) {
      sim.step();
      sim.events.length = 0;
    }
    expect(u.orders).toHaveLength(0);
    expect(u.path).toBeNull();
    expect(Math.hypot(u.x + 1504.7, u.z + 736)).toBeLessThan(60);
  }, 20000);

  it('a vehicle caught between two house corners squeezes through, and so does the truck behind it', () => {
    const sim = new Sim(new GameMap(2025), 5, ['pl', 'ru']);
    sim.spawn('t90m', 1, 3500, 3500, 0);
    const pair = [sim.spawn('borsuk', 0, -380, -429, 1.94), sim.spawn('jelczS', 0, -392, -424, 1.87)];
    for (const u of pair) orderMove(sim, [u], 100, -714);
    for (let i = 0; i < 60 * SIM_HZ; i++) {
      sim.step();
      sim.events.length = 0;
    }
    for (const u of pair) expect(u.x).toBeGreaterThan(-345);
  }, 20000);

  it('deep water still stops what cannot swim', () => {
    const map = steep();
    const sim = new Sim(map, 1, ['pl', 'ru']);
    const z = 700;
    const x = map.river.x(z);
    const u = sim.spawn('t72b3m', 1, x + map.river.halfWidth(z) + 40, z, -Math.PI / 2);
    u.path = [[x - 200, z]];
    for (let i = 0; i < 30 * SIM_HZ; i++) {
      sim.step();
      sim.events.length = 0;
      expect(map.coverAt(u.x, u.z)).not.toBe(COVER.WATER);
    }
  });
});

let steepMap: GameMap | null = null;
function steep(): GameMap {
  return (steepMap ??= new GameMap(42));
}
