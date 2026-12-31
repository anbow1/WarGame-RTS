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

/** Flat triangles at the bottom of the belts: [area, picture steps per metre towards +z]. */
function groundRun(file: string, axis: number): [number, number][] {
  const b = Uint8Array.from(atob(readFileSync(DIR + file, 'base64')), (c) => c.charCodeAt(0));
  const view = new DataView(b.buffer);
  const start = 20 + view.getUint32(12, true) + 8;
  type Acc = { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean };
  const g = head(file) as unknown as {
    accessors: Acc[];
    bufferViews: { byteOffset?: number; byteStride?: number }[];
    nodes: { name?: string; mesh?: number; scale?: number[] }[];
    meshes: { primitives: { attributes: Record<string, number>; indices: number }[] }[];
  };
  const read = (i: number, part: number) => {
    const a = g.accessors[i]!;
    const v = g.bufferViews[a.bufferView]!;
    const size = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[a.componentType]!;
    const wide = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type]!;
    const at = start + (v.byteOffset ?? 0) + (a.byteOffset ?? 0) + part * size;
    const step = v.byteStride ?? size * wide;
    return (k: number) => {
      const o = at + k * step;
      return a.componentType === 5126 ? view.getFloat32(o, true) : a.componentType === 5125 ? view.getUint32(o, true) : size === 2 ? view.getUint16(o, true) : view.getUint8(o);
    };
  };
  const out: [number, number][] = [];
  const hull = g.nodes.find((n) => n.name === 'hull')!;
  // a hull packed into small numbers is drawn bigger by its node: back to metres
  const unit = hull.scale?.[0] ?? 1;
  for (const p of g.meshes[hull.mesh!]!.primitives) {
    if (p.attributes._ANIM === undefined) continue;
    const kind = read(p.attributes._ANIM, 0);
    const [x, y, z] = [0, 1, 2].map((i) => { const at = read(p.attributes.POSITION!, i); return (k: number) => at(k) * unit; }) as [typeof kind, typeof kind, typeof kind];
    const uv = read(p.attributes.TEXCOORD_0!, axis);
    const index = read(p.indices, 0);
    const belt: number[][] = [];
    let low = Infinity;
    for (let i = 0; i < g.accessors[p.indices]!.count; i += 3) {
      const t = [index(i), index(i + 1), index(i + 2)];
      if (!t.every((k) => kind(k) === 3 || kind(k) === 4)) continue;
      belt.push(t);
      for (const k of t) low = Math.min(low, y(k));
    }
    for (const [a, c, d] of belt as [number, number, number][]) {
      const ys = [y(a), y(c), y(d)];
      if (Math.max(...ys) > low + 0.12 || Math.max(...ys) - Math.min(...ys) > 0.02) continue;
      const [x1, z1, x2, z2] = [x(c) - x(a), z(c) - z(a), x(d) - x(a), z(d) - z(a)];
      const area = x1 * z2 - x2 * z1;
      if (Math.abs(area) < 1e-5) continue;
      out.push([Math.abs(area), (x1 * (uv(d) - uv(a)) - x2 * (uv(c) - uv(a))) / area]);
    }
  }
  return out;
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

  it('run the belts so that they stand still on the ground', () => {
    const list = JSON.parse(readFileSync(`${DIR}models.json`, 'utf8')) as Record<string, { file?: string; trackScroll?: number; trackAxis?: string }>;
    let seen = 0;
    const runs = new Map<string, [number, number][]>();
    for (const [key, e] of Object.entries(list)) {
      if (!e.file || !readdirSync(DIR).includes(e.file.replace('.glb', '.json'))) continue;
      const { anim } = JSON.parse(readFileSync(DIR + e.file.replace('.glb', '.json'), 'utf8')) as { anim?: { tracks?: boolean } };
      if (!anim?.tracks) continue;
      // how much of the picture one metre of the belt's lowest stretch takes, towards the tail (+z)
      if (!runs.has(e.file)) runs.set(e.file, groundRun(e.file, e.trackAxis === 'u' ? 0 : 1));
      const steps = runs.get(e.file)!;
      expect(steps.length, key).toBeGreaterThan(4);
      steps.sort((a, b) => a[1] - b[1]);
      const half = steps.reduce((s, q) => s + q[0], 0) / 2;
      let sum = 0;
      const run = steps.find((q) => (sum += q[0]) >= half)![1];
      expect((e.trackScroll ?? 0.25) / -run, `${key}: trackScroll ${e.trackScroll}, the picture wants ${(-run).toFixed(3)}`).toBeGreaterThan(0.9);
      expect((e.trackScroll ?? 0.25) / -run, key).toBeLessThan(1.1);
      seen++;
    }
    expect(seen).toBeGreaterThan(12);
    expect(runs.has('ew_mtlb.glb')).toBe(true);
  });
});
