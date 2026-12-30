import { existsSync, readdirSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { addWear, cloudData, PAINTED, readWear, wearPatch } from '../src/rts/render/vehicleWear';

const DIR = 'public/models/rts/';
const files = readdirSync(`${DIR}wear`).map((f) => f.replace('.bin', ''));

const bytesOf = (path: string) => Uint8Array.from(atob(readFileSync(path, 'base64')), (c) => c.charCodeAt(0));

/** Corners of every primitive of a .glb, in order. */
function corners(name: string): number[] {
  const raw = bytesOf(`${DIR}${name}.glb`);
  const doc = JSON.parse(new TextDecoder().decode(raw.subarray(20, 20 + new DataView(raw.buffer).getUint32(12, true)))) as {
    meshes: { primitives: { attributes: { POSITION: number } }[] }[];
    accessors: { count: number }[];
  };
  return doc.meshes.flatMap((m) => m.primitives.map((p) => doc.accessors[p.attributes.POSITION]!.count));
}

describe('vehicle paint and dirt', () => {
  it('has wear data for every ground vehicle and helicopter of the game', () => {
    const list = JSON.parse(readFileSync(`${DIR}models.json`, 'utf8')) as Record<string, { file: string }>;
    for (const [key, e] of Object.entries(list)) {
      if (/^(jet|drone|depot|bridge)/.test(key)) continue;
      expect(files, key).toContain(e.file.replace('.glb', ''));
    }
    for (const name of Object.keys(PAINTED)) expect(existsSync(`${DIR}wear/${name}.bin`), name).toBe(true);
  });

  it.each(files)('%s: the bytes fit the model corner for corner', (name) => {
    const bytes = readWear(bytesOf(`${DIR}wear/${name}.bin`));
    expect(bytes.map((b) => b.length)).toEqual(corners(name));
    const kinds = new Set(bytes.flatMap((b) => [...new Set(b.map((v) => v >> 6))]));
    expect(Math.max(...kinds)).toBeLessThan(3);
    expect(kinds.has(2)).toBe(name in PAINTED);
  });

  it('writes places in centimetres on the whole vehicle and refuses bytes of another model', () => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry());
    mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute([1, 0, 0, 0, 2, 0, 0, 0, -3], 3));
    mesh.position.set(0, 1.5, 0);
    mesh.updateMatrixWorld(true);
    expect(addWear(mesh, new Uint8Array(2))).toBe(false);
    expect(mesh.geometry.hasAttribute('_wear')).toBe(false);
    expect(addWear(mesh, new Uint8Array([130, 63, 0]))).toBe(true);
    expect([...mesh.geometry.getAttribute('_wear').array]).toEqual([100, 150, 0, 130, 0, 350, 0, 63, 0, 150, -300, 0]);
  });

  it('spreads its noise evenly', () => {
    const d = cloudData(32);
    for (const ch of [0, 1]) {
      let above = 0;
      for (let i = ch; i < d.length; i += 2) if (d[i]! > 0.62 * 255) above++;
      expect(above / (d.length / 2)).toBeGreaterThan(0.36);
      expect(above / (d.length / 2)).toBeLessThan(0.4);
    }
  });

  it('finds its places in the shader of three.js and shares programs between vehicles', () => {
    const soil = { value: new THREE.Vector3() };
    const patch = wearPatch('mbt_k2', true, true, false, soil);
    const lib = THREE.ShaderLib.standard;
    const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader } as unknown as THREE.WebGLProgramParametersWithUniforms;
    patch.apply(shader);
    expect(shader.fragmentShader).toContain('uBadge');
    expect(shader.uniforms.uSoil).toBe(soil);
    expect(wearPatch('art_krab', true, true, false, soil).key).toBe(patch.key);
  });
});
