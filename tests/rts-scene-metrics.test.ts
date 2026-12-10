import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeCanvasMetrics,
  isCoarseTouchDevice,
  qualityForDevice,
  resolveInitialQuality,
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
    expect(resolveInitialQuality('ultra', ipad, false)).toBe('minimal');
    expect(resolveInitialQuality('ultra', desktop, false)).toBe('high');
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
});
