// The Russian side of the campaign: factions, packages, its own save, field works in mission data.
import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import {
  applyMissionFloor,
  buyRefitPackage,
  clearCampaignSave,
  createNewCampaign,
  makeFreshCarriedUnit,
  migrateCampaignSave,
  readCampaignSave,
  recordMissionVictory,
  refitPackagesForMission,
  storeCampaignSave,
} from '../src/rts/campaign/campaignSave';
import { missionPackages, setupMission } from '../src/rts/campaign/mission';
import { campaignSides, describeFixedForces, describeMissionForces, missionBriefing, parseCampFaction, parseWest } from '../src/rts/campaign/missionUi';
import { campaignCatalog, campaignMissions, campaignOf, campaignTotal, missionById, MISSIONS } from '../src/rts/campaign/missions';
import { MISSIONS_EAST } from '../src/rts/campaign/missionsEast';
import type { MissionDef, WestFaction } from '../src/rts/campaign/types';
import { SPEC } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { missionUnitKeys } from '../src/rts/render/glbModels';
import { AiCommander } from '../src/rts/sim/ai';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const WEST: WestFaction[] = ['pl', 'nato'];
const r1 = MISSIONS_EAST[0]!;

function battle(def: MissionDef, west: WestFaction, difficulty: 'normal' | 'hard' = 'normal') {
  const sim = new Sim(map, 7, [west, 'ru'], def);
  const state = setupMission(sim, def, west, difficulty);
  return { sim, state };
}

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  } as unknown as Storage;
}

describe('Russian campaign data', () => {
  it('lists its missions apart from the western ones, all played from the east', () => {
    expect(campaignMissions('west')).toBe(MISSIONS);
    expect(campaignMissions('east')).toBe(MISSIONS_EAST);
    expect(campaignTotal('east')).toBe(6);
    for (const def of MISSIONS_EAST) {
      expect(campaignOf(def)).toBe('east');
      expect(missionById(def.id)).toBe(def);
    }
    for (const def of MISSIONS) expect(campaignOf(def)).toBe('west');
    for (const entry of campaignCatalog('east')) {
      const def = MISSIONS_EAST.find((m) => m.id === entry.id);
      expect(entry.available, entry.id).toBe(Boolean(def));
      if (def) expect([def.index, def.title]).toEqual([entry.index, entry.title]);
    }
  });

  it.each(WEST)('puts Russian units on the player side and %s units on the other, inside the mission area', (west) => {
    for (const def of MISSIONS_EAST) {
      for (const difficulty of ['normal', 'hard'] as const) {
        const { sim, state } = battle(def, west, difficulty);
        expect(sim.playerSide).toBe(1);
        expect(state.playerFaction).toBe(west);
        const own = sim.unitList.filter((u) => u.side === 1);
        const foe = sim.unitList.filter((u) => u.side === 0);
        expect(own.length).toBeGreaterThan(5);
        // waves and the supply column only come later
        const later = Boolean(def.enemyColumn) || (def.events ?? []).some((e) => e.actions.some((a) => a.kind === 'wave'));
        if (!later) expect(foe.length).toBeGreaterThan(2);
        for (const u of sim.unitList) {
          expect(SPEC[u.key].side, u.key).toBe(u.side);
          if (!u.onMap) continue;
          expect(u.x, u.key).toBeGreaterThan(def.area.x0);
          expect(u.x, u.key).toBeLessThan(def.area.x1);
          expect(u.z, u.key).toBeGreaterThan(def.area.z0);
          expect(u.z, u.key).toBeLessThan(def.area.z1);
        }
        const other = west === 'pl' ? ['usInf', 'm2a4', 'm1a2'] : ['plInf', 'borsuk', 'k2'];
        expect(foe.some((u) => other.includes(u.key))).toBe(false);
        const all: string[] = [...missionUnitKeys(def, west)];
        expect(all.some((k) => other.includes(k))).toBe(false);
        expect(all).toContain(west === 'pl' ? 'borsuk' : 'm2a4');
      }
    }
  });

  it('offers Russian packages in battle and between missions', () => {
    for (const west of WEST) {
      const { sim } = battle(r1, west);
      const shop = missionPackages(sim, 1);
      expect(shop.length).toBe(r1.player.roles.length);
      expect(shop.every((p) => p.faction === 'ru')).toBe(true);
      expect(shop.map((p) => p.id)).toContain('r-eng');
      const refit = refitPackagesForMission(r1, west);
      expect(refit.length).toBeGreaterThan(0);
      expect(refit.every((p) => p.pkg.faction === 'ru')).toBe(true);
    }
  });

  it('describes the briefing with Russian forces', () => {
    const lines = describeMissionForces(r1, 'nato').join(' | ');
    expect(lines).toContain('3× Czołg T-72B3M');
    expect(lines).toContain('Drużyna saperów');
    expect(missionBriefing(r1, 'hard')).not.toEqual(missionBriefing(r1, 'normal'));
    expect(campaignSides('east', 'pl')).toBe('Rosja przeciw Polsce');
    expect(campaignSides('west', 'nato')).toBe('NATO');
    expect([parseCampFaction('ru'), parseCampFaction('x'), parseWest('ru'), parseWest('nato')]).toEqual(['ru', 'pl', 'pl', 'nato']);
  });

  it('loads the models of both sides and nothing of the other opponent', () => {
    const keys = missionUnitKeys(r1, 'pl');
    for (const k of ['t72b3m', 'bmp2m', 'ruInf', 'ruSap', 'chosta', 'pancyr', 'k2', 'borsuk', 'plInf', 'drone_orlan']) expect(keys, k).toContain(k);
    for (const k of ['m1a2', 'm2a4', 'usInf', 'ah64']) expect(keys, k).not.toContain(k);
  });
});

