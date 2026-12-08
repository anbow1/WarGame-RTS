import { describe, expect, it } from 'vitest';
import { GRID_N } from '../src/rts/config';
import { BUSH_MAX_SLOPE, bushCellRate, bushSites } from '../src/rts/map/bushPlacement';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { onAnyRoad } from '../src/rts/map/mapgen';
import { bladeGeometry, grassDensity, grassFade, makeMaskData } from '../src/rts/render/grassView';
import { splatWeights } from '../src/rts/render/groundColor';

const ctx = { cover: COVER.OPEN, forestNear: false, roadNear: false, waterNear: false, hedge: false, valley: false, built: false };

describe('grass density', () => {
  it('is full on grass, sparser on dry crops, very sparse on forest floor, none on rock and mud', () => {
    const grass = grassDensity(splatWeights({ cover: COVER.OPEN, crop: -1, slope: 0 }));
    const dry = grassDensity(splatWeights({ cover: COVER.OPEN, crop: 0, slope: 0 }));
    const forest = grassDensity(splatWeights({ cover: COVER.FOREST, crop: -1, slope: 0 }));
    const rock = grassDensity(splatWeights({ cover: COVER.OPEN, crop: -1, slope: 1 }));
    const water = grassDensity(splatWeights({ cover: COVER.WATER, crop: -1, slope: 0 }));
    const plough = grassDensity(splatWeights({ cover: COVER.OPEN, crop: 4, slope: 0 }));
    expect(grass.density).toBe(1);
    expect(grass.dry).toBe(0);
    expect(dry.density).toBeGreaterThan(0.4);
    expect(dry.density).toBeLessThan(grass.density);
    expect(dry.dry).toBe(1);
    expect(forest.density).toBeGreaterThan(0);
    expect(forest.density).toBeLessThan(dry.density);
    expect(rock.density).toBe(0);
    expect(water.density).toBe(0);
    expect(plough.density).toBe(0);
  });

  it('is zero under a blocked mask and fades out with camera height', () => {
    expect(grassDensity([1, 0, 0, 0], 0).density).toBe(0);
    expect(grassFade(30)).toBe(1);
    expect(grassFade(60)).toBe(1);
    expect(grassFade(100)).toBeGreaterThan(0);
    expect(grassFade(100)).toBeLessThan(1);
    expect(grassFade(140)).toBe(0);
    expect(grassFade(500)).toBe(0);
  });

  it('blade strip is a tapered 3-segment strip ending in a point', () => {
    const g = bladeGeometry();
    expect(g.getAttribute('position').count).toBe(7);
    expect(g.index!.count / 3).toBe(5);
  });

  it('grass mask is zero on roads, water and bridges', () => {
    const map = new GameMap(2025);
    const mask = makeMaskData(map);
    const n = GRID_N - 1;
    let roads = 0;
    for (let k = 0; k < n * n; k++) {
      const c = map.cover[k]!;
      if (c === COVER.ROAD || c === COVER.WATER || c === COVER.SHALLOW || c === COVER.BRIDGE) {
        expect(mask[k]).toBe(0);
        roads++;
      }
    }
    expect(roads).toBeGreaterThan(100);
    expect(mask.some((v) => v === 255)).toBe(true);
  }, 120_000);
});

describe('bush rates', () => {
  it('are higher at a forest edge than in an open meadow, and zero on road, water, buildings', () => {
    const meadow = bushCellRate(ctx)!.rate;
    const edge = bushCellRate({ ...ctx, forestNear: true })!.rate;
    const hedge = bushCellRate({ ...ctx, hedge: true })!.rate;
    expect(edge).toBeGreaterThan(meadow * 10);
    expect(hedge).toBeGreaterThan(meadow * 10);
    expect(bushCellRate({ ...ctx, valley: true })!.rate).toBeGreaterThan(meadow);
    for (const cover of [COVER.ROAD, COVER.WATER, COVER.SHALLOW, COVER.BRIDGE]) expect(bushCellRate({ ...ctx, cover })).toBeNull();
    expect(bushCellRate({ ...ctx, built: true })).toBeNull();
    expect(bushCellRate({ ...ctx, cover: COVER.TOWN })!.kind).toBe('garden');
  });
});

describe('bush placement', () => {
  it('is deterministic, avoids water, roads and steep ground, and clusters at forest edges', () => {
    const map = new GameMap(2025);
    const a = bushSites(map);
    const b = bushSites(map);
    expect(a.length).toBeGreaterThan(6000);
    expect(a.length).toBeLessThan(15000);
    expect(b.length).toBe(a.length);
    expect(b[100]).toEqual(a[100]);
    // a lower quality is a subset in count
    expect(bushSites(map, 0.4).length).toBeLessThan(a.length * 0.6);

    let nearForest = 0;
    const coverN = GRID_N - 1;
    for (const s of a) {
      const cv = map.coverAt(s.x, s.z);
      expect([COVER.WATER, COVER.SHALLOW, COVER.ROAD, COVER.BRIDGE]).not.toContain(cv);
      expect(onAnyRoad(map.roads, s.x, s.z, 5), `bush at ${s.x.toFixed(1)},${s.z.toFixed(1)} on a road`).toBe(false);
      expect(s.y).toBeGreaterThan(0.3);
      expect(map.slopeAt(s.x, s.z)).toBeLessThanOrEqual(BUSH_MAX_SLOPE + 1e-9);
      if (s.kind === 'edge') nearForest++;
    }
    expect(nearForest).toBeGreaterThan(1000);

    // density per open cell: forest-edge cells vs the rest
    let edgeCells = 0;
    let otherCells = 0;
    const edgeBush = a.filter((s) => s.kind === 'edge' && map.coverAt(s.x, s.z) === COVER.OPEN).length;
    const otherBush = a.filter((s) => s.kind === 'meadow').length;
    for (let j = 1; j < coverN - 1; j += 2) {
      for (let i = 1; i < coverN - 1; i += 2) {
        if (map.cover[j * coverN + i] !== COVER.OPEN) continue;
        const nb = [map.cover[j * coverN + i - 1], map.cover[j * coverN + i + 1], map.cover[(j - 1) * coverN + i], map.cover[(j + 1) * coverN + i]];
        if (nb.includes(COVER.FOREST)) edgeCells++;
        else otherCells++;
      }
    }
    expect(edgeCells).toBeGreaterThan(0);
    expect(edgeBush / (edgeCells * 4)).toBeGreaterThan((otherBush / (otherCells * 4)) * 5);
  }, 120_000);
});
