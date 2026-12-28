// Raids on a base: a group goes round the front, fells a known building and is free again; it knows
// only what its side has seen; the owner is warned; shots at buildings need a clear way for the shell.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Side } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { RAID, Raids } from '../src/rts/sim/aiRaid';
import { Tactics } from '../src/rts/sim/aiTactics';
import { baseOf, canPlace, hqOf, setupBases, startBuilding } from '../src/rts/sim/base';
import { hasLineToDepot } from '../src/rts/sim/combat';
import type { DepotState } from '../src/rts/sim/depots';
import { type BattleGroup, createGroup } from '../src/rts/sim/groups';
import { Sim } from '../src/rts/sim/sim';

let map: GameMap;
beforeAll(() => {
  map = new GameMap(2025);
});

/** Side 0 has a camp and a finished supply point and nobody near; side 1 a tank group on the edge of the map and a reserve. */
function scene(): { sim: Sim; supply: DepotState; group: BattleGroup; tactics: Tactics } {
  const sim = new Sim(map, 5, ['pl', 'ru']);
  setupBases(sim);
  sim.spawn('k2', 0, 3000, -3400, 0).holdFire = true;
  const hq = hqOf(sim, 0)!;
  sim.sides[0].points = 500;
  let at: { x: number; z: number } | null = null;
  for (let r = 40; r < 260 && !at; r += 14) for (let a = 0; a < 6.28 && !at; a += 0.4) if (canPlace(sim, 0, 'supply', hq.x + Math.cos(a) * r, hq.z + Math.sin(a) * r)) at = { x: hq.x + Math.cos(a) * r, z: hq.z + Math.sin(a) * r };
  startBuilding(sim, 0, 'supply', at!.x, at!.z);
  const supply = baseOf(sim, 0, 'supply')[0]!;
  supply.readyAt = 0;
  supply.hp = supply.maxHp;
  for (const o of sim.objectives) o.owner = 1;
  const raiders = [0, 1, 2].map((i) => sim.spawn('t90m', 1 as Side, hq.x + 1500 + i * 25, hq.z + 700, 0));
  for (let i = 0; i < 4; i++) sim.spawn('t90m', 1 as Side, sim.pads[1].x + i * 25, sim.pads[1].z, 0);
  return { sim, supply, group: createGroup(sim, raiders)!, tactics: new Tactics(1) };
}

function run(sim: Sim, seconds: number, raids: Raids, tactics: Tactics, until: () => boolean): string[] {
  const told: string[] = [];
  for (let i = 0; i < seconds * 30 && !until(); i++) {
    sim.step();
    for (const e of sim.events) if (e.t === 'message' && e.side === 0) told.push(e.text);
    sim.events.length = 0;
    if (i % 75 === 0) raids.update(sim, [...sim.groups.values()].filter((g) => g.side === 1), tactics);
  }
  return told;
}

describe('raids on a base', () => {
  it('reach a known building, bring it down, and its owner is told', () => {
    const { sim, supply, group, tactics } = scene();
    supply.knownTo[1] = true;
    const raids = new Raids(1, RAID.first); // (first raid after a second)
    const told = run(sim, 420, raids, tactics, () => supply.destroyed);
    expect(supply.destroyed).toBe(true);
    expect(raids.commands(group.id)).toBe(true);
    // nobody was there to see them come, but the shells are noticed
    expect(told).toContain('Pod ostrzałem: Punkt zaopatrzenia');
  }, 60000);

  it('do not start for a building nobody has seen: a drone goes to look first', () => {
    const { sim, tactics } = scene();
    for (const d of sim.depots) d.knownTo[1] = false;
    const raids = new Raids(1, RAID.first);
    const before = sim.sides[1].reconMissions;
    sim.time = 5;
    raids.update(sim, [...sim.groups.values()], tactics);
    expect(raids.raid).toBeNull();
    expect(sim.sides[1].reconMissions).toBe(before - 1);
  });

  it('take a group out of the fight for the objectives only where there are bases and somebody stays', () => {
    const { sim, supply, group, tactics } = scene();
    supply.knownTo[1] = true;
    sim.time = 5;
    const go = (s: Sim) => {
      const raids = new Raids(1, RAID.first);
      raids.update(s, [group], tactics);
      return raids.raid;
    };
    sim.bases = false;
    expect(go(sim)).toBeNull();
    sim.bases = true;
    expect(go(sim)?.targetId).toBe(supply.id);
    for (const u of sim.unitList) if (u.side === 1 && u.groupId !== group.id) u.alive = false;
    expect(go(sim)).toBeNull();
  });

  it('are kept in a saved game', () => {
    const ai = new AiCommander(1, 1);
    ai.raids.raid = { phase: 'march', groupId: 7, targetId: 'b9', x: 1, z: 2, across: true, routeAt: 3, turns: 0, until: 900, startPower: 9, razed: 0 };
    const copy = new AiCommander(1, 1);
    copy.loadState(JSON.parse(JSON.stringify(ai.saveState())));
    expect(copy.raids.raid).toEqual(ai.raids.raid);
    // games saved before there were raids still load
    const old = JSON.parse(JSON.stringify(ai.saveState()));
    delete old.raids;
    expect(() => new AiCommander(1, 1).loadState(old)).not.toThrow();
  });
});

describe('a shot at a building', () => {
  it('is not taken into the wall of a house right in front of the gun', () => {
    const { sim, supply } = scene();
    const tank = sim.spawn('t90m', 1, supply.x + 120, supply.z, 0);
    const clear = () => hasLineToDepot(sim, tank, supply);
    const flat = map.heightAt(supply.x, supply.z);
    let blocked = 0;
    let open = 0;
    for (const b of map.buildings) {
      const target = { ...supply, x: b.x + 90, z: b.z, y: flat };
      tank.x = b.x - Math.max(b.w, b.d) / 2 - 12;
      tank.z = b.z;
      target.y = map.heightAt(target.x, target.z);
      tank.y = map.heightAt(tank.x, tank.z);
      if (hasLineToDepot(sim, tank, target)) open++;
      else blocked++;
    }
    expect(open).toBe(0);
    expect(blocked).toBeGreaterThan(10);
    [tank.x, tank.z] = [supply.x + 40, supply.z];
    tank.y = map.heightAt(tank.x, tank.z);
    expect(clear()).toBe(true);
  });
});
