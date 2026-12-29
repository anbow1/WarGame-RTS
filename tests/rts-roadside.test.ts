import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/rts/map/gameMap';
import { POLE_LOW_WIRE_M, POLE_SAG, POLE_SPAN_MAX_M, placeRoadside, ROADSIDE_MODELS } from '../src/rts/map/roadsidePlacement';

const toRoad = (map: GameMap, x: number, z: number) => {
  let d = Infinity;
  for (const r of map.roads) {
    for (let i = 1; i < r.length; i++) {
      const [ax, az] = r[i - 1]!;
      const [bx, bz] = r[i]!;
      if (Math.min(ax, bx) - 20 > x || Math.max(ax, bx) + 20 < x || Math.min(az, bz) - 20 > z || Math.max(az, bz) + 20 < z) continue;
      const l = (bx - ax) ** 2 + (bz - az) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / l));
      d = Math.min(d, Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z));
    }
  }
  return d;
};

describe.each([42, 2025, 7])('roadside of map %i', (seed) => {
  const map = new GameMap(seed);
  const side = placeRoadside(map);
  const name = (i: number) => ROADSIDE_MODELS[side.things[i]!.model]!;

  it('has every kind of thing, the same each time', () => {
    const many: Record<string, number> = {};
    side.things.forEach((_, i) => (many[name(i)] = (many[name(i)] ?? 0) + 1));
    expect(Object.keys(many).length, JSON.stringify(many)).toBeGreaterThanOrEqual(ROADSIDE_MODELS.length - 2);
    expect(many.pole!, JSON.stringify(many)).toBeGreaterThan(200);
    expect(side.things.length).toBeLessThan(2000);
    expect(placeRoadside(map)).toEqual(side);
  });

  it('stands clear of roads, houses and water', () => {
    side.things.forEach((t, i) => {
      expect(toRoad(map, t.x, t.z), name(i)).toBeGreaterThan(3.9);
      expect(map.buildingAt(t.x, t.z, 0.3), name(i)).toBe(-1);
      expect(map.heightAt(t.x, t.z), name(i)).toBeGreaterThan(0.2);
    });
  });

  it('points the arrows of a bend into the bend', () => {
    side.things.forEach((t, i) => {
      if (name(i) !== 'sign_turn') return;
      // the arrow points to the left of who looks at it along (dx, dz): there the road must be
      const dx = Math.sin(t.yaw + 0.25);
      const dz = Math.cos(t.yaw + 0.25);
      expect(toRoad(map, t.x + dz * 4, t.z - dx * 4)).toBeLessThan(toRoad(map, t.x - dz * 4, t.z + dx * 4));
    });
  });

  it('hangs wires a tank passes under', () => {
    expect(side.spans.length).toBeGreaterThan(150);
    for (const s of side.spans) {
      const a = side.things[s.a]!;
      const b = side.things[s.b]!;
      const l = Math.hypot(a.x - b.x, a.z - b.z);
      if (s.high) {
        expect([name(s.a), name(s.b)]).toEqual(['pylon', 'pylon']);
        continue;
      }
      expect(l).toBeLessThanOrEqual(POLE_SPAN_MAX_M);
      const mid = (map.heightAt(a.x, a.z) + map.heightAt(b.x, b.z)) / 2 + POLE_LOW_WIRE_M - l * POLE_SAG;
      expect(mid - map.heightAt((a.x + b.x) / 2, (a.z + b.z) / 2)).toBeGreaterThan(4.5);
    }
  });
});
