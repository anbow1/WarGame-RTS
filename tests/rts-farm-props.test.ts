import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { FARM, FENCE_ROAD_M, placeFarmProps } from '../src/rts/map/farmPlacement';

describe('farm props', () => {
  const map = new GameMap(2025);
  const props = placeFarmProps(map, 1);
  const count = (m: number) => props.filter((p) => p.model === m).length;

  it('places every kind in reasonable numbers, the same each time', () => {
    for (const m of Object.values(FARM)) expect(count(m), `model ${m}`).toBeGreaterThan(3);
    expect(count(FARM.tractorRed) + count(FARM.tractorBlue)).toBeLessThan(150);
    expect(props.length).toBeLessThan(9000);
    expect(placeFarmProps(map, 1)).toEqual(props);
    expect(placeFarmProps(map, 0.35).length).toBeLessThan(props.length * 0.6);
  });

  it('keeps clear of houses, roads, water and forest', () => {
    let bad = 0;
    for (const p of props) {
      const c = map.coverAt(p.x, p.z);
      if ((c !== COVER.OPEN && c !== COVER.TOWN) || map.buildingAt(p.x, p.z, 0.5) >= 0) bad++;
    }
    const fences = props.filter((p) => p.model === FARM.picket || p.model === FARM.concrete);
    for (const p of fences) {
      for (const road of map.roads) for (const [x, z] of road) if (Math.hypot(x - p.x, z - p.z) < FENCE_ROAD_M - 0.01) bad++;
    }
    expect(bad).toBe(0);
  });

  it('has its model files', () => {
    for (const f of ['tractor_red', 'tractor_blue', 'fence_picket', 'fence_rail', 'fence_concrete', 'bale']) {
      expect(existsSync(`public/models/rts/farm/${f}.glb`)).toBe(true);
    }
  });
});
