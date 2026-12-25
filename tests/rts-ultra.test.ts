import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CELL_M, MAP_HALF_M, WATER_LEVEL_M } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { TreeBlocker, treeSitesInCell, youngTreeInCell } from '../src/rts/map/treePlacement';
import { FrameWatch } from '../src/rts/render/post';
import { computeCanvasMetrics, qualityForDevice, resolveInitialQuality, RTS_QUALITY, shadowBoxes, ultraAllowed } from '../src/rts/render/scene';
import { computeTextureBudget } from '../src/rts/render/textureBudget';
import { mirrorCamera, mirrorShare, waterPatches } from '../src/rts/render/waterMirror';

const pc = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32', maxTouchPoints: 0 };
const ipad = { userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)', platform: 'iPad', maxTouchPoints: 5 };

describe('who gets the ultra preset', () => {
  it('is a choice on a computer, never the default', () => {
    expect(ultraAllowed(pc, false)).toBe(true);
    expect(resolveInitialQuality(null, pc, false)).toBe('high');
    expect(resolveInitialQuality('ultra', pc, false)).toBe('ultra');
  });

  it('is not there on tablets, even when stored', () => {
    expect(ultraAllowed(ipad, false)).toBe(false);
    expect(ultraAllowed(pc, true)).toBe(false);
    expect(resolveInitialQuality('ultra', ipad, true)).toBe('minimal');
    const q = qualityForDevice('ultra', ipad);
    expect(q.farShadows ?? false).toBe(false);
    expect(q.mirror ?? false).toBe(false);
    expect(q.treeFull).toBe(RTS_QUALITY.high.treeFull);
    expect(computeTextureBudget('ultra', ipad).maxTextureSize).toBeLessThanOrEqual(1024);
  });

  it('leaves the other presets without its extras', () => {
    for (const p of ['high', 'low', 'minimal'] as const) {
      const q = RTS_QUALITY[p];
      expect([q.farShadows, q.mirror, q.treeFill, q.supersample]).toEqual([undefined, undefined, undefined, undefined]);
    }
  });
});

describe('supersampling', () => {
  const { pixelRatioCap, supersample } = RTS_QUALITY.ultra;

  it('draws an ordinary monitor larger than the window', () => {
    expect(computeCanvasMetrics(1920, 1080, 1, pixelRatioCap, supersample).pixelRatio).toBeCloseTo(1.4);
  });

  it('stops at 4K and never goes below the plain picture', () => {
    const wide = computeCanvasMetrics(3440, 1440, 1, pixelRatioCap, supersample);
    expect(wide.bufferWidth * wide.bufferHeight).toBeLessThanOrEqual(3840 * 2160);
    expect(wide.pixelRatio).toBeGreaterThan(1);
    expect(computeCanvasMetrics(3840, 2160, 1, pixelRatioCap, supersample).pixelRatio).toBe(1);
    expect(computeCanvasMetrics(2560, 1440, 1.5, pixelRatioCap, supersample).pixelRatio).toBe(1.5);
  });
});

describe('two shadow maps', () => {
  it('keep the shadows of vehicles as far out as the high preset, and the wide map holds the whole near box', () => {
    for (const d of [30, 120, 400, 1500, 3400]) {
      const b = shadowBoxes(d);
      expect(b.near).toBeCloseTo(Math.min(2600, Math.max(160, d * 1.1)));
      expect(b.far).toBeGreaterThan(b.near);
      expect(b.far - b.ahead).toBeGreaterThanOrEqual(b.near - 1e-6);
      expect(b.near / RTS_QUALITY.ultra.shadowMapSize).toBeLessThan(b.near / RTS_QUALITY.high.shadowMapSize);
    }
  });
});

describe('the river mirror', () => {
  it('shows only from low cameras that look across the water', () => {
    expect(mirrorShare(20, -0.2)).toBe(1);
    expect(mirrorShare(900, -0.2)).toBe(0);
    expect(mirrorShare(100, -1)).toBe(0);
    expect(mirrorShare(-1, -0.2)).toBe(0);
    expect(mirrorShare(370, -0.2)).toBeGreaterThan(0);
    expect(mirrorShare(370, -0.2)).toBeLessThan(1);
  });

  it('finds the water of the map', () => {
    const map = new GameMap(2025);
    const patches = waterPatches(map.heights);
    expect(patches.length).toBeGreaterThan(10);
    for (const p of patches) expect(p.center.y).toBe(WATER_LEVEL_M);
  });

  it('puts a point of the bank where its reflection belongs', () => {
    const cam = new THREE.PerspectiveCamera(40, 1.6, 2, 30000);
    cam.position.set(0, 30, 100);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const out = new THREE.PerspectiveCamera();
    mirrorCamera(cam, out, 0);
    expect(out.position.toArray()).toEqual([0, -30, 100]);
    // a tree top 12 m up at z = -40 is reflected in the water where the straight line to its image below meets y = 0
    const top = new THREE.Vector3(3, 12, -40);
    const image = new THREE.Vector3(3, -12, -40);
    const t = 30 / 42;
    const onWater = new THREE.Vector3(3 * t, 0, 100 + (-140) * t);
    expect(cam.position.clone().lerp(image, t).distanceTo(onWater)).toBeLessThan(1e-6);
    const a = top.project(out);
    const b = onWater.project(out);
    expect(a.x).toBeCloseTo(b.x, 5);
    expect(a.y).toBeCloseTo(b.y, 5);
    // what lies under the water is cut off by the tilted near plane, what stands above it is not
    expect(new THREE.Vector3(0, -5, -40).project(out).z).toBeLessThan(-1);
    expect(new THREE.Vector3(0, 5, -40).project(out).z).toBeGreaterThan(-1);
  });
});

describe('young trees of the ultra preset', () => {
  it('stand only in woods, off roads and houses, and are the same every time', () => {
    const map = new GameMap(2025);
    const blocker = new TreeBlocker(map);
    const n = Math.round((MAP_HALF_M * 2) / CELL_M);
    let young = 0;
    let old = 0;
    for (let j = 0; j < n; j += 3) {
      for (let i = 0; i < n; i += 3) {
        old += map.cover[j * n + i] === COVER.FOREST ? treeSitesInCell(map, i, j, blocker).length : 0;
        const t = youngTreeInCell(map, i, j, blocker, 0.8);
        if (!t) continue;
        young++;
        expect(map.cover[j * n + i]).toBe(COVER.FOREST);
        expect(blocker.blocked(t.x, t.z)).toBe(false);
        expect(youngTreeInCell(map, i, j, blocker, 0.8)).toEqual(t);
      }
    }
    expect(young).toBeGreaterThan(old * 0.6);
    expect(youngTreeInCell(map, 0, 0, blocker, 0)).toBeNull();
  });
});

describe('falling back from ultra', () => {
  it('notices a slow computer within a few seconds of play', () => {
    const w = new FrameWatch(33);
    let dropped = false;
    for (let i = 0; i < 150; i++) dropped = w.add(40) || dropped;
    expect(dropped).toBe(true);
    const ok = new FrameWatch(33);
    for (let i = 0; i < 600; i++) expect(ok.add(17)).toBe(false);
  });
});
