import { describe, expect, it } from 'vitest';
import { availableOrders, type OrderUnit } from '../src/rts/ui/orderAvailability';
import { barEntries, resolveBarTap, sameTypeIds, sortBarUnits, type BarUnit } from '../src/rts/ui/unitBar';

const w = (kind: string, ammo = 5) => ({ spec: { kind: kind as never }, ammo });
const unit = (o: Partial<OrderUnit> = {}): OrderUnit => ({
  isAir: false, isInfantry: false, onMap: true, groupId: -1, passengers: [], smokeLeft: 0, reconDrones: 0, fpvDrones: 0, weapons: [w('gun')], ...o,
});

describe('availableOrders', () => {
  it('is empty with nothing selected', () => {
    expect(availableOrders([]).size).toBe(0);
  });

  it('always offers deselect and stop', () => {
    const a = availableOrders([unit({ weapons: [] })]);
    expect(a.has('deselect') && a.has('stop')).toBe(true);
    expect(a.has('attack') || a.has('hold')).toBe(false);
  });

  it('offers unload only with passengers', () => {
    expect(availableOrders([unit()]).has('unload')).toBe(false);
    const a = availableOrders([unit(), unit({ passengers: [7] })]);
    expect(a.has('unload') && a.has('unload-at')).toBe(true);
  });

  it('offers merge, disband and formations by selection and group state', () => {
    const one = availableOrders([unit()]);
    expect(one.has('group') || one.has('disband') || one.has('column')).toBe(false);
    const two = availableOrders([unit(), unit()]);
    expect(two.has('group')).toBe(true);
    expect(two.has('column')).toBe(false);
    const grouped = availableOrders([unit({ groupId: 3 }), unit({ groupId: 3 })]);
    expect(grouped.has('group')).toBe(false);
    expect(grouped.has('disband') && grouped.has('column') && grouped.has('line') && grouped.has('wedge')).toBe(true);
    expect(availableOrders([unit({ groupId: 3 }), unit({ groupId: 4 })]).has('group')).toBe(true);
    expect(availableOrders([unit({ isAir: true }), unit({ isAir: true })]).has('group')).toBe(false);
  });

  it('offers indirect fire only with ammo, and smoke only for mortars and howitzers', () => {
    expect(availableOrders([unit()]).has('fire')).toBe(false);
    const mlrs = availableOrders([unit({ weapons: [w('mlrs')] })]);
    expect(mlrs.has('fire')).toBe(true);
    expect(mlrs.has('fire-smoke')).toBe(false);
    expect(mlrs.has('attack')).toBe(false);
    const mortar = availableOrders([unit({ weapons: [w('mortar')] })]);
    expect(mortar.has('fire-smoke')).toBe(true);
    expect(availableOrders([unit({ weapons: [w('mortar', 0)] })]).has('fire')).toBe(false);
  });

  it('offers smoke, drones and rearm by what the unit has', () => {
    expect(availableOrders([unit()]).has('smoke')).toBe(false);
    expect(availableOrders([unit({ smokeLeft: 2 })]).has('smoke')).toBe(true);
    const inf = unit({ isInfantry: true, reconDrones: 1, fpvDrones: 0 });
    const a = availableOrders([inf]);
    expect(a.has('drone-recon')).toBe(true);
    expect(a.has('drone-fpv')).toBe(false);
    expect(availableOrders([unit({ reconDrones: 1 })]).has('drone-recon')).toBe(false);
    expect(availableOrders([unit()]).has('rearm')).toBe(false);
    expect(availableOrders([unit({ isAir: true })]).has('rearm')).toBe(true);
  });

  it('unions over the selection', () => {
    const a = availableOrders([unit({ smokeLeft: 1 }), unit({ weapons: [w('howitzer')] })]);
    expect(a.has('smoke') && a.has('fire') && a.has('attack')).toBe(true);
  });
});

const b = (id: number, key: string, cls: BarUnit['cls']): BarUnit => ({ id, key, cls });

describe('unit bar sorting and taps', () => {
  const list = [b(5, 'mortar', 'mortar'), b(2, 'rifle', 'infantry'), b(9, 'abrams', 'tank'), b(1, 'rifle', 'infantry'), b(7, 'abrams', 'tank'), b(3, 'bmp', 'ifv')];

  it('sorts by class, then type, then id', () => {
    expect(sortBarUnits(list).map((u) => u.id)).toEqual([7, 9, 3, 1, 2, 5]);
  });

  it('marks the first icon of each new type', () => {
    expect(barEntries(list).map((e) => e.startsType)).toEqual([false, false, true, true, false, true]);
  });

  it('finds all units of one type', () => {
    expect(sameTypeIds(list, 1).sort()).toEqual([1, 2]);
    expect(sameTypeIds(list, 99)).toEqual([]);
  });

  it('resolves taps', () => {
    expect(resolveBarTap(list, new Set(), 9, { add: false }, null, 1000)).toEqual({ kind: 'select', ids: [9] });
    expect(resolveBarTap(list, new Set([9]), 9, { add: true }, null, 1000)).toEqual({ kind: 'toggle', id: 9 });
    expect(resolveBarTap(list, new Set([9]), 9, { add: false }, null, 1000)).toEqual({ kind: 'centre', id: 9 });
    const dbl = resolveBarTap(list, new Set([9]), 9, { add: false }, { id: 9, time: 800 }, 1000);
    expect(dbl).toEqual({ kind: 'select', ids: [9, 7].sort((x, y) => list.findIndex((u) => u.id === x) - list.findIndex((u) => u.id === y)) });
    expect(resolveBarTap(list, new Set(), 9, { add: false }, { id: 9, time: 100 }, 1000)).toEqual({ kind: 'select', ids: [9] });
  });
});
