import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { GameMap } from '../src/rts/map/gameMap';
import { cameraPitch, LOW_VIEW_START_M, roofClearY, MAX_DIST, MIN_DIST, RtsCamera } from '../src/rts/ui/camera';
import {
  addCommandGroup,
  DESELECT_AFTER_ORDER_TOUCH,
  listCommandGroups,
  nextFreeGroupNumber,
  pruneCommandGroups,
  removeCommandGroup,
  resolveOwnUnitSelection,
  setCommandGroup,
  tapBoards,
} from '../src/rts/ui/controls';
import { DOUBLE_TAP_MS, DOUBLE_TAP_PX, nextTapState, type TapState } from '../src/rts/ui/touch';

describe('camera zoom at MIN_DIST = 18', () => {
  it('allows zooming in to 18 m while keeping MAX_DIST = 9500', () => {
    expect(MIN_DIST).toBe(18);
    expect(MAX_DIST).toBe(9500);
    const map = { heightAt: () => 0 } as unknown as GameMap;
    const cam = new RtsCamera(map);
    cam.zoom(-100, null);
    expect(cam.dist).toBe(MIN_DIST);
    cam.zoom(100, null);
    expect(cam.dist).toBe(MAX_DIST);
  });

  it('keeps near plane tight and camera above terrain and vehicles at MIN_DIST even tilted down', () => {
    const map = { heightAt: (x: number) => (x < -5 ? 25 : 10) } as unknown as GameMap;
    const cam = new RtsCamera(map);
    cam.dist = MIN_DIST;
    cam.yaw = Math.PI / 2; // camera sits at x = tx - horiz
    cam.tilt = -0.5;
    cam.lookAt(0, 0);
    cam.ty = 10;

    const camera = new THREE.PerspectiveCamera(40, 16 / 9, 2, 30000);
    cam.apply(camera);

    expect(camera.near).toBe(0.5);
    const camGround = Math.max(map.heightAt(camera.position.x, camera.position.z), 0);
    expect(camera.position.y).toBeGreaterThanOrEqual(camGround + 5);
  });
});

describe('a tap on an own vehicle with squads selected', () => {
  const squad = { isInfantry: true };
  const car = (passengers: number, capacity = 1) => ({ spec: { capacity }, passengers: Array(passengers).fill(0) });
  it('is the order to get in, unless it is full, no carrier, or others are selected too', () => {
    expect(tapBoards([squad, squad], car(0))).toBe(true);
    expect(tapBoards([squad], car(1))).toBe(false);
    expect(tapBoards([squad], car(0, 0))).toBe(false);
    expect(tapBoards([squad, { isInfantry: false }], car(0))).toBe(false);
    expect(tapBoards([], car(0))).toBe(false);
  });
});

describe('low camera view close in', () => {
  it('drops from ~45° at the start of the low view to under 20° at MIN_DIST, horizon in sight', () => {
    const deg = (r: number) => (r * 180) / Math.PI;
    expect(deg(cameraPitch(MIN_DIST))).toBeLessThan(20);
    expect(deg(cameraPitch(LOW_VIEW_START_M))).toBeGreaterThan(40);
    expect(deg(cameraPitch(1400))).toBeGreaterThan(55);
    // monotonic: zooming out never lowers the view
    let prev = 0;
    for (let d = MIN_DIST; d <= MAX_DIST; d *= 1.18) {
      const p = cameraPitch(d);
      expect(p).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = p;
    }
  });
});

describe('camera over roofs', () => {
  it('rises over a house between the camera and its target, not over open ground', () => {
    // a 12 m house from x = 5 to 15; the target at x = 0, the camera out at x = 20
    const map = { heightAt: () => 0, buildingHeightAt: (x: number) => (x > 5 && x < 15 ? 12 : 0) } as unknown as GameMap;
    const need = roofClearY(map, 0, 0, 0, 20, 0);
    expect(need).toBeGreaterThan(13.5);
    const open = { heightAt: () => 0, buildingHeightAt: () => 0 } as unknown as GameMap;
    expect(roofClearY(open, 0, 0, 0, 20, 0)).toBe(-Infinity);
  });
});

