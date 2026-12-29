import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { GameMap } from '../src/rts/map/gameMap';
import { ROADSIDE_MODELS } from '../src/rts/map/roadsidePlacement';
import { blowing } from '../src/rts/render/downwash';
import { RoadsideProps } from '../src/rts/render/roadsideView';
import { Vector3 } from 'three';

describe('roadside in the browser', () => {
  const map = new GameMap(42);
  const points = (r: RoadsideProps) => r.wires.children.reduce((n, m) => n + (m as THREE.Mesh).geometry.getAttribute('position').count, 0);

  it('has its model files', () => {
    for (const m of ROADSIDE_MODELS) expect(existsSync(`public/models/rts/road/${m}.glb`), m).toBe(true);
  });

  it('tears the wires of a pole that falls; a pylon stands', () => {
    const r = new RoadsideProps(map, 'high', false);
    const name = (i: number) => ROADSIDE_MODELS[r.items[i]!.model]!;
    const before = points(r);
    expect(before).toBeGreaterThan(10_000);
    const pole = r.items.findIndex((_, i) => name(i) === 'pole');
    expect(r.wreck(pole)).toBe(true);
    expect(r.wreck(pole)).toBe(false);
    r.cull(new Vector3());
    expect(points(r)).not.toBe(before);
    const pylon = r.items.findIndex((_, i) => name(i) === 'pylon');
    expect(r.wreck(pylon)).toBe(false);
    expect(r.isWrecked(pylon)).toBe(false);
  });

  it('keeps every wire on the weakest preset, which has only the big things', () => {
    const all = new RoadsideProps(map, 'low', false);
    const few = new RoadsideProps(map, 'minimal', false);
    expect(few.items.length).toBeLessThan(all.items.length);
    expect(points(few)).toBe(points(all));
  });

  it('shows less of it far away', () => {
    const r = new RoadsideProps(map, 'low', false);
    r.cull(new Vector3(0, 9000, 0));
    expect(r.wires.children.some((m) => m.visible)).toBe(false);
    r.cull(new Vector3(0, 200, 0));
    expect(r.wires.children.some((m) => m.visible)).toBe(true);
  });
});

describe('downwash', () => {
  it('blows hard near the ground and not at all from 45 m up', () => {
    expect(blowing(3)).toBe(1);
    expect(blowing(25)).toBeGreaterThan(0.3);
    expect(blowing(25)).toBeLessThan(0.7);
    expect(blowing(45)).toBe(0);
  });
});
