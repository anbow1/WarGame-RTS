import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { MissionState, setupMission } from '../src/rts/campaign/mission';
import { MISSIONS } from '../src/rts/campaign/missions';
import { buildMissionPanel } from '../src/rts/campaign/missionUi';
import {
  DEFAULT_START_MORALE,
  MORALE_CUT_OFF_DELTA,
  MORALE_EMPTY_WEAPON_DELTA,
  MORALE_FRIENDLY_DEATH_DELTA,
  MORALE_OUT_OF_FUEL_DELTA,
  MORALE_RECOVERY_DELTA,
  MORALE_SUPPRESSION_DELTA,
  RETREAT_MORALE,
  SURRENDER_MORALE,
  VEHICLE_CREW,
} from '../src/rts/campaign/morale';
import type { MissionDef } from '../src/rts/campaign/types';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { loadGame, saveGame, type SaveMeta } from '../src/rts/sim/save';
import { Sim, type SimEvent } from '../src/rts/sim/sim';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

function findOpenArea(): [number, number] {
  for (let x = -1800; x <= 1400; x += 100) {
    for (let z = -2200; z <= 2200; z += 100) {
      let ok = true;
      for (let dx = -250; dx <= 350; dx += 20) {
        const px = x + dx;
        if (
          map.coverAt(px, z) !== COVER.OPEN ||
          map.buildingHeightAt(px, z) > 0 ||
          map.buildingsNear(px, z, 20).length > 0 ||
          map.slopeAt(px, z) > 0.2
        ) {
          ok = false;
          break;
        }
      }
      if (
        ok &&
        map.lineOfSight(x - 200, map.heightAt(x - 200, z) + 1.5, z, x + 200, map.heightAt(x + 200, z) + 1.5, z)
      ) {
        return [x, z];
      }
    }
  }
  throw new Error('no open area found');
}

function stepSeconds(sim: Sim, seconds: number, ai?: AiCommander): SimEvent[] {
  const allEvents: SimEvent[] = [];
  const ticks = Math.round(seconds * 30);
  for (let i = 0; i < ticks; i++) {
    sim.step();
    if (ai) ai.update(sim);
    if (sim.events.length > 0) {
      allEvents.push(...sim.events);
      sim.events.length = 0;
    }
  }
  return allEvents;
}

/** Steps just past `wholeSeconds` so `updateBattle`'s `secondAcc >= 1` fires exactly `wholeSeconds` times. */
function stepMissionSeconds(sim: Sim, wholeSeconds: number, ai?: AiCommander): SimEvent[] {
  return stepSeconds(sim, wholeSeconds + 0.05, ai);
}

function makeMoraleMission(overrides: Partial<MissionDef> = {}): MissionDef {
  return {
    id: 'test-morale-mission',
    index: 98,
    title: 'Test morale',
    briefing: ['Test'],
    debriefWin: 'Wygrana',
    debriefLose: 'Porażka',
    playerSide: 0,
    area: { x0: -3800, z0: -3800, x1: 3800, z1: 3800 },
    morale: {},
    player: {
      forces: [{ units: ['k2'], at: { x: -2500, z: 0 } }],
      points: 0,
      income: false,
      roles: [],
    },
    enemy: {
      faction: 'ru',
      forces: [{ units: ['t72b3m'], at: { x: 1500, z: 0 }, heading: -Math.PI / 2 }],
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: [],
    },
    objectives: [{ id: 'elim', kind: 'eliminate', group: 'g1', label: 'Zlikwiduj oddział', primary: true }],
    fail: { timeLimit: 2400 },
    ...overrides,
  };
}

