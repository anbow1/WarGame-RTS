import { describe, expect, it } from 'vitest';
import { createNewCampaign, extractSurvivors, infantryRefillCost, makeFreshCarriedUnit, migrateCampaignSave, refillUnit } from '../src/rts/campaign/campaignSave';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { setupMission } from '../src/rts/campaign/mission';
import { describeCarriedForces, experienceLabel, formatCarriedUnitSummary, refillExperienceNote } from '../src/rts/campaign/missionUi';
import { MISSIONS } from '../src/rts/campaign/missions';
import { SPEC } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { applyPenetration } from '../src/rts/sim/damage';
import { asAttacker, dilutedXp, killXp, MISSION_XP, type Rank, RANK_XP, rankOf, SKILL } from '../src/rts/sim/experience';
import { loadGame, saveGame, type SaveMeta } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';
import { fireIndirect } from '../src/rts/sim/support';
import { rankSvg } from '../src/rts/ui/unitBar';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

describe('ranks', () => {
  it('come at 4 and 10 points', () => {
    expect([null, 0, 3.9, 4, 9.9, 10, 40].map(rankOf)).toEqual([0, 0, 0, 1, 1, 2, 2]);
  });

  it('make a unit a little better each time, and a fresh one is exactly as before', () => {
    expect(SKILL[0]).toEqual({ scatter: 1, reload: 1, leadError: 0.15, smallArms: 1, calm: 1, supply: 1 });
    for (const [a, b] of [[SKILL[0], SKILL[1]], [SKILL[1], SKILL[2]]] as const) {
      expect(b.scatter).toBeLessThan(a.scatter);
      expect(b.reload).toBeLessThan(a.reload);
      expect(b.smallArms).toBeGreaterThan(a.smallArms);
      expect(b.calm).toBeGreaterThan(a.calm);
    }
    expect(SKILL[2].scatter).toBeGreaterThanOrEqual(0.8);
  });

  it('show as one or two chevrons', () => {
    expect(rankSvg(0)).toBe('');
    expect(rankSvg(1).match(/M1\.5/g)).toHaveLength(2);
    expect(rankSvg(2).match(/M1\.5/g)).toHaveLength(4);
  });
});

describe('points for a kill', () => {
  it('go to the unit that fired, never to one of the same side', () => {
    const sim = new Sim(map, 5);
    const k2 = sim.spawn('k2', 0, 0, 0, 0);
    const other = sim.spawn('k2', 0, 40, 0, 0);
    const foe = sim.spawn('t72b3m', 1, 0, 400, 0);
    const friend = sim.spawn('plInf', 0, 80, 0, 0);
    asAttacker(sim, k2.id, () => sim.destroy(foe, false, 0));
    expect(k2.xp).toBe(killXp('tank'));
    asAttacker(sim, k2.id, () => sim.destroy(friend, false, 0));
    expect(k2.xp).toBe(killXp('tank'));
    expect(other.xp).toBe(0);
    expect(sim.attackerId).toBe(-1);
    // the rank waits for the next mission
    k2.xp = 50;
    expect(k2.rank).toBe(0);
  });

  it('also when the victim burns out later', () => {
    const sim = new Sim(map, 5);
    const k2 = sim.spawn('k2', 0, 0, 0, 0);
    const foe = sim.spawn('t72b3m', 1, 0, 400, 0);
    const round = SPEC.k2.weapons[0]!.round!;
    for (let i = 0; i < 400 && foe.burning <= 0; i++) {
      foe.hp = 5;
      asAttacker(sim, k2.id, () => applyPenetration(sim, foe, round, 0));
    }
    expect(foe.burnedBy).toBe(k2.id);
    foe.hp = 0.01;
    foe.holdFire = true;
    k2.holdFire = true;
    for (let i = 0; i < 90 && foe.alive; i++) sim.step();
    expect(foe.alive).toBe(false);
    expect(k2.xp).toBe(killXp('tank'));
  });

  it('for a mortar whose shell lands on a squad', () => {
    const sim = new Sim(map, 9);
    const rak = sim.spawn('rak', 0, 0, -1500, 0);
    const squads = Array.from({ length: 6 }, (_, i) => sim.spawn('ruInf', 1, i * 12, 0, 0));
    const w = rak.spec.weapons.find((x) => x.kind === 'mortar')!;
    for (let i = 0; i < 120; i++) fireIndirect(sim, rak, w, 30, 0, false);
    const t = Math.max(...sim.shells.map((s) => s.t));
    while (sim.time < t + 1) sim.step();
    const dead = squads.filter((s) => !s.alive).length;
    expect(dead).toBeGreaterThan(0);
    expect(rak.xp).toBeGreaterThanOrEqual(dead);
  });
});

describe('what a rank does in a battle', () => {
  it('veterans of the guns land their shells closer together', () => {
    const offsets = ([0, 1, 2] as Rank[]).map((rank) => {
      const sim = new Sim(map, 77);
      const rak = sim.spawn('rak', 0, 0, -1500, 0);
      rak.rank = rank;
      const w = rak.spec.weapons.find((x) => x.kind === 'mortar')!;
      fireIndirect(sim, rak, w, 0, 500, false);
      return Math.hypot(sim.shells[0]!.x, sim.shells[0]!.z - 500);
    });
    expect(offsets[1]! / offsets[0]!).toBeCloseTo(SKILL[1].scatter, 6);
    expect(offsets[2]! / offsets[0]!).toBeCloseTo(SKILL[2].scatter, 6);
  });

  it('get over suppression sooner', () => {
    const left = ([0, 2] as Rank[]).map((rank) => {
      const sim = new Sim(map, 3);
      const sq = sim.spawn('plInf', 0, 0, 0, 0);
      sq.rank = rank;
      sq.suppression = 1;
      for (let i = 0; i < 60; i++) sim.step();
      return sq.suppression;
    });
    expect(1 - left[1]!).toBeCloseTo((1 - left[0]!) * SKILL[2].calm, 5);
  });
});

