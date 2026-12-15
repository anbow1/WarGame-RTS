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
import type { MissionDef } from '../src/rts/campaign/types';
import { SPEC, type Faction, type Side } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { missionUnitKeys } from '../src/rts/render/glbModels';
import { AiCommander } from '../src/rts/sim/ai';
import { applyBlast, applyPenetration } from '../src/rts/sim/damage';
import { damageBuilding, enterBuilding } from '../src/rts/sim/garrison';
import { orderFront, orderMove } from '../src/rts/sim/orders';
import { loadGame, mapForSave, saveGame, type SaveMeta } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';
import { signatureOf } from '../src/rts/sim/spotting';

const m1 = MISSIONS[0]!;
const m2 = MISSIONS[1]!;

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

  it('hard difficulty adds the hardForces (1 more enemy unit) and normal does not', () => {
    const normal = new Sim(map, 101, ['pl', m1.enemy.faction], m1);
    setupMission(normal, m1, 'pl');
    expect(normal.unitList.filter((u) => u.side === 1)).toHaveLength(6);

    const hard = new Sim(map, 101, ['pl', m1.enemy.faction], m1);
    setupMission(hard, m1, 'pl', 'hard');
    expect(hard.unitList.filter((u) => u.side === 1)).toHaveLength(7);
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
    expect(h[1]).toContain('wzmocnionego plutonu');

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

  it('triggers fire once on time and objective completion, persist in save.ts, and keep old saves loadable', () => {
    const trigMission: MissionDef = {
      ...m1,
      id: 'test-triggers',
      enemy: { ...m1.enemy, posture: 'waves', forces: [], hardForces: [], defendSites: [] },
      objectives: [
        { id: 'cap', kind: 'capture', site: 'Kamionka', label: 'Zdobądź Kamionkę', primary: false },
        { id: 'hold', kind: 'hold', site: 'Lipnik', seconds: 300, label: 'Utrzymaj Lipnik', primary: true },
      ],
      events: [
        {
          id: 'ev-time',
          when: { kind: 'time', seconds: 5 },
          actions: [
            { kind: 'message', text: 'Wiadomość czasowa' },
            { kind: 'reinforce', forces: [{ pkg: 'p-apc', at: { entry: 1 } }] },
            { kind: 'wave', wave: { forces: [{ pkg: 'r-ifv', at: { site: 'Kamionka', dx: 0, dz: 0 } }], target: 'Lipnik' } },
            { kind: 'bombardment', weapon: 'mortar', at: { site: 'Lipnik', dx: 120, dz: 0 }, radius: 120, duration: 15 },
          ],
        },
        {
          id: 'ev-obj',
          when: { kind: 'objective', id: 'cap' },
          actions: [{ kind: 'message', text: 'Wiadomość po celu' }],
        },
      ],
    };

    const sim = new Sim(map, 110, ['pl', 'ru'], trigMission);
    const state = setupMission(sim, trigMission, 'pl');
    const ai = new AiCommander(1, 1, { posture: 'waves', buy: false, defendSites: [] });
    const messages: string[] = [];
    const run = (sec: number) => {
      for (let i = 0; i < sec * 30; i++) {
        sim.step();
        ai.update(sim);
        for (const e of sim.events) if (e.t === 'message' && e.side === 0) messages.push(e.text);
        sim.events.length = 0;
      }
    };

    run(4);
    expect(state.firedTriggers).toEqual([]);
    run(2);
    expect(state.firedTriggers).toEqual(['ev-time']);
    expect(messages.filter((m) => m === 'Wiadomość czasowa')).toHaveLength(1);
    expect(sim.unitList.some((u) => u.side === 0 && u.key === 'rosomak')).toBe(true);
    expect(sim.unitList.some((u) => u.side === 1 && u.key === 'bmp2m')).toBe(true);
    expect(state.bombardments).toHaveLength(1);

    // Stepping further does not refire ev-time
    run(3);
    expect(messages.filter((m) => m === 'Wiadomość czasowa')).toHaveLength(1);

    // Objective completion fires ev-obj once
    sim.objectives[0]!.owner = 0;
    sim.objectives[0]!.control = 1;
    run(2);
    expect(state.firedTriggers).toContain('ev-obj');
    expect(messages.filter((m) => m === 'Wiadomość po celu')).toHaveLength(1);

    // Save/load preserves firedTriggers & bombardments, and old save without them still loads
    const meta: SaveMeta = {
      seed: CAMPAIGN_LAYOUT.seed,
      side: 0 as Side,
      factions: ['pl', 'ru'] as [Faction, Faction],
      difficulty: 1,
      savedAt: 1,
      camera: { tx: -2500, tz: 300, dist: 900, yaw: 0, tilt: 0 },
      mission: { id: m1.id, faction: 'pl' },
    };
    const raw = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    expect(raw.sim.mission.firedTriggers).toEqual(['ev-time', 'ev-obj']);
    const loaded = loadGame(raw, map);
    expect(loaded.sim.mission!.firedTriggers).toEqual(['ev-time', 'ev-obj']);

    delete raw.sim.mission.firedTriggers;
    delete raw.sim.mission.bombardments;
    delete raw.sim.mission.pendingWaves;
    const loadedOld = loadGame(raw, map);
    expect(loadedOld.sim.mission!.firedTriggers).toEqual([]);
    expect(loadedOld.sim.mission!.bombardments).toEqual([]);
  }, 30000);

  it('enemy waves move together along route waypoints, dismount infantry near target, and advance onto Lipnik', () => {
    const waveMission: MissionDef = {
      ...m2,
      id: 'test-wave',
      fail: {},
      events: [
        {
          id: 'w1',
          when: { kind: 'time', seconds: 1 },
          actions: [
            {
              kind: 'wave',
              wave: {
                forces: [
                  { pkg: 'r-ifv', at: { site: 'Lipnik', dx: 1100, dz: 100 }, heading: -Math.PI / 2 },
                  { pkg: 'r-ifv', at: { site: 'Lipnik', dx: 1100, dz: 180 }, heading: -Math.PI / 2 },
                ],
                route: [{ site: 'Lipnik', dx: 650, dz: 120 }],
                target: 'Lipnik',
              },
            },
          ],
        },
      ],
    };
    const sim = new Sim(map, 111, ['pl', 'ru'], waveMission);
    setupMission(sim, waveMission, 'pl');
    // Remove player defenders so the wave completes its route and dismounts cleanly
    for (const u of sim.unitList) if (u.side === 0) u.alive = false;
    const ai = new AiCommander(1, 1, { posture: 'waves', buy: false, defendSites: [] });
    const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;

    stepSeconds(sim, 40, ai);
    const bmps = sim.unitList.filter((u) => u.side === 1 && u.key === 'bmp2m' && u.alive);
    expect(bmps).toHaveLength(2);
    // Vehicles stayed grouped together (not streaming one by one)
    expect(Math.hypot(bmps[0]!.x - bmps[1]!.x, bmps[0]!.z - bmps[1]!.z)).toBeLessThan(250);

    stepSeconds(sim, 90, ai);
    const infs = sim.unitList.filter((u) => u.side === 1 && u.isInfantry && u.alive);
    expect(infs).toHaveLength(2);
    expect(bmps.every((b) => b.passengers.length === 0)).toBe(true);
    expect(infs.every((sq) => sq.onMap)).toBe(true);
    expect(bmps.some((b) => Math.hypot(b.x - lipnik.x, b.z - lipnik.z) < 400)).toBe(true);
  }, 30000);

  it('hold objective completes at target seconds when owned and fails mission if enemy captures site', () => {
    {
      const sim = new Sim(map, 112, ['pl', 'ru'], m2);
      const state = setupMission(sim, m2, 'pl');
      expect(sim.objectives[0]!.owner).toBe(0);
      sim.time = 1199;
      updateMission(sim);
      expect(state.objectives[0]!.status).toBe('active');
      expect(sim.winner).toBe(-1);

      sim.time = 1200;
      updateMission(sim);
      expect(state.objectives[0]!.status).toBe('done');
      expect(state.objectives[1]!.status).toBe('done');
      expect(state.result).toBe(1);
      expect(sim.winner).toBe(0);
    }

    {
      const sim = new Sim(map, 113, ['pl', 'ru'], m2);
      const state = setupMission(sim, m2, 'pl');
      sim.objectives[0]!.owner = 1;
      sim.objectives[0]!.control = -1;
      updateMission(sim);
      expect(state.objectives[0]!.status).toBe('failed');
      expect(state.result).toBe(0);
      expect(sim.winner).toBe(1);
    }
  });

  it('buildings objective fails only when a previously garrisoned building inside the zone is wrecked', () => {
    const sim = new Sim(map, 114, ['pl', 'ru'], m2);
    const state = setupMission(sim, m2, 'pl');
    const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;
    const objDef = m2.objectives.find((o) => o.kind === 'buildings')!;
    expect(objDef.kind).toBe('buildings');
    if (objDef.kind !== 'buildings') return;

    const zx = lipnik.x + objDef.dx;
    const zz = lipnik.z + objDef.dz;
    const inZone: number[] = [];
    const outZone: number[] = [];
    map.buildings.forEach((b, bi) => {
      if (Math.hypot(b.x - zx, b.z - zz) <= objDef.radius) inZone.push(bi);
      else outZone.push(bi);
    });
    expect(inZone.length).toBeGreaterThanOrEqual(2);

    // Wrecking an ungarrisoned building in the zone does not fail
    damageBuilding(sim, inZone[0]!, 999, 1);
    updateMission(sim);
    expect(state.objectives.find((o) => o.id === objDef.id)!.status).toBe('active');

    // Wrecking a garrisoned building outside the zone does not fail
    const sqOut = sim.spawn('plInf', 0, map.buildings[outZone[0]!]!.x, map.buildings[outZone[0]!]!.z, 0);
    expect(enterBuilding(sim, sqOut, outZone[0]!)).toBe(true);
    damageBuilding(sim, outZone[0]!, 999, 1);
    updateMission(sim);
    expect(state.objectives.find((o) => o.id === objDef.id)!.status).toBe('active');

    // Wrecking a building inside the zone that had a player garrison fails the objective
    const sqIn = sim.spawn('plInf', 0, map.buildings[inZone[1]!]!.x, map.buildings[inZone[1]!]!.z, 0);
    expect(enterBuilding(sim, sqIn, inZone[1]!)).toBe(true);
    damageBuilding(sim, inZone[1]!, 999, 1);
    updateMission(sim);
    expect(state.objectives.find((o) => o.id === objDef.id)!.status).toBe('failed');
  });

  it('dig-in activates after 60 s stationary, lowers signature and damage, saves cleanly, and clears on move', () => {
    const sim = new Sim(map, 115, ['pl', 'ru']);
    const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;
    const tankOpen = sim.spawn('k2', 0, lipnik.x - 1000, lipnik.z - 200, Math.PI / 2);
    const tankDug = sim.spawn('k2', 0, lipnik.x - 1000, lipnik.z - 120, Math.PI / 2);
    const truckOpen = sim.spawn('jelcz', 0, lipnik.x - 1000, lipnik.z - 40, Math.PI / 2);
    const truckDug = sim.spawn('jelcz', 0, lipnik.x - 1000, lipnik.z + 40, Math.PI / 2);

    stepSeconds(sim, 30);
    expect(tankDug.dugIn).toBe(false);

    // Keep tankOpen moving slightly or reset stillTime so it stays not dug in while tankDug digs in
    stepSeconds(sim, 35);
    expect(tankDug.dugIn).toBe(true);
    expect(truckDug.dugIn).toBe(true);
    expect(tankDug.stillTime).toBeGreaterThanOrEqual(60);

    // Spotting signature is 0.8x when dug in (compare same unit at same spot before/after clearing dugIn)
    const dugSig = signatureOf(sim, tankDug, true);
    tankDug.dugIn = false;
    const openSig = signatureOf(sim, tankDug, true);
    tankDug.dugIn = true;
    expect(dugSig).toBeCloseTo(openSig * 0.8, 5);
    tankOpen.dugIn = false;
    tankOpen.stillTime = 0;
    truckOpen.dugIn = false;
    truckOpen.stillTime = 0;

    // Direct fire penetration damage on dug-in vehicle is 0.8x
    const roundKe = SPEC.t90m.weapons[0]!.round!;
    sim.rng.state = 12345;
    applyPenetration(sim, tankOpen, roundKe, 1);
    sim.rng.state = 12345;
    applyPenetration(sim, tankDug, roundKe, 1);
    expect(1 - tankDug.hp).toBeCloseTo((1 - tankOpen.hp) * 0.8, 5);

    // Blast damage on dug-in vehicle is 0.5x
    const roundHe = SPEC.chosta.weapons[0]!.round!;
    sim.rng.state = 54321;
    applyBlast(sim, truckOpen.x + 2, truckOpen.y, truckOpen.z, roundHe, 1);
    sim.rng.state = 54321;
    applyBlast(sim, truckDug.x + 2, truckDug.y, truckDug.z, roundHe, 1);
    expect(1 - truckDug.hp).toBeCloseTo((1 - truckOpen.hp) * 0.5, 5);

    // Save/load preserves dugIn
    const ai = new AiCommander(1, 1);
    const meta: SaveMeta = {
      seed: CAMPAIGN_LAYOUT.seed,
      side: 0 as Side,
      factions: ['pl', 'ru'] as [Faction, Faction],
      difficulty: 1,
      savedAt: 1,
      camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 },
    };
    const raw = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    const loaded = loadGame(raw, map);
    expect(loaded.sim.units.get(tankDug.id)!.dugIn).toBe(true);

    // Moving removes dugIn immediately
    orderMove(sim, [tankDug], tankDug.x + 150, tankDug.z);
    stepSeconds(sim, 1);
    expect(tankDug.dugIn).toBe(false);
    expect(tankDug.stillTime).toBe(0);
  });

  it('preparatory bombardment fires off-map mortar/MLRS shells that emit incoming/impact events and deal blast damage', () => {
    const bombMission: MissionDef = {
      ...m2,
      id: 'test-bombardment',
      events: [
        {
          id: 'bomb-mortar',
          when: { kind: 'time', seconds: 1 },
          actions: [{ kind: 'bombardment', weapon: 'mortar', at: { site: 'Lipnik', dx: 0, dz: 0 }, radius: 80, duration: 15 }],
        },
        {
          id: 'bomb-mlrs',
          when: { kind: 'time', seconds: 2 },
          actions: [{ kind: 'bombardment', weapon: 'mlrs', at: { site: 'Lipnik', dx: 0, dz: 0 }, radius: 80, duration: 6 }],
        },
      ],
    };
    const sim = new Sim(map, 116, ['pl', 'ru'], bombMission);
    setupMission(sim, bombMission, 'pl');
    const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;
    const target = sim.spawn('jelcz', 0, lipnik.x, lipnik.z, 0);
    expect(sim.unitList.filter((u) => u.side === 1)).toHaveLength(0);

    let incoming = 0;
    let impacts = 0;
    for (let i = 0; i < 25 * 30; i++) {
      sim.step();
      for (const e of sim.events) {
        if (e.t === 'incoming') incoming++;
        if (e.t === 'impact') impacts++;
      }
      sim.events.length = 0;
    }
    expect(incoming).toBeGreaterThanOrEqual(8);
    expect(impacts).toBeGreaterThanOrEqual(8);
    expect(target.hp).toBeLessThan(1);
  });

  it('Mission 2 sets up pl and nato starting forces, widened area, and model preloads', () => {
    expect(m2.index).toBe(2);
    expect(m2.area).toEqual({ x0: -4096, x1: -700, z0: -1600, z1: 2000 });
    for (const faction of ['pl', 'nato'] as const) {
      const sim = new Sim(map, 117, [faction, 'ru'], m2);
      const state = setupMission(sim, m2, faction);
      expect(sim.sides[0].points).toBe(100);
      expect(state.startIds).toHaveLength(9);
      expect(state.startVehicleIds).toHaveLength(7);
      expect(sim.objectives[0]!.owner).toBe(0);
      const keys = missionUnitKeys(m2, faction);
      expect(keys).toContain('t90m');
      expect(keys).toContain('t72b3m');
      expect(keys).toContain('bmp2m');
      if (faction === 'pl') expect(keys).toContain('rosomak');
      else expect(keys).toContain('m2a4');
    }
  });
});