describe('enemy morale, retreat, surrender, and prisoners', () => {
  it('initializes morale from MissionDef.morale.start (default 0.8) with ForceDef override and leaves missions without morale untouched', () => {
    const def = makeMoraleMission({
      morale: {},
      enemy: {
        faction: 'ru',
        forces: [
          { units: ['bmp3'], passengers: ['ruInf'], at: { x: 1200, z: 0 }, group: 'g1' },
          { units: ['t72b3m'], at: { x: 1400, z: 0 }, morale: 0.45, group: 'g1' },
          { units: ['mi28'], at: { x: 2000, z: 0 } },
        ],
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
      },
    });
    const sim = new Sim(map, 1, ['pl', 'ru'], def);
    setupMission(sim, def, 'pl');

    const playerTank = sim.unitList.find((u) => u.side === 0)!;
    const bmp = sim.unitList.find((u) => u.side === 1 && u.key === 'bmp3')!;
    const pax = sim.unitList.find((u) => u.side === 1 && u.key === 'ruInf')!;
    const tank = sim.unitList.find((u) => u.side === 1 && u.key === 't72b3m')!;
    const heli = sim.unitList.find((u) => u.side === 1 && u.key === 'mi28')!;

    expect(playerTank.morale).toBe(1);
    expect(bmp.morale).toBeCloseTo(DEFAULT_START_MORALE, 6);
    expect(pax.morale).toBeCloseTo(DEFAULT_START_MORALE, 6);
    expect(tank.morale).toBeCloseTo(0.45, 6);
    expect(heli.morale).toBe(1);
    expect(bmp.missionGroup).toBe('g1');
    expect(pax.missionGroup).toBe('g1');

    // Without def.morale, morale stays 1 and does not change even when suppressed/cutOff
    const noMoraleDef = makeMoraleMission({ morale: undefined });
    const sim2 = new Sim(map, 2, ['pl', 'ru'], noMoraleDef);
    setupMission(sim2, noMoraleDef, 'pl');
    const e2 = sim2.unitList.find((u) => u.side === 1)!;
    expect(e2.morale).toBe(1);
    e2.cutOff = true;
    e2.suppression = 0.9;
    stepSeconds(sim2, 5);
    expect(e2.morale).toBe(1);
  });

  it('drops morale when cut off in a closed pocket and recovers when safe and not cut off', { timeout: 60000 }, () => {
    const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;
    const mostki = map.settlements.find((s) => s.name === 'Mostki')!;
    const def = makeMoraleMission({
      morale: { start: 0.8 },
      pocket: {
        at: { x: mostki.x, z: mostki.z },
        radius: 500,
        cutWhenHeld: ['Lipnik'],
      },
      player: {
        forces: [{ units: ['plInf'], at: { x: lipnik.x, z: lipnik.z } }],
        points: 0,
        income: false,
        roles: [],
      },
      enemy: {
        faction: 'ru',
        forces: [{ units: ['bmp3'], passengers: ['ruInf'], at: { x: mostki.x, z: mostki.z }, group: 'g1' }],
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
      },
    });

    const sim = new Sim(map, 3, ['pl', 'ru'], def);
    const state = setupMission(sim, def, 'pl');
    // Force Lipnik owned by player so pocket is closed
    const ob = sim.objectives.find((o) => o.site.name === 'Lipnik')!;
    ob.owner = 0;
    ob.control = 1;

    const bmp = sim.unitList.find((u) => u.side === 1 && u.key === 'bmp3')!;
    const pax = sim.unitList.find((u) => u.side === 1 && u.key === 'ruInf')!;

    stepMissionSeconds(sim, 10);
    expect(state.pocketClosed).toBe(true);
    expect(bmp.cutOff).toBe(true);
    expect(bmp.morale).toBeCloseTo(0.8 + 10 * MORALE_CUT_OFF_DELTA, 5);
    expect(pax.morale).toBeCloseTo(bmp.morale, 5);

    // Reopen pocket -> unit recovers morale since no player unit within 600 m
    ob.owner = 1;
    ob.control = -1;
    const beforeRecovery = bmp.morale;
    stepMissionSeconds(sim, 5);
    expect(bmp.cutOff).toBe(false);
    expect(bmp.morale).toBeCloseTo(beforeRecovery + 5 * MORALE_RECOVERY_DELTA, 5);
  });

  it('drops morale from nearby friendly death, suppression, out of fuel, and empty finite-ammo weapons', { timeout: 60000 }, () => {
    const [ox, oz] = findOpenArea();
    const def = makeMoraleMission({
      morale: { start: 0.8 },
      player: {
        forces: [{ units: ['k2'], at: { x: ox - 1500, z: oz } }],
        points: 0,
        income: false,
        roles: [],
      },
      enemy: {
        faction: 'ru',
        forces: [
          { units: ['t72b3m', 't72b3m'], at: { x: ox, z: oz }, spacing: 60, group: 'g1' },
          { units: ['t72b3m'], at: { x: ox + 320, z: oz }, group: 'g1' },
        ],
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
      },
    });
    const sim = new Sim(map, 4, ['pl', 'ru'], def);
    setupMission(sim, def, 'pl');
    const enemies = sim.unitList.filter((u) => u.side === 1);
    const victim = enemies[0]!;
    const near = enemies[1]!;
    const far = enemies[2]!;

    // Kill victim: near (<= 250 m) takes -0.08 + +0.002 recovery, far (> 250 m) only gets +0.002
    sim.destroy(victim, false, 0);
    stepMissionSeconds(sim, 1);
    expect(near.morale).toBeCloseTo(0.8 + MORALE_FRIENDLY_DEATH_DELTA + MORALE_RECOVERY_DELTA, 5);
    expect(far.morale).toBeCloseTo(0.8 + MORALE_RECOVERY_DELTA, 5);

    // Next second: near should NOT take -0.08 again; also test suppression, fuel=0, and 2 empty finite weapons
    const before = near.morale;
    near.suppression = 0.8;
    near.fuel = 0;
    let emptyFinite = 0;
    for (const w of near.weapons) {
      if (w.spec.ammo < 9999) {
        w.ammo = 0;
        emptyFinite++;
      }
    }
    stepMissionSeconds(sim, 1);
    const expectedDelta =
      MORALE_SUPPRESSION_DELTA +
      MORALE_OUT_OF_FUEL_DELTA +
      emptyFinite * MORALE_EMPTY_WEAPON_DELTA +
      MORALE_RECOVERY_DELTA;
    expect(near.morale).toBeCloseTo(before + expectedDelta, 5);
  });

  it('orders retreat 250 m away from nearest player ground unit when morale < 0.35 and releases above 0.5', { timeout: 60000 }, () => {
    const [ox, oz] = findOpenArea();
    const def = makeMoraleMission({
      morale: { start: 0.8 },
      player: {
        forces: [{ units: ['plInf'], at: { x: ox - 250, z: oz } }],
        points: 0,
        income: false,
        roles: [],
      },
      enemy: {
        faction: 'ru',
        forces: [{ units: ['t72b3m'], at: { x: ox + 50, z: oz }, group: 'g1' }],
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
      },
    });
    const sim = new Sim(map, 5, ['pl', 'ru'], def);
    const state = setupMission(sim, def, 'pl');
    const player = sim.unitList.find((u) => u.side === 0)!;
    const enemy = sim.unitList.find((u) => u.side === 1)!;
    player.holdFire = true;
    enemy.holdFire = true;

    const startDist = Math.hypot(enemy.x - player.x, enemy.z - player.z);
    enemy.morale = RETREAT_MORALE - 0.05;

    stepMissionSeconds(sim, 1);
    expect(state.isManagedEnemyUnit(enemy.id)).toBe(true);
    expect(state.retreatingUnitIds.has(enemy.id)).toBe(true);
    expect(enemy.orders.length).toBeGreaterThan(0);
    expect(enemy.orders[0]!.kind).toBe('move');
    expect(enemy.orders[0]!.aggressive).toBe(false);

    // Target should be further away from player than start
    const ord = enemy.orders[0]!;
    expect(Math.hypot(ord.x - player.x, ord.z - player.z)).toBeGreaterThan(startDist + 150);

    // Let it turn and drive away
    stepSeconds(sim, 15);
    expect(Math.hypot(enemy.x - player.x, enemy.z - player.z)).toBeGreaterThan(startDist + 50);

    // Climb morale back above 0.5 -> released from retreating state
    enemy.morale = 0.55;
    stepMissionSeconds(sim, 1);
    expect(state.retreatingUnitIds.has(enemy.id)).toBe(false);
    expect(state.isManagedEnemyUnit(enemy.id)).toBe(false);
  });

  it('surrenders when morale < 0.15 and visible to a player ground unit within 300 m, counts prisoners, updates objectives', { timeout: 60000 }, () => {
    const [ox, oz] = findOpenArea();
    const def = makeMoraleMission({
      morale: { start: 0.8 },
      player: {
        forces: [{ units: ['k2'], at: { x: ox - 150, z: oz } }],
        points: 0,
        income: false,
        roles: [],
      },
      enemy: {
        faction: 'ru',
        forces: [
          { units: ['ruInf'], at: { x: ox + 50, z: oz }, group: 'alpha', morale: SURRENDER_MORALE - 0.05 },
          { units: ['bmp3'], passengers: ['ruInf'], at: { x: ox + 80, z: oz + 40 }, group: 'alpha', morale: 0.8 },
        ],
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
      },
      objectives: [
        { id: 'elim', kind: 'eliminate', group: 'alpha', label: 'Zlikwiduj grupę Alfa', primary: true },
        { id: 'pris', kind: 'prisoners', required: 10, label: 'Weź jeńców', primary: true },
      ],
    });

    const sim = new Sim(map, 6, ['pl', 'ru'], def);
    const state = setupMission(sim, def, 'pl');
    const player = sim.unitList.find((u) => u.side === 0)!;
    const inf = sim.unitList.find((u) => u.side === 1 && u.carrierId < 0 && u.isInfantry)!;
    const bmp = sim.unitList.find((u) => u.side === 1 && u.key === 'bmp3')!;
    const pax = sim.unitList.find((u) => u.side === 1 && u.carrierId === bmp.id)!;
    player.holdFire = true;
    inf.holdFire = true;
    bmp.holdFire = true;
    // Set two men dead in infantry squad so living men != spec.hp
    inf.soldiers[0]!.alive = false;
    inf.soldiers[1]!.alive = false;
    const expectedInfMen = inf.men;
    const expectedPaxMen = pax.men;

    const events1 = stepMissionSeconds(sim, 1);
    expect(inf.alive).toBe(false);
    expect(inf.surrendered).toBe(true);
    expect(events1.some((e) => e.t === 'surrender' && e.unitId === inf.id)).toBe(true);
    expect(events1.some((e) => e.t === 'death' && e.unitId === inf.id)).toBe(false);
    expect(state.prisoners).toBe(expectedInfMen);
    expect(sim.sides[0].kills).toBe(1);
    expect(sim.sides[1].losses).toBe(1);
    expect(
      events1.some((e) => e.t === 'message' && e.side === 0 && e.text.includes(`+${expectedInfMen} jeńców (razem ${expectedInfMen})`)),
    ).toBe(true);

    // Check HUD panel shows progress for eliminate and prisoners while active
    const panelMid = buildMissionPanel(sim)!;
    expect(panelMid.objectives[0]!.text).toContain('(pozostało 2)');
    expect(panelMid.objectives[1]!.text).toContain(`(${expectedInfMen}/10)`);

    // Now drop the BMP's morale < 0.15; passengers surrender with it
    bmp.morale = SURRENDER_MORALE - 0.05;
    const events2 = stepMissionSeconds(sim, 1);
    const expectedTotal = expectedInfMen + VEHICLE_CREW + expectedPaxMen;
    expect(bmp.alive).toBe(false);
    expect(bmp.surrendered).toBe(true);
    expect(bmp.burning).toBe(0);
    expect(pax.alive).toBe(false);
    expect(pax.surrendered).toBe(true);
    expect(events2.some((e) => e.t === 'surrender' && e.unitId === bmp.id)).toBe(true);
    expect(events2.some((e) => e.t === 'death')).toBe(false);
    expect(state.prisoners).toBe(expectedTotal);

    expect(state.objectives.find((o) => o.id === 'elim')?.status).toBe('done');
    expect(state.objectives.find((o) => o.id === 'pris')?.status).toBe('done');
    expect(state.result).toBe(1);
  });

  it('does NOT auto-complete prisoners objective on victory when threshold is unmet', { timeout: 60000 }, () => {
    const def = makeMoraleMission({
      morale: { start: 0.8 },
      enemy: {
        faction: 'ru',
        forces: [{ units: ['t72b3m'], at: { x: 1500, z: 0 }, group: 'alpha' }],
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
      },
      objectives: [
        { id: 'elim', kind: 'eliminate', group: 'alpha', label: 'Zlikwiduj', primary: true },
        { id: 'pris', kind: 'prisoners', required: 5, label: 'Jeńcy', primary: false },
      ],
    });
    const sim = new Sim(map, 7, ['pl', 'ru'], def);
    const state = setupMission(sim, def, 'pl');
    const enemy = sim.unitList.find((u) => u.side === 1)!;
    sim.destroy(enemy, false, 0);

    stepMissionSeconds(sim, 1);
    expect(state.result).toBe(1);
    expect(state.objectives.find((o) => o.id === 'elim')?.status).toBe('done');
    expect(state.objectives.find((o) => o.id === 'pris')?.status).toBe('active');
  });

  it('preserves morale, surrendered, prisoners, and retreatingUnitIds across toPlain/fromPlain and sim save/load', { timeout: 60000 }, () => {
    const m1 = MISSIONS[0]!;
    const sim = new Sim(map, 8, ['pl', 'ru'], m1);
    const state = setupMission(sim, m1, 'pl');
    state.prisoners = 14;
    state.retreatingUnitIds.add(99);
    state.moraleProcessedDeaths.add(77);

    const plain = state.toPlain();
    const restoredState = MissionState.fromPlain(plain);
    expect(restoredState.prisoners).toBe(14);
    expect(restoredState.retreatingUnitIds.has(99)).toBe(true);
    expect(restoredState.moraleProcessedDeaths.has(77)).toBe(true);

    const enemyVeh = sim.unitList.find((u) => u.side === 1 && !u.isInfantry)!;
    const enemyInf = sim.unitList.find((u) => u.side === 1 && u.isInfantry)!;
    enemyVeh.morale = 0.27;
    sim.surrender(enemyInf, 0);

    const ai = new AiCommander(1, 1);
    const meta: SaveMeta = {
      seed: CAMPAIGN_LAYOUT.seed,
      side: 0,
      factions: ['pl', 'ru'],
      difficulty: 1,
      savedAt: 0,
      camera: { tx: 0, tz: 0, dist: 1000, yaw: 0, tilt: 0.7 },
      mission: { id: m1.id, faction: 'pl' },
    };
    const saved = saveGame(sim, ai, meta);
    const loaded = loadGame(saved, map);

    expect(loaded.sim.mission?.prisoners).toBe(14);
    expect(loaded.sim.mission?.retreatingUnitIds.has(99)).toBe(true);
    expect(loaded.sim.mission?.moraleProcessedDeaths.has(77)).toBe(true);
    expect(loaded.sim.units.get(enemyVeh.id)?.morale).toBeCloseTo(0.27, 6);
    expect(loaded.sim.units.get(enemyVeh.id)?.surrendered).toBe(false);
    expect(loaded.sim.units.get(enemyInf.id)?.surrendered).toBe(true);
    expect(loaded.sim.units.get(enemyInf.id)?.alive).toBe(false);

    // Missing fields in older saves default to morale=1 and surrendered=false
    const legacySaved = structuredClone(saved);
    for (const u of legacySaved.sim.units as Record<string, unknown>[]) {
      delete u.morale;
      delete u.surrendered;
    }
    const legacyLoaded = loadGame(legacySaved, map);
    for (const u of legacyLoaded.sim.unitList) {
      expect(u.morale).toBe(1);
      expect(u.surrendered).toBe(false);
    }
  });
});
