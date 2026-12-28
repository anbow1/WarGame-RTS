// The opponent looks after its base: help comes when the enemy closes in, only as much as needed, and
// goes back afterwards; squads from a truck stay as sentries; nothing of it where there are no bases.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Side } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { BaseGuard, GUARD } from '../src/rts/sim/aiGuard';
import { Tactics } from '../src/rts/sim/aiTactics';
import { hqOf, setupBases } from '../src/rts/sim/base';
import { type BattleGroup, createGroup } from '../src/rts/sim/groups';
import { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';

let map: GameMap;
beforeAll(() => {
  map = new GameMap(2025);
});

function scene(): { sim: Sim; hq: { x: number; z: number }; near: BattleGroup; far: BattleGroup } {
  const sim = new Sim(map, 5, ['pl', 'ru']);
  setupBases(sim);
  const hq = hqOf(sim, 1)!;
  const tanks = (x: number, z: number) => createGroup(sim, [0, 1, 2].map((i) => sim.spawn('t90m', 1, x + i * 25, z, 0)))!;
  return { sim, hq, near: tanks(hq.x - 1700, hq.z), far: tanks(hq.x - 3400, hq.z) };
}

function intruder(sim: Sim, x: number, z: number, side: Side = 0): Unit {
  const u = sim.spawn('k2', side, x, z, 0);
  u.ghost[1] = { x, z, time: sim.time };
  return u;
}

const groups = (sim: Sim) => [...sim.groups.values()].filter((g) => g.side === 1);

describe('help for the base', () => {
  it('comes from the nearest group, and from a second one only against more', () => {
    const { sim, hq, near, far } = scene();
    const guard = new BaseGuard(1, 0.7);
    guard.update(sim, groups(sim), new Tactics(1), -1);
    expect(guard.st.groups).toEqual([]);
    intruder(sim, hq.x - 300, hq.z + 500);
    guard.update(sim, groups(sim), new Tactics(1), -1);
    expect(guard.st.groups).toEqual([near.id]);
    const goal = near.path![near.path!.length - 1]!;
    expect(Math.hypot(goal[0] - hq.x, goal[1] - hq.z)).toBeLessThan(900);
    for (let i = 0; i < 3; i++) intruder(sim, hq.x - 300 + i * 30, hq.z + 550);
    guard.update(sim, groups(sim), new Tactics(1), -1);
    expect(guard.st.groups).toEqual([near.id, far.id]);
  });

  it('goes back to its own tasks once the enemy is gone', () => {
    const { sim, hq } = scene();
    const guard = new BaseGuard(1, 0.7);
    const foe = intruder(sim, hq.x - 300, hq.z + 500);
    guard.update(sim, groups(sim), new Tactics(1), -1);
    foe.alive = false;
    sim.time += GUARD.stayS - 5;
    guard.update(sim, groups(sim), new Tactics(1), -1);
    expect(guard.st.groups.length).toBe(1);
    sim.time += 10;
    guard.update(sim, groups(sim), new Tactics(1), -1);
    expect(guard.st.groups).toEqual([]);
  });

  it('is not drawn by enemies far off, by a raid group being away, or where there are no bases', () => {
    const { sim, hq, near, far } = scene();
    const guard = new BaseGuard(1, 0.7);
    const foe = intruder(sim, hq.x - 2000, hq.z + 500);
    guard.update(sim, groups(sim), new Tactics(1), -1);
    expect(guard.st.groups).toEqual([]);
    foe.ghost[1] = { x: hq.x - 300, z: hq.z, time: sim.time };
    sim.bases = false;
    guard.update(sim, groups(sim), new Tactics(1), -1);
    expect(guard.st.groups).toEqual([]);
    sim.bases = true;
    guard.update(sim, groups(sim), new Tactics(1), near.id);
    expect(guard.st.groups).toEqual([far.id]);
  });
});

describe('sentries', () => {
  /** A truck with two squads by the camp, under a commander of this difficulty, for a minute and a half. */
  function posted(difficulty: number): { sim: Sim; ai: AiCommander; hq: { x: number; z: number } } {
    const { sim, hq } = scene();
    sim.spawn('k2', 0, -3500, 0, 0).holdFire = true;
    const truck = sim.spawn('kamaz', 1, hq.x + 60, hq.z + 90, 0);
    for (let i = 0; i < 2; i++) {
      const sq = sim.spawn('ruInf', 1, truck.x, truck.z, 0);
      sq.carrierId = truck.id;
      truck.passengers.push(sq.id);
    }
    const ai = new AiCommander(1, difficulty, { buy: false });
    for (let i = 0; i < 90 * 30; i++) {
      sim.step();
      ai.update(sim);
      sim.events.length = 0;
    }
    return { sim, ai, hq };
  }

  it('get out of the first truck and stay by the buildings, also after loading a game', () => {
    const { sim, ai, hq } = posted(1);
    expect(ai.guard.st.sentries.length).toBe(2);
    for (const id of ai.guard.st.sentries) {
      const u = sim.units.get(id)!;
      expect(u.onMap).toBe(true);
      expect(Math.hypot(u.x - hq.x, u.z - hq.z)).toBeLessThan(110);
    }
    const copy = new AiCommander(1, 1);
    copy.loadState(JSON.parse(JSON.stringify(ai.saveState())));
    expect(copy.guard.st).toEqual(ai.guard.st);
  }, 30000);

  it('are not posted by an easy opponent', () => {
    expect(posted(0.7).ai.guard.st.sentries).toEqual([]);
  }, 30000);
});
