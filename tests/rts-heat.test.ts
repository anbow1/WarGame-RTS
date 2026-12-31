import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { foliage, HEAT, setHeat, setHeatTime, warm, warmTree } from '../src/rts/render/heat';
import { HEAT_OUT_FRAG } from '../src/rts/render/post';

const CHUNK_KEYS = ['fog_pars_vertex', 'fog_vertex', 'fog_pars_fragment', 'fog_fragment', 'lights_pars_begin', 'lights_fragment_begin', 'shadowmap_pars_fragment'] as const;

describe('thermal view helpers', () => {
  afterEach(() => {
    setHeat(false);
    setHeatTime(0);
  });

  it('switches HEAT on and off back to the exact starting state', () => {
    const start = Array.from(HEAT);
    expect(start).toEqual([0, 0, 0, 0]);
    setHeat(true);
    expect(HEAT[0]).toBe(1);
    setHeatTime(12.5);
    expect(HEAT[1]).toBe(12.5);
    setHeat(false);
    setHeatTime(0);
    expect(Array.from(HEAT)).toEqual(start);
  });

  it('warm() sets TK_WARM as a clamped GLSL float and does not survive clone()', () => {
    const m = new THREE.MeshStandardMaterial();
    warm(m, 0.7);
    expect(m.defines?.TK_WARM).toBe('0.700');
    warm(m, 2);
    expect(m.defines?.TK_WARM).toBe('1.000');
    warm(m, -1);
    expect(m.defines?.TK_WARM).toBe('0.000');
    warm(m, 0.9);
    expect(m.defines?.TK_WARM).toBe('0.900');

    // MeshStandardMaterial.copy() resets defines, so callers must mark after cloning
    const cloned = m.clone();
    expect(cloned.defines?.TK_WARM).toBeUndefined();
  });

  it('warmTree() marks every mesh material in a hierarchy and foliage() sets TK_FOLIAGE', () => {
    const group = new THREE.Group();
    const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    const b = new THREE.Mesh(new THREE.BoxGeometry(), [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()]);
    group.add(a, b);
    warmTree(group, 0.7);
    expect((a.material as THREE.Material).defines?.TK_WARM).toBe('0.700');
    for (const mat of b.material as THREE.Material[]) {
      expect(mat.defines?.TK_WARM).toBe('0.700');
    }

    const leaf = new THREE.MeshStandardMaterial();
    foliage(leaf);
    expect(leaf.defines?.TK_FOLIAGE).toBe(1);
  });
});

describe('atmosphere heat chunk patching', () => {
  const savedChunks: Record<string, string> = {};
  const savedUniforms = new Map<string, string[]>();

  beforeEach(() => {
    vi.resetModules();
    const C = THREE.ShaderChunk as Record<string, string>;
    for (const k of CHUNK_KEYS) savedChunks[k] = C[k]!;
    for (const [name, lib] of Object.entries(THREE.ShaderLib)) {
      savedUniforms.set(name, Object.keys(lib.uniforms));
    }
  });

  afterEach(() => {
    const C = THREE.ShaderChunk as Record<string, string>;
    for (const k of CHUNK_KEYS) C[k] = savedChunks[k]!;
    for (const [name, lib] of Object.entries(THREE.ShaderLib)) {
      const keep = new Set(savedUniforms.get(name) ?? []);
      for (const key of Object.keys(lib.uniforms)) {
        if (!keep.has(key)) delete lib.uniforms[key];
      }
    }
  });

  it('leaves fog chunks untouched when installed without post/heat', async () => {
    const { installAtmosphere } = await import('../src/rts/render/atmosphere');
    const { isHeatInstalled } = await import('../src/rts/render/heat');
    installAtmosphere(2, 0, false, false);
    const C = THREE.ShaderChunk as Record<string, string>;
    expect(isHeatInstalled()).toBe(false);
    expect(C.fog_pars_fragment).not.toContain('tkHeat');
    expect(C.fog_fragment).not.toContain('tkHeat');
    expect(C.fog_fragment).not.toContain('TK_WARM');
    expect(C.fog_fragment).toContain('tkFogOut');
    expect(THREE.ShaderLib.standard.uniforms.tkHeat).toBeUndefined();
  });

  it('adds heat branch outside USE_FOG and shares tkHeat across built-in materials when post is on', async () => {
    const { installAtmosphere, atmosphereUniforms } = await import('../src/rts/render/atmosphere');
    const { isHeatInstalled } = await import('../src/rts/render/heat');
    installAtmosphere(3, 0, false, true);
    const C = THREE.ShaderChunk as Record<string, string>;
    expect(isHeatInstalled()).toBe(true);
    expect(C.fog_pars_fragment).toContain('uniform vec4 tkHeat;');
    // declared outside #ifdef USE_FOG so fog: false materials still compile and react
    expect(C.fog_pars_fragment!.indexOf('uniform vec4 tkHeat;')).toBeGreaterThan(C.fog_pars_fragment!.lastIndexOf('#endif'));
    // HEAT_FRAGMENT has its own #ifdef/#endif blocks, so check against the closing #endif of USE_FOG
    expect(C.fog_fragment!.indexOf('if (tkHeat.x > 0.5)')).toBeGreaterThan(C.fog_fragment!.indexOf('#endif'));
    expect(C.fog_fragment).toContain('#ifdef TK_WARM');
    expect(C.fog_fragment).toContain('#ifdef TK_FOLIAGE');
    expect(C.fog_fragment).toContain('defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG )');
    expect(C.fog_fragment).toContain('max(tkLum, 1e-4)');

    for (const name of ['basic', 'lambert', 'phong', 'standard', 'physical', 'points', 'sprite', 'dashed'] as const) {
      expect(THREE.ShaderLib[name].uniforms.tkHeat).toBeDefined();
    }
    expect(THREE.ShaderLib.depth.uniforms.tkHeat).toBeUndefined();

    const a = THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms);
    const b = THREE.UniformsUtils.clone(THREE.ShaderLib.basic.uniforms);
    expect(a.tkHeat.value).toBe(b.tkHeat.value);
    expect(atmosphereUniforms().tkHeat).toBeDefined();
  });
});

describe('thermal output shader and UI', () => {
  it('writes display values directly with no tone mapping or colorspace include', () => {
    expect(HEAT_OUT_FRAG).not.toContain('tonemapping_fragment');
    expect(HEAT_OUT_FRAG).not.toContain('colorspace_fragment');
    expect(HEAT_OUT_FRAG).toContain('gl_FragColor = vec4(g * 0.97, g, g * 0.96, 1.0);');
    expect(HEAT_OUT_FRAG).toContain('uHeat.y');
  });

  it('exposes the hidden #btn-heat button and F9 help row in index.html', () => {
    const html = readFileSync(resolve('index.html'), 'utf8');
    expect(html).toContain('id="btn-heat"');
    expect(html).toContain('title="Termowizja [F9]"');
    expect(html).toMatch(/id="btn-heat"[^>]*hidden/);
    expect(html).toContain('<td>F9</td><td>termowizja: ciepłe pojazdy, ludzie i ogień są jasne (grafika wysoka i ultra)</td>');
  });
});
