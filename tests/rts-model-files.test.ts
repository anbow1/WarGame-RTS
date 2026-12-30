// The model files and what the code believes about them.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SPEC } from '../src/rts/config';
import { CLIP_SECONDS, MORE_SECONDS } from '../src/rts/render/infantryAnim';

const DIR = 'public/models/rts/';

interface Gltf {
  accessors: { max?: number[] }[];
  animations?: { name: string; samplers: { input: number }[] }[];
  nodes: { name?: string; mesh?: number; scale?: number[]; translation?: number[] }[];
}

function head(file: string): Gltf {
  const b = Uint8Array.from(atob(readFileSync(file.includes('/') ? file : DIR + file, 'base64')), (c) => c.charCodeAt(0));
  const length = new DataView(b.buffer).getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + length))) as Gltf;
}

describe('model files', () => {
  it('have soldiers whose clips last as long as the code says', () => {
    const clips = { ...CLIP_SECONDS, ...MORE_SECONDS };
    for (const f of ['pl', 'ru', 'us'].flatMap((n) => [`inf_${n}.glb`, `godot/people/${n}.glb`])) {
      const g = head(f);
      const lengths = Object.fromEntries(g.animations!.map((a) => [a.name, Math.max(...a.samplers.map((s) => g.accessors[s.input]!.max![0]!))]));
      expect(Object.keys(lengths).sort()).toEqual(Object.keys(clips).sort());
      for (const [name, s] of Object.entries(clips)) expect(lengths[name]).toBeCloseTo(s, 3);
    }
  });

  it('give every vehicle of the game a model', () => {
    const list = JSON.parse(readFileSync(`${DIR}models.json`, 'utf8')) as Record<string, { file: string }>;
    const files = new Set(readdirSync(DIR));
    for (const u of Object.values(SPEC)) if (u.cls !== 'infantry') expect(files.has(list[u.key]?.file ?? '')).toBe(true);
    for (const k of ['jet_west', 'jet_east', 'jet_f35', 'drone_fpv', 'drone_orlan', 'drone_lancet']) expect(files.has(list[k]!.file)).toBe(true);
  });

  it('keep the wheels on: hubs are in the hull mesh’s own units', () => {
    for (const f of readdirSync(DIR).filter((n) => n.endsWith('.json') && n !== 'models.json')) {
      const { anim } = JSON.parse(readFileSync(DIR + f, 'utf8')) as { anim?: { unit?: number; groups?: number[][] } };
      if (!anim?.groups) continue;
      const hull = head(f.replace('.json', '.glb')).nodes.find((n) => n.name === 'hull' && n.mesh !== undefined);
      expect(anim.unit ?? 1, f).toBeCloseTo(hull?.scale?.[0] ?? 1, 2);
    }
  });
});
