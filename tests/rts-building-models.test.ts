import { describe, expect, it } from 'vitest';
import brownCatalog from '../public/models/rts/buildings/brown.json';
import downCatalog from '../public/models/rts/buildings/down.json';
import plSetCatalog from '../public/models/rts/buildings/pl_set.json';
import ruralCatalog from '../public/models/rts/buildings/rural.json';
import {
  type BuildingCatalogEntry,
  EXCLUDED_BUILDINGS,
  type FacadeSide,
  chooseBuildingVariant,
  findBuildingNeighbours,
  fitBuildingScale,
  isAllowedBuilding,
  nearestStreetDir,
  rotateSideXZ,
} from '../src/rts/render/buildingModels';

function loadRealCatalog(): BuildingCatalogEntry[] {
  return [
    ...plSetCatalog.map((item) => ({ ...item, set: 'pl_set' as const })),
    ...ruralCatalog.map((item) => ({ ...item, set: 'rural' as const })),
    ...brownCatalog.map((item) => ({ ...item, set: 'brown' as const })),
    ...downCatalog.map((item) => ({ ...item, set: 'down' as const })),
  ].filter(isAllowedBuilding) as BuildingCatalogEntry[];
}

describe('building variant choice', () => {
  const realCatalog = loadRealCatalog();

  it('maps each building kind to Polish and non-American sets, excludes US models, and returns null for churches', () => {
    expect(chooseBuildingVariant({ x: 10, z: 20, w: 14, d: 26, h: 14, kind: 5 }, realCatalog)).toBeNull();
    expect(realCatalog.some((v) => EXCLUDED_BUILDINGS.has(v.name))).toBe(false);

    const kind0 = chooseBuildingVariant({ x: 120, z: -45, w: 9.5, d: 10.5, h: 7.5, kind: 0 }, realCatalog)!;
    expect(kind0.variant.set).toBe('pl_set');
    expect(kind0.variant.guess).toBe(0);

    const kind1 = chooseBuildingVariant({ x: 33, z: 77, w: 10, d: 15, h: 5, kind: 1 }, realCatalog)!;
    expect(kind1.variant.set).toBe('pl_set');

    const kind2 = chooseBuildingVariant({ x: -200, z: 150, w: 12, d: 28, h: 15, kind: 2 }, realCatalog)!;
    expect(kind2.variant.set).toBe('pl_set');
    expect(kind2.variant.guess).toBe(2);

    const kind3 = chooseBuildingVariant({ x: 55, z: -80, w: 12, d: 18, h: 6, kind: 3 }, realCatalog)!;
    expect(kind3.variant.set).toBe('pl_set');

    const kind4 = chooseBuildingVariant({ x: 400, z: 400, w: 30, d: 40, h: 8, kind: 4 }, realCatalog)!;
    expect(['rural_04', 'down_07']).toContain(kind4.variant.name);

    const kind6 = chooseBuildingVariant({ x: -120, z: -300, w: 16, d: 26, h: 30, kind: 6 }, realCatalog)!;
    expect(kind6.variant.set).toBe('pl_set');
    expect(kind6.variant.guess).toBe(6);

    const kind7 = chooseBuildingVariant({ x: 80, z: 90, w: 10.5, d: 17, h: 10, kind: 7 }, realCatalog)!;
    expect(['pl_set', 'brown']).toContain(kind7.variant.set);
    expect(EXCLUDED_BUILDINGS.has(kind7.variant.name)).toBe(false);
  });

  it('falls back to down guess 2 for kind 6 when no guess 6 exists, and to nearest overall when no candidates match', () => {
    const noGuess6: BuildingCatalogEntry[] = [
      { name: 'rural_04', w: 18, d: 9, h: 5, tris: 100, guess: 3, set: 'rural' },
      { name: 'down_sample_2', w: 13.3, d: 23, h: 18.4, tris: 400, guess: 2, set: 'down' },
    ];
    const k6 = chooseBuildingVariant({ x: 0, z: 0, w: 14, d: 24, h: 28, kind: 6 }, noGuess6)!;
    expect(k6.variant.name).toBe('down_sample_2');

    const fallback = chooseBuildingVariant({ x: 0, z: 0, w: 18, d: 9, h: 5, kind: 99 }, noGuess6)!;
    expect(fallback.variant.name).toBe('rural_04');
  });

  it('is deterministic for the same coordinates regardless of catalog order, and varies across positions', () => {
    const b = { x: 123.45, z: -678.9, w: 12, d: 18, h: 6, kind: 3, rot: 0.4 };
    const ctx = { streetDir: { x: Math.cos(0.4), z: -Math.sin(0.4) } };
    const first = chooseBuildingVariant(b, realCatalog, ctx)!;
    const second = chooseBuildingVariant(b, [...realCatalog].reverse(), ctx)!;
    expect(second.variant.name).toBe(first.variant.name);
    expect(second.yaw).toBeCloseTo(first.yaw, 8);
    expect(second.rotated90).toBe(first.rotated90);

    const picked = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const c = chooseBuildingVariant({ ...b, x: i * 17.3, z: i * -11.7 }, realCatalog, ctx)!;
      picked.add(c.variant.name);
    }
    expect(picked.size).toBeGreaterThan(1);
  });

  it('turns each variant (0/90/180/270) so its front side faces the street for all 4 street directions', () => {
    const fronts: FacadeSide[] = ['px', 'nx', 'pz', 'nz'];
    const streetDirs = [
      { x: 1, z: 0 },
      { x: -1, z: 0 },
      { x: 0, z: 1 },
      { x: 0, z: -1 },
    ];

    for (const front of fronts) {
      const variants: BuildingCatalogEntry[] = [
        { name: `rural_${front}`, w: 12, d: 18, h: 6, tris: 100, guess: 3, set: 'rural', front, blank: [] },
      ];
      for (const rot of [0, Math.PI / 2, Math.PI / 4]) {
        for (const s of streetDirs) {
          // Rotate streetDir by rot so it aligns with one of the building's 4 OBB faces
          const sx = s.x * Math.cos(rot) + s.z * Math.sin(rot);
          const sz = -s.x * Math.sin(rot) + s.z * Math.cos(rot);
          const choice = chooseBuildingVariant(
            { x: 10, z: 20, w: 12, d: 18, h: 6, kind: 3, rot },
            variants,
            { streetDir: { x: sx, z: sz } },
          )!;
          const worldFront = rotateSideXZ(choice.variant.front!, choice.yaw);
          expect(worldFront.x * sx + worldFront.z * sz).toBeGreaterThan(0.999);
        }
      }
    }

    // Real catalog entries must also turn front towards the street for all 4 street directions
    for (const s of streetDirs) {
      const choice = chooseBuildingVariant(
        { x: 55, z: -80, w: 12, d: 18, h: 6, kind: 3, rot: 0 },
        realCatalog,
        { streetDir: s },
      )!;
      const worldFront = rotateSideXZ(choice.variant.front!, choice.yaw);
      expect(worldFront.x * s.x + worldFront.z * s.z).toBeGreaterThan(0.999);
    }
  });

  it('never picks a variant with blank sides for an isolated building when an alternative exists', () => {
    const synthetic: BuildingCatalogEntry[] = [
      {
        name: 'rural_blank_exact',
        w: 10,
        d: 18,
        h: 7,
        tris: 150,
        guess: 0,
        set: 'rural',
        front: 'pz',
        blank: ['px', 'nx'],
      },
      {
        name: 'rural_open_alt',
        w: 14,
        d: 14,
        h: 8,
        tris: 200,
        guess: 0,
        set: 'rural',
        front: 'pz',
        blank: [],
      },
    ];
    const isolated = chooseBuildingVariant(
      { x: 0, z: 0, w: 10, d: 18, h: 7, kind: 0, rot: 0 },
      synthetic,
      { streetDir: { x: 1, z: 0 }, neighbours: {} },
    )!;
    expect(isolated.variant.name).toBe('rural_open_alt');

    // Also check realCatalog for isolated buildings across all non-church kinds
    for (const [kind, w, d, h] of [
      [0, 10, 11, 7.5],
      [1, 10, 15, 5],
      [3, 12, 18, 6],
      [4, 30, 40, 8],
      [7, 10.5, 17, 10],
    ] as const) {
      for (let i = 0; i < 8; i++) {
        const c = chooseBuildingVariant(
          { x: i * 31, z: i * -19, w, d, h, kind, rot: 0 },
          realCatalog,
          { streetDir: { x: 1, z: 0 }, neighbours: {} },
        )!;
        expect(c.variant.blank ?? []).toEqual([]);
      }
    }
    // Estate blocks and panel towers (kinds 2, 6) orient front toward street even with blind gable walls
    for (const [kind, w, d, h] of [
      [2, 12, 28, 15],
      [6, 16, 26, 30],
    ] as const) {
      const c = chooseBuildingVariant(
        { x: 10, z: -20, w, d, h, kind, rot: 0 },
        realCatalog,
        { streetDir: { x: 1, z: 0 }, neighbours: {} },
      )!;
      const worldFront = rotateSideXZ(c.variant.front!, c.yaw);
      expect(worldFront.x).toBeGreaterThan(0.999);
    }
  });

  it('allows blank party walls for kind 7 terraced houses in rows when covered by neighbours within 3 m', () => {
    const road = [[0, -50], [0, 50]] as [number, number][];
    // Row of 3 kind-7 houses on the west side of a N-S road (street is +X = px)
    const b1 = { x: -10, z: -18, w: 10, d: 16, h: 10, rot: 0, kind: 7 };
    const b2 = { x: -10, z: 0, w: 10, d: 16, h: 10, rot: 0, kind: 7 };
    const b3 = { x: -10, z: 18, w: 10, d: 16, h: 10, rot: 0, kind: 7 };
    const bFar = { x: -10, z: 40, w: 10, d: 16, h: 10, rot: 0, kind: 7 };
    const all = [b1, b2, b3, bFar];

    const n2 = findBuildingNeighbours(b2, all, 3);
    expect(n2).toEqual({ px: false, nx: false, pz: true, nz: true });
    const nFar = findBuildingNeighbours(bFar, all, 3);
    expect(nFar).toEqual({ px: false, nx: false, pz: false, nz: false });

    const sDir = nearestStreetDir(b2, [road]);
    expect(sDir.x).toBeCloseTo(1, 5);
    expect(sDir.z).toBeCloseTo(0, 5);

    const rowCatalog: BuildingCatalogEntry[] = [
      {
        name: 'brown_row_1',
        w: 16,
        d: 10,
        h: 10,
        tris: 500,
        guess: 7,
        set: 'brown',
        front: 'pz',
        blank: ['px', 'nx', 'nz'],
      },
      {
        name: 'brown_row_2',
        w: 16,
        d: 10,
        h: 10,
        tris: 500,
        guess: 7,
        set: 'brown',
        front: 'pz',
        blank: ['px', 'nx', 'nz'],
      },
      {
        name: 'brown_row_3',
        w: 16,
        d: 10,
        h: 10,
        tris: 500,
        guess: 7,
        set: 'brown',
        front: 'pz',
        blank: ['px', 'nx', 'nz'],
      },
      {
        name: 'brown_wide_open',
        w: 22,
        d: 22,
        h: 10,
        tris: 500,
        guess: 7,
        set: 'brown',
        front: 'pz',
        blank: [],
      },
    ];

    const midChoice = chooseBuildingVariant(b2, rowCatalog, { streetDir: sDir, neighbours: n2 })!;
    expect(midChoice.variant.name.startsWith('brown_row_')).toBe(true);
    const frontWorld = rotateSideXZ(midChoice.variant.front!, midChoice.yaw);
    expect(frontWorld.x).toBeCloseTo(1, 5);

    const aloneChoice = chooseBuildingVariant(bFar, rowCatalog, { streetDir: sDir, neighbours: nFar })!;
    expect(aloneChoice.variant.name).toBe('brown_wide_open');
  });

  it('hides blank sides away from street and south camera view when a blank variant must be used alone', () => {
    const onlyBlank: BuildingCatalogEntry[] = [
      {
        name: 'brown_one_blank',
        w: 14,
        d: 14,
        h: 10,
        tris: 400,
        guess: 7,
        set: 'brown',
        blank: ['pz'],
      },
    ];
    // No front specified, street is east (+X): blank side should avoid +X (street) and +Z (south camera),
    // so it should turn to face north (-Z) or west (-X).
    const choice = chooseBuildingVariant(
      { x: 0, z: 0, w: 14, d: 14, h: 10, kind: 7, rot: 0 },
      onlyBlank,
      { streetDir: { x: 1, z: 0 }, neighbours: {} },
    )!;
    const blankWorld = rotateSideXZ('pz', choice.yaw);
    expect(blankWorld.x).toBeLessThanOrEqual(0);
    expect(blankWorld.z).toBeLessThanOrEqual(0);
    expect(blankWorld.x).toBeCloseTo(-1, 5);
  });

  it('chooses 90-degree rotation when swapped dimensions match better', () => {
    const variants: BuildingCatalogEntry[] = [
      { name: 'rural_wide', w: 24, d: 10, h: 6, tris: 200, guess: 3, set: 'rural' },
    ];
    const aligned = chooseBuildingVariant({ x: 0, z: 0, w: 24, d: 10, h: 6, kind: 3 }, variants)!;
    expect(aligned.rotated90).toBe(false);
    expect(aligned.score).toBeCloseTo(0, 6);

    const rotated = chooseBuildingVariant({ x: 0, z: 0, w: 10, d: 24, h: 6, kind: 3 }, variants)!;
    expect(rotated.rotated90).toBe(true);
    expect(rotated.score).toBeCloseTo(0, 6);
  });

  it('clamps non-uniform footprint scales to [0.75, 1.33] of uniform and sets y scale to their average', () => {
    const [sx, sy, sz] = fitBuildingScale({ w: 10, d: 30 }, { w: 20, d: 20 }, false);
    const u = Math.sqrt((10 / 20) * (30 / 20));
    expect(sx).toBeCloseTo(0.75 * u, 5);
    expect(sz).toBeCloseTo(1.33 * u, 5);
    expect(sy).toBeCloseTo((sx + sz) * 0.5, 5);

    const [rx, ry, rz] = fitBuildingScale({ w: 10, d: 20 }, { w: 20, d: 10 }, true);
    expect(rx).toBeCloseTo(1, 5);
    expect(rz).toBeCloseTo(1, 5);
    expect(ry).toBeCloseTo(1, 5);
  });
});
