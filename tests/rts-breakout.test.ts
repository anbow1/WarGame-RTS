import { describe, expect, it } from 'vitest';
import {
  BREACH_TIMEOUT_S,
  type RingUnit,
  weakestSector,
} from '../src/rts/campaign/breakout';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { MissionState, setupMission } from '../src/rts/campaign/mission';
import { MISSIONS } from '../src/rts/campaign/missions';
import { buildMissionPanel } from '../src/rts/campaign/missionUi';
import type { MissionDef } from '../src/rts/campaign/types';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { loadGame, saveGame, type SaveMeta } from '../src/rts/sim/save';
import { Sim, type SimEvent } from '../src/rts/sim/sim';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

function findOpenPointNear(cx: number, cz: number, maxSearch = 600): [number, number] {
  for (let r = 0; r <= maxSearch; r += 40) {
    const steps = r === 0 ? 1 : 16;
    for (let i = 0; i < steps; i++) {
      const ang = (i / steps) * Math.PI * 2;
      const x = cx + Math.cos(ang) * r;
      const z = cz + Math.sin(ang) * r;
      if (
        map.coverAt(x, z) === COVER.OPEN &&
        map.buildingHeightAt(x, z) === 0 &&
        map.buildingsNear(x, z, 20).length === 0 &&
        map.slopeAt(x, z) <= 0.2
      ) {
        return [x, z];
      }
    }
  }
  throw new Error(`no open point near (${cx}, ${cz})`);
}

function stepSeconds(sim: Sim, seconds: number): SimEvent[] {
  const allEvents: SimEvent[] = [];
  const ticks = Math.round(seconds * 30);
  for (let i = 0; i < ticks; i++) {
    sim.step();
    if (sim.events.length > 0) {
      allEvents.push(...sim.events);
      sim.events.length = 0;
    }
  }
  return allEvents;
}

function stepMissionSeconds(sim: Sim, wholeSeconds: number): SimEvent[] {
  return stepSeconds(sim, wholeSeconds + 0.05);
}

function makeRingUnit(
  x: number,
  z: number,
  opts: Partial<{ alive: boolean; isAir: boolean; isInfantry: boolean; carrierId: number; str: number }> = {},
): RingUnit {
  const str = opts.str ?? 1;
  return {
    x,
    z,
    alive: opts.alive ?? true,
    isAir: opts.isAir ?? false,
    isInfantry: opts.isInfantry ?? false,
    carrierId: opts.carrierId ?? -1,
    strength: () => str,
  };
}

function makeBreakoutMission(overrides: Partial<MissionDef> = {}): MissionDef {
  const [px, pz] = findOpenPointNear(-1500, 0);
  return {
    id: 'test-breakout-mission',
    index: 99,
    title: 'Test breakout',
    briefing: ['Test'],
    debriefWin: 'Wygrana',
    debriefLose: 'Porażka',
    playerSide: 0,
    area: { x0: -3900, z0: -3900, x1: 3900, z1: 3900 },
    pocket: {
      at: { x: px, z: pz },
      radius: 800,
      cutWhenHeld: ['Lipnik'],
    },
    breakout: {
      group: 'pocket-force',
      times: [10],
      exit: { x: px + 2000, z: pz },
      ringRadius: 800,
      escapeRadius: 1200,
      sectors: 8,
    },
    player: {
      forces: [{ units: ['k2'], at: { x: px + 800, z: pz } }],
      points: 0,
      income: false,
      roles: [],
    },
    enemy: {
      faction: 'ru',
      forces: [{ units: ['t72b3m'], at: { x: px, z: pz }, heading: Math.PI / 2, group: 'pocket-force' }],
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: [],
    },
    objectives: [{ id: 'elim', kind: 'eliminate', group: 'pocket-force', label: 'Zlikwiduj kocioł', primary: true }],
    fail: { timeLimit: 2400, maxEscaped: 2 },
    ...overrides,
  };
}

