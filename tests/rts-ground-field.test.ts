import { describe, expect, it } from 'vitest';
import { hash2 } from '../src/core/rng';
import { GameMap } from '../src/rts/map/gameMap';
import { bushSites } from '../src/rts/map/bushPlacement';
import { cropIndexAt, blurMask } from '../src/rts/render/groundColor';
import { CROPS, FIELD_GLSL, fieldInfo, hashU, hedgeOn, hedgeSnap, HEADLAND_MIN_M, HEADLAND_VAR_M } from '../src/rts/render/groundField';
import { rasteriseRoadSdf, ROAD_MAX_D, roadSegments, sdfDistance, stampBridgeMask } from '../src/rts/render/groundRoads';

describe('GLSL-style hash', () => {
  it('matches hash2 to 24 bits for many inputs, negative ones included', () => {
    const seeds = [0, 1, 2025, 99999, -7];
    for (const seed of seeds)
      for (let x = -40; x <= 40; x += 7)
        for (let y = -300; y <= 300; y += 37) {
          const a = hashU(x, y, seed);
          expect(a).toBeGreaterThanOrEqual(0);
          expect(a).toBeLessThan(1);
          expect(Math.abs(a - hash2(x, y, seed))).toBeLessThan(1 / 16777216 + 1e-12);
        }
  });

  it('the shader source uses the same constants and the top 24 bits', () => {
    for (const c of ['374761393u', '668265263u', '1442695041u', '1274126177u', '>> 13u', '>> 16u', '>> 8u']) expect(FIELD_GLSL).toContain(c);
  });
});

describe('field geometry', () => {
  const seed = 2025;
  it('picks the same crop as cropIndexAt', () => {
    let bad = 0;
    for (let k = 0; k < 3000; k++) {
      const x = (hash2(k, 1, 5) - 0.5) * 8000;
      const z = (hash2(k, 2, 5) - 0.5) * 8000;
      if (fieldInfo(x, z, seed).crop !== cropIndexAt(x, z, seed)) bad++;
    }
    expect(bad).toBeLessThanOrEqual(1);
  });

  it('border distance is exact across a strip border', () => {
    const f0 = fieldInfo(100, 100, seed);
    // walk across v from the middle of the strip until the strip changes
    const nx = -f0.sa;
    const nz = f0.ca;
    let t = 0;
    while (fieldInfo(100 + nx * t, 100 + nz * t, seed).strip === f0.strip && t < 200) t += 0.01;
    const expected = Math.min(f0.vIn, 1e9);
    // distance to the strip border behind (v down) and ahead (v up); we walked up
    const ahead = t;
    expect(f0.dist).toBeLessThanOrEqual(Math.min(f0.vIn, ahead) + 0.02);
    // right at the border the distance is ~0
    const at = fieldInfo(100 + nx * (t + 0.005), 100 + nz * (t + 0.005), seed);
    if (at.borderKind === 0) expect(at.dist).toBeLessThan(0.02);
    expect(expected).toBeGreaterThanOrEqual(0);
  });

  it('headland is 1.5..3 m wide in total', () => {
    for (let k = 0; k < 500; k++) {
      const f = fieldInfo((hash2(k, 3, 1) - 0.5) * 8000, (hash2(k, 4, 1) - 0.5) * 8000, seed);
      if (f.borderKind === 2) continue;
      expect(f.halfW * 2).toBeGreaterThanOrEqual(HEADLAND_MIN_M - 1e-9);
      expect(f.halfW * 2).toBeLessThanOrEqual(HEADLAND_MIN_M + HEADLAND_VAR_M + 1e-9);
    }
    expect(CROPS.length).toBe(7);
  });

  it('hedge snap lands on the border line and only some stretches have hedges', () => {
    let on = 0;
    let total = 0;
    for (let k = 0; k < 4000; k++) {
      const x = (hash2(k, 7, 2) - 0.5) * 6000;
      const z = (hash2(k, 8, 2) - 0.5) * 6000;
      const f = fieldInfo(x, z, seed);
      if (f.borderKind === 2 || f.dist > 4.5) continue;
      total++;
      const p = hedgeSnap(x, z, seed);
      if (!p) continue;
      on++;
      const g = fieldInfo(p.x, p.z, seed);
      expect(g.dist).toBeLessThan(0.05);
      expect(hedgeOn(f, seed)).toBe(true);
    }
    expect(on / total).toBeGreaterThan(0.1);
    expect(on / total).toBeLessThan(0.35);
  });
});

