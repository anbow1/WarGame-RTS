import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { makeFreshCarriedUnit } from '../src/rts/campaign/campaignSave';
import { MissionState, setupMission, updateMission } from '../src/rts/campaign/mission';
import { buildMissionPanel, formatPocketCutOffLine } from '../src/rts/campaign/missionUi';
import type { MissionDef } from '../src/rts/campaign/types';
import { ECONOMY } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { buyPackage } from '../src/rts/sim/battle';
import { Sim } from '../src/rts/sim/sim';

function makeTinyMission(overrides?: Partial<MissionDef>): MissionDef {
  return {
    id: 'test-stage6',
    index: 99,
    title: 'Test Stage 6',
    briefing: ['Test'],
    debriefWin: 'Wygrana',
    debriefLose: 'Przegrana',
    playerSide: 0,
    area: { x0: -4096, x1: 4096, z0: -4096, z1: 4096 },
    player: {
      forces: [],
      points: 500,
      income: false,
      roles: ['tank'],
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
      { id: 'obj-cap', kind: 'capture', site: 'Olszyny', label: 'Zajmij Olszyny', primary: true },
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

describe('stage 6 mechanics: groups, encircle, groupLosses, recaptureHold, groupDestroyed, counterattack, pocket, incomeScale', () => {
  const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

  it('tags player force groups (vehicles and passengers), keeps reinforcements null, and splits carry-over survivors round-robin per role', () => {
    // 1) Inline forces with group tags + later reinforcement
    const def = makeTinyMission({
      player: {
        forces: [
          { units: ['borsuk'], passengers: ['plInf'], at: { site: 'Grabowo', dx: -200, dz: 0 }, group: 'north' },
          { units: ['k2'], at: { site: 'Kamionka', dx: -200, dz: 0 }, group: 'south' },
        ],
        points: 1000,
        income: false,
        roles: ['tank'],
      },
    });
    const sim = new Sim(map, 101, ['pl', 'ru'], def);
    const st = setupMission(sim, def, 'pl');

    const borsuk = sim.unitList.find((u) => u.key === 'borsuk')!;
    const pax = sim.unitList.find((u) => u.key === 'plInf')!;
    const k2 = sim.unitList.find((u) => u.key === 'k2')!;
    expect(borsuk.missionGroup).toBe('north');
    expect(pax.missionGroup).toBe('north');
    expect(k2.missionGroup).toBe('south');
    expect(st.groupStartIds.north).toEqual([borsuk.id, pax.id]);
    expect(st.groupStartIds.south).toEqual([k2.id]);

    // Reinforcement bought later has missionGroup = null
    const pkg = { id: 'test-reinf', faction: 'pl' as const, label: 'Reinf', cost: 100, units: ['k2' as const], passengers: [], grouped: false };
    expect(buyPackage(sim, 0, pkg, 0)).toBe(true);
    stepSeconds(sim, ECONOMY.reinforceDelay + 1);
    const reinf = sim.unitList.filter((u) => u.key === 'k2' && u.id !== k2.id);
    expect(reinf).toHaveLength(1);
    expect(reinf[0]!.missionGroup).toBeNull();

    // 2) Carry-over survivors split round-robin per role across groupAnchors
    const carryDef = makeTinyMission({
      player: {
        forces: [],
        points: 0,
        income: false,
        roles: [],
        groupAnchors: {
          north: { site: 'Grabowo', dx: -300, dz: 0 },
          south: { site: 'Kamionka', dx: -300, dz: 0 },
        },
      },
    });
    // 2 tanks, 2 IFVs with embarked infantry (indices 2 & 3), 1 mortar, 1 supply
    const carried = [
      makeFreshCarriedUnit('u1', 'm1a2pl'),
      makeFreshCarriedUnit('u2', 'm1a2pl'),
      makeFreshCarriedUnit('u3', 'borsuk'),
      makeFreshCarriedUnit('u4', 'borsuk'),
      makeFreshCarriedUnit('u5', 'plInf', 2),
      makeFreshCarriedUnit('u6', 'plInf', 3),
      makeFreshCarriedUnit('u7', 'rak'),
      makeFreshCarriedUnit('u8', 'jelczS'),
    ];
    const simCarry = new Sim(map, 102, ['pl', 'ru'], carryDef);
    const stCarry = setupMission(simCarry, carryDef, 'pl', 'normal', { carriedUnits: carried, skipFloor: true });

    const northUnits = simCarry.unitList.filter((u) => u.missionGroup === 'north');
    const southUnits = simCarry.unitList.filter((u) => u.missionGroup === 'south');
    expect(northUnits.filter((u) => u.key === 'm1a2pl')).toHaveLength(1);
    expect(southUnits.filter((u) => u.key === 'm1a2pl')).toHaveLength(1);
    expect(northUnits.filter((u) => u.key === 'borsuk')).toHaveLength(1);
    expect(southUnits.filter((u) => u.key === 'borsuk')).toHaveLength(1);
    expect(northUnits.filter((u) => u.key === 'plInf')).toHaveLength(1);
    expect(southUnits.filter((u) => u.key === 'plInf')).toHaveLength(1);
    // Singletons of distinct roles (mortar, supply) distribute across groups instead of all stacking on one
    expect(northUnits.length).toBe(4);
    expect(southUnits.length).toBe(4);
    expect(stCarry.groupStartIds.north).toHaveLength(4);
    expect(stCarry.groupStartIds.south).toHaveLength(4);

    // Verify units spawned near their respective anchor settlements
    const grabowo = map.settlements.find((s) => s.name === 'Grabowo')!;
    const kamionka = map.settlements.find((s) => s.name === 'Kamionka')!;
    const northTank = northUnits.find((u) => u.key === 'm1a2pl')!;
    const southTank = southUnits.find((u) => u.key === 'm1a2pl')!;
    expect(Math.hypot(northTank.x - (grabowo.x - 300), northTank.z - grabowo.z)).toBeLessThan(250);
    expect(Math.hypot(southTank.x - (kamionka.x - 300), southTank.z - kamionka.z)).toBeLessThan(250);
  });

  it('encircle objective counts only while all sites are held, shows HUD progress, resets if one is lost, and wins on completion', () => {
    const def = makeTinyMission({
      objectives: [
        { id: 'obj-enc', kind: 'encircle', sites: ['Olszyny', 'Zalesie'], seconds: 40, label: 'Okrążenie', primary: true },
      ],
    });
    const sim = new Sim(map, 103, ['pl', 'ru'], def);
    const st = setupMission(sim, def, 'pl');

    const olszyny = map.settlements.find((s) => s.name === 'Olszyny')!;
    const zalesie = map.settlements.find((s) => s.name === 'Zalesie')!;
    // Spawn 2 player tanks at each site to capture naturally
    const tO1 = sim.spawn('k2', 0, olszyny.x - 30, olszyny.z, Math.PI / 2);
    const tO2 = sim.spawn('k2', 0, olszyny.x + 30, olszyny.z, Math.PI / 2);
    const tZ1 = sim.spawn('k2', 0, zalesie.x - 30, zalesie.z, Math.PI / 2);
    const tZ2 = sim.spawn('k2', 0, zalesie.x + 30, zalesie.z, Math.PI / 2);
    tO1.holdFire = tO2.holdFire = tZ1.holdFire = tZ2.holdFire = true;

    // Wait for natural capture (ECONOMY.captureSeconds = 25)
    stepSeconds(sim, 26);
    const obO = sim.objectives.find((o) => o.site.name === 'Olszyny')!;
    const obZ = sim.objectives.find((o) => o.site.name === 'Zalesie')!;
    expect(obO.owner).toBe(0);
    expect(obZ.owner).toBe(0);

    // Advance 4 more seconds while holding both -> timer counts and HUD shows clock progress
    stepSeconds(sim, 4);
    const prog = st.objectives.find((o) => o.id === 'obj-enc')!;
    expect(prog.status).toBe('active');
    expect(prog.clearTimer).toBeGreaterThanOrEqual(4);
    expect(prog.clearTimer).toBeLessThan(40);
    const panel = buildMissionPanel(sim)!;
    expect(panel.objectives[0]!.text).toMatch(/^☐ Okrążenie \(00:0[4-9] \/ 00:40\)$/);

    // Lose Zalesie (remove player tanks from Zalesie and let enemy neutralize it) -> timer resets to 0
    tZ1.x = tZ1.prevX = zalesie.x - 800;
    tZ2.x = tZ2.prevX = zalesie.x - 800;
    const enemyZ1 = sim.spawn('t72b3m', 1, zalesie.x - 20, zalesie.z, -Math.PI / 2);
    const enemyZ2 = sim.spawn('t72b3m', 1, zalesie.x + 20, zalesie.z, -Math.PI / 2);
    enemyZ1.holdFire = enemyZ2.holdFire = true;
    stepSeconds(sim, 27);
    expect(obZ.owner).not.toBe(0);
    expect(prog.clearTimer).toBe(0);

    // Re-take Zalesie (remove enemy, return player tanks) and hold for 40 continuous seconds -> win
    sim.destroy(enemyZ1, false, 0);
    sim.destroy(enemyZ2, false, 0);
    tZ1.x = tZ1.prevX = zalesie.x - 30;
    tZ2.x = tZ2.prevX = zalesie.x + 30;
    stepSeconds(sim, 95);
    expect(obZ.owner).toBe(0);
    expect(prog.status).toBe('done');
    expect(st.result).toBe(1);
    expect(sim.winner).toBe(0);
  });

  it('groupLosses fails when any group exceeds maxFraction and completes at victory otherwise', () => {
    const def = makeTinyMission({
      player: {
        forces: [
          { units: ['k2', 'k2'], at: { site: 'Grabowo', dx: -200, dz: 0 }, group: 'north' },
          { units: ['k2', 'k2'], at: { site: 'Kamionka', dx: -200, dz: 0 }, group: 'south' },
        ],
        points: 0,
        income: false,
        roles: [],
      },
      objectives: [
        { id: 'obj-cap', kind: 'capture', site: 'Olszyny', label: 'Zajmij Olszyny', primary: true },
        { id: 'obj-gl', kind: 'groupLosses', maxFraction: 0.5, label: 'Zachowaj zgrupowania', primary: false },
      ],
    });

    // 1) Exactly 50% loss (1/2) does NOT fail, and completes at victory
    const simOk = new Sim(map, 104, ['pl', 'ru'], def);
    const stOk = setupMission(simOk, def, 'pl');
    const north0 = simOk.units.get(stOk.groupStartIds.north![0]!)!;
    simOk.destroy(north0, false, 1);
    updateMission(simOk);
    expect(stOk.objectives.find((o) => o.id === 'obj-gl')!.status).toBe('active');

    simOk.objectives.find((o) => o.site.name === 'Olszyny')!.owner = 0;
    updateMission(simOk);
    expect(stOk.result).toBe(1);
    expect(stOk.objectives.find((o) => o.id === 'obj-gl')!.status).toBe('done');

    // 2) >50% loss (2/2) fails groupLosses immediately and stays failed on victory
    const simFail = new Sim(map, 105, ['pl', 'ru'], def);
    const stFail = setupMission(simFail, def, 'pl');
    for (const id of stFail.groupStartIds.south!) {
      simFail.destroy(simFail.units.get(id)!, false, 1);
    }
    updateMission(simFail);
    expect(stFail.objectives.find((o) => o.id === 'obj-gl')!.status).toBe('failed');

    simFail.objectives.find((o) => o.site.name === 'Olszyny')!.owner = 0;
    updateMission(simFail);
    expect(stFail.result).toBe(1);
    expect(stFail.objectives.find((o) => o.id === 'obj-gl')!.status).toBe('failed');
  });

  it('recaptureHold ignores enemy ownership before first player capture, resets on player retake, and fails after N s continuous enemy hold', () => {
    const def = makeTinyMission({
      enemy: {
        faction: 'ru',
        forces: [],
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: ['Olszyny'],
      },
      objectives: [
        { id: 'obj-cap', kind: 'capture', site: 'Zalesie', label: 'Zajmij Zalesie', primary: true },
      ],
      fail: {
        recaptureHold: { sites: ['Olszyny'], seconds: 5 },
      },
    });
    const sim = new Sim(map, 106, ['pl', 'ru'], def);
    const st = setupMission(sim, def, 'pl');
    const obO = sim.objectives.find((o) => o.site.name === 'Olszyny')!;
    expect(obO.owner).toBe(1);

    // Enemy starts holding Olszyny: must NOT fail before player captures it once
    for (let i = 0; i < 8; i++) updateMission(sim);
    expect(st.result).toBe(-1);
    expect(st.capturedOnceSites).toEqual([]);

    // Player captures Olszyny once
    obO.owner = 0;
    updateMission(sim);
    expect(st.capturedOnceSites).toContain('Olszyny');

    // Enemy re-captures for 4 s (< 5 s) -> still running
    obO.owner = 1;
    for (let i = 0; i < 4; i++) updateMission(sim);
    expect(st.result).toBe(-1);
    expect(st.recaptureTimers.Olszyny).toBe(4);

    // Player retakes Olszyny -> timer resets to 0
    obO.owner = 0;
    updateMission(sim);
    expect(st.recaptureTimers.Olszyny).toBe(0);
    expect(st.result).toBe(-1);

    // Enemy re-captures and holds for 5 continuous seconds -> mission fails
    obO.owner = 1;
    for (let i = 0; i < 5; i++) updateMission(sim);
    expect(st.result).toBe(0);
    expect(sim.winner).toBe(1);
    expect(st.failReason).toBe('Wróg odbił Olszyny i utrzymał go.');
  });

  it('groupDestroyed fails when any player group has no living units left, using groupNames or id fallback', () => {
    const defNamed = makeTinyMission({
      player: {
        forces: [
          { units: ['k2'], at: { site: 'Grabowo', dx: -200, dz: 0 }, group: 'north' },
          { units: ['k2'], at: { site: 'Kamionka', dx: -200, dz: 0 }, group: 'south' },
        ],
        points: 0,
        income: false,
        roles: [],
        groupNames: { north: 'Północ' },
      },
      fail: { groupDestroyed: true },
    });
    const sim1 = new Sim(map, 107, ['pl', 'ru'], defNamed);
    const st1 = setupMission(sim1, defNamed, 'pl');
    const northTank = sim1.units.get(st1.groupStartIds.north![0]!)!;
    // Kill directly via hp <= 0
    northTank.hp = 0;
    updateMission(sim1);
    expect(st1.result).toBe(0);
    expect(sim1.winner).toBe(1);
    expect(st1.failReason).toBe('Zgrupowanie Północ zostało rozbite.');

    // Fallback to group id when groupNames omits the group
    const sim2 = new Sim(map, 108, ['pl', 'ru'], defNamed);
    const st2 = setupMission(sim2, defNamed, 'pl');
    const southTank = sim2.units.get(st2.groupStartIds.south![0]!)!;
    sim2.destroy(southTank, false, 1);
    updateMission(sim2);
    expect(st2.result).toBe(0);
    expect(st2.failReason).toBe('Zgrupowanie south zostało rozbite.');
  });

  it('counterattack units stay idle until player captures a listed site, then attack-move to the first captured site after delay (and hardDelay on hard)', () => {
    const spawnPlace = { site: 'Jodłówka', dx: 0, dz: 0 };
    const def = makeTinyMission({
      enemy: {
        faction: 'ru',
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: ['Olszyny', 'Zalesie'],
        forces: [
          {
            units: ['t72b3m'],
            at: spawnPlace,
            heading: -Math.PI / 2,
            counterattack: { sites: ['Olszyny', 'Zalesie'], delay: 10, hardDelay: 4 },
          },
        ],
      },
      objectives: [
        { id: 'obj-c', kind: 'capture', site: 'Mostki', label: 'Zajmij Mostki', primary: true },
      ],
    });

    // Normal mode: delay = 10 s
    const sim = new Sim(map, 109, ['pl', 'ru'], def);
    const st = setupMission(sim, def, 'pl', 'normal');
    const ai = new AiCommander(1, 1, { posture: 'defend', buy: false, defendSites: def.enemy.defendSites });
    const caUnit = sim.unitList.find((u) => u.side === 1)!;
    const startX = caUnit.x;
    const startZ = caUnit.z;
    expect(st.isManagedEnemyUnit(caUnit.id)).toBe(true);

    // Before capture: stays put for 8 s
    stepSeconds(sim, 8, ai);
    expect(Math.hypot(caUnit.x - startX, caUnit.z - startZ)).toBeLessThan(5);
    expect(st.counterattacks[0]!.triggeredAt).toBeNull();

    // Capture Olszyny first
    sim.objectives.find((o) => o.site.name === 'Olszyny')!.owner = 0;
    stepSeconds(sim, 2, ai);
    expect(st.counterattacks[0]!.targetSite).toBe('Olszyny');
    expect(st.counterattacks[0]!.dispatched).toBe(false);
    expect(Math.hypot(caUnit.x - startX, caUnit.z - startZ)).toBeLessThan(5);

    // Capture Zalesie while waiting for delay -> must still target Olszyny only
    sim.objectives.find((o) => o.site.name === 'Zalesie')!.owner = 0;
    stepSeconds(sim, 4, ai);
    expect(st.counterattacks[0]!.targetSite).toBe('Olszyny');
    expect(st.counterattacks[0]!.dispatched).toBe(false);

    // After 10 s delay expires -> dispatches to Olszyny with Polish message and moves toward Olszyny
    sim.events.length = 0;
    stepSeconds(sim, 6, ai);
    expect(st.counterattacks[0]!.dispatched).toBe(true);
    expect(sim.events.some((e) => e.t === 'message' && e.side === 0 && e.text === 'Wróg kontratakuje na Olszyny!')).toBe(true);

    const olszyny = map.settlements.find((s) => s.name === 'Olszyny')!;
    const distBefore = Math.hypot(startX - olszyny.x, startZ - olszyny.z);
    stepSeconds(sim, 25, ai);
    const distAfter = Math.hypot(caUnit.x - olszyny.x, caUnit.z - olszyny.z);
    expect(distAfter).toBeLessThan(distBefore - 100);

    // Hard mode: uses hardDelay = 4
    const simHard = new Sim(map, 110, ['pl', 'ru'], def);
    const stHard = setupMission(simHard, def, 'pl', 'hard');
    expect(stHard.counterattacks[0]!.delay).toBe(4);
    const obZHard = simHard.objectives.find((o) => o.site.name === 'Zalesie')!;
    obZHard.owner = 0;
    obZHard.control = 1;
    stepSeconds(simHard, 6);
    expect(stHard.counterattacks[0]!.dispatched).toBe(true);
    expect(stHard.counterattacks[0]!.targetSite).toBe('Zalesie');

    // MissionState save/load round-trip preserves new fields
    const rt = MissionState.fromPlain(st.toPlain());
    expect(rt.counterattacks).toEqual(st.counterattacks);
    expect(rt.groupStartIds).toEqual(st.groupStartIds);
  });

  it('pocket marks cutOff on enemy units in radius only while cutWhenHeld sites are held and blocks resupply', () => {
    const def = makeTinyMission({
      pocket: {
        at: { site: 'Mostki', dx: 0, dz: 0 },
        radius: 500,
        cutWhenHeld: ['Olszyny', 'Zalesie'],
      },
      objectives: [
        { id: 'obj-c', kind: 'capture', site: 'Lipnik', label: 'Zajmij Lipnik', primary: true },
      ],
    });
    const sim = new Sim(map, 111, ['pl', 'ru'], def);
    const st = setupMission(sim, def, 'pl');
    const mostki = map.settlements.find((s) => s.name === 'Mostki')!;

    // Enemy tank + supply truck inside pocket; another tank + supply truck outside pocket
    const inTank = sim.spawn('t72b3m', 1, mostki.x + 100, mostki.z, -Math.PI / 2);
    sim.spawn('kamazS', 1, mostki.x + 125, mostki.z, -Math.PI / 2);
    const outTank = sim.spawn('t72b3m', 1, mostki.x + 900, mostki.z, -Math.PI / 2);
    sim.spawn('kamazS', 1, mostki.x + 925, mostki.z, -Math.PI / 2);

    inTank.weapons[0]!.ammo = 5;
    outTank.weapons[0]!.ammo = 5;

    // 1) Only one of two cutWhenHeld sites held -> pocket NOT closed, inside tank IS resupplied
    sim.objectives.find((o) => o.site.name === 'Olszyny')!.owner = 0;
    stepSeconds(sim, 3);
    expect(st.pocketClosed).toBe(false);
    expect(st.cutOffEnemyCount).toBe(0);
    expect(inTank.cutOff).toBe(false);
    expect(inTank.weapons[0]!.ammo).toBeGreaterThan(5);

    // 2) Both sites held -> pocket closes, message posted once, inside units cutOff, inside tank NOT resupplied, outside tank IS resupplied
    inTank.weapons[0]!.ammo = 5;
    const outAmmoBefore = outTank.weapons[0]!.ammo;
    sim.events.length = 0;
    sim.objectives.find((o) => o.site.name === 'Zalesie')!.owner = 0;
    stepSeconds(sim, 4);

    expect(st.pocketClosed).toBe(true);
    expect(inTank.cutOff).toBe(true);
    expect(outTank.cutOff).toBe(false);
    expect(st.cutOffEnemyCount).toBe(2); // inTank + inSupply
    expect(formatPocketCutOffLine(st)).toBe('Odcięto 2 jednostek wroga.');
    expect(sim.events.filter((e) => e.t === 'message' && e.text === 'Wróg w kotle został odcięty od zaopatrzenia!')).toHaveLength(1);
    expect(inTank.weapons[0]!.ammo).toBe(5);
    expect(outTank.weapons[0]!.ammo).toBeGreaterThan(outAmmoBefore);

    // 3) Lose one site -> pocket opens, cutOff unset, resupply resumes
    sim.objectives.find((o) => o.site.name === 'Zalesie')!.owner = 1;
    stepSeconds(sim, 3);
    expect(st.pocketClosed).toBe(false);
    expect(st.cutOffEnemyCount).toBe(0);
    expect(inTank.cutOff).toBe(false);
    expect(inTank.weapons[0]!.ammo).toBeGreaterThan(5);

    // 4) Re-close pocket -> cutOff set again, first-time message NOT posted a second time
    sim.events.length = 0;
    sim.objectives.find((o) => o.site.name === 'Zalesie')!.owner = 0;
    stepSeconds(sim, 2);
    expect(st.pocketClosed).toBe(true);
    expect(inTank.cutOff).toBe(true);
    expect(sim.events.some((e) => e.t === 'message' && e.text === 'Wróg w kotle został odcięty od zaopatrzenia!')).toBe(false);
  });

  it('incomeScale multiplies player periodic command-point income', () => {
    const defScaled = makeTinyMission({
      player: { forces: [], points: 100, income: true, incomeScale: 0.25, roles: [] },
    });
    const simScaled = new Sim(map, 112, ['pl', 'ru'], defScaled);
    setupMission(simScaled, defScaled, 'pl');
    stepSeconds(simScaled, 11);
    expect(simScaled.sides[0].points).toBe(100 + ECONOMY.baseIncome * 0.25);

    const defDefault = makeTinyMission({
      player: { forces: [], points: 100, income: true, roles: [] },
    });
    const simDefault = new Sim(map, 113, ['pl', 'ru'], defDefault);
    setupMission(simDefault, defDefault, 'pl');
    stepSeconds(simDefault, 11);
    expect(simDefault.sides[0].points).toBe(100 + ECONOMY.baseIncome);
  });
});