describe('experience in the campaign', () => {
  const m2 = MISSIONS.find((m) => m.index === 2)!;

  function carried() {
    const tank = makeFreshCarriedUnit('u1', 'k2');
    tank.xp = 10.5;
    const squad = makeFreshCarriedUnit('u2', 'plInf');
    squad.xp = 5;
    return [tank, squad];
  }

  function battle() {
    const sim = new Sim(map, 4, ['pl', 'ru'], m2);
    setupMission(sim, m2, 'pl', 'normal', { campaign: true, carriedUnits: carried() });
    return sim;
  }

  it('sets the rank at the start of a mission and survives a save in the battle', () => {
    const sim = battle();
    const own = sim.unitList.filter((u) => u.side === 0);
    const tank = own.find((u) => u.key === 'k2' && u.xp > 0)!;
    const squad = own.find((u) => u.key === 'plInf' && u.xp > 0)!;
    expect([tank.rank, squad.rank]).toEqual([2, 1]);
    expect(own.filter((u) => u.rank > 0)).toHaveLength(2);
    expect(sim.unitList.filter((u) => u.side === 1).every((u) => u.rank === 0)).toBe(true);
    const meta: SaveMeta = {
      seed: map.seed, side: 0, factions: ['pl', 'ru'], difficulty: 1, savedAt: 0,
      camera: { tx: 0, tz: 0, dist: 500, yaw: 0, tilt: 0 }, mission: { id: m2.id, faction: 'pl', campaign: true },
    };
    const data = JSON.parse(JSON.stringify(saveGame(sim, new AiCommander(1, 1), meta))) as ReturnType<typeof saveGame>;
    expect(loadGame(data, map).sim.units.get(tank.id)).toMatchObject({ rank: 2, xp: 10.5 });
    // a battle saved before there was any experience
    for (const u of data.sim.units as Record<string, unknown>[]) {
      delete u.xp;
      delete u.rank;
      delete u.burnedBy;
    }
    expect(loadGame(data, map).sim.units.get(tank.id)).toMatchObject({ rank: 0, xp: 0, burnedBy: -1 });
  });

  it('grows with every mission and marks who moved up', () => {
    const sim = battle();
    const squad = sim.unitList.find((u) => u.side === 0 && u.key === 'plInf' && u.xp > 0)!;
    squad.xp += 3;
    const { survivors } = extractSurvivors(sim, 0, 1, undefined, MISSION_XP);
    const s = survivors.find((u) => u.key === 'plInf' && u.xp === 5 + 3 + MISSION_XP)!;
    expect(s.promoted).toBe(true);
    expect(formatCarriedUnitSummary(s)).toContain('awans: weterani');
    const tank = survivors.find((u) => u.key === 'k2' && u.xp === 10.5 + MISSION_XP)!;
    expect(tank.promoted).toBeUndefined();
    expect(formatCarriedUnitSummary(tank)).toContain('weterani');
    // topped up from the reserve just now: only the mission counts
    expect(survivors.some((u) => u.xp === MISSION_XP)).toBe(true);
  });

  it('is watered down by new men in a squad, not by the repair of a vehicle', () => {
    const save = createNewCampaign('pl', 'normal');
    const [, squad] = carried();
    const full = SPEC.plInf.hp;
    squad!.men = full / 2;
    save.survivors = [squad!];
    save.points = 100;
    expect(infantryRefillCost(squad!)).toBeGreaterThan(0);
    expect(refillExperienceNote(squad!)).toBe('dośw. 5 → 2');
    refillUnit(save, 'u2');
    expect(save.survivors[0]).toMatchObject({ men: full, xp: 2.5 });
    expect(refillExperienceNote(save.survivors[0]!)).toBe('');
    expect(dilutedXp(null, 1, 8)).toBeNull();
  });

  it('reads old campaign saves, where nobody has any', () => {
    const save = createNewCampaign('nato', 'normal');
    save.survivors = [makeFreshCarriedUnit('u1', 'm1a2')];
    const back = migrateCampaignSave(JSON.parse(JSON.stringify(save)))!;
    expect(back.survivors[0]!.xp).toBeNull();
    save.survivors[0]!.xp = -5;
    expect(migrateCampaignSave(JSON.parse(JSON.stringify(save)))!.survivors[0]!.xp).toBe(0);
  });

  it('is told on the screens between missions', () => {
    expect(experienceLabel(null)).toBe(`nowi 0/${RANK_XP[1]}`);
    expect(experienceLabel(5.5)).toBe(`doświadczeni 5/${RANK_XP[2]}`);
    expect(experienceLabel(12)).toBe('weterani');
    const [a, b] = carried();
    const fresh = makeFreshCarriedUnit('u3', 'k2');
    const lines = describeCarriedForces([a!, fresh, b!]);
    expect(lines[0]).toBe(`2× ${SPEC.k2.name} (weterani: 1)`);
    expect(lines[1]).toBe(`${SPEC.plInf.name} (doświadczeni: 1)`);
  });
});
