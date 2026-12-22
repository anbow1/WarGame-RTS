import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MAP_HALF_M } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { installAtmosphere } from '../src/rts/render/atmosphere';
import { gableRoof } from '../src/rts/render/buildingModels';
import { RTS_QUALITY, shadowBias } from '../src/rts/render/scene';
import { parseWeather, WEATHERS } from '../src/rts/render/weather';
import { buildHouses } from '../src/rts/render/worldView';

describe('atmosphere', () => {
  it('patches the light and fog chunks of this three.js version', () => {
    installAtmosphere(2);
    const C = THREE.ShaderChunk as Record<string, string>;
    expect(C.lights_fragment_begin).toContain('directLight.color *= tkCloudSh;');
    // declared before the light loops, so foliage translucency can use it without any light
    expect(C.lights_fragment_begin!.indexOf('float tkCloudSh')).toBeLessThan(C.lights_fragment_begin!.indexOf('directLight.color *= tkCloudSh'));
    expect(C.fog_fragment).toContain('tkFogOut');
    expect(THREE.ShaderLib.standard.uniforms.tkCloud).toBeDefined();
  });

  it('shares one uniform array between cloned materials', () => {
    const a = THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms);
    const b = THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms);
    expect(a.tkCloud.value).toBe(b.tkCloud.value);
  });

  it('falls back to the storm weather', () => {
    expect(parseWeather(null)).toBe('storm');
    expect(parseWeather('snow')).toBe('storm');
    expect(parseWeather('fair')).toBe('fair');
    for (const w of Object.values(WEATHERS)) expect(w.cloudShadow).toBeLessThan(1);
  });
});

describe('sun shadow offsets', () => {
  it('stay well below a vehicle close up and grow with the shadow texel', () => {
    const texel = (extent: number) => (extent * 2) / RTS_QUALITY.high.shadowMapSize;
    const near = shadowBias(texel(160));
    expect(near.normalBias).toBeLessThan(0.15);
    expect(-near.bias * 5990).toBeLessThan(0.15);
    const far = shadowBias(texel(2600));
    expect(far.normalBias).toBeGreaterThan(near.normalBias * 5);
    expect(far.bias).toBeLessThan(near.bias);
  });
});

describe('distant houses', () => {
  const map = new GameMap(2025);

  it('puts every building but the churches into one simple mesh per cell', () => {
    const { group, cells } = buildHouses(map, false);
    const inCells = [...cells.values()].reduce((n, c) => n + c.ranges.size, 0);
    expect(inCells).toBe(map.buildings.filter((b) => b.kind !== 5).length);
    expect(group.children.length).toBe(cells.size);
    expect(cells.size).toBeLessThan(120);
    for (const c of cells.values()) {
      expect(c.r).toBeLessThan(600);
      expect(Math.abs(c.x)).toBeLessThan(MAP_HALF_M);
    }
  });

  it('has roofs that face outwards', () => {
    const n = gableRoof(8, 10, 3).getAttribute('normal');
    for (let i = 0; i < n.count; i++) expect(n.getY(i)).toBeGreaterThan(-1e-6);
    expect(n.getY(0)).toBeGreaterThan(0.5);
  });
});
