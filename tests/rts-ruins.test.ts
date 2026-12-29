import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { houseStuff, isAllowedBuilding } from '../src/rts/map/housePlacement';
import { CRATER_BOWL, craterGeometry, craterWidth } from '../src/rts/render/decals';
import { windShare } from '../src/rts/render/effects';
import { stampBare } from '../src/rts/render/grassView';
import { ruinLayout } from '../src/rts/map/ruinLayout';
import { ruinHeaps } from '../src/rts/render/ruinView';
import { groundLineFade, nameRange, placeLabels } from '../src/rts/ui/labels';

describe('ruins', () => {
  it('are laid out the same every time, with rubble inside and fewer heaps on weaker devices', () => {
    const b = { w: 14, d: 10 };
    expect(ruinLayout(b, 8, 7, 3)).toEqual(ruinLayout(b, 8, 7, 3));
    expect(ruinLayout(b, 8, 7, 3)).not.toEqual(ruinLayout(b, 8, 8, 3));
    const inside = ruinLayout(b, 8, 7, 3).filter((p) => p.kind === 'heap');
    expect(inside.length).toBeGreaterThan(0);
    for (const p of inside) {
      expect(Math.abs(p.x)).toBeLessThanOrEqual(b.w / 2);
      expect(Math.abs(p.z)).toBeLessThanOrEqual(b.d / 2);
    }
    expect(ruinLayout(b, 8, 7, 5).length).toBeGreaterThan(ruinLayout(b, 8, 7, 1).length);
    expect(ruinHeaps('high')).toBeGreaterThan(ruinHeaps('low'));
    expect(ruinHeaps('low')).toBeGreaterThan(ruinHeaps('minimal'));
  });

  it('are made of what the house was: charred beams of a wooden one, the fallen roof of a filling station', () => {
    const b = { w: 9, d: 14 };
    const brick = ruinLayout(b, 6, 7, 3);
    expect(ruinLayout(b, 6, 7, 3, 'brick')).toEqual(brick);
    const wood = ruinLayout(b, 6, 7, 3, 'wood');
    const heap = (list: typeof brick) => list.find((p) => p.kind === 'heap')!;
    expect(heap(wood).shade).toBeLessThan(heap(brick).shade * 0.6);
    expect(heap(wood).sy).toBeLessThan(heap(brick).sy);
    expect(wood.some((p) => p.kind === 'frame' || p.kind === 'posts')).toBe(true);
    const fuel = ruinLayout(b, 6, 7, 3, 'fuel');
    expect(fuel.filter((p) => p.kind === 'slab').length).toBeGreaterThanOrEqual(2);
    expect(fuel.some((p) => p.kind === 'frame' || p.kind === 'posts')).toBe(false);
    expect(['wood_barn_01', 'fuel_station_01', 'church_pl', undefined].map(houseStuff)).toEqual(['wood', 'fuel', 'brick', 'brick']);
  });

  it('every building model the game places has its colours listed for the distant houses', () => {
    const dir = 'public/models/rts/buildings';
    const looks = JSON.parse(readFileSync(`${dir}/looks.json`, 'utf8')) as Record<string, { wall: string; roof: string }>;
    for (const set of ['rural', 'brown', 'down', 'pl_set', 'wood']) {
      const catalog = JSON.parse(readFileSync(`${dir}/${set}.json`, 'utf8')) as { buildings?: { name: string }[] } | { name: string }[];
      const list = Array.isArray(catalog) ? catalog : catalog.buildings!;
      for (const e of list) {
        if (!isAllowedBuilding(e)) continue;
        expect(looks[e.name], e.name).toBeDefined();
        expect(looks[e.name]!.wall).toMatch(/^#[0-9a-f]{6}$/);
        expect(looks[e.name]!.roof).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });
});

describe('craters and smoke', () => {
  it('bigger rounds leave wider craters, up to a limit', () => {
    expect(craterWidth(1.5)).toBeGreaterThan(craterWidth(0.9));
    expect(craterWidth(100)).toBe(26);
    const g = craterGeometry(12);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.x).toBeCloseTo(0.5, 5);
    expect(g.boundingBox!.min.y).toBeGreaterThanOrEqual(0);
    expect(CRATER_BOWL).toBeLessThan(1);
  });

  it('grass is cleared under a patch and only there', () => {
    const n = 16;
    const data = new Uint8Array(n * n).fill(9);
    stampBare(data, n, 100, 200, [{ x: 108, z: 208, r: 3 }]);
    expect(data[8 * n + 8]).toBe(255);
    expect(data[0]).toBe(0);
    expect(data[8 * n + 14]).toBe(0);
  });

  it('smoke takes the full wind only well above the ground', () => {
    expect(windShare(0)).toBeLessThan(0.2);
    expect(windShare(30)).toBe(1);
    expect(windShare(300)).toBe(1);
  });
});

describe('labels over the battlefield', () => {
  const box = (x: number, priority: number, dist: number) => ({ x, y: 10, w: 80, h: 20, priority, dist });

  it('never overlap: the important and near ones win', () => {
    expect(placeLabels([box(100, 0, 500), box(130, 1, 900), box(400, 0, 700)])).toEqual([1, 2]);
    expect(placeLabels([box(100, 0, 900), box(120, 0, 300)])).toEqual([1]);
  });

  it('rings on the ground vanish when seen edge-on and names reach farther from high up', () => {
    expect(groundLineFade(10, 1000)).toBe(0);
    expect(groundLineFade(500, 600)).toBe(1);
    expect(nameRange(30)).toBe(900);
    expect(nameRange(600)).toBeGreaterThan(nameRange(100));
  });
});
