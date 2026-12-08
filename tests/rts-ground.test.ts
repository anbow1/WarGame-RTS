import { describe, expect, it } from 'vitest';
import { splatWeights } from '../src/rts/render/groundColor';
import { COVER } from '../src/rts/map/gameMap';

describe('splatWeights', () => {
  const sum = (w: number[]) => w.reduce((a, b) => a + b, 0);

  it('forest gives forest floor', () => {
    const w = splatWeights({ cover: COVER.FOREST, crop: -1, slope: 0.05 });
    expect(w[2]).toBeGreaterThan(0.9);
    expect(sum(w)).toBeLessThanOrEqual(1.0001);
  });

  it('steep slopes turn to rock and weights never exceed 1', () => {
    const flat = splatWeights({ cover: COVER.OPEN, crop: 2, slope: 0.1 });
    const steep = splatWeights({ cover: COVER.OPEN, crop: 2, slope: 0.7 });
    expect(flat[3]).toBe(0);
    expect(steep[3]).toBeGreaterThan(0.9);
    for (const c of [COVER.OPEN, COVER.FOREST, COVER.TOWN, COVER.WATER])
      for (let crop = -1; crop < 7; crop++)
        for (let s = 0; s <= 1; s += 0.1) expect(sum(splatWeights({ cover: c, crop, slope: s }))).toBeLessThanOrEqual(1.0001);
  });

  it('crops map to dry, grass or mud (rest)', () => {
    expect(splatWeights({ cover: COVER.OPEN, crop: 0, slope: 0 })[1]).toBe(1); // wheat
    expect(splatWeights({ cover: COVER.OPEN, crop: 2, slope: 0 })[0]).toBe(1); // green crop
    expect(sum(splatWeights({ cover: COVER.OPEN, crop: 4, slope: 0 }))).toBe(0); // ploughed: all mud
    expect(sum(splatWeights({ cover: COVER.WATER, crop: -1, slope: 0 }))).toBe(0);
  });
});
