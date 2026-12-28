import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { orderGarrison } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';
import { GameMap } from '../src/rts/map/gameMap';
import { turnedPortrait, ViewportGuard } from '../src/rts/ui/viewportGuard';

describe('pace of the way to a house', () => {
  const walk = (fast: boolean | undefined) => {
    const map = new GameMap(2025);
    const sim = new Sim(map, 5);
    const bi = map.buildings.findIndex((b) => Math.abs(b.x) < 3500 && Math.abs(b.z) < 3500);
    const b = map.buildings[bi]!;
    const sq = sim.spawn('plInf', 0, b.x - 160, b.z, 0);
    orderGarrison(sim, [sq], bi, false, fast);
    const x = sq.x;
    const z = sq.z;
    for (let i = 0; i < 200; i++) sim.step();
    return { way: Math.hypot(sq.x - x, sq.z - z), marching: sq.marching };
  };
  it('is the march on one tap and a run on two; without a pace the squad runs', () => {
    const slow = walk(false);
    const run = walk(true);
    expect(slow.marching).toBe(true);
    expect(run.marching).toBe(false);
    expect(run.way).toBeGreaterThan(slow.way * 1.25);
    expect(walk(undefined).marching).toBe(false);
  });
});

describe('a window left portrait on a landscape screen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms) });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const setup = () => {
    let click = () => {};
    const hint = { hidden: true, addEventListener: (_: string, f: () => void) => (click = f) };
    const size = { width: 1000, height: 750 };
    const relayout = vi.fn();
    const guard = new ViewportGuard(hint as unknown as HTMLElement, () => size, relayout);
    return { hint, size, relayout, guard, click: () => click() };
  };

  it('asks for a new layout, then shows the hint until the window is wide again', () => {
    const t = setup();
    t.guard.check();
    Object.assign(t.size, { width: 750, height: 1000 });
    t.guard.check();
    expect(t.relayout).toHaveBeenCalledTimes(1);
    expect(t.hint.hidden).toBe(true);
    vi.advanceTimersByTime(1500);
    expect(t.hint.hidden).toBe(false);
    Object.assign(t.size, { width: 1000, height: 750 });
    t.guard.check();
    expect(t.hint.hidden).toBe(true);
  });

  it('stays quiet when the new layout helps, when started in portrait, and once closed', () => {
    const t = setup();
    t.guard.check();
    Object.assign(t.size, { width: 750, height: 1000 });
    t.guard.check();
    Object.assign(t.size, { width: 1000, height: 750 });
    vi.advanceTimersByTime(1500);
    expect(t.hint.hidden).toBe(true);
    Object.assign(t.size, { width: 750, height: 1000 });
    t.click();
    t.guard.check();
    vi.advanceTimersByTime(1500);
    expect(t.hint.hidden).toBe(true);
    expect(turnedPortrait({ width: 750, height: 1000 }, { width: 750, height: 1000 })).toBe(false);
  });
});