describe('triple-tap detection', () => {
  it('counts 1 -> 2 -> 3 within DOUBLE_TAP_MS and DOUBLE_TAP_PX, then resets on 4th tap', () => {
    const init: TapState = { x: 0, y: 0, t: 0, count: 0 };
    const t1 = nextTapState(init, 100, 100, 0);
    expect(t1.count).toBe(1);

    const t2 = nextTapState(t1, 100 + DOUBLE_TAP_PX - 5, 100, DOUBLE_TAP_MS - 10);
    expect(t2.count).toBe(2);

    const t3 = nextTapState(t2, 100 + DOUBLE_TAP_PX - 5, 105, t2.t + DOUBLE_TAP_MS - 10);
    expect(t3.count).toBe(3);

    const t4 = nextTapState(t3, 100 + DOUBLE_TAP_PX - 5, 105, t2.t + DOUBLE_TAP_MS);
    expect(t4.count).toBe(1);
  });

  it('resets count to 1 when time window or distance is exceeded', () => {
    const t1 = nextTapState({ x: 0, y: 0, t: 0, count: 0 }, 200, 200, 1000);
    expect(nextTapState(t1, 200, 200, 1000 + DOUBLE_TAP_MS).count).toBe(1);
    expect(nextTapState(t1, 200 + DOUBLE_TAP_PX, 200, 1100).count).toBe(1);
  });
});

describe('own unit selection by tap/click count', () => {
  const onScreen = [
    { id: 1, key: 'm1a2' },
    { id: 2, key: 'm1a2' },
    { id: 3, key: 'm2a4' },
    { id: 4, key: 'inf_us' },
  ];

  it('selects only the picked unit on 1 tap/click', () => {
    expect(resolveOwnUnitSelection({ id: 1, key: 'm1a2' }, onScreen, 1)).toEqual([1]);
  });

  it('selects all on-screen own units of the same type on 2 taps/clicks', () => {
    expect(resolveOwnUnitSelection({ id: 1, key: 'm1a2' }, onScreen, 2)).toEqual([1, 2]);
  });

  it('selects all on-screen own units on 3 taps/clicks', () => {
    expect(resolveOwnUnitSelection({ id: 1, key: 'm1a2' }, onScreen, 3)).toEqual([1, 2, 3, 4]);
  });

  it('enables automatic deselection after touch orders', () => {
    expect(DESELECT_AFTER_ORDER_TOUCH).toBe(true);
  });
});

describe('command group storage', () => {
  it('assigns next free 1..9 slots, shares storage with hotkeys, and respects 9-group limit', () => {
    const groups = new Map<number, number[]>();
    setCommandGroup(groups, 2, [10, 11]);
    expect(nextFreeGroupNumber(groups)).toBe(1);

    expect(addCommandGroup(groups, [1, 2, 2])).toBe(1);
    expect(groups.get(1)).toEqual([1, 2]);
    expect(addCommandGroup(groups, [3])).toBe(3);

    for (let k = 4; k <= 9; k++) {
      expect(addCommandGroup(groups, [k * 10])).toBe(k);
    }
    expect(addCommandGroup(groups, [999])).toBeNull();
    expect(addCommandGroup(new Map(), [])).toBeNull();
  });

  it('prunes dead units, drops empty groups, and frees removed numbers', () => {
    const alive = new Set([1, 2, 3]);
    const groups = new Map<number, number[]>([
      [1, [1, 2]],
      [2, [4]],
      [3, [3, 5]],
    ]);

    const summary = listCommandGroups(groups, (id) => alive.has(id));
    expect(summary).toEqual([
      { n: 1, ids: [1, 2], count: 2 },
      { n: 3, ids: [3], count: 1 },
    ]);
    expect(groups.has(2)).toBe(false);

    alive.delete(1);
    alive.delete(2);
    pruneCommandGroups(groups, (id) => alive.has(id));
    expect(groups.has(1)).toBe(false);

    expect(removeCommandGroup(groups, 3)).toBe(true);
    expect(removeCommandGroup(groups, 3)).toBe(false);
    expect(nextFreeGroupNumber(groups)).toBe(1);
  });
});
