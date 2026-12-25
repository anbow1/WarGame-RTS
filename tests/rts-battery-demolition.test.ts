// Scripted enemies of the Russian missions 2 and 3: howitzers that shell halted units, engineers who mine a bridge.
import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { demolitionLeft } from '../src/rts/campaign/demolition';
import { setupMission } from '../src/rts/campaign/mission';
import { MISSIONS_EAST } from '../src/rts/campaign/missionsEast';
import type { MissionDef } from '../src/rts/campaign/types';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { destroyBridge } from '../src/rts/sim/bridges';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const r2 = MISSIONS_EAST[1]!;
const r3 = MISSIONS_EAST[2]!;
const EAST_TOWN = { x: 30, z: 50 };
/** open ground on the way to Zalesie, watched by the observers of the battery */
const WATCHED = { x: 1189, z: -95 };

function battle(def: MissionDef, difficulty: 'normal' | 'hard' = 'normal') {
  const sim = new Sim(map, 11, ['pl', 'ru'], def);
  const state = setupMission(sim, def, 'pl', difficulty);
  return { sim, state };
}

/** Runs the battle without a commander; returns the messages for the player. */
function run(sim: Sim, seconds: number, each?: () => void): string[] {
  const heard: string[] = [];
  const end = sim.time + seconds;
  while (sim.time < end && sim.winner < 0) {
    sim.step();
    each?.();
    for (const e of sim.events) if (e.t === 'message' && e.side === 1) heard.push(e.text);
    sim.events.length = 0;
  }
  return heard;
}

function reload(sim: Sim, def: MissionDef): Sim {
  const saved = saveGame(sim, new AiCommander(0, 1, { posture: 'defend', buy: false }), {
    seed: CAMPAIGN_LAYOUT.seed, side: 1, factions: ['pl', 'ru'], difficulty: 1, savedAt: 0,
    camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 1 },
    mission: { id: def.id, faction: 'pl' },
  });
  return loadGame(JSON.parse(JSON.stringify(saved)), map).sim;
}

const place = (u: Unit, x: number, z: number) => {
  u.x = x;
  u.z = z;
  u.orders = [];
  u.path = null;
  // out of its column, which would lead it back
  u.groupId = -1;
  u.formationTarget = null;
};
const ofKey = (sim: Sim, key: string) => sim.unitList.filter((u) => u.key === key && u.alive);
const kill = (u: Unit) => {
  u.hp = 0;
  u.alive = false;
};
const remove = (sim: Sim, pred: (u: Unit) => boolean) => {
  for (const u of sim.unitList) if (pred(u)) kill(u);
};

describe('battery', () => {
  it('leaves units alone while they keep moving or stay out of the watched area', () => {
    const { sim, state } = battle(r2);
    expect(state.batteries).toHaveLength(2);
    run(sim, 120);
    expect(state.batteries.reduce((n, g) => n + g.salvos, 0)).toBe(0);
  });

  it('shells a unit that halts in the watched area, then changes position', () => {
    const { sim, state } = battle(r2);
    const tank = sim.unitList.find((u) => u.side === 1 && u.spec.cls === 'tank')!;
    // no patrol around: only the observers of the battery know of the tank
    remove(sim, (u) => u.side === 0 && u.missionGroup !== 'battery');
    place(tank, WATCHED.x, WATCHED.z);
    const before = state.batteries.map((g) => g.at);
    const heard = run(sim, 150, () => {
      if (tank.alive) tank.hp = 1;
    });
    const fired = state.batteries.filter((g) => g.salvos > 0);
    expect(fired.length).toBeGreaterThan(0);
    // told once, not for every gun
    expect(heard.filter((m) => m.startsWith('Haubica wroga strzela'))).toHaveLength(1);
    const i = state.batteries.indexOf(fired[0]!);
    expect(fired[0]!.at).not.toBe(before[i]);
    const gun = sim.units.get(fired[0]!.unitId)!;
    const from = fired[0]!.positions[before[i]!]!;
    expect(Math.hypot(gun.x - from.x, gun.z - from.z)).toBeGreaterThan(30);
  });

  it('fires faster on hard', () => {
    const normal = battle(r2).state.batteries[0]!.interval;
    expect(battle(r2, 'hard').state.batteries[0]!.interval).toBeLessThan(normal);
  });

  it('survives saving and loading', () => {
    const { sim, state } = battle(r2);
    place(sim.unitList.find((u) => u.side === 1 && u.spec.cls === 'tank')!, WATCHED.x, WATCHED.z);
    run(sim, 60);
    const back = reload(sim, r2);
    expect(back.mission!.batteries).toEqual(state.batteries);
  });
});



