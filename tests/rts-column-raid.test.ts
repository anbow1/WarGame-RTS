// The Russian missions 4 and 5: enemy helicopter raids, the enemy's supply column, Lancets and units left behind.
import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { makeFreshCarriedUnit, createNewCampaign, recordMissionVictory, splitLeftBehind } from '../src/rts/campaign/campaignSave';
import { columnTrucksLeft } from '../src/rts/campaign/enemyColumn';
import { callMissionAirSupport, setupMission } from '../src/rts/campaign/mission';
import { MISSIONS_EAST } from '../src/rts/campaign/missionsEast';
import { buildMissionPanel, formatEnemySupplyChanges, getAirSupportPanelState } from '../src/rts/campaign/missionUi';
import type { MissionDef } from '../src/rts/campaign/types';
import { GameMap } from '../src/rts/map/gameMap';
import { missionUnitKeys } from '../src/rts/render/glbModels';
import { AiCommander } from '../src/rts/sim/ai';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const r4 = MISSIONS_EAST[3]!;
const r5 = MISSIONS_EAST[4]!;

function battle(def: MissionDef, difficulty: 'normal' | 'hard' = 'normal') {
  const sim = new Sim(map, 11, ['pl', 'ru'], def);
  const state = setupMission(sim, def, 'pl', difficulty);
  return { sim, state };
}

function run(sim: Sim, seconds: number, each?: () => void, ai?: AiCommander): string[] {
  const heard: string[] = [];
  const end = sim.time + seconds;
  while (sim.time < end && sim.winner < 0) {
    sim.step();
    ai?.update(sim);
    each?.();
    for (const e of sim.events) if (e.t === 'message' && e.side === 1) heard.push(e.text);
    sim.events.length = 0;
  }
  return heard;
}

const commander = (def: MissionDef) => new AiCommander(0, 1, { posture: def.enemy.posture, buy: false, defendSites: def.enemy.defendSites });

function reload(sim: Sim, def: MissionDef): Sim {
  const saved = saveGame(sim, commander(def), {
    seed: CAMPAIGN_LAYOUT.seed, side: 1, factions: ['pl', 'ru'], difficulty: 1, savedAt: 0,
    camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 1 },
    mission: { id: def.id, faction: 'pl' },
  });
  return loadGame(JSON.parse(JSON.stringify(saved)), map).sim;
}

const kill = (u: Unit) => {
  u.hp = 0;
  u.alive = false;
};
/** Far from everything, so that nobody interferes. */
const away = (sim: Sim) => {
  for (const u of sim.unitList) {
    if (u.side !== 1) continue;
    u.x = -1000;
    u.z = -2600;
    u.holdFire = true;
    u.orders = [];
    u.path = null;
  }
};
const trucks = (sim: Sim) => sim.unitList.filter((u) => u.side === 0 && u.spec.cls === 'truck' && u.alive);

/** Mission 4 with only the first helicopter raid, right at the start. */
const raid: MissionDef = {
  ...r4,
  events: [{ id: 'raid', when: { kind: 'time', seconds: 1 }, actions: [{ kind: 'heliRaid', at: { x: -560, z: 60 }, count: 1, hardCount: 2 }] }],
};
/** Mission 5 with the column leaving at once. */
const early: MissionDef = { ...r5, enemyColumn: { ...r5.enemyColumn!, departAt: 2 } };

describe('enemy helicopter raid', () => {
  it('flies in from the enemy edge, is not taken over by the commander, attacks and goes home', () => {
    const { sim, state } = battle(raid);
    for (const u of sim.unitList) u.holdFire = true;
    const ai = commander(raid);
    run(sim, 3, undefined, ai);
    const heli = sim.unitList.find((u) => u.key === 'ah64')!;
    expect(heli.side).toBe(0);
    expect(heli.x).toBeLessThan(-3700);
    expect(state.isManagedEnemyUnit(heli.id)).toBe(true);
    let nearest = Infinity;
    run(sim, 190, () => {
      if (heli.alive) heli.hp = heli.spec.hp;
      nearest = Math.min(nearest, Math.hypot(heli.x + 560, heli.z - 60));
    }, ai);
    expect(nearest).toBeLessThan(1500);
    expect(state.activeHeliSupports).toHaveLength(0);
    expect(sim.unitList.some((u) => u.key === 'ah64')).toBe(false);
    expect(state.heliKills).toBe(0);
  });

  it('sends more of them on the hard level', () => {
    const { sim } = battle(raid, 'hard');
    run(sim, 3);
    expect(sim.unitList.filter((u) => u.key === 'ah64')).toHaveLength(2);
  });

  it('counts helicopters shot down, not drones, and keeps the count in a saved game', () => {
    const { sim, state } = battle(raid);
    const own = sim.unitList.find((u) => u.side === 1)!;
    const foe = sim.spawn('borsuk', 0, -1500, 0, 0);
    state.creditAirKill(own);
    state.creditAirKill(foe, true);
    expect(state.heliKills).toBe(0);
    state.creditAirKill(own, true);
    expect(buildMissionPanel(sim)!.objectives.find((o) => o.secondary)!.text).toContain('(1/2)');
    const again = reload(sim, r4);
    expect(again.mission!.heliKills).toBe(1);
    again.mission!.creditAirKill(again.units.get(own.id), true);
    run(again, 1.5);
    expect(again.mission!.objectives.find((o) => o.id === 'heli-kills')!.status).toBe('done');
  });

  it('is brought down by the air defence of the bridgehead', () => {
    const { sim, state } = battle({ ...raid, events: [{ ...raid.events![0]!, actions: [{ kind: 'heliRaid', at: { x: -560, z: 60 }, count: 2 }] }] });
    run(sim, 200);
    expect(state.heliKills).toBeGreaterThan(0);
  });

  it('has its model loaded with the mission', () => {
    expect(missionUnitKeys(r4, 'pl')).toContain('ah64');
    const keys = missionUnitKeys(r5, 'nato');
    for (const k of ['fmtv', 'm2a4', 'mshorad', 'usInf']) expect(keys).toContain(k);
  });
});

