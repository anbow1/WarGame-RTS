// The Russian mission 6: Su-25 strikes, howitzers at the rear, the counter-attack; and vehicles wedged between houses.
import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { applyMissionFloor, createNewCampaign, makeFreshCarriedUnit, recordMissionVictory } from '../src/rts/campaign/campaignSave';
import { callMissionJet, setupMission } from '../src/rts/campaign/mission';
import { MISSIONS_EAST } from '../src/rts/campaign/missionsEast';
import { getAirSupportPanelState } from '../src/rts/campaign/missionUi';
import type { CarriedUnit } from '../src/rts/campaign/types';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { formGroup, orderMove } from '../src/rts/sim/orders';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const r6 = MISSIONS_EAST[5]!;
const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;

function battle(carriedUnits?: CarriedUnit[], difficulty: 'normal' | 'hard' = 'normal') {
  const sim = new Sim(map, 11, ['pl', 'ru'], r6);
  const state = setupMission(sim, r6, 'pl', difficulty, carriedUnits ? { campaign: true, carriedUnits } : undefined);
  return { sim, state };
}

function reload(sim: Sim): Sim {
  const ai = new AiCommander(0, 1, { posture: r6.enemy.posture, buy: false, defendSites: r6.enemy.defendSites });
  const saved = saveGame(sim, ai, {
    seed: CAMPAIGN_LAYOUT.seed, side: 1, factions: ['pl', 'ru'], difficulty: 1, savedAt: 0,
    camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 1 },
    mission: { id: r6.id, faction: 'pl' },
  });
  return loadGame(JSON.parse(JSON.stringify(saved)), map).sim;
}

function run(sim: Sim, seconds: number): void {
  const end = sim.time + seconds;
  while (sim.time < end && sim.winner < 0) {
    sim.step();
    sim.events.length = 0;
  }
}

describe('Su-25 on call', () => {
  it('is the only aircraft on the panel, with two sorties and a pause between them', () => {
    const { sim } = battle();
    const panel = () => {
      const p = getAirSupportPanelState(sim, 1);
      if (!p.offered || p.kind !== 'jets') throw new Error('no jets');
      return p;
    };
    expect(panel().first).toMatchObject({ id: 'su25', usesLeft: 2, disabled: false });
    expect(panel().first.text).toContain('Su-25');
    expect(panel().second).toBeNull();
    expect(callMissionJet(sim, 1, 'f16', lipnik.x, lipnik.z)).toBe(false);
    expect(callMissionJet(sim, 1, 'su25', lipnik.x, lipnik.z)).toBe(true);
    expect(sim.airstrikes.at(-1)).toMatchObject({ side: 1, aircraft: 'su25' });
    expect(panel().first).toMatchObject({ usesLeft: 1, disabled: true });
    expect(callMissionJet(sim, 1, 'su25', lipnik.x, lipnik.z)).toBe(false);
  });
});

describe('howitzers', () => {
  it('stand at the rear, also those that came through the earlier missions, and one is always there', () => {
    const at = r6.player.artilleryAt as { x: number; z: number };
    const { sim } = battle([makeFreshCarriedUnit('a', 'msta'), makeFreshCarriedUnit('b', 'msta'), makeFreshCarriedUnit('c', 't90m')]);
    const guns = sim.unitList.filter((u) => u.side === 1 && u.spec.cls === 'artillery');
    expect(guns.length).toBeGreaterThanOrEqual(2);
    for (const g of guns) {
      expect(Math.hypot(g.x - at.x, g.z - at.z)).toBeLessThan(160);
      // far enough from the town for its shortest range
      expect(Math.hypot(g.x - lipnik.x, g.z - lipnik.z)).toBeGreaterThan(g.weapons[0]!.spec.minRange ?? 0);
    }
    expect(sim.unitList.find((u) => u.key === 't90m')!.x).toBeLessThan(-1400);
    expect(applyMissionFloor(r6, [makeFreshCarriedUnit('c', 't90m')], 'pl').units.filter((u) => u.key === 'msta')).toHaveLength(1);
  });
});

describe('the tanks behind Lipnik', () => {
  it('come once a squad gets near the middle of the town, not when it stops on the hill', () => {
    const { sim, state } = battle();
    const group = state.counterattacks[0]!;
    const squad = sim.spawn('ruInf', 1, -2660, -170, 0);
    // nobody shoots here: only the trigger counts
    for (const u of [...sim.unitList]) if (u.side === 0 && !group.unitIds.includes(u.id)) u.alive = false;
    run(sim, 2);
    expect(group.triggeredAt).toBeNull();
    [squad.x, squad.z] = [lipnik.x, lipnik.z - group.within! + 20];
    run(sim, 2);
    expect(group.triggeredAt).not.toBeNull();
    expect(reload(sim).mission!.counterattacks[0]).toMatchObject({ within: group.within, triggeredAt: group.triggeredAt });
  });
});

it('winning Lipnik ends the Russian campaign', () => {
  const { sim, state } = battle();
  const save = createNewCampaign('pl', 'normal', 'east');
  save.missionIndex = 6;
  for (const o of state.objectives) o.status = 'done';
  recordMissionVictory(save, r6, sim, state.objectives, state.startVehicleIds);
  expect(save.phase).toBe('complete');
});

describe('vehicles wedged between houses in Mostki', () => {
  it('find their way out, alone and in a group', () => {
    for (const grouped of [false, true]) {
      const { sim } = battle();
      const tanks = [[0.7, -35.6], [-4.3, -41.8], [-20, -60]].map(([x, z]) => sim.spawn('t72b3m', 1, x!, z!, 0.65));
      if (grouped) formGroup(sim, tanks);
      if (grouped) orderMove(sim, tanks, -900, -300);
      else for (const t of tanks) orderMove(sim, [t], -900, -300);
      expect(tanks.every((t) => (t.groupId >= 0) === grouped)).toBe(true);
      run(sim, 260);
      for (const t of tanks) expect(Math.hypot(t.x + 900, t.z + 300), `${grouped ? 'group' : 'alone'} ${t.x.toFixed(0)},${t.z.toFixed(0)}`).toBeLessThan(150);
    }
  }, 60_000);
});
