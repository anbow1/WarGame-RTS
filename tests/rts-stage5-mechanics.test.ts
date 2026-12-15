import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import {
  applyDestroyedDepotSupply,
  countPlayerVehicleLosses,
  createNewCampaign,
  extractSurvivors,
  migrateCampaignSave,
  recordMissionVictory,
  restorePreMissionSnapshot,
  commitPreMissionSnapshot,
} from '../src/rts/campaign/campaignSave';
import { callMissionAirSupport, MissionState, setupMission, updateMission } from '../src/rts/campaign/mission';
import { formatEnemySupplyChanges, getAirSupportPanelState, buildMissionPanel } from '../src/rts/campaign/missionUi';
import { MISSIONS } from '../src/rts/campaign/missions';
import type { MissionDef } from '../src/rts/campaign/types';
import { DEPOT, SPEC, type Faction, type Side } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { missionUnitKeys } from '../src/rts/render/glbModels';
import { AiCommander } from '../src/rts/sim/ai';
import { applyBlast } from '../src/rts/sim/damage';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

function makeTinyMission(overrides?: Partial<MissionDef>): MissionDef {
  return {
    id: 'test-stage5',
    index: 98,
    title: 'Test Stage 5',
    briefing: ['Test'],
    debriefWin: 'Wygrana',
    debriefLose: 'Przegrana',
    playerSide: 0,
    area: { x0: -4096, x1: 4096, z0: -4096, z1: 4096 },
    player: {
      forces: [],
      points: 500,
      income: false,
      roles: [],
    },
    enemy: {
      faction: 'ru',
      forces: [],
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: [],
    },
    objectives: [
      { id: 'obj-depot', kind: 'destroy', depots: ['d1'], label: 'Zniszcz skład', primary: true },
    ],
    fail: {},
    ...overrides,
  };
}

function stepSeconds(sim: Sim, seconds: number, ai?: AiCommander): void {
  const ticks = Math.round(seconds * 30);
  for (let i = 0; i < ticks; i++) {
    sim.step();
    if (ai) ai.update(sim);
  }
}