describe('demolition of the bridge', () => {
  const intruder = (sim: Sim) => {
    const u = ofKey(sim, 'bmp2m')[0]!;
    place(u, 330, 60);
    return u;
  };

  it('starts only when the fighting reaches the town', () => {
    const { sim, state } = battle(r3);
    run(sim, 30);
    expect(state.demolition!.startedAt).toBeNull();
    const u = intruder(sim);
    const heard = run(sim, 5, () => void (u.alive && (u.hp = 1)));
    expect(state.demolition!.startedAt).not.toBeNull();
    expect(heard).toContain('Saperzy wroga zakładają ładunki na moście! Mamy 10 min.');
  });

  it('blows the bridge up when nobody disturbs the engineers, and the mission is lost', () => {
    const { sim, state } = battle(r3);
    intruder(sim);
    run(sim, 3);
    remove(sim, (u) => u.side === 1 && u.x < 700);
    state.demolition!.work = state.demolition!.seconds - 65;
    const heard = run(sim, 75);
    expect(heard).toContain('Most wyleci w powietrze za minutę!');
    expect(sim.bridges.find((b) => b.index === state.demolition!.bridge)!.state).toBe('destroyed');
    expect(state.result).toBe(0);
    expect(state.failReason).toBe('Most został zniszczony.');
  });

  it('waits while the engineers are pinned, and a second squad takes over from a dead one', () => {
    const { sim, state } = battle(r3);
    const u = intruder(sim);
    run(sim, 3);
    remove(sim, (v) => v === u);
    const d = state.demolition!;
    const atBridge = sim.unitList.filter((v) => v.missionGroup === 'sappers').sort((a, b) => Math.hypot(a.x - d.at.x, a.z - d.at.z) - Math.hypot(b.x - d.at.x, b.z - d.at.z))[0]!;
    run(sim, 5);
    const work = d.work;
    expect(work).toBeGreaterThan(0);
    const heard = run(sim, 10, () => (atBridge.suppression = 1));
    expect(d.work - work).toBeLessThanOrEqual(1);
    expect(d.working).toBe(false);
    expect(heard).toContain('Saperzy wroga przerwali pracę przy moście.');
    kill(atBridge);
    const left = demolitionLeft(d);
    run(sim, 20);
    expect(demolitionLeft(d)).toBe(left);
    run(sim, 230);
    expect(d.working).toBe(true);
    expect(demolitionLeft(d)).toBeLessThan(left);
  });

  it('survives saving and loading', () => {
    const { sim, state } = battle(r3);
    intruder(sim);
    run(sim, 20);
    const back = reload(sim, r3);
    expect(back.mission!.demolition).toEqual(state.demolition);
    expect(back.mission!.heldUnitIds).toEqual(state.heldUnitIds);
  });

  it('is a shorter clock on hard', () => {
    expect(battle(r3, 'hard').state.demolition!.seconds).toBeLessThan(battle(r3).state.demolition!.seconds);
  });

  it('ends with the first phase: own men have to hold the eastern part, then the tank company comes', () => {
    const { sim, state } = battle(r3);
    const east = (u: Unit) => u.side === 0 && u.x > -200;
    remove(sim, east);
    run(sim, 25);
    // nobody of ours inside: not taken yet
    expect(state.phase).toBe(1);
    const tanks = ofKey(sim, 't72b3m');
    place(tanks[0]!, EAST_TOWN.x + 150, EAST_TOWN.z - 60);
    const spare = sim.unitList.filter((u) => u.missionGroup === 'sappers' && u.alive);
    expect(spare).toHaveLength(1);
    const heard = run(sim, 25);
    expect(state.phase).toBe(2);
    expect(heard.some((m) => m.startsWith('Ładunki rozbrojone'))).toBe(true);
    const work = state.demolition!.work;
    run(sim, 40);
    expect(state.demolition!.work).toBe(work);
    expect(ofKey(sim, 't90m')).toHaveLength(3);
    // the spare engineers are back on their own bank
    expect(spare[0]!.x).toBeLessThan(-230);
  });
});

describe('units told to hold', () => {
  it('stay where the mission put them', () => {
    const { sim, state } = battle(r2);
    const held = state.heldUnitIds.map((id) => sim.units.get(id)!);
    expect(held.length).toBeGreaterThan(0);
    const at = held.map((u) => [u.x, u.z]);
    run(sim, 120);
    held.forEach((u, i) => expect(Math.hypot(u.x - at[i]![0]!, u.z - at[i]![1]!)).toBeLessThan(30));
  });
});

it('destroying a bridge closes it at once', () => {
  const { sim } = battle(r3);
  const b = sim.bridges[0]!;
  expect(b.state).not.toBe('destroyed');
  destroyBridge(sim, b, 0);
  expect(b.state).toBe('destroyed');
  expect(sim.events.some((e) => e.t === 'message')).toBe(true);
});
