// How bases are drawn: what stands, what is still a white shape, what is burnt; layouts keep inside
// the ground the rules reserve for them.

import { describe, expect, it } from 'vitest';
import { BASE } from '../src/rts/config';
import { LAYOUT, partStates } from '../src/rts/render/baseView';

const count = (s: string[], k: string) => s.filter((x) => x === k).length;

describe('base view', () => {
  it('turns a site from white shapes into the real thing', () => {
    const parts = LAYOUT.supply;
    expect(count(partStates(parts, { destroyed: false }, 0), 'ghost')).toBe(parts.length);
    const half = partStates(parts, { destroyed: false }, 0.5);
    expect(count(half, 'real')).toBe(Math.floor(parts.length / 2));
    expect(count(partStates(parts, { destroyed: false }, 1), 'real')).toBe(parts.length);
  });

  it('shows each stage of the camp with more in it than the last', () => {
    const n = [1, 2, 3].map((level) => count(partStates(LAYOUT.hq, { destroyed: false, level }, 1), 'real'));
    expect(n[1]).toBeGreaterThan(n[0]!);
    expect(n[2]).toBeGreaterThan(n[1]!);
  });

  it('keeps the old stage standing while the next goes up, and swaps the tent for the bunker', () => {
    const tent = LAYOUT.hq.findIndex((p) => p.model === 'tent');
    const bunker = LAYOUT.hq.findIndex((p) => p.model === 'pillbox');
    const at = (p: number) => partStates(LAYOUT.hq, { destroyed: false, level: 2, upgradeAt: 99 }, p);
    expect([at(0)[tent], at(0)[bunker]]).toEqual(['real', 'ghost']);
    expect([at(0.6)[tent], at(0.6)[bunker]]).toEqual(['hidden', 'real']);
  });

  it('burns what stood and nothing else', () => {
    const s = partStates(LAYOUT.hq, { destroyed: true, level: 1 }, 1);
    expect(count(s, 'burnt')).toBe(LAYOUT.hq.filter((p) => p.from === 1).length);
    expect(count(s, 'real')).toBe(0);
  });

  it('stays on the reserved ground', () => {
    for (const [kind, parts] of Object.entries(LAYOUT)) {
      const r = BASE.buildings[kind as keyof typeof LAYOUT].radius;
      for (const p of parts) expect(Math.hypot(p.x, p.z)).toBeLessThan(r + 1.5);
    }
  });
});
