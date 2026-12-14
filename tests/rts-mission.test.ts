import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { missionPackages, setupMission, updateMission } from '../src/rts/campaign/mission';
import {
  campaignAiDifficulty,
  decodeRetryFlag,
  encodeRetryFlag,
  missionBriefing,
  parseCampaignDifficulty,
} from '../src/rts/campaign/missionUi';
import { MISSIONS } from '../src/rts/campaign/missions';
import { type Faction, type Side } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { orderFront, orderMove } from '../src/rts/sim/orders';
import { loadGame, mapForSave, saveGame, type SaveMeta } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

const m1 = MISSIONS[0]!;

function stepSeconds(sim: Sim, seconds: number, ai?: AiCommander): void {
  const ticks = Math.round(seconds * 30);
  for (let i = 0; i < ticks; i++) {
    sim.step();
    if (ai) ai.update(sim);
    sim.events.length = 0;
  }
}

describe('campaign mission engine', () => {
  const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

  it('builds CAMPAIGN_LAYOUT with matching settlements, 4 entries, and Lipnik west of the river', () => {
    expect(map.layout).toBe(CAMPAIGN_LAYOUT);
    expect(map.settlements.map((s) => s.name)).toEqual(CAMPAIGN_LAYOUT.settlements.map((s) => s.name));
    expect(map.entries).toHaveLength(4);
    expect(map.entries.filter((e) => e.side === 0)).toHaveLength(2);
    expect(map.entries.filter((e) => e.side === 1)).toHaveLength(2);
    const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;
    expect(lipnik).toBeDefined();
    expect(lipnik.x).toBeLessThan(map.river.x(lipnik.z));
    for (const s of map.settlements) {
      expect(s.x).toBeGreaterThanOrEqual(-3150);
      expect(s.x).toBeLessThanOrEqual(3150);
      if (s.name !== 'Mostki') {
        expect(map.river.distance(s.x, s.z)).toBeGreaterThanOrEqual(320);
      }
    }
  });

  it('setupMission spawns all forces for pl and nato on passable dry ground with enemies near Lipnik', () => {
    const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;
    for (const faction of ['pl', 'nato'] as const) {
      const sim = new Sim(map, 101, [faction, m1.enemy.faction], m1);
      const state = setupMission(sim, m1, faction);
      expect(sim.mission).toBe(state);
      expect(sim.area).toEqual(m1.area);
      expect(sim.objectives).toHaveLength(1);
      expect(sim.objectives[0]!.site.name).toBe('Lipnik');
      expect(sim.sides[0].points).toBe(m1.player.points);
      expect(sim.sides[1].points).toBe(m1.enemy.points);

      const playerUnits = sim.unitList.filter((u) => u.side === 0);
      const enemyUnits = sim.unitList.filter((u) => u.side === 1);
      expect(playerUnits).toHaveLength(11);
      expect(state.startIds).toHaveLength(11);
      expect(state.startVehicleIds).toHaveLength(9);
      expect(enemyUnits).toHaveLength(6);

      for (const u of sim.unitList) {
        if (!u.onMap || u.isAir) continue;
        const cover = map.coverAt(u.x, u.z);
        expect(cover).not.toBe(COVER.WATER);
        const navCls = map.navClass(u.spec.mobility, u.spec.amphibious);
        const cell = map.nav.cellOf(u.x, u.z);
        expect(Number.isFinite(map.navCost[navCls][cell]!)).toBe(true);
      }

      for (const e of enemyUnits) {
        expect(Math.hypot(e.x - lipnik.x, e.z - lipnik.z)).toBeLessThanOrEqual(600);
      }

      const shop = missionPackages(sim, 0);
      expect(shop.map((p) => p.id)).toEqual(
        faction === 'pl' ? ['p-ifv', 'p-truck', 'p-supply', 'p-aa', 'p-aainf'] : ['n-ifv', 'n-truck', 'n-supply', 'n-aa', 'n-aainf'],
      );
    }
  });

  it('hard difficulty adds the hardForces (5 more enemy units) and normal does not', () => {
    const normal = new Sim(map, 101, ['pl', m1.enemy.faction], m1);
    setupMission(normal, m1, 'pl');
    expect(normal.unitList.filter((u) => u.side === 1)).toHaveLength(6);

    const hard = new Sim(map, 101, ['pl', m1.enemy.faction], m1);
    setupMission(hard, m1, 'pl', 'hard');
    expect(hard.unitList.filter((u) => u.side === 1)).toHaveLength(11);
    expect(hard.unitList.filter((u) => u.side === 0)).toHaveLength(11);
  });

  it('difficulty helpers: briefing variant, AI factor, retry flag round trip', () => {
    expect(parseCampaignDifficulty('hard')).toBe('hard');
    expect(parseCampaignDifficulty('x')).toBe('normal');
    expect(parseCampaignDifficulty(null)).toBe('normal');
    expect(campaignAiDifficulty('normal')).toBe(1);
    expect(campaignAiDifficulty('hard')).toBe(1.35);
    const n = missionBriefing(m1, 'normal');
    const h = missionBriefing(m1, 'hard');
    expect(n).toHaveLength(m1.briefing.length);
    expect(h[1]).not.toBe(n[1]);
    expect(h[0]).toBe(n[0]);
    expect(h[1]).toContain('posterunek');

    const raw = encodeRetryFlag({ missionId: 'm1-lipnik', faction: 'nato', difficulty: 'hard' });
    expect(decodeRetryFlag(raw)).toEqual({ missionId: 'm1-lipnik', faction: 'nato', difficulty: 'hard' });
    expect(decodeRetryFlag('{"missionId":"m1-lipnik","faction":"pl"}')?.difficulty).toBe('normal');
    expect(decodeRetryFlag('nonsense')).toBeNull();
    expect(decodeRetryFlag(null)).toBeNull();
  });

  it('tracks capture and clear objectives (including 20 s hold timer and reset)', () => {
    const sim = new Sim(map, 102, ['pl', 'ru'], m1);
    const state = setupMission(sim, m1, 'pl');
    const obj = sim.objectives[0]!;
    const lipnik = obj.site;
    const captureProg = () => state.objectives.find((o) => o.id === 'capture-lipnik')!;
    const clearProg = () => state.objectives.find((o) => o.id === 'clear-lipnik')!;

    expect(captureProg().status).toBe('active');
    expect(clearProg().status).toBe('active');

    // Capture becomes done when player owns Lipnik.
    obj.owner = 0;
    obj.control = 1;
    updateMission(sim);
    expect(captureProg().status).toBe('done');
    expect(clearProg().status).toBe('active');
    expect(clearProg().clearTimer).toBe(0);

    // Move all enemy units outside clear radius (site.r + 150 = 450 m).
    const enemies = sim.unitList.filter((u) => u.side === 1);
    for (const e of enemies) {
      e.x = e.prevX = lipnik.x + 800;
      e.z = e.prevZ = lipnik.z;
    }

    // After 10 seconds with no enemies in radius, timer is 10 and still active.
    for (let i = 0; i < 10; i++) updateMission(sim);
    expect(clearProg().clearTimer).toBe(10);
    expect(clearProg().status).toBe('active');

    // Put one enemy back inside radius -> timer resets to 0.
    const lone = enemies[0]!;
    lone.x = lone.prevX = lipnik.x + 100;
    lone.z = lone.prevZ = lipnik.z;
    updateMission(sim);
    expect(clearProg().clearTimer).toBe(0);
    expect(clearProg().status).toBe('active');

    // Remove it again and keep Lipnik unowned so win doesn't trigger early; 20 s completes clear.
    obj.owner = -1;
    obj.control = 0;
    lone.x = lone.prevX = lipnik.x + 800;
    for (let i = 0; i < 20; i++) updateMission(sim);
    expect(clearProg().status).toBe('done');
    expect(captureProg().status).toBe('active');
    expect(sim.winner).toBe(-1);

    // Once clear is done, an enemy re-entering does not undo clear; owning Lipnik wins the mission.
    lone.x = lone.prevX = lipnik.x + 100;
    obj.owner = 0;
    obj.control = 1;
    updateMission(sim);
    expect(clearProg().status).toBe('done');
    expect(captureProg().status).toBe('done');
    expect(state.result).toBe(1);
    expect(sim.winner).toBe(0);
    expect(state.objectives.find((o) => o.id === 'preserve-vehicles')!.status).toBe('done');
  });

  it('handles time limit defeat, loss-fraction defeat, and preserve objective failure at 3 vehicle losses', () => {
    // 1) Time limit failure
    {
      const sim = new Sim(map, 103, ['pl', 'ru'], m1);
      const state = setupMission(sim, m1, 'pl');
      sim.time = m1.fail.timeLimit! + 1;
      updateMission(sim);
      expect(state.result).toBe(0);
      expect(state.failReason.length).toBeGreaterThan(0);
      expect(sim.winner).toBe(1);
    }

    // 2) Preserve fails at 3 vehicle losses, and > 60% start unit losses fails mission
    {
      const sim = new Sim(map, 104, ['nato', 'ru'], m1);
      const state = setupMission(sim, m1, 'nato');
      const preserve = () => state.objectives.find((o) => o.id === 'preserve-vehicles')!;

      // Kill 2 player vehicles -> preserve still active
      for (const id of state.startVehicleIds.slice(0, 2)) {
        sim.destroy(sim.units.get(id)!, false, 1);
      }
      updateMission(sim);
      expect(preserve().status).toBe('active');
      expect(sim.winner).toBe(-1);

      // Kill 3rd player vehicle -> preserve fails, mission still running
      sim.destroy(sim.units.get(state.startVehicleIds[2]!)!, false, 1);
      updateMission(sim);
      expect(preserve().status).toBe('failed');
      expect(sim.winner).toBe(-1);

      // Kill enough start units so dead / startIds.length > 0.6 (7 of 10)
      for (const id of state.startIds) {
        const u = sim.units.get(id);
        if (u && u.alive) sim.destroy(u, true, 1);
        const dead = state.startIds.filter((sid) => !sim.units.get(sid)?.alive).length;
        if (dead / state.startIds.length > m1.fail.maxLossFraction!) break;
      }
      updateMission(sim);
      expect(state.result).toBe(0);
      expect(state.failReason.length).toBeGreaterThan(0);
      expect(sim.winner).toBe(1);
    }
  });

  it('clamps move and front orders into sim.area with 30 m inset', () => {
    const sim = new Sim(map, 105, ['pl', 'ru'], m1);
    setupMission(sim, m1, 'pl');
    const supply = sim.unitList.find((u) => u.side === 0 && u.spec.cls === 'supply')!;
    orderMove(sim, [supply], 2000, 3500);
    expect(supply.orders[0]!.x).toBeLessThanOrEqual(m1.area.x1 - 30);
    expect(supply.orders[0]!.z).toBeLessThanOrEqual(m1.area.z1 - 30);

    orderFront(sim, [supply], 1000, -3000, 1200, -3000, 0);
    expect(supply.orders[0]!.x).toBeLessThanOrEqual(m1.area.x1 - 30);
    expect(supply.orders[0]!.z).toBeGreaterThanOrEqual(m1.area.z0 + 30);
  });

  it('defend AI keeps enemy units within 900 m of Lipnik over 120 s when no player units are near', () => {
    const sim = new Sim(map, 106, ['pl', 'ru'], m1);
    setupMission(sim, m1, 'pl');
    const ai = new AiCommander(1, 1, {
      posture: m1.enemy.posture,
      buy: m1.enemy.buy,
      defendSites: m1.enemy.defendSites,
    });
    const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;

    stepSeconds(sim, 120, ai);

    const enemyUnits = sim.unitList.filter((u) => u.side === 1 && u.alive);
    expect(enemyUnits.length).toBeGreaterThan(0);
    for (const u of enemyUnits) {
      expect(Math.hypot(u.x - lipnik.x, u.z - lipnik.z)).toBeLessThanOrEqual(900);
    }
    expect(sim.sides[1].queue).toHaveLength(0);
    expect(sim.sides[1].points).toBe(0);
  }, 30000);

  it('smoke test: mission 1 with defending enemy AI runs 300 sim-seconds without throwing', () => {
    const sim = new Sim(map, 107, ['pl', 'ru'], m1);
    setupMission(sim, m1, 'pl');
    const ai = new AiCommander(1, 1, {
      posture: m1.enemy.posture,
      buy: m1.enemy.buy,
      defendSites: m1.enemy.defendSites,
    });
    const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;
    const playerGround = sim.unitList.filter((u) => u.side === 0 && u.onMap && u.spec.cls !== 'mortar' && u.spec.cls !== 'supply');
    orderMove(sim, playerGround, lipnik.x - 200, lipnik.z, { aggressive: true });

    expect(() => stepSeconds(sim, 300, ai)).not.toThrow();
    expect(sim.time).toBeGreaterThanOrEqual(300 - 1e-6);
  }, 30000);

  it('round-trips a mission game through saveGame and loadGame preserving objectives and area', () => {
    const sim = new Sim(map, 108, ['pl', 'ru'], m1);
    const state = setupMission(sim, m1, 'pl');
    const ai = new AiCommander(1, 1, {
      posture: m1.enemy.posture,
      buy: m1.enemy.buy,
      defendSites: m1.enemy.defendSites,
    });

    // Advance a bit and mutate objective states so we test non-default values.
    stepSeconds(sim, 5, ai);
    sim.objectives[0]!.owner = 0;
    sim.objectives[0]!.control = 1;
    const clearProg = state.objectives.find((o) => o.id === 'clear-lipnik')!;
    clearProg.clearTimer = 12;
    updateMission(sim);
    expect(state.objectives.find((o) => o.id === 'capture-lipnik')!.status).toBe('done');

    const meta: SaveMeta = {
      seed: CAMPAIGN_LAYOUT.seed,
      side: 0 as Side,
      factions: ['pl', 'ru'] as [Faction, Faction],
      difficulty: 1,
      savedAt: 123456,
      camera: { tx: -2500, tz: 300, dist: 900, yaw: 0, tilt: 0 },
      mission: { id: m1.id, faction: 'pl' },
    };

    const raw = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    const rebuiltMap = mapForSave(raw.meta);
    expect(rebuiltMap.layout).toBe(CAMPAIGN_LAYOUT);

    const loaded = loadGame(raw, rebuiltMap);
    expect(loaded.sim.area).toEqual(m1.area);
    expect(loaded.sim.mission).not.toBeNull();
    expect(loaded.sim.mission!.defId).toBe(m1.id);
    expect(loaded.sim.mission!.playerFaction).toBe('pl');
    expect(loaded.sim.mission!.objectives).toEqual(state.objectives);
    expect(loaded.sim.mission!.startIds).toEqual(state.startIds);
    expect(loaded.sim.mission!.startVehicleIds).toEqual(state.startVehicleIds);
    expect(loaded.sim.objectives).toHaveLength(1);
    expect(loaded.sim.objectives[0]!.site.name).toBe('Lipnik');
    expect(loaded.sim.objectives[0]!.owner).toBe(0);
    expect(loaded.ai.saveState().posture).toBe('defend');
    expect(loaded.ai.saveState().buy).toBe(false);
    expect(loaded.ai.saveState().defendSites).toEqual(['Lipnik']);
  }, 30000);

  it('save and resume of a campaign mission preserves mission id, time limit, difficulty, area, camera, and old-save compatibility', () => {
    const sim = new Sim(map, 109, ['pl', 'ru'], m1);
    setupMission(sim, m1, 'pl', 'hard');
    const ai = new AiCommander(1, campaignAiDifficulty('hard'), {
      posture: m1.enemy.posture,
      buy: m1.enemy.buy,
      defendSites: m1.enemy.defendSites,
    });
    stepSeconds(sim, 60, ai);
    const savedCamera = { tx: -2615.5, tz: 142.25, dist: 520, yaw: 1.15, tilt: 0.12 };
    const meta: SaveMeta = {
      seed: CAMPAIGN_LAYOUT.seed,
      side: 0 as Side,
      factions: ['pl', 'ru'] as [Faction, Faction],
      difficulty: campaignAiDifficulty('hard'),
      savedAt: 999999,
      camera: savedCamera,
      mission: { id: m1.id, faction: 'pl', difficulty: 'hard', timeLimit: m1.fail.timeLimit },
    };

    const raw = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    const loaded = loadGame(raw, mapForSave(raw.meta));
    expect(loaded.sim.time).toBeCloseTo(60, 4);
    expect(loaded.sim.mission?.defId).toBe(m1.id);
    expect(loaded.sim.area).toEqual(m1.area);
    expect(loaded.ai.difficulty).toBeCloseTo(1.35, 5);
    expect(raw.meta.mission?.timeLimit).toBe(m1.fail.timeLimit);
    expect(raw.meta.camera).toEqual(savedCamera);

    // Backward compatibility: older v4 save without sim.area or meta.mission.difficulty still loads cleanly
    const legacy = JSON.parse(JSON.stringify(raw));
    legacy.version = 4;
    delete legacy.sim.area;
    delete legacy.meta.mission.difficulty;
    delete legacy.meta.mission.timeLimit;
    legacy.meta.difficulty = 1;
    const loadedLegacy = loadGame(legacy, mapForSave(legacy.meta));
    expect(loadedLegacy.sim.area).toEqual(m1.area);
    expect(loadedLegacy.sim.mission?.defId).toBe(m1.id);
    expect(loadedLegacy.ai.difficulty).toBe(1);
  }, 30000);
});