describe('road distance field', () => {
  it('stores the distance to a straight road and its kind', () => {
    const n = 64;
    const size = 256; // 4 m texels, like the game
    const rgba = rasteriseRoadSdf([{ ax: -100, az: 10, bx: 100, bz: 10, kind: 0 }, { ax: -100, az: 60, bx: 100, bz: 60, kind: 1 }], n, size);
    const texel = size / n;
    for (const [j, trueD, kind] of [[34, Math.abs(-128 + 34.5 * texel - 10), 0], [32, Math.abs(-128 + 32.5 * texel - 10), 0], [47, Math.abs(-128 + 47.5 * texel - 60), 1]] as const) {
      const k = j * n + 32;
      expect(Math.abs(sdfDistance(rgba, k) - trueD)).toBeLessThan(ROAD_MAX_D / 255 / 2 + 1e-6);
      expect(rgba[k * 4 + 1]).toBe(kind * 255);
    }
    // far from every road: clamped at the maximum
    expect(rgba[(0 * n + 5) * 4]).toBe(255);
  });

  it('is built from the map: streets are asphalt, country roads are not', () => {
    const map = new GameMap(2025);
    expect(map.streetStart).toBeGreaterThan(0);
    expect(map.streetStart).toBeLessThan(map.roads.length);
    const segs = roadSegments(map);
    expect(segs.some((s) => s.kind === 0)).toBe(true);
    expect(segs.some((s) => s.kind === 1)).toBe(true);
    let streetSegs = 0;
    for (let r = map.streetStart; r < map.roads.length; r++) streetSegs += map.roads[r]!.length - 1;
    expect(segs.filter((s) => s.kind === 1).length).toBeGreaterThanOrEqual(streetSegs);
  }, 120_000);

  it('bridge mask is full on the axis and gone at 6 m', () => {
    const n = 64;
    const rgba = new Uint8Array(n * n * 4);
    stampBridgeMask(rgba, [{ ax: -50, az: 2, bx: 50, bz: 2, deckY: 3 }], n, 256);
    const texel = 4;
    const row = (z: number) => Math.floor((z + 128) / texel);
    expect(rgba[(row(2) * n + 32) * 4 + 3]).toBeGreaterThan(200);
    expect(rgba[(row(20) * n + 32) * 4 + 3]).toBe(0);
  });
});

describe('field mask blur', () => {
  it('turns a step into a ramp that crosses 0.5 at the step', () => {
    const n = 8;
    const m = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 4; i < n; i++) m[j * n + i] = 255;
    blurMask(m, n);
    expect(m[3]).toBeLessThan(128);
    expect(m[4]).toBeGreaterThan(128);
    expect(m[3 * n + 3]).toBeGreaterThan(0);
  });
});

describe('hedge bush count', () => {
  it('stays modest and every hedge bush sits on a border line', () => {
    const map = new GameMap(2025);
    const sites = bushSites(map);
    const hedges = sites.filter((s) => s.kind === 'hedge');
    expect(hedges.length).toBeGreaterThan(1500);
    expect(sites.length).toBeLessThan(30000);
    for (const h of hedges.slice(0, 300)) expect(fieldInfo(h.x, h.z, map.seed).dist).toBeLessThan(0.6);
  }, 120_000);
});