describe('enemy supply column', () => {
  it('waits for its hour, then sets out with the scout well ahead of the trucks', () => {
    const { sim, state } = battle(r5);
    away(sim);
    expect(buildMissionPanel(sim)!.objectives[0]!.text).toContain('kolumna rusza za 04:00');
    run(sim, 235);
    expect(state.enemyColumn!.members).toHaveLength(0);
    const heard = run(sim, 110);
    expect(heard.some((m) => m.startsWith('Kolumna wroga wyjechała'))).toBe(true);
    const col = state.enemyColumn!;
    expect(col.members[0]!.role).toBe('scout');
    expect(col.queue).toHaveLength(0);
    expect(trucks(sim)).toHaveLength(8);
    const scout = sim.units.get(col.members[0]!.id)!;
    const first = sim.units.get(col.members.find((m) => m.role === 'truck')!.id)!;
    expect(Math.hypot(scout.x - first.x, scout.z - first.z)).toBeGreaterThan(300);
    expect(buildMissionPanel(sim)!.objectives[0]!.text).toContain('(przedarło się 0, w drodze 8)');
  });

  it('gets through when nobody stops it: the fourth truck loses the mission', () => {
    const { sim, state } = battle(early);
    away(sim);
    const heard = run(sim, 900);
    expect(sim.winner).toBe(0);
    expect(state.enemyColumn!.through).toBe(4);
    expect(state.failReason).toContain('za dużo ciężarówek');
    expect(heard.filter((m) => m.startsWith('Ciężarówka wroga przedarła się'))).toHaveLength(4);
    // those that got through are off the map
    expect(trucks(sim)).toHaveLength(4);
  }, 60_000);

  it('goes on where it was after loading a game', () => {
    const { sim } = battle(early);
    away(sim);
    run(sim, 70);
    const again = reload(sim, r5);
    const a = sim.mission!.enemyColumn!;
    const b = again.mission!.enemyColumn!;
    expect(b.toPlain()).toEqual(a.toPlain());
    expect(again.mission!.isManagedEnemyUnit(a.members[0]!.id)).toBe(true);
    run(again, 120);
    expect(again.mission!.enemyColumn!.queue).toHaveLength(0);
    expect(trucks(again)).toHaveLength(8);
    const lead = again.units.get(b.members[0]!.id)!;
    expect(lead.z).toBeGreaterThan(-2000);
  });

  it('is stopped once no more than three trucks can still arrive, and the rest of the battle goes on', () => {
    const { sim, state } = battle(early);
    away(sim);
    run(sim, 120);
    for (const u of trucks(sim).slice(0, 5)) kill(u);
    const heard = run(sim, 2);
    expect(columnTrucksLeft(sim, state.enemyColumn!)).toBe(3);
    expect(state.objectives.find((o) => o.id === 'stop-column')!.status).toBe('done');
    expect(state.objectives.find((o) => o.id === 'whole-column')!.status).toBe('active');
    expect(heard).toContain('Kolumna pod ogniem! Eskorta wysiada z wozów, ciężarówki przyspieszają.');
    expect(sim.winner).toBe(-1);
    // a truck that cannot move any more does not arrive either
    for (const u of trucks(sim)) u.immobilized = true;
    run(sim, 2);
    expect(state.objectives.find((o) => o.id === 'whole-column')!.status).toBe('done');
    expect(sim.winner).toBe(1);
  });

  it('piles up behind a vehicle that has been knocked out, then hurries on', () => {
    const { sim, state } = battle(early);
    away(sim);
    run(sim, 125);
    const col = state.enemyColumn!;
    const escort = col.members.find((m) => m.role === 'escort')!;
    kill(sim.units.get(escort.id)!);
    run(sim, 6);
    const next = col.members.filter((m) => m.role === 'truck').slice(0, 2).map((m) => sim.units.get(m.id)!);
    for (const t of next) expect(Math.abs(t.speed)).toBeLessThan(1.5);
    let top = 0;
    run(sim, 60, () => {
      top = Math.max(top, next[0]!.speed);
    });
    expect(top).toBeGreaterThan(early.enemyColumn!.cruise + 2);
  });

  it('stops out of reach when the scout sees the ambush, and its escort gets off to fight', () => {
    const { sim, state } = battle(early);
    away(sim);
    // a vehicle in plain view on the road ahead of the scout
    const bait = sim.unitList.find((u) => u.key === 'bmp2m')!;
    bait.x = -2790;
    bait.z = -1690;
    bait.groupId = -1;
    bait.formationTarget = null;
    const heard = run(sim, 260, () => {
      if (bait.alive) bait.hp = bait.spec.hp;
    });
    const col = state.enemyColumn!;
    expect(heard.filter((m) => m.startsWith('Zwiad wroga wykrył zasadzkę'))).toHaveLength(1);
    expect(col.scouted).toBe(true);
    expect(col.squadIds.length).toBeGreaterThan(0);
    expect(col.through).toBe(0);
    for (const t of trucks(sim)) expect(Math.hypot(t.x - bait.x, t.z - bait.z)).toBeGreaterThan(80);
  }, 60_000);
});

