import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeCanvasMetrics,
  isCoarseTouchDevice,
  qualityForDevice,
  readViewportSize,
  resetIosPageZoom,
  resolveInitialQuality,
  resolveViewportSize,
} from '../src/rts/render/scene';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RtsScene canvas metrics and initial quality', () => {
  it('computes CSS and drawing buffer sizes for pixelRatioCap below devicePixelRatio', () => {
    const minimal = qualityForDevice('minimal', { userAgent: 'iPad', platform: 'MacIntel', maxTouchPoints: 5 });
    const low = qualityForDevice('low', { userAgent: 'iPad', platform: 'MacIntel', maxTouchPoints: 5 });

    // iPad 7 landscape (1080x810 CSS @ DPR 2)
    expect(computeCanvasMetrics(1080, 810, 2, minimal.pixelRatioCap)).toEqual({
      cssWidth: 1080,
      cssHeight: 810,
      pixelRatio: 0.75,
      bufferWidth: 810,
      bufferHeight: 607,
    });
    expect(computeCanvasMetrics(1080, 810, 2, low.pixelRatioCap)).toEqual({
      cssWidth: 1080,
      cssHeight: 810,
      pixelRatio: 1,
      bufferWidth: 1080,
      bufferHeight: 810,
    });

    // Portrait orientation after rotation (810x1080 CSS @ DPR 2)
    expect(computeCanvasMetrics(810, 1080, 2, minimal.pixelRatioCap)).toEqual({
      cssWidth: 810,
      cssHeight: 1080,
      pixelRatio: 0.75,
      bufferWidth: 607,
      bufferHeight: 810,
    });

    // Desktop DPR 1 with higher cap keeps DPR 1
    expect(computeCanvasMetrics(1280, 800, 1, 2)).toEqual({
      cssWidth: 1280,
      cssHeight: 800,
      pixelRatio: 1,
      bufferWidth: 1280,
      bufferHeight: 800,
    });
  });

  it('defaults iOS/iPadOS and coarse-touch-only tablets to minimal while honoring stored choice', () => {
    const ipad = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 };
    const desktop = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32', maxTouchPoints: 0 };

    expect(resolveInitialQuality(null, ipad, false)).toBe('minimal');
    expect(resolveInitialQuality(null, desktop, true)).toBe('minimal');
    expect(resolveInitialQuality(null, desktop, false)).toBe('high');

    // Stored preset always wins over device default
    expect(resolveInitialQuality('low', ipad, true)).toBe('low');
    expect(resolveInitialQuality('high', ipad, true)).toBe('high');
    expect(resolveInitialQuality('minimal', desktop, false)).toBe('minimal');

    // Invalid stored value falls back to device default
    expect(resolveInitialQuality('nonsense', ipad, false)).toBe('minimal');
    expect(resolveInitialQuality('nonsense', desktop, false)).toBe('high');
  });

  it('detects coarse-touch-only devices without fine pointers', () => {
    vi.stubGlobal('navigator', { maxTouchPoints: 5 });
    vi.stubGlobal('window', {
      matchMedia: (q: string) => ({ matches: q.includes('coarse') }),
    });
    expect(isCoarseTouchDevice()).toBe(true);

    // Hybrid touchscreen laptop with a fine pointer stays desktop
    vi.stubGlobal('window', {
      matchMedia: (q: string) => ({ matches: q.includes('coarse') || q.includes('fine') }),
    });
    expect(isCoarseTouchDevice()).toBe(false);
  });

  it('computes canvas metrics consistently for every stored quality on iPad', () => {
    const ipad = { userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', platform: 'MacIntel', maxTouchPoints: 5 };
    for (const stored of ['minimal', 'low', 'high'] as const) {
      const preset = resolveInitialQuality(stored, ipad, true);
      const q = qualityForDevice(preset, ipad);
      const m = computeCanvasMetrics(1000, 730, 2, q.pixelRatioCap);
      expect(m.cssWidth).toBe(1000);
      expect(m.cssHeight).toBe(730);
      expect(m.bufferWidth).toBe(Math.floor(1000 * m.pixelRatio));
      expect(m.bufferHeight).toBe(Math.floor(730 * m.pixelRatio));
      expect(m.pixelRatio).toBeLessThanOrEqual(q.pixelRatioCap);
    }
    expect(computeCanvasMetrics(0, -10, Number.NaN, 0)).toEqual({
      cssWidth: 1,
      cssHeight: 1,
      pixelRatio: 1,
      bufferWidth: 1,
      bufferHeight: 1,
    });
  });

  it('resolves viewport size using visualViewport only when scale is 1, falling back to layout viewport when zoomed', () => {
    expect(
      resolveViewportSize({ visualWidth: 1080, visualHeight: 730, visualScale: 1, clientWidth: 1080, clientHeight: 810, innerWidth: 1080, innerHeight: 810, devicePixelRatio: 2 }),
    ).toEqual({ width: 1080, height: 730, dpr: 2 });

    // iOS pinch zoom: visualViewport shrinks to 810x607 at scale 1.333 while layout stays 1080x810
    expect(
      resolveViewportSize({ visualWidth: 810, visualHeight: 607, visualScale: 1.333, clientWidth: 1080, clientHeight: 810, innerWidth: 1080, innerHeight: 810, devicePixelRatio: 2 }),
    ).toEqual({ width: 1080, height: 810, dpr: 2 });

    // Once scale returns to 1, visualViewport is used again cleanly
    expect(
      resolveViewportSize({ visualWidth: 1080, visualHeight: 810, visualScale: 1, clientWidth: 1080, clientHeight: 810, innerWidth: 1080, innerHeight: 810, devicePixelRatio: 2 }),
    ).toEqual({ width: 1080, height: 810, dpr: 2 });

    expect(
      resolveViewportSize({ visualWidth: 0, visualHeight: 0, clientWidth: 1080, clientHeight: 810, innerWidth: 100, innerHeight: 100, devicePixelRatio: 2 }),
    ).toEqual({ width: 1080, height: 810, dpr: 2 });

    expect(
      resolveViewportSize({ innerWidth: 1280, innerHeight: 800, devicePixelRatio: 0 }),
    ).toEqual({ width: 1280, height: 800, dpr: 1 });
  });

  it('ignores canvas.clientWidth (810) and reads layout documentElement.clientWidth (1080)', () => {
    vi.stubGlobal('document', {
      documentElement: { clientWidth: 1080, clientHeight: 810 },
    });
    vi.stubGlobal('window', {
      innerWidth: 1080,
      innerHeight: 810,
      devicePixelRatio: 2,
      visualViewport: { width: 810, height: 607, scale: 1.333 },
    });
    const shrunkCanvas = { clientWidth: 810, clientHeight: 607, width: 810, height: 607 } as HTMLCanvasElement;
    expect(readViewportSize(shrunkCanvas)).toEqual({ width: 1080, height: 810, dpr: 2 });

    // Even when visualViewport is absent or unscaled, canvas.clientWidth 810 must never override 1080
    vi.stubGlobal('window', {
      innerWidth: 810,
      innerHeight: 607,
      devicePixelRatio: 2,
      visualViewport: null,
    });
    expect(readViewportSize(shrunkCanvas)).toEqual({ width: 1080, height: 810, dpr: 2 });
  });

  it('resetIosPageZoom briefly toggles and restores viewport meta when visualViewport.scale !== 1', () => {
    vi.useFakeTimers();
    let content = 'width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover, user-scalable=no';
    const history: string[] = [];
    const meta = {
      getAttribute: (name: string) => (name === 'content' ? content : null),
      setAttribute: (name: string, val: string) => {
        if (name === 'content') {
          content = val;
          history.push(val);
        }
      },
    };
    vi.stubGlobal('document', {
      documentElement: { clientWidth: 1080, clientHeight: 810 },
      querySelector: () => meta,
    });
    vi.stubGlobal('window', {
      visualViewport: { scale: 1 },
      setTimeout: globalThis.setTimeout,
    });

    // No-op when scale === 1
    resetIosPageZoom();
    expect(history).toEqual([]);

    // Toggles and restores when scale !== 1
    vi.stubGlobal('window', {
      visualViewport: { scale: 1.33 },
      setTimeout: globalThis.setTimeout,
    });
    resetIosPageZoom();
    expect(history).toHaveLength(1);
    expect(history[0]).not.toBe('width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover, user-scalable=no');

    vi.runAllTimers();
    expect(history).toHaveLength(2);
    expect(content).toBe('width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover, user-scalable=no');
    vi.useRealTimers();
  });
});
