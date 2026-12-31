import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PACKAGES, SPEC } from '../src/rts/config';
import { SUPPORT_HELI } from '../src/rts/campaign/mission';
import { MISSIONS } from '../src/rts/campaign/missions';
import { MISSIONS_EAST } from '../src/rts/campaign/missionsEast';
import { TRAINING } from '../src/rts/campaign/trainingMission';
import { GameMap } from '../src/rts/map/gameMap';
import { missionUnitKeys } from '../src/rts/render/glbModels';
import { Sim } from '../src/rts/sim/sim';

const modelsDir = new URL('../public/models/rts/', import.meta.url);

describe('reserve unit mi28', () => {
  it('is unused by shop packages and campaign missions, and SUPPORT_HELI uses ka52', () => {
    for (const pkg of PACKAGES) {
      expect(pkg.units, pkg.id).not.toContain('mi28');
      expect(pkg.passengers, pkg.id).not.toContain('mi28');
    }
    for (const def of [...MISSIONS, ...MISSIONS_EAST, TRAINING]) {
      for (const west of ['pl', 'nato'] as const) {
        expect(missionUnitKeys(def, west), `${def.id} (${west})`).not.toContain('mi28');
      }
    }
    expect(SUPPORT_HELI[1].key).toBe('ka52');
  });

  it('has identical performance specs to ka52', () => {
    const { key: _k1, name: _n1, short: _s1, ...ka52 } = SPEC.ka52;
    const { key: _k2, name: _n2, short: _s2, ...mi28 } = SPEC.mi28;
    expect(ka52).toEqual(mi28);
  });

  it('still spawns and survives several seconds of simulation', () => {
    const map = new GameMap(2025);
    const sim = new Sim(map, 1);
    const heli = sim.spawn('mi28', 1, 0, 0, 0);
    heli.y = map.heightAt(0, 0) + (SPEC.mi28.flightAlt ?? 38);
    for (let i = 0; i < 30 * 5; i++) {
      sim.step();
      sim.events.length = 0;
    }
    expect(heli.alive).toBe(true);
  });

  it('has both ka52 and mi28 entries in models.json with files on disk', () => {
    const models = JSON.parse(readFileSync(new URL('models.json', modelsDir), 'utf8')) as Record<string, { file: string }>;
    for (const key of ['ka52', 'mi28'] as const) {
      expect(models[key], key).toBeDefined();
      expect(existsSync(new URL(models[key]!.file, modelsDir)), `${key}: ${models[key]!.file}`).toBe(true);
    }
  });
});
