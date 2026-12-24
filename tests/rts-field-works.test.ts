import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FIELD } from '../src/rts/config';
import { breastwork, mineSpots, NESTS, nestSpots } from '../src/rts/render/fieldWorksView';
import { insideField, type MineField } from '../src/rts/sim/engineers';

const field = (mines: number): MineField => ({ id: 7, side: 0, x: 100, z: -50, heading: 0.8, mines, knownTo: [true, false] });

describe('mines and sandbags on the ground', () => {
  it('draws every mine inside its field, always in the same place', () => {
    const all = mineSpots(field(FIELD.mines));
    expect(all).toHaveLength(FIELD.mines);
    for (const p of all) expect(insideField(field(FIELD.mines), p.x, p.z, 2)).toBe(true);
    expect(mineSpots(field(FIELD.mines))).toEqual(all);
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) expect(Math.hypot(all[i]!.x - all[j]!.x, all[i]!.z - all[j]!.z)).toBeGreaterThan(3);
    }
  });

  it('takes away mines that were lifted and leaves the others where they lay', () => {
    const all = mineSpots(field(FIELD.mines));
    expect(mineSpots(field(5))).toEqual(all.slice(0, 5));
  });

  it('puts the breastworks of a position inside its cover, most of them towards the threat', () => {
    const w = { id: 3, side: 0 as const, x: 10, z: 20, heading: 0.4 };
    const spots = nestSpots(w);
    expect(spots).toHaveLength(NESTS);
    for (const p of spots) expect(Math.hypot(p.x - w.x, p.z - w.z)).toBeLessThan(FIELD.workRadius);
    const ahead = spots.filter((p) => (p.x - w.x) * Math.sin(w.heading) + (p.z - w.z) * Math.cos(w.heading) > 0);
    expect(ahead.length).toBeGreaterThan(spots.length / 2);
  });

  it('stacks bags into one light wall', () => {
    const bag = new THREE.BoxGeometry(0.78, 0.24, 0.43);
    const g = breastwork(bag, 4);
    g.computeBoundingBox();
    const s = g.boundingBox!.getSize(new THREE.Vector3());
    expect(s.x).toBeGreaterThan(3.5);
    expect(s.y).toBeGreaterThan(0.6);
    expect(s.y).toBeLessThan(1.3);
    // a real bag has 92 triangles against 12 of the box
    expect((g.getIndex()!.count / 3 / 12) * 92).toBeLessThan(2600);
  });
});