describe('pocket breakout behaviour', () => {
  it('weakestSector picks empty allowed sector, ignores sectors > 100 deg from exit, weights units and breaks ties', () => {
    const centre = { x: 0, z: 0 };
    const exit = { x: 2000, z: 0 }; // East (+x), angle pi/2 = 90 deg
    const ringRadius = 1000;

    // Put player tanks in North (0), NE (45), East (90), SE (135); leave South (180) empty.
    // West (270), SW (225), NW (315) are also empty but > 100 deg away from East -> must be ignored.
    const units: RingUnit[] = [
      makeRingUnit(0, 1000), // N
      makeRingUnit(707, 707), // NE
      makeRingUnit(1000, 0), // E
      makeRingUnit(707, -707), // SE
      // Out-of-ring units on South must not count:
      makeRingUnit(0, -500), // too close (< 600)
      makeRingUnit(0, -1500), // too far (> 1400)
      // Air, dead, embarked units on South must not count:
      makeRingUnit(0, -1000, { isAir: true }),
      makeRingUnit(0, -1000, { alive: false }),
      makeRingUnit(0, -1000, { carrierId: 5 }),
    ];

    const res = weakestSector(centre, exit, ringRadius, units, 8);
    expect(res.index).toBe(4); // South = 180 deg
    expect(res.compass).toBe('południe');
    expect(res.strength).toBe(0);

    // Weighting test: South has a 0.5-strength tank (0.5) vs NE has a full-strength infantry squad (1.0 * 0.5 = 0.5)
    // Both tie at 0.5 -> NE is closer to East (45 deg vs 90 deg) so NE wins.
    const weightedUnits: RingUnit[] = [
      makeRingUnit(0, 1000, { str: 1 }), // N: 1.0
      makeRingUnit(707, 707, { isInfantry: true, str: 1 }), // NE: 0.5
      makeRingUnit(1000, 0, { str: 1 }), // E: 1.0
      makeRingUnit(707, -707, { str: 1 }), // SE: 1.0
      makeRingUnit(0, -1000, { str: 0.5 }), // S: 0.5
    ];
    const weightedRes = weakestSector(centre, exit, ringRadius, weightedUnits, 8);
    expect(weightedRes.index).toBe(1);
    expect(weightedRes.compass).toBe('północny wschód');
    expect(weightedRes.strength).toBeCloseTo(0.5, 6);

    // All empty -> tie goes to East (closest to exit)
    const emptyRes = weakestSector(centre, exit, ringRadius, [], 8);
    expect(emptyRes.index).toBe(2);
    expect(emptyRes.compass).toBe('wschód');
  });

  it('orders eligible group units (incl. foot infantry) to breach point at attempt time and excludes retreating/out-of-fuel units', { timeout: 60000 }, () => {
    const [cx, cz] = findOpenPointNear(-1500, 0);
    const def = makeBreakoutMission({
      pocket: { at: { x: cx, z: cz }, radius: 800, cutWhenHeld: ['Lipnik'] },
      breakout: {
        group: 'pocket-force',
        times: [5],
        hardTimes: [12],
        exit: { x: cx + 2000, z: cz }, // East
        ringRadius: 800,
        escapeRadius: 1200,
        sectors: 8,
      },
      player: {
        forces: [
          // Block East (90), NE (45), SE (135), South (180); leave North (0) empty -> weakest is 'północ'!
          { units: ['k2'], at: { x: cx + 800, z: cz } },
          { units: ['k2'], at: { x: cx + 566, z: cz + 566 } },
          { units: ['k2'], at: { x: cx + 566, z: cz - 566 } },
          { units: ['k2'], at: { x: cx, z: cz - 800 } },
        ],
        points: 0,
        income: false,
        roles: [],
      },
      enemy: {
        faction: 'ru',
        forces: [
          { units: ['t72b3m'], at: { x: cx, z: cz }, group: 'pocket-force' },
          { units: ['ruInf'], at: { x: cx + 30, z: cz }, group: 'pocket-force' },
          { units: ['t72b3m'], at: { x: cx - 40, z: cz }, group: 'pocket-force', fuel: 0 },
          { units: ['t72b3m'], at: { x: cx - 80, z: cz }, group: 'pocket-force' },
          { units: ['t72b3m'], at: { x: cx - 120, z: cz }, group: 'other-group' },
        ],
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
      },
    });

    const sim = new Sim(map, 10, ['pl', 'ru'], def);
    const state = setupMission(sim, def, 'pl');
    for (const u of sim.unitList) u.holdFire = true;

    const enemies = sim.unitList.filter((u) => u.side === 1);
    const tankOk = enemies[0]!;
    const infOk = enemies[1]!;
    const tankDry = enemies[2]!;
    const tankRetreating = enemies[3]!;
    const tankOther = enemies[4]!;
    state.retreatingUnitIds.add(tankRetreating.id);

    // Before attempt time: none are breakout-managed
    stepMissionSeconds(sim, 3);
    expect(state.isManagedEnemyUnit(tankOk.id)).toBe(false);
    expect(state.isManagedEnemyUnit(infOk.id)).toBe(false);

    // Step past attempt time t=5
    const events = stepMissionSeconds(sim, 3);
    expect(
      events.some((e) => e.t === 'message' && e.side === 0 && e.text === 'Wróg próbuje przebić się z kotła na kierunku północ!'),
    ).toBe(true);

    // Eligible units joined in 'breach' phase with fast + aggressive move north of centre
    expect(state.isManagedEnemyUnit(tankOk.id)).toBe(true);
    expect(state.isManagedEnemyUnit(infOk.id)).toBe(true);
    expect(state.breakoutUnits.find((b) => b.unitId === tankOk.id)?.phase).toBe('breach');
    expect(state.breakoutUnits.find((b) => b.unitId === infOk.id)?.phase).toBe('breach');
    expect(tankOk.orders[0]?.kind).toBe('move');
    expect(tankOk.orders[0]?.fast).toBe(true);
    expect(tankOk.orders[0]?.aggressive).toBe(true);
    expect(tankOk.orders[0]!.z).toBeGreaterThan(cz + 600);
    expect(infOk.orders[0]?.kind).toBe('move');
    expect(infOk.orders[0]?.fast).toBe(true);
    expect(infOk.orders[0]?.aggressive).toBe(true);

    // Out-of-fuel, retreating, and other-group units did NOT join breakout
    expect(state.breakoutUnits.some((b) => b.unitId === tankDry.id)).toBe(false);
    expect(state.isManagedEnemyUnit(tankDry.id)).toBe(false);
    expect(tankDry.orders).toHaveLength(0);
    expect(state.breakoutUnits.some((b) => b.unitId === tankRetreating.id)).toBe(false);
    expect(state.breakoutUnits.some((b) => b.unitId === tankOther.id)).toBe(false);
    expect(state.isManagedEnemyUnit(tankOther.id)).toBe(false);

    // On 'hard' difficulty, hardTimes ([12]) is used instead of times ([5])
    const simHard = new Sim(map, 11, ['pl', 'ru'], def);
    const stateHard = setupMission(simHard, def, 'pl', 'hard');
    for (const u of simHard.unitList) u.holdFire = true;
    stepMissionSeconds(simHard, 7);
    expect(stateHard.breakoutUnits).toHaveLength(0);
    stepMissionSeconds(simHard, 6);
    expect(stateHard.breakoutUnits.length).toBeGreaterThan(0);
  });

  it('transitions from breach to exit phase within 120 m of breach point or after 240 s timeout', { timeout: 60000 }, () => {
    const [cx, cz] = findOpenPointNear(-1500, 0);
    const [ex, ez] = findOpenPointNear(cx + 1500, cz);
    const def = makeBreakoutMission({
      pocket: { at: { x: cx, z: cz }, radius: 800, cutWhenHeld: ['Lipnik'] },
      breakout: {
        group: 'pocket-force',
        times: [2],
        exit: { x: ex, z: ez },
        ringRadius: 800,
        escapeRadius: 1200,
      },
      player: {
        forces: [{ units: ['k2'], at: { x: cx, z: cz - 800 } }],
        points: 0,
        income: false,
        roles: [],
      },
      enemy: {
        faction: 'ru',
        forces: [
          { units: ['t72b3m'], at: { x: cx, z: cz }, group: 'pocket-force' },
          { units: ['t72b3m'], at: { x: cx - 50, z: cz }, group: 'pocket-force' },
        ],
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
      },
    });

    const sim = new Sim(map, 12, ['pl', 'ru'], def);
    const state = setupMission(sim, def, 'pl');
    for (const u of sim.unitList) u.holdFire = true;

    const [tNear, tTimeout] = sim.unitList.filter((u) => u.side === 1) as [
      (typeof sim.unitList)[number],
      (typeof sim.unitList)[number],
    ];

    stepMissionSeconds(sim, 3);
    const buNear = state.breakoutUnits.find((b) => b.unitId === tNear.id)!;
    const buTimeout = state.breakoutUnits.find((b) => b.unitId === tTimeout.id)!;
    expect(buNear.phase).toBe('breach');
    expect(buTimeout.phase).toBe('breach');

    // Teleport tNear within 120 m of its breach point -> switches to 'exit' with fast, non-aggressive move to exit
    tNear.x = tNear.prevX = buNear.breachX + 50;
    tNear.z = tNear.prevZ = buNear.breachZ;
    stepMissionSeconds(sim, 1);
    expect(buNear.phase).toBe('exit');
    expect(tNear.orders[0]?.kind).toBe('move');
    expect(tNear.orders[0]?.fast).toBe(true);
    expect(tNear.orders[0]?.aggressive).toBe(false);
    expect(Math.hypot(tNear.orders[0]!.x - ex, tNear.orders[0]!.z - ez)).toBeLessThan(60);

    // Keep tTimeout away from breach point until 240 s have elapsed -> timeout triggers 'exit'
    tTimeout.immobilized = true;
    sim.time = buTimeout.startedAt + BREACH_TIMEOUT_S;
    stepMissionSeconds(sim, 1);
    expect(buTimeout.phase).toBe('exit');
    expect(tTimeout.orders[0]?.kind).toBe('move');
    expect(tTimeout.orders[0]?.fast).toBe(true);
    expect(tTimeout.orders[0]?.aggressive).toBe(false);
  });

  it('counts units near exit (and passengers) as escaped without death/kill credit, updates HUD, and fails above maxEscaped', { timeout: 60000 }, () => {
    const [cx, cz] = findOpenPointNear(-1500, 0);
    const [ex, ez] = findOpenPointNear(cx + 1800, cz);
    const def = makeBreakoutMission({
      pocket: { at: { x: cx, z: cz }, radius: 800, cutWhenHeld: ['Lipnik'] },
      breakout: {
        group: 'pocket-force',
        times: [600],
        exit: { x: ex, z: ez },
        ringRadius: 800,
        escapeRadius: 1200,
      },
      enemy: {
        faction: 'ru',
        forces: [
          // Carrier + 1 passenger squad (counts as 2 when it escapes)
          { units: ['bmp3'], passengers: ['ruInf'], at: { x: ex - 50, z: ez }, group: 'pocket-force' },
          // Single tank near centre, moved far beyond escapeRadius + 600 later
          { units: ['t72b3m'], at: { x: cx, z: cz }, group: 'pocket-force' },
        ],
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
      },
      fail: { timeLimit: 2400, maxEscaped: 2 },
    });

    const sim = new Sim(map, 13, ['pl', 'ru'], def);
    const state = setupMission(sim, def, 'pl');
    for (const u of sim.unitList) u.holdFire = true;

    const panel0 = buildMissionPanel(sim)!;
    expect(panel0.escaped).toBe('Wyrwało się: 0 / 2');

    const bmp = sim.unitList.find((u) => u.side === 1 && u.key === 'bmp3')!;
    const pax = sim.unitList.find((u) => u.side === 1 && u.key === 'ruInf')!;
    const tank = sim.unitList.find((u) => u.side === 1 && u.key === 't72b3m')!;

    // Step 1 second: BMP + passenger near exit escape (count = 2 <= maxEscaped 2 -> mission continues)
    const events1 = stepMissionSeconds(sim, 1);
    expect(bmp.alive).toBe(false);
    expect(bmp.escaped).toBe(true);
    expect(bmp.burning).toBe(0);
    expect(pax.alive).toBe(false);
    expect(pax.escaped).toBe(true);
    expect(events1.some((e) => e.t === 'death')).toBe(false);
    expect(events1.some((e) => e.t === 'surrender')).toBe(false);
    expect(sim.sides[0].kills).toBe(0);
    expect(state.escaped).toBe(2);
    expect(state.result).toBe(-1);
    expect(
      events1.some((e) => e.t === 'message' && e.side === 0 && e.text === 'Wróg wyrwał się z kotła (2)'),
    ).toBe(true);

    const panel1 = buildMissionPanel(sim)!;
    expect(panel1.escaped).toBe('Wyrwało się: 2 / 2');

    // Move the remaining tank beyond escapeRadius + 600 (1800+ m from centre, away from exit) -> escapes (3 > 2) -> mission fails!
    tank.x = tank.prevX = cx;
    tank.z = tank.prevZ = cz + 1900;
    const events2 = stepMissionSeconds(sim, 1);
    expect(tank.alive).toBe(false);
    expect(tank.escaped).toBe(true);
    expect(events2.some((e) => e.t === 'death')).toBe(false);
    expect(state.escaped).toBe(3);
    expect(state.result).toBe(0);
    expect(sim.winner).toBe(1);
    expect(state.failReason).toBe('Z kotła wyrwało się zbyt wielu wrogów');
    expect(
      events2.some((e) => e.t === 'message' && e.side === 0 && e.text.includes('Z kotła wyrwało się zbyt wielu wrogów')),
    ).toBe(true);
  });

  it('preserves breakout state and Unit.escaped across toPlain/fromPlain and sim save/load', { timeout: 60000 }, () => {
    const m1 = MISSIONS[0]!;
    const sim = new Sim(map, 14, ['pl', 'ru'], m1);
    const state = setupMission(sim, m1, 'pl');
    state.escaped = 3;
    state.breakoutFired = [0, 1];
    state.breakoutUnits = [
      { unitId: 42, phase: 'breach', breachX: 100, breachZ: 200, startedAt: 50 },
      { unitId: 43, phase: 'exit', breachX: 100, breachZ: 200, startedAt: 50 },
    ];

    const plain = state.toPlain();
    const restored = MissionState.fromPlain(plain);
    expect(restored.escaped).toBe(3);
    expect(restored.breakoutFired).toEqual([0, 1]);
    expect(restored.breakoutUnits).toEqual(state.breakoutUnits);
    expect(restored.isManagedEnemyUnit(42)).toBe(true);
    expect(restored.isManagedEnemyUnit(43)).toBe(true);
    expect(restored.isManagedEnemyUnit(99)).toBe(false);

    const enemyVeh = sim.unitList.find((u) => u.side === 1 && !u.isInfantry)!;
    const enemyInf = sim.unitList.find((u) => u.side === 1 && u.isInfantry)!;
    const otherVeh = sim.unitList.find((u) => u.side === 1 && !u.isInfantry && u.id !== enemyVeh.id)!;
    sim.escape(enemyVeh);
    sim.escape(enemyInf);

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

    expect(loaded.sim.mission?.escaped).toBe(3);
    expect(loaded.sim.mission?.breakoutFired).toEqual([0, 1]);
    expect(loaded.sim.mission?.breakoutUnits).toEqual(state.breakoutUnits);
    expect(loaded.sim.mission?.isManagedEnemyUnit(42)).toBe(true);
    expect(loaded.sim.units.get(enemyVeh.id)?.escaped).toBe(true);
    expect(loaded.sim.units.get(enemyVeh.id)?.alive).toBe(false);
    expect(loaded.sim.units.get(enemyInf.id)?.escaped).toBe(true);
    expect(loaded.sim.units.get(enemyInf.id)?.alive).toBe(false);
    expect(loaded.sim.units.get(otherVeh.id)?.escaped).toBe(false);
    expect(loaded.sim.units.get(otherVeh.id)?.alive).toBe(true);

    // Missing fields in older saves default escaped to false and breakout fields to empty/0
    const legacySaved = structuredClone(saved);
    for (const u of legacySaved.sim.units as Record<string, unknown>[]) {
      delete u.escaped;
    }
    const legacyMission = legacySaved.sim.mission as Record<string, unknown>;
    delete legacyMission.escaped;
    delete legacyMission.breakoutFired;
    delete legacyMission.breakoutUnits;
    const legacyLoaded = loadGame(legacySaved, map);
    expect(legacyLoaded.sim.mission?.escaped).toBe(0);
    expect(legacyLoaded.sim.mission?.breakoutFired).toEqual([]);
    expect(legacyLoaded.sim.mission?.breakoutUnits).toEqual([]);
    for (const u of legacyLoaded.sim.unitList) {
      expect(u.escaped).toBe(false);
    }

    // Missions without fail.maxEscaped omit the escaped line from missionUi
    expect(buildMissionPanel(sim)!.escaped).toBeNull();
  });
});