describe('Lancets', () => {
  it('fly at the vehicle nearest to the spot, with a limit and a pause', () => {
    const { sim } = battle(r5);
    const target = sim.spawn('jelcz', 0, -2600, -1000, 0);
    target.visibleTo[1] = true;
    const panel = () => getAirSupportPanelState(sim, 1);
    expect(panel()).toMatchObject({ offered: true, kind: 'lancet', text: 'Drony Lancet (4) [N]', disabled: false });
    expect(callMissionAirSupport(sim, 0, -2600, -1000)).toBe(false);
    expect(callMissionAirSupport(sim, 1, -2560, -960)).toBe(true);
    const d = sim.drones.find((x) => x.kind === 'lancet')!;
    expect(d.targetId).toBe(target.id);
    expect(callMissionAirSupport(sim, 1, -2560, -960)).toBe(false);
    expect(panel()).toMatchObject({ usesLeft: 3, disabled: true });
    run(sim, 90);
    expect(target.alive && target.hp === target.spec.hp && !target.immobilized).toBe(false);
    expect(panel()).toMatchObject({ disabled: false });
    expect(sim.mission!.activeHeliSupports).toHaveLength(0);
  });
});

describe('after the ambush', () => {
  function win(through: number) {
    const { sim, state } = battle(r5);
    const save = createNewCampaign('pl', 'normal', 'east');
    save.missionIndex = 5;
    save.survivors = [makeFreshCarriedUnit('a1', 't72b3m'), makeFreshCarriedUnit('a2', 'bmp2m')];
    state.enemyColumn!.through = through;
    return recordMissionVictory(save, r5, sim, state.objectives, state.startVehicleIds);
  }

  it('every truck that got through leaves the enemy with more', () => {
    const none = win(0);
    expect(none.save.enemySupply).toEqual({ ammo: 0.55, fuel: 0.55 });
    expect(none.save.lastSummary!.supplyDropPct).toBe(45);
    expect(formatEnemySupplyChanges(true, true, none.save.lastSummary!.supplyDropPct)).toEqual(['Zapasy amunicji wroga spadły o 45%', 'Zapasy paliwa wroga spadły o 45%']);
    expect(win(2).save.enemySupply.ammo).toBeCloseTo(0.85);
    const all = win(3);
    expect(all.save.enemySupply).toEqual({ ammo: 1, fuel: 1 });
    expect(all.supplyChanged).toEqual({ ammo: false, fuel: false });
  });

  it('tanks sit the ambush out and are back afterwards', () => {
    const units = [
      { ...makeFreshCarriedUnit('a', 't90m'), xp: 3 },
      makeFreshCarriedUnit('b', 'bmp2m'),
      { ...makeFreshCarriedUnit('c', 'ruInf'), carrierIndex: 1 },
      makeFreshCarriedUnit('d', 'msta'),
    ];
    const { taken, behind } = splitLeftBehind(r5, units);
    expect(taken.map((u) => [u.id, u.carrierIndex])).toEqual([['b', undefined], ['c', 0]]);
    expect(behind.map((u) => u.id)).toEqual(['a', 'd']);
    expect(behind[0]!.xp).toBe(3);
    expect(splitLeftBehind(r4, units).behind).toEqual([]);
    const rec = win(0);
    expect(rec.survivors.filter((u) => u.key === 't72b3m')).toHaveLength(1);
    expect(rec.save.survivors.at(-1)!.key).toBe('t72b3m');
  });
});