describe('field works in mission data', () => {
  it('lays mines the player does not know of and keeps them in a saved game', () => {
    const { sim } = battle(r1, 'pl');
    const all = r1.fieldWorks!;
    expect(sim.mineFields).toHaveLength(all.mines!.filter((m) => !m.hardOnly).length);
    expect(sim.works).toHaveLength(all.positions!.filter((m) => !m.hardOnly).length);
    for (const f of sim.mineFields) {
      expect(f.side).toBe(0);
      expect(f.knownTo).toEqual([true, false]);
    }
    expect(battle(r1, 'pl', 'hard').sim.mineFields).toHaveLength(all.mines!.length);

    const ai = new AiCommander(0, 1, { posture: 'defend', buy: false, defendSites: ['Olszyny'] });
    for (let i = 0; i < 90; i++) {
      sim.step();
      ai.update(sim);
    }
    const saved = saveGame(sim, ai, {
      seed: CAMPAIGN_LAYOUT.seed, side: 1, factions: ['pl', 'ru'], difficulty: 1, savedAt: 0,
      camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 1 },
      mission: { id: r1.id, faction: 'pl' },
    });
    const { sim: back } = loadGame(JSON.parse(JSON.stringify(saved)), map);
    expect(back.mineFields).toEqual(sim.mineFields);
    expect(back.works).toEqual(sim.works);
    expect(back.mission?.defId).toBe(r1.id);
  });
});

it('names the units that join on the spot in the briefing of a campaign mission', () => {
  const r2 = missionById('r2-bateria')!;
  expect(describeFixedForces(r2, 'pl')).toEqual([`2× ${SPEC.bmp3.name}`, `2× ${SPEC.ruInf.name}`]);
  expect(describeFixedForces(r1, 'pl')).toEqual([]);
  // all of them are part of the full list shown for a mission played on its own
  expect(describeMissionForces(r2, 'pl')).toContain(`2× ${SPEC.bmp3.name}`);
});

describe('Russian campaign save', () => {
  it('is kept apart from the western one', () => {
    const storage = memoryStorage();
    const west = createNewCampaign('nato', 'hard');
    const east = createNewCampaign('pl', 'normal', 'east');
    expect(storeCampaignSave(west, storage)).toBe(true);
    expect(storeCampaignSave(east, storage)).toBe(true);
    expect(readCampaignSave(storage)).toMatchObject({ campaign: 'west', faction: 'nato', difficulty: 'hard' });
    expect(readCampaignSave(storage, 'east')).toMatchObject({ campaign: 'east', faction: 'pl', difficulty: 'normal' });
    clearCampaignSave(storage, 'east');
    expect(readCampaignSave(storage, 'east')).toBeNull();
    expect(readCampaignSave(storage)?.faction).toBe('nato');
  });

  it('reads a save made before there were two campaigns as the western one', () => {
    const old = JSON.parse(JSON.stringify(createNewCampaign('pl', 'normal'))) as Record<string, unknown>;
    delete old.campaign;
    expect(migrateCampaignSave(old)?.campaign).toBe('west');
  });

  it('goes on with Russian units: victory, purchase and the minimum force', () => {
    const { sim, state } = battle(r1, 'nato');
    const save = createNewCampaign('nato', 'normal', 'east');
    for (const o of state.objectives) o.status = 'done';
    recordMissionVictory(save, r1, sim, state.objectives, state.startVehicleIds);
    expect(save.completedMissions).toEqual([r1.id]);
    expect(save.phase).toBe(MISSIONS_EAST.length > 1 ? 'refit' : 'complete');
    expect(save.survivors.length).toBeGreaterThan(5);
    expect(save.survivors.every((u) => SPEC[u.key].side === 1)).toBe(true);

    save.points = 1000;
    const before = save.survivors.length;
    expect(buyRefitPackage(save, r1, 'ifv').ok).toBe(true);
    expect(save.survivors.slice(before).map((u) => u.key).sort()).toEqual(['bmp2m', 'ruInf']);

    const next: MissionDef = { ...r1, player: { ...r1.player, minFloor: { tank: 2, ifv: 1, infantry: 2, engineers: 1, mortar: 1 } } };
    const floor = applyMissionFloor(next, [makeFreshCarriedUnit('c1', 't72b3m')], 'nato');
    expect(floor.toppedUp).toBe(true);
    const keys = floor.units.map((u) => u.key);
    expect(keys.filter((k) => k === 't72b3m')).toHaveLength(2);
    expect(keys).toEqual(expect.arrayContaining(['bmp2m', 'ruInf', 'ruSap', 'chosta']));
    expect(keys.every((k) => SPEC[k].side === 1)).toBe(true);
  });
});
