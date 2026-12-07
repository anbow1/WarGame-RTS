import { describe, expect, it } from 'vitest';
import { pickNearest, type PickCandidate } from '../src/rts/ui/pick';

const c = (item: string, x: number, y: number, r = 0): PickCandidate<string> => ({ item, x, y, r, ix: x, iy: y - 26 });

describe('screen-space unit picking', () => {
  it('picks the unit under the cursor and none on empty ground', () => {
    const list = [c('a', 100, 100), c('b', 300, 300)];
    expect(pickNearest(list, 104, 97)).toBe('a');
    expect(pickNearest(list, 300, 300 - 26)).toBe('b');
    expect(pickNearest(list, 200, 200)).toBeNull();
    expect(pickNearest([], 0, 0)).toBeNull();
  });

  it('hits a big hull anywhere on its projected body, not only near its centre', () => {
    const big = [c('tank', 500, 400, 90)];
    expect(pickNearest(big, 500 + 80, 400)).toBe('tank');
    expect(pickNearest(big, 500 + 140, 400)).toBeNull();
    expect(pickNearest([c('tank', 500, 400, 0)], 500 + 80, 400)).toBeNull();
  });

  it('prefers the nearest candidate when bodies overlap', () => {
    const list = [c('far', 400, 400, 60), c('near', 430, 400, 10)];
    expect(pickNearest(list, 432, 402)).toBe('near');
  });
});
