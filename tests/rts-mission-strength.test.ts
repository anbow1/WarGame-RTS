import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { makeFreshCarriedUnit } from '../src/rts/campaign/campaignSave';
import { forceStrength, MissionState, setupMission } from '../src/rts/campaign/mission';
import { MISSIONS } from '../src/rts/campaign/missions';
import type { CarriedUnit } from '../src/rts/campaign/types';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { loadGame, saveGame, type SaveMeta } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

const m6 = MISSIONS.find((m) => m.id === 'm6-kociol')!;
const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

const STRENGTH_MSG = 'Wróg widzi siłę twojego zgrupowania i wzmocnił obronę.';

function makeCarriedList(counts: Partial<Record<Parameters<typeof makeFreshCarriedUnit>[1], number>>): CarriedUnit[] {
  const out: CarriedUnit[] = [];
  let seq = 1;
  for (const [key, count] of Object.entries(counts) as [Parameters<typeof makeFreshCarriedUnit>[1], number][]) {
    for (let i = 0; i < count; i++) {
      out.push(makeFreshCarriedUnit(`u${seq++}`, key));
    }
  }
  return out;
}

describe('Mission enemy strength matching', () => {
  it('computes forceStrength weights by unit class', () => {
    expect(forceStrength(['k2'])).toBe(3);
    expect(forceStrength(['borsuk'])).toBe(2);
    expect(forceStrength(['plInf', 'plAaInf'])).toBe(2);
    expect(forceStrength(['poprad', 'rak', 'krab'])).toBe(3);
    expect(forceStrength(['jelcz', 'jelczS', 'ah64'])).toBe(0);
    expect(forceStrength(['k2', 'borsuk', 'plInf', 'poprad', 'rak', 'krab', 'jelcz', 'jelczS', 'ah64'])).toBe(9);
  });

  it('keeps enemyHard false for weak or default carried forces in m6 campaign normal', () => {
    const weakCarried = makeCarriedList({ k2: 4, borsuk: 4, plInf: 4, poprad: 1 });
    const sim = new Sim(map, 101, ['pl', m6.enemy.faction], m6);
    const state = setupMission(sim, m6, 'pl', 'normal', { campaign: true, carriedUnits: weakCarried });

    expect(state.enemyHard).toBe(false);
    const enemyTanks = sim.unitList.filter((u) => u.side === 1 && u.key === 't72b3m');
    const enemyAtgms = sim.unitList.filter((u) => u.side === 1 && u.key === 'ruAtgm');
    expect(enemyTanks).toHaveLength(3);
    expect(enemyAtgms).toHaveLength(2);
    expect(sim.events.some((e) => e.t === 'message' && e.text === STRENGTH_MSG)).toBe(false);
  });

  it('enables enemyHard, spawns hardForces, and messages player when carried force is >= 1.5x default', () => {
    // Default non-fixed pl strength in m6 is 30 (6 tanks = 18, 4 IFVs = 8, 4 inf = 4).
    // 16 tanks + 4 IFVs + 4 inf + 1 AA = 48 + 8 + 4 + 1 = 61 (~2x default).
    const strongCarried = makeCarriedList({ k2: 16, borsuk: 4, plInf: 4, poprad: 1 });
    const sim = new Sim(map, 102, ['pl', m6.enemy.faction], m6);
    const state = setupMission(sim, m6, 'pl', 'normal', { campaign: true, carriedUnits: strongCarried });

    expect(state.enemyHard).toBe(true);
    const enemyTanks = sim.unitList.filter((u) => u.side === 1 && u.key === 't72b3m');
    const enemyAtgms = sim.unitList.filter((u) => u.side === 1 && u.key === 'ruAtgm');
    expect(enemyTanks).toHaveLength(4);
    expect(enemyAtgms).toHaveLength(3);
    expect(sim.events.filter((e) => e.t === 'message' && e.side === 0 && e.text === STRENGTH_MSG)).toHaveLength(1);
  });

  it('stays false in quick play (without campaign/carriedUnits) on normal', () => {
    const sim = new Sim(map, 103, ['pl', m6.enemy.faction], m6);
    const state = setupMission(sim, m6, 'pl', 'normal');

    expect(state.enemyHard).toBe(false);
    expect(sim.unitList.filter((u) => u.side === 1 && u.key === 't72b3m')).toHaveLength(3);
    expect(sim.events.some((e) => e.t === 'message' && e.text === STRENGTH_MSG)).toBe(false);
  });

  it('sets enemyHard true on hard difficulty without sending the strength warning message', () => {
    const sim = new Sim(map, 104, ['pl', m6.enemy.faction], m6);
    const state = setupMission(sim, m6, 'pl', 'hard');

    expect(state.enemyHard).toBe(true);
    expect(sim.unitList.filter((u) => u.side === 1 && u.key === 't72b3m')).toHaveLength(4);
    expect(sim.events.some((e) => e.t === 'message' && e.text === STRENGTH_MSG)).toBe(false);

    // Even with strong carried units on hard difficulty, no strength warning is sent.
    const strongCarried = makeCarriedList({ k2: 16, borsuk: 4, plInf: 4, poprad: 1 });
    const simHardCarry = new Sim(map, 105, ['pl', m6.enemy.faction], m6);
    const stateHardCarry = setupMission(simHardCarry, m6, 'pl', 'hard', { campaign: true, carriedUnits: strongCarried });
    expect(stateHardCarry.enemyHard).toBe(true);
    expect(simHardCarry.events.some((e) => e.t === 'message' && e.text === STRENGTH_MSG)).toBe(false);
  });

  it('persists enemyHard across toPlain/fromPlain, saveGame/loadGame, and defaults old saves to their difficulty', () => {
    const strongCarried = makeCarriedList({ k2: 16, borsuk: 4, plInf: 4, poprad: 1 });
    const sim = new Sim(map, 106, ['pl', m6.enemy.faction], m6);
    const state = setupMission(sim, m6, 'pl', 'normal', { campaign: true, carriedUnits: strongCarried });
    expect(state.enemyHard).toBe(true);

    const plain = JSON.parse(JSON.stringify(state.toPlain()));
    const restored = MissionState.fromPlain(plain);
    expect(restored.enemyHard).toBe(true);
    expect(restored.difficulty).toBe('normal');

    // An old save without enemyHard falls back to its difficulty.
    const legacyPlain = { ...plain };
    delete legacyPlain.enemyHard;
    legacyPlain.difficulty = 'hard';
    expect(MissionState.fromPlain(legacyPlain).enemyHard).toBe(true);
    legacyPlain.difficulty = 'normal';
    expect(MissionState.fromPlain(legacyPlain).enemyHard).toBe(false);

    // Full saveGame/loadGame round-trip preserves enemyHard.
    const ai = new AiCommander(1, 1);
    const meta: SaveMeta = {
      seed: CAMPAIGN_LAYOUT.seed,
      side: 0,
      factions: ['pl', m6.enemy.faction],
      difficulty: 1,
      savedAt: 0,
      camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 },
      mission: { id: m6.id, faction: 'pl' },
    };
    const saved = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    const loaded = loadGame(saved, map);
    expect(loaded.sim.mission?.enemyHard).toBe(true);
    expect(loaded.sim.mission?.difficulty).toBe('normal');
  });
});
