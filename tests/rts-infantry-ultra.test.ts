import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Faction } from '../src/rts/config';
import { pickInfantryMesh } from '../src/rts/render/infantryAnim';
import { INFANTRY_FILES, infantryFiles } from '../src/rts/render/infantryModels';
import { INFANTRY_FULL_DISTANCE_ULTRA, INFANTRY_LOD_DISTANCE_ULTRA } from '../src/rts/render/infantryView';
import { shouldPrecache } from '../tools/pwa/plugin';

const DIR = 'public/models/rts/';
const ARMIES = ['pl', 'us', 'ru'] as const;
const FULL_MESHES = ['full_a', 'full_b', 'full_c'] as const;
const ALL_ULTRA_MESHES = ['a', 'b', 'c', 'at', 'lod', 'full_a', 'full_b', 'full_c', 'full_at'] as const;

interface GlbJson {
  meshes: Array<{ name: string; primitives: Array<{ indices: number }> }>;
  accessors: Array<{ count: number }>;
  animations: Array<{ name: string }>;
}

function readGlbJson(file: string): GlbJson {
  const bytes = Uint8Array.from(atob(readFileSync(DIR + file, 'base64')), (c) => c.charCodeAt(0));
  const jsonLen = new DataView(bytes.buffer).getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen))) as GlbJson;
}

describe('ultra infantry models and selection', () => {
  it('picks regular files on non-ultra presets and ultra before regular fallback on ultra', () => {
    const factions: Faction[] = ['ru', 'pl', 'nato'];
    for (const f of factions) {
      const regular = infantryFiles(f, false);
      expect(regular).toEqual(INFANTRY_FILES[f]);
      expect(regular.some((name) => name.includes('_ultra'))).toBe(false);
    }
    expect(infantryFiles('ru', true)).toEqual(['inf_ru_ultra.glb', 'inf_ru.glb']);
    expect(infantryFiles('pl', true)).toEqual(['inf_pl_ultra.glb', 'inf_pl.glb']);
    expect(infantryFiles('nato', true)).toEqual(['inf_us_ultra.glb', 'inf_us.glb', 'inf_pl_ultra.glb', 'inf_pl.glb']);
  });

  it('excludes ultra-only GLB files from the offline precache list while keeping regular files', () => {
    expect(shouldPrecache('inf_pl_ultra.glb')).toBe(false);
    expect(shouldPrecache('models/rts/inf_pl_ultra.glb')).toBe(false);
    expect(shouldPrecache('sw.js')).toBe(false);
    expect(shouldPrecache('assets/main.js.map')).toBe(false);
    expect(shouldPrecache('inf_pl.glb')).toBe(true);
    expect(shouldPrecache('models/rts/inf_pl.glb')).toBe(true);
    expect(shouldPrecache('index.html')).toBe(true);
  });

  it('selects full, medium and far meshes by distance, launcher role and mesh availability', () => {
    const atDist = (dist: number, index: number, hasLauncher: boolean, hasFull: boolean, hasFullAt = hasFull) =>
      pickInfantryMesh(
        index,
        hasLauncher,
        dist > INFANTRY_LOD_DISTANCE_ULTRA,
        true,
        true,
        dist <= INFANTRY_FULL_DISTANCE_ULTRA,
        hasFull,
        hasFullAt,
      );

    // 30 m: full when available, fallback to medium otherwise
    expect(atDist(30, 0, true, true)).toBe('full');
    expect(atDist(30, 1, true, true)).toBe('full_at');
    expect(atDist(30, 1, false, true)).toBe('full');
    expect(atDist(30, 1, true, true, false)).toBe('at');
    expect(atDist(30, 0, true, false)).toBe('near');
    expect(atDist(30, 1, true, false)).toBe('at');

    // 150 m: medium band
    expect(atDist(150, 0, true, true)).toBe('near');
    expect(atDist(150, 1, true, true)).toBe('at');
    expect(atDist(150, 1, false, true)).toBe('near');

    // 400 m: far LOD band
    expect(atDist(400, 0, true, true)).toBe('lod');
    expect(atDist(400, 1, true, true)).toBe('lod');
    expect(atDist(400, 1, true, false)).toBe('lod');
  });

  it('stores all 9 meshes with >12k full triangles and matching animations in ultra GLBs', () => {
    for (const army of ARMIES) {
      const regular = readGlbJson(`inf_${army}.glb`);
      const ultra = readGlbJson(`inf_${army}_ultra.glb`);

      const regularNames = regular.meshes.map((m) => m.name);
      expect(regularNames.some((n) => n.startsWith('full_'))).toBe(false);

      const ultraNames = ultra.meshes.map((m) => m.name);
      for (const expected of ALL_ULTRA_MESHES) {
        expect(ultraNames, `${army}:${expected}`).toContain(expected);
      }
      expect(ultraNames).toHaveLength(ALL_ULTRA_MESHES.length);

      for (const name of FULL_MESHES) {
        const mesh = ultra.meshes.find((m) => m.name === name)!;
        const tris = ultra.accessors[mesh.primitives[0]!.indices]!.count / 3;
        expect(tris, `${army}:${name}`).toBeGreaterThan(12000);
      }

      const regularAnims = regular.animations.map((a) => a.name).sort();
      const ultraAnims = ultra.animations.map((a) => a.name).sort();
      expect(ultraAnims).toHaveLength(regularAnims.length);
      expect(ultraAnims).toEqual(regularAnims);
    }
  });
});