describe('stage 5 mechanics: alarm/reserve, patrol, on-demand air support, enemy supply', () => {
  const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

  it('raises alarm by depot damage and by spotting within 300 m / 600 m, keeps first alarmAt, and updates depot only when destroyed', () => {
    const def = makeTinyMission({
      depots: [
        { id: 'd1', kind: 'ammo', at: { site: 'Lipnik', dx: 600, dz: 0 }, hp: DEPOT.defaultHp, label: 'Skład 1' },
        { id: 'd2', kind: 'fuel', at: { site: 'Olszyny', dx: 450, dz: 0 }, hp: DEPOT.defaultHp, label: 'Skład 2' },
      ],
      objectives: [
        { id: 'obj-depot', kind: 'destroy', depots: ['d1', 'd2'], label: 'Zniszcz składy', primary: true },
      ],
    });

    // 1) Spotting alarm: enemy guard <= 300 m from d1 spots player <= 600 m from d1
    const simSpot = new Sim(map, 10, ['pl', 'ru'], def);
    const stSpot = setupMission(simSpot, def, 'pl');
    const d1Spot = simSpot.depots.find((d) => d.id === 'd1')!;
    // Enemy guard 100 m west of d1 (open ground); player tank initially 850 m west (> 600 m) -> no alarm
    simSpot.spawn('t72b3m', 1, d1Spot.x - 100, d1Spot.z, -Math.PI / 2);
    const intruder = simSpot.spawn('k2', 0, d1Spot.x - 850, d1Spot.z, Math.PI / 2);
    stepSeconds(simSpot, 2);
    expect(stSpot.alarmAt).toBeNull();

    // Move intruder to 350 m west of d1 (within 600 m) -> guard within 300 m spots it and raises alarm
    intruder.x = intruder.prevX = d1Spot.x - 350;
    stepSeconds(simSpot, 2);
    expect(stSpot.alarmAt).not.toBeNull();
    expect(stSpot.alarmDepotId).toBe('d1');
    const firstAlarmAt = stSpot.alarmAt!;

    // Later damage to d2 does not change alarmAt; and while d1 is intact, alarmDepotId stays d1
    const d2Spot = simSpot.depots.find((d) => d.id === 'd2')!;
    const he = SPEC.k2.weapons[0]!.roundSoft!;
    applyBlast(simSpot, d2Spot.x, d2Spot.y, d2Spot.z, he, 0);
    expect(stSpot.alarmAt).toBe(firstAlarmAt);
    expect(stSpot.alarmDepotId).toBe('d1');

    // Destroy d1 -> subsequent alarm on d2 updates alarmDepotId while keeping first alarmAt
    const bomb = SPEC.krab.weapons[0]!.round!;
    for (let i = 0; i < 5 && !d1Spot.destroyed; i++) applyBlast(simSpot, d1Spot.x, d1Spot.y, d1Spot.z, bomb, 0);
    expect(d1Spot.destroyed).toBe(true);
    applyBlast(simSpot, d2Spot.x, d2Spot.y, d2Spot.z, he, 0);
    expect(stSpot.alarmAt).toBe(firstAlarmAt);
    expect(stSpot.alarmDepotId).toBe('d2');

    // 2) Enemy guard > 300 m from d1 does NOT trigger spotting alarm even if player is <= 600 m from d1
    const simFarGuard = new Sim(map, 11, ['pl', 'ru'], def);
    const stFarGuard = setupMission(simFarGuard, def, 'pl');
    const d1Far = simFarGuard.depots.find((d) => d.id === 'd1')!;
    simFarGuard.spawn('t72b3m', 1, d1Far.x + 420, d1Far.z, -Math.PI / 2);
    const farIntruder = simFarGuard.spawn('k2', 0, d1Far.x - 350, d1Far.z, Math.PI / 2);
    farIntruder.holdFire = true;
    stepSeconds(simFarGuard, 2);
    expect(stFarGuard.alarmAt).toBeNull();
  });

  it('holds reserve until alarmAt + delay, moves to alarmed depot after, and shows HUD message only when spotted', () => {
    const reservePos = { site: 'Olszyny', dx: 600, dz: 0 };
    const def = makeTinyMission({
      depots: [{ id: 'd1', kind: 'ammo', at: { site: 'Olszyny', dx: -450, dz: 0 }, hp: DEPOT.defaultHp, label: 'Skład' }],
      enemy: {
        faction: 'ru',
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: ['Olszyny'],
        forces: [
          { units: ['t72b3m'], at: reservePos, heading: -Math.PI / 2, reserve: { delay: 12, hardDelay: 5 } },
        ],
      },
    });

    // Unseen reserve: no HUD message on dispatch
    const simHidden = new Sim(map, 12, ['pl', 'ru'], def);
    const stHidden = setupMission(simHidden, def, 'pl', 'normal');
    const aiHidden = new AiCommander(1, 1, { posture: 'defend', buy: false, defendSites: def.enemy.defendSites });
    const resUnit = simHidden.unitList.find((u) => u.side === 1)!;
    const startX = resUnit.x;
    const startZ = resUnit.z;
    const d1 = simHidden.depots[0]!;

    applyBlast(simHidden, d1.x, d1.y, d1.z, SPEC.k2.weapons[0]!.roundSoft!, 0);
    expect(stHidden.alarmAt).toBe(0);
    simHidden.events.length = 0;

    // Before alarmAt + 12 s: stays put even with AiCommander defending Olszyny
    stepSeconds(simHidden, 9, aiHidden);
    expect(Math.hypot(resUnit.x - startX, resUnit.z - startZ)).toBeLessThan(5);
    expect(stHidden.reserves[0]!.dispatched).toBe(false);

    // After alarmAt + 12 s: sets off toward d1, unseen -> no HUD message
    stepSeconds(simHidden, 5, aiHidden);
    expect(stHidden.reserves[0]!.dispatched).toBe(true);
    expect(simHidden.events.some((e) => e.t === 'message' && e.side === 0 && /odwód|odwodu/i.test(e.text))).toBe(false);

    stepSeconds(simHidden, 45, aiHidden);
    expect(Math.hypot(resUnit.x - d1.x, resUnit.z - d1.z)).toBeLessThan(Math.hypot(startX - d1.x, startZ - d1.z));

    // Visible reserve on hard difficulty: uses hardDelay=5 and emits HUD message when spotted by player
    const simSeen = new Sim(map, 13, ['pl', 'ru'], def);
    const stSeen = setupMission(simSeen, def, 'pl', 'hard');
    const seenRes = simSeen.unitList.find((u) => u.side === 1)!;
    // Place a holdFire spotter 150 m east in open ground to observe the reserve
    const spotter = simSeen.spawn('plInf', 0, seenRes.x + 150, seenRes.z, -Math.PI / 2);
    spotter.holdFire = true;
    stepSeconds(simSeen, 1);
    expect(seenRes.visibleTo[0]).toBe(true);

    const d1Seen = simSeen.depots[0]!;
    applyBlast(simSeen, d1Seen.x, d1Seen.y, d1Seen.z, SPEC.k2.weapons[0]!.roundSoft!, 0);
    simSeen.events.length = 0;
    stepSeconds(simSeen, 6);
    expect(stSeen.reserves[0]!.delay).toBe(5);
    expect(stSeen.reserves[0]!.dispatched).toBe(true);
    expect(simSeen.events.some((e) => e.t === 'message' && e.side === 0)).toBe(true);
  });

  it('patrol loops waypoints, pauses to engage and resumes from nearest waypoint after 20 s, and diverts on alarm', () => {
    // Pick a road polyline near Lipnik (west of river) so waypoints sit directly on a real road
    const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;
    const road = map.roads.slice(0, map.streetStart).find((r) => {
      if (r.length < 4) return false;
      const mid = r[Math.floor(r.length / 2)]!;
      return mid[0] < -1200 && Math.hypot(mid[0] - lipnik.x, mid[1] - lipnik.z) < 1600;
    })!;
    const p0 = road[0]!;
    const p1 = road[Math.min(road.length - 1, 2)]!;
    const p2 = road[Math.min(road.length - 1, 4)]!;
    const wp0 = { x: p0[0], z: p0[1] };
    const wp1 = { x: p1[0], z: p1[1] };
    const wp2 = { x: p2[0], z: p2[1] };

    // 1) Loop + combat + resume after 20 s
    const defLoop = makeTinyMission({
      enemy: {
        faction: 'ru',
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
        forces: [
          {
            units: ['bmp2m'],
            at: wp0,
            heading: Math.PI / 2,
            patrol: { route: [wp0, wp1, wp2], divertOnAlarm: false },
          },
        ],
      },
      objectives: [{ id: 'obj-hold', kind: 'hold', site: 'Lipnik', seconds: 9999, label: 'Test', primary: true }],
    });
    const sim = new Sim(map, 20, ['pl', 'ru'], defLoop);
    const state = setupMission(sim, defLoop, 'pl');
    const patrol = state.patrols[0]!;
    const unit = sim.unitList.find((u) => u.side === 1)!;

    // Starts at wp0 -> waypointIdx should target wp1 (index 1) and advance as it drives
    expect(patrol.waypointIdx).toBe(1);
    const startIdx = patrol.waypointIdx;
    stepSeconds(sim, 80);
    expect(patrol.waypointIdx !== startIdx || Math.hypot(unit.x - wp0.x, unit.z - wp0.z) > 100).toBe(true);

    // Spawn a fragile enemy truck nearby so patrol detects, engages, and destroys it
    const target = sim.spawn('jelcz', 0, unit.x + 120, unit.z, -Math.PI / 2);
    stepSeconds(sim, 10);
    expect(target.alive).toBe(false);
    expect(patrol.inCombat).toBe(true);

    // While < 20 s since combat ended, patrol remains paused
    stepSeconds(sim, 10);
    expect(patrol.inCombat).toBe(true);

    // After 20 s without target in range, patrol resumes from nearest waypoint
    stepSeconds(sim, 15);
    expect(patrol.inCombat).toBe(false);
    expect(unit.orders.length).toBeGreaterThan(0);

    // 2) divertOnAlarm sends patrol to alarmed depot
    const defDivert = makeTinyMission({
      depots: [{ id: 'd1', kind: 'ammo', at: { site: 'Lipnik', dx: 600, dz: 0 }, hp: DEPOT.defaultHp, label: 'Skład' }],
      enemy: {
        faction: 'ru',
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
        forces: [
          {
            units: ['t72b3m'],
            at: wp0,
            heading: Math.PI / 2,
            patrol: { route: [wp0, wp1], divertOnAlarm: true },
          },
        ],
      },
    });
    const simDiv = new Sim(map, 21, ['pl', 'ru'], defDivert);
    const stDiv = setupMission(simDiv, defDivert, 'pl');
    const patUnit = simDiv.unitList.find((u) => u.side === 1)!;
    const depot = simDiv.depots[0]!;
    applyBlast(simDiv, depot.x, depot.y, depot.z, SPEC.k2.weapons[0]!.roundSoft!, 0);
    stepSeconds(simDiv, 3);
    expect(stDiv.patrols[0]!.diverted).toBe(true);
    const dBefore = Math.hypot(patUnit.x - depot.x, patUnit.z - depot.z);
    stepSeconds(simDiv, 25);
    const dAfter = Math.hypot(patUnit.x - depot.x, patUnit.z - depot.z);
    expect(dAfter).toBeLessThan(dBefore - 100);
  });

  it('on-demand AH-64E air support: uses/cooldown, arrival & attack within 600 m, egress removal without loss, AA kill counts loss, save/load', () => {
    const def = makeTinyMission({
      depots: [{ id: 'd1', kind: 'ammo', at: { x: -1200, z: 0 }, hp: DEPOT.defaultHp, label: 'Skład' }],
      objectives: [{ id: 'obj-hold', kind: 'hold', site: 'Lipnik', seconds: 9999, label: 'Test', primary: true }],
      support: { air: { kind: 'apache', uses: 2, hardUses: 1, cooldown: 90 } },
    });
    MISSIONS.push(def);
    try {
      // 1) hardUses override & uses/cooldown enforcement
      const simHard = new Sim(map, 30, ['pl', 'ru'], def);
      const stHard = setupMission(simHard, def, 'pl', 'hard');
      expect(stHard.airSupport?.usesLeft).toBe(1);
      expect(callMissionAirSupport(simHard, 0, -1200, 0)).toBe(true);
      expect(stHard.airSupport?.usesLeft).toBe(0);
      // Refused when 0 uses left
      expect(callMissionAirSupport(simHard, 0, -1200, 0)).toBe(false);

      // 2) Normal mode: 2 uses, cooldown blocks second call until 90 s pass; attacks visible target, egresses and despawns with 0 losses
      const sim = new Sim(map, 31, ['pl', 'ru'], def);
      const st = setupMission(sim, def, 'pl', 'normal');
      const target = sim.spawn('t72b3m', 1, -1200, 0, -Math.PI / 2);
      const outsideTarget = sim.spawn('t72b3m', 1, -1200, 1200, -Math.PI / 2);
      outsideTarget.visibleTo[0] = true;

      expect(callMissionAirSupport(sim, 0, -1200, 0)).toBe(true);
      expect(st.airSupport?.usesLeft).toBe(1);
      // Cooldown blocks immediate second call
      expect(callMissionAirSupport(sim, 0, -1200, 0)).toBe(false);

      const heli = sim.unitList.find((u) => u.key === 'ah64')!;
      expect(heli).toBeDefined();
      expect(heli.aiControlled).toBe(true);
      expect(heli.x).toBeLessThan(-3900);

      // Save/load round-trip while helicopter is inbound
      const ai = new AiCommander(1 as Side, 1);
      const meta = {
        seed: CAMPAIGN_LAYOUT.seed,
        side: 0 as Side,
        factions: ['pl', 'ru'] as [Faction, Faction],
        difficulty: 1,
        savedAt: 0,
        camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 },
        mission: { id: def.id, faction: 'pl' as const },
      };
      const saved = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
      const loaded = loadGame(saved, map);
      expect(loaded.sim.mission?.airSupport?.usesLeft).toBe(1);
      expect(loaded.sim.mission?.airSupport?.readyAt).toBe(90);
      expect(loaded.sim.mission?.activeHeliSupports).toHaveLength(1);
      const loadedHeli = loaded.sim.unitList.find((u) => u.key === 'ah64')!;
      expect(loadedHeli.aiControlled).toBe(true);
      expect(loadedHeli.engageZone).toEqual({ x: -1200, z: 0, radius: 600 });

      // Step forward in loaded sim: helicopter arrives, destroys/damages target within 600 m, ignores outsideTarget, leaves at edge
      stepSeconds(loaded.sim, 65);
      const loadedTarget = loaded.sim.units.get(target.id)!;
      expect(!loadedTarget.alive || loadedTarget.hp < target.spec.hp).toBe(true);
      expect(loaded.sim.units.get(outsideTarget.id)!.hp).toBe(outsideTarget.spec.hp);

      // Finish 45 s station + egress flight (~50 s)
      stepSeconds(loaded.sim, 100);
      expect(loaded.sim.units.get(loadedHeli.id)).toBeUndefined();
      expect(loaded.sim.mission!.activeHeliSupports).toHaveLength(0);
      expect(loaded.sim.sides[0].losses).toBe(0);
      expect(countPlayerVehicleLosses(loaded.sim, 0, loaded.sim.mission!.startVehicleIds)).toBe(0);

      // Also verify MissionState round-trip preserves airSupport + reserves + patrols
      const rt = MissionState.fromPlain(st.toPlain());
      expect(rt.airSupport).toEqual(st.airSupport);

      // Verify AH-64E also attacks a known enemy depot within 600 m
      const simDepot = new Sim(map, 33, ['pl', 'ru'], def);
      setupMission(simDepot, def, 'pl', 'normal');
      const d1Heli = simDepot.depots[0]!;
      d1Heli.knownTo[0] = true;
      expect(callMissionAirSupport(simDepot, 0, d1Heli.x, d1Heli.z)).toBe(true);
      stepSeconds(simDepot, 70);
      expect(d1Heli.hp).toBeLessThan(d1Heli.maxHp);

      // After cooldown expires on original sim, second call succeeds
      stepSeconds(sim, 91);
      expect(callMissionAirSupport(sim, 0, -1200, 0)).toBe(true);
      expect(st.airSupport?.usesLeft).toBe(0);

      // 3) Pancyr placed under the route shoots down the AH-64E and counts as a vehicle loss
      const simAa = new Sim(map, 32, ['pl', 'ru'], def);
      const stAa = setupMission(simAa, def, 'pl', 'normal');
      simAa.spawn('pancyr', 1, -2200, 0, -Math.PI / 2);
      expect(callMissionAirSupport(simAa, 0, -1000, 0)).toBe(true);
      const aaHeli = simAa.unitList.find((u) => u.key === 'ah64')!;
      stepSeconds(simAa, 40);
      expect(aaHeli.alive).toBe(false);
      expect(simAa.sides[0].losses).toBe(1);
      expect(countPlayerVehicleLosses(simAa, 0, stAa.startVehicleIds)).toBe(1);
      // Temporary AI helicopter must never be extracted as a campaign survivor
      const { survivors } = extractSurvivors(sim, 0, 1);
      expect(survivors.some((s) => s.key === 'ah64')).toBe(false);
    } finally {
      const idx = MISSIONS.indexOf(def);
      if (idx >= 0) MISSIONS.splice(idx, 1);
    }
  });

  it('decides air support panel correctly for skirmish vs missions with and without support.air', () => {
    // Skirmish: offers point-bought air strike (ready after initial 60 s cooldown)
    const skirmish = new Sim(map, 40, ['pl', 'ru']);
    skirmish.time = 60;
    const skState = getAirSupportPanelState(skirmish, 0);
    expect(skState.offered).toBe(true);
    expect(skState.kind).toBe('skirmish');
    if (skState.kind === 'skirmish') {
      expect(skState.text).toContain('Nalot F-16C');
      expect(skState.text).toContain('PD');
    }

    // Missions 1..3 define no support.air -> point-bought air strike is NOT offered
    for (const m of MISSIONS.filter((x) => x.index <= 3)) {
      expect(m.support?.air).toBeUndefined();
      const mSim = new Sim(map, 41, ['pl', m.enemy.faction], m);
      setupMission(mSim, m, 'pl');
      const mState = getAirSupportPanelState(mSim, 0);
      expect(mState).toEqual({ offered: false, kind: 'none' });
    }
    const m4 = MISSIONS.find((x) => x.id === 'm4-magazyny')!;
    expect(m4.support?.air).toEqual({ kind: 'apache', uses: 2, hardUses: 2, cooldown: 120 });
    const m4Sim = new Sim(map, 41, ['pl', m4.enemy.faction], m4);
    setupMission(m4Sim, m4, 'pl');
    expect(getAirSupportPanelState(m4Sim, 0)).toEqual({
      offered: true,
      kind: 'apache',
      text: 'Śmigłowce AH-64E (2) [N]',
      usesLeft: 2,
      cooldownLeft: 0,
      disabled: false,
    });

    // Mission with support.air -> offers AH-64E button with uses and cooldown
    const apacheMission = makeTinyMission({
      support: { air: { kind: 'apache', uses: 2, cooldown: 60 } },
    });
    const aSim = new Sim(map, 42, ['pl', 'ru'], apacheMission);
    setupMission(aSim, apacheMission, 'pl');
    const readyState = getAirSupportPanelState(aSim, 0);
    expect(readyState).toEqual({
      offered: true,
      kind: 'apache',
      text: 'Śmigłowce AH-64E (2) [N]',
      usesLeft: 2,
      cooldownLeft: 0,
      disabled: false,
    });
    expect(missionUnitKeys(apacheMission, 'pl')).toContain('ah64');

    callMissionAirSupport(aSim, 0, 0, 0);
    const cdState = getAirSupportPanelState(aSim, 0);
    expect(cdState.offered).toBe(true);
    expect(cdState.kind).toBe('apache');
    if (cdState.kind === 'apache') {
      expect(cdState.usesLeft).toBe(1);
      expect(cdState.disabled).toBe(true);
      expect(cdState.text).toContain('Śmigłowce AH-64E (1)');
      expect(cdState.text).toContain('60 s');
    }
  });

  it('enemy supply hook: defaults in old saves, drops factor by 40% for destroyed campaignSupply depots, scales enemy ammo, formats debrief', () => {
    // 1) Old save migrates with default enemySupply { ammo: 1, fuel: 1 }
    const oldSave = {
      version: 2,
      faction: 'pl',
      difficulty: 'normal',
      missionIndex: 2,
      points: 50,
      survivors: [],
      effects: {},
      completedMissions: ['m1-lipnik'],
      phase: 'refit',
      nextUnitSeq: 1,
    };
    const migrated = migrateCampaignSave(oldSave);
    expect(migrated).not.toBeNull();
    expect(migrated!.enemySupply).toEqual({ ammo: 1, fuel: 1 });

    // 2) Helper lowers factor by 40% (multiply by 0.6)
    expect(applyDestroyedDepotSupply({ ammo: 1, fuel: 1 }, 'ammo')).toEqual({ ammo: 0.6, fuel: 1 });
    expect(applyDestroyedDepotSupply({ ammo: 0.6, fuel: 1 }, 'fuel')).toEqual({ ammo: 0.6, fuel: 0.6 });

    // 3) Mission victory records supply drops only for destroyed campaignSupply depots
    const raidDef = makeTinyMission({
      id: 'test-raid',
      index: 4,
      depots: [
        { id: 'd-ammo', kind: 'ammo', at: { x: 100, z: 0 }, hp: DEPOT.defaultHp, label: 'Amun.', campaignSupply: true },
        { id: 'd-fuel', kind: 'fuel', at: { x: 300, z: 0 }, hp: DEPOT.defaultHp, label: 'Paliwo', campaignSupply: true },
        { id: 'd-plain', kind: 'ammo', at: { x: 500, z: 0 }, hp: DEPOT.defaultHp, label: 'Zwykły' },
      ],
      objectives: [{ id: 'obj-d', kind: 'destroy', depots: ['d-ammo'], label: 'Zniszcz', primary: true }],
    });
    const camp = createNewCampaign('pl', 'normal');
    commitPreMissionSnapshot(camp);
    const simRaid = new Sim(map, 50, ['pl', 'ru'], raidDef);
    const stRaid = setupMission(simRaid, raidDef, 'pl', 'normal', { campaign: true, enemySupply: camp.enemySupply });
    // Destroy d-ammo and d-plain, leave d-fuel intact
    const bomb = SPEC.krab.weapons[0]!.round!;
    const dAmmo = simRaid.depots.find((d) => d.id === 'd-ammo')!;
    const dPlain = simRaid.depots.find((d) => d.id === 'd-plain')!;
    for (let i = 0; i < 5 && !dAmmo.destroyed; i++) applyBlast(simRaid, dAmmo.x, dAmmo.y, dAmmo.z, bomb, 0);
    for (let i = 0; i < 5 && !dPlain.destroyed; i++) applyBlast(simRaid, dPlain.x, dPlain.y, dPlain.z, bomb, 0);
    updateMission(simRaid);
    expect(stRaid.result).toBe(1);

    const rec = recordMissionVictory(camp, raidDef, simRaid, stRaid.objectives, stRaid.startVehicleIds);
    expect(camp.enemySupply).toEqual({ ammo: 0.6, fuel: 1 });
    expect(rec.supplyChanged).toEqual({ ammo: true, fuel: false });
    expect(formatEnemySupplyChanges(rec.supplyChanged.ammo, rec.supplyChanged.fuel)).toEqual([
      'Zapasy amunicji wroga spadły o 40%',
    ]);

    // Pre-mission snapshot retry preserves enemySupply
    commitPreMissionSnapshot(camp);
    camp.enemySupply = { ammo: 0.1, fuel: 0.1 };
    restorePreMissionSnapshot(camp);
    expect(camp.enemySupply).toEqual({ ammo: 0.6, fuel: 1 });

    // 4) applyEnemySupply scales enemy starting ammo in campaign mode (floor, min 1)
    const nextDef = makeTinyMission({
      id: 'test-next',
      index: 5,
      applyEnemySupply: true,
      enemy: {
        faction: 'ru',
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
        forces: [
          { units: ['t72b3m', 'bmp2m'], at: { x: 0, z: 0 }, heading: -Math.PI / 2 },
        ],
      },
    });
    const simScaled = new Sim(map, 51, ['pl', 'ru'], nextDef);
    setupMission(simScaled, nextDef, 'pl', 'normal', { campaign: true, enemySupply: camp.enemySupply });
    const tank = simScaled.unitList.find((u) => u.key === 't72b3m')!;
    const bmp = simScaled.unitList.find((u) => u.key === 'bmp2m')!;
    // t72b3m main gun: 42 * 0.6 = 25.2 -> 25; coax (9999 infinite) untouched
    expect(tank.weapons[0]!.ammo).toBe(Math.floor(SPEC.t72b3m.weapons[0]!.ammo * 0.6));
    expect(tank.weapons[1]!.ammo).toBe(9999);
    // bmp2m kornet: 3 * 0.6 = 1.8 -> 1; 2A42: 500 * 0.6 = 300
    expect(bmp.weapons[0]!.ammo).toBe(Math.max(1, Math.floor(SPEC.bmp2m.weapons[0]!.ammo * 0.6)));
    expect(bmp.weapons[1]!.ammo).toBe(Math.floor(SPEC.bmp2m.weapons[1]!.ammo * 0.6));

    // Extreme low supply still leaves at least 1 round per finite weapon that had ammo
    const simMin1 = new Sim(map, 52, ['pl', 'ru'], nextDef);
    setupMission(simMin1, nextDef, 'pl', 'normal', { campaign: true, enemySupply: { ammo: 0.05, fuel: 1 } });
    const bmpMin = simMin1.unitList.find((u) => u.key === 'bmp2m')!;
    expect(bmpMin.weapons[0]!.ammo).toBe(1);

    // Non-campaign run does NOT scale enemy ammo
    const simSingle = new Sim(map, 53, ['pl', 'ru'], nextDef);
    setupMission(simSingle, nextDef, 'pl', 'normal', { campaign: false, enemySupply: { ammo: 0.6, fuel: 1 } });
    const tankSingle = simSingle.unitList.find((u) => u.key === 't72b3m')!;
    expect(tankSingle.weapons[0]!.ammo).toBe(SPEC.t72b3m.weapons[0]!.ammo);
  });

  it('winAtTimeout on destroy objective: waits at 1/2, wins at timeout if required met, wins at once at 2/2, fails at timeout if 0/2', () => {
    const def = makeTinyMission({
      depots: [
        { id: 'd1', kind: 'ammo', at: { x: 100, z: 0 }, hp: DEPOT.defaultHp, label: 'Skład 1' },
        { id: 'd2', kind: 'fuel', at: { x: 400, z: 0 }, hp: DEPOT.defaultHp, label: 'Skład 2' },
      ],
      objectives: [
        {
          id: 'obj-main',
          kind: 'destroy',
          depots: ['d1', 'd2'],
          required: 1,
          winAtTimeout: true,
          label: 'Zniszcz magazyny',
          primary: true,
        },
        { id: 'obj-all', kind: 'destroy', depots: ['d1', 'd2'], label: 'Zniszcz oba', primary: false },
      ],
      fail: { timeLimit: 600 },
    });
    const bomb = SPEC.krab.weapons[0]!.round!;

    // 1) 0 destroyed at timeout -> defeat
    const simZero = new Sim(map, 60, ['pl', 'ru'], def);
    const stZero = setupMission(simZero, def, 'pl');
    simZero.time = 601;
    updateMission(simZero);
    expect(stZero.result).toBe(0);
    expect(simZero.winner).toBe(1);

    // 2) 1 of 2 destroyed before timeout -> keeps running, HUD shows (1/2), then wins at timeout
    const simOne = new Sim(map, 61, ['pl', 'ru'], def);
    const stOne = setupMission(simOne, def, 'pl');
    const d1One = simOne.depots.find((d) => d.id === 'd1')!;
    for (let i = 0; i < 5 && !d1One.destroyed; i++) applyBlast(simOne, d1One.x, d1One.y, d1One.z, bomb, 0);
    simOne.time = 300;
    updateMission(simOne);
    expect(stOne.result).toBe(-1);
    expect(simOne.winner).toBe(-1);
    expect(buildMissionPanel(simOne)!.objectives[0]!.text).toBe('☑ Zniszcz magazyny (1/2)');

    simOne.time = 601;
    updateMission(simOne);
    expect(stOne.result).toBe(1);
    expect(simOne.winner).toBe(0);

    // 3) Both destroyed before timeout -> immediate victory
    const simTwo = new Sim(map, 62, ['pl', 'ru'], def);
    const stTwo = setupMission(simTwo, def, 'pl');
    const d1Two = simTwo.depots.find((d) => d.id === 'd1')!;
    const d2Two = simTwo.depots.find((d) => d.id === 'd2')!;
    for (let i = 0; i < 5 && !d1Two.destroyed; i++) applyBlast(simTwo, d1Two.x, d1Two.y, d1Two.z, bomb, 0);
    for (let i = 0; i < 5 && !d2Two.destroyed; i++) applyBlast(simTwo, d2Two.x, d2Two.y, d2Two.z, bomb, 0);
    simTwo.time = 120;
    updateMission(simTwo);
    expect(stTwo.result).toBe(1);
    expect(simTwo.winner).toBe(0);
    expect(stTwo.objectives.find((o) => o.id === 'obj-all')!.status).toBe('done');
  });

  it('m4-magazyny win/lose rules: wins immediately at 2/2 main depots, waits at 1/2 until 25 min win, fails at 25 min with 0/2, and fails on >60% losses', () => {
    const m4 = MISSIONS.find((x) => x.id === 'm4-magazyny')!;
    expect(m4.fail.timeLimit).toBe(1500);
    expect(m4.fail.maxLossFraction).toBe(0.6);
    const bomb = SPEC.krab.weapons[0]!.round!;

    // 1) Both main depots destroyed -> immediate win (even with mostki-cache intact)
    const simBoth = new Sim(map, 63, ['pl', m4.enemy.faction], m4);
    const stBoth = setupMission(simBoth, m4, 'pl');
    for (const id of ['rudnik-ammo', 'borowa-fuel']) {
      const d = simBoth.depots.find((x) => x.id === id)!;
      for (let i = 0; i < 8 && !d.destroyed; i++) applyBlast(simBoth, d.x, d.y, d.z, bomb, 0);
      expect(d.destroyed).toBe(true);
    }
    simBoth.time = 300;
    updateMission(simBoth);
    expect(stBoth.result).toBe(1);
    expect(simBoth.winner).toBe(0);

    // 2) Only 1 main depot destroyed -> waits until 25 min limit, then wins
    const simOne = new Sim(map, 64, ['pl', m4.enemy.faction], m4);
    const stOne = setupMission(simOne, m4, 'pl');
    const rudnik = simOne.depots.find((x) => x.id === 'rudnik-ammo')!;
    for (let i = 0; i < 8 && !rudnik.destroyed; i++) applyBlast(simOne, rudnik.x, rudnik.y, rudnik.z, bomb, 0);
    simOne.time = 1500;
    updateMission(simOne);
    expect(stOne.result).toBe(-1);
    expect(simOne.winner).toBe(-1);
    simOne.time = 1501;
    updateMission(simOne);
    expect(stOne.result).toBe(1);
    expect(simOne.winner).toBe(0);

    // 3) 0 main depots destroyed at 25 min limit (even if mostki-cache is destroyed) -> defeat
    const simNone = new Sim(map, 65, ['pl', m4.enemy.faction], m4);
    const stNone = setupMission(simNone, m4, 'pl');
    const cache = simNone.depots.find((x) => x.id === 'mostki-cache')!;
    for (let i = 0; i < 5 && !cache.destroyed; i++) applyBlast(simNone, cache.x, cache.y, cache.z, bomb, 0);
    expect(cache.destroyed).toBe(true);
    simNone.time = 1501;
    updateMission(simNone);
    expect(stNone.result).toBe(0);
    expect(simNone.winner).toBe(1);

    // 4) Too-heavy-losses rule (>60% of startIds killed) -> defeat
    const simLoss = new Sim(map, 66, ['pl', m4.enemy.faction], m4);
    const stLoss = setupMission(simLoss, m4, 'pl');
    const killCount = Math.floor(stLoss.startIds.length * 0.6) + 1;
    for (let i = 0; i < killCount; i++) {
      const u = simLoss.units.get(stLoss.startIds[i]!);
      if (u && u.alive) simLoss.destroy(u, false, 1);
    }
    simLoss.time = 100;
    updateMission(simLoss);
    expect(stLoss.result).toBe(0);
    expect(simLoss.winner).toBe(1);
    expect(stLoss.failReason).toBe('Zbyt duże straty własne.');
  });
});
