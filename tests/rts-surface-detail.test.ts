import { describe, expect, it } from 'vitest';
import { GRID_N, WATER_LEVEL_M } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { blobGeometry } from '../src/rts/render/contactShadow';
import { FrameWatch } from '../src/rts/render/post';
import { placeDashes } from '../src/rts/render/roadMarks';
import { qualityForDevice, RTS_QUALITY } from '../src/rts/render/scene';
import { waterDepths } from '../src/rts/render/waterView';

const map = new GameMap(2025);

describe('water depth', () => {
  it('is zero on land and grows below the water line', () => {
    const d = waterDepths(new Float32Array([WATER_LEVEL_M + 3, WATER_LEVEL_M, WATER_LEVEL_M - 1, WATER_LEVEL_M - 50]));
    expect(d[0]).toBe(0);
    expect(d[1]).toBe(0);
    expect(d[2]).toBe(64);
    expect(d[3]).toBe(255);
  });

  it('covers the whole height grid and finds the river', () => {
    const d = waterDepths(map.heights);
    expect(d.length).toBe(GRID_N * GRID_N);
    expect(d.some((v) => v > 100)).toBe(true);
  });
});

describe('street centre lines', () => {
  const dashes = placeDashes(map);

  it('lie on town streets, clear of junctions', () => {
    expect(dashes.length).toBeGreaterThan(200);
    expect(dashes.length).toBeLessThan(6000);
    let bad = 0;
    for (const d of dashes) {
      if (map.heightAt(d.x, d.z) <= 0.6 || Math.abs(Math.hypot(d.fx, d.fz) - 1) > 1e-6) bad++;
      let own = Infinity;
      for (let ri = map.streetStart; ri < map.roads.length; ri++) {
        const r = map.roads[ri]!;
        for (let k = 1; k < r.length; k++) {
          const [ax, az] = r[k - 1]!;
          const vx = r[k]![0] - ax;
          const vz = r[k]![1] - az;
          const t = Math.max(0, Math.min(1, ((d.x - ax) * vx + (d.z - az) * vz) / (vx * vx + vz * vz || 1)));
          own = Math.min(own, Math.hypot(d.x - ax - vx * t, d.z - az - vz * t));
        }
      }
      if (own > 0.01) bad++;
    }
    expect(bad).toBe(0);
  });
});

describe('contact shadow', () => {
  it('reaches a little past the vehicle and lies just above the ground', () => {
    const g = blobGeometry(3.6, 7.9);
    g.computeBoundingBox();
    const b = g.boundingBox!;
    expect(b.max.x).toBeGreaterThan(1.8);
    expect(b.max.z).toBeGreaterThan(3.95);
    expect(b.min.y).toBeCloseTo(b.max.y);
    expect(b.max.y).toBeGreaterThan(0);
  });
});

describe('post-processing', () => {
  it('is for the high preset on a computer only', () => {
    expect(RTS_QUALITY.high.post).toBe(true);
    expect(RTS_QUALITY.low.post).toBeUndefined();
    expect(RTS_QUALITY.minimal.post).toBeUndefined();
    const ipad = { userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', platform: 'iPad', maxTouchPoints: 5 };
    expect(qualityForDevice('high', ipad).post).toBe(false);
  });

  it('is dropped after a run of slow frames, not after one hitch or a hidden tab', () => {
    const w = new FrameWatch(45, 50);
    for (let i = 0; i < 200; i++) expect(w.add(i % 50 === 0 ? 400 : 16)).toBe(false);
    expect(w.add(60000)).toBe(false);
    let slow = false;
    for (let i = 0; i < 50; i++) slow = w.add(70) || slow;
    expect(slow).toBe(true);
  });
});
