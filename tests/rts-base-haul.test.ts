// Supply runs to the base: the income of stores and outposts comes by truck, a truck lost is points lost.

import { beforeAll, describe, expect, it } from 'vitest';
import { BASE, type Side } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { baseOf, hauledIncome, setupBases, startBuilding, findSpot } from '../src/rts/sim/base';
import { incomeOf, updateBattle } from '../src/rts/sim/battle';
import { damageDepot } from '../src/rts/sim/depots';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';

let map: GameMap;
beforeAll(() => {
  map = new GameMap(2025);
});

/** A camp with a finished supply point, a tank of each side far away. */
function scene(side: Side = 0): Sim {
  const sim = new Sim(map, 5, ['pl', 'ru']);
  setupBases(sim);
  sim.spawn('k2', 0, 3000, -3400, 0).holdFire = true;
  sim.spawn('t90m', 1, 3500, 3500, 0).holdFire = true;
  sim.sides[side].points = 500;
  const at = findSpot(sim, side, 'supply')!;
  expect(startBuilding(sim, side, 'supply', at.x, at.z)).toBe(true);
  const d = baseOf(sim, side, 'supply')[0]!;
  d.readyAt = 0;
  d.hp = d.maxHp;
  return sim;
}

const run = (sim: Sim, seconds: number, until: () => boolean = () => false) => {
  for (let i = 0; i < seconds * 30 && !until(); i++) {
    sim.step();
    sim.events.length = 0;
  }
};
const trucks = (sim: Sim): Unit[] => sim.unitList.filter((u) => u.haul && u.alive);

describe('supply runs', () => {
  it.each([0, 1] as Side[])('a truck comes in by road, brings the points, drives out, and the next one follows (side %i)', (side) => {
    const sim = scene(side);
    run(sim, 60, () => trucks(sim).length > 0);
    const [t] = trucks(sim);
    expect(t).toBeDefined();
    expect(t!.aiControlled).toBe(true);
    expect(Math.abs(t!.x)).toBeGreaterThan(3500);
    const load = t!.haul!.points;
    expect(load).toBeGreaterThanOrEqual(BASE.supplyIncome * BASE.haul.least);
    const before = sim.sides[side].points;
    let paid = -1;
    let last = sim.sides[side].points;
    run(sim, 600, () => {
      const p = sim.sides[side].points;
      if (Math.abs(p - last - load) < 1e-6 && t!.haul!.points === 0) paid = load;
      last = p;
      return paid > 0;
    });
    expect(paid).toBe(load);
    expect(sim.sides[side].points - before).toBeGreaterThanOrEqual(load);
    // the next one sets out with what has gathered meanwhile
    run(sim, 5);
    const next = trucks(sim).find((u) => u !== t)!;
    expect(next.haul!.points).toBeGreaterThan(load);
    run(sim, 600, () => !sim.units.has(t!.id));
    expect(sim.units.has(t!.id)).toBe(false);
  }, 60000);

  it('over time bring what the panel promises', () => {
    const sim = scene();
    expect(hauledIncome(sim, 0)).toBe(BASE.supplyIncome);
    expect(incomeOf(sim, 0)).toBeGreaterThan(BASE.supplyIncome);
    const before = sim.sides[0].points;
    run(sim, 900);
    const onRoad = trucks(sim).reduce((a, u) => a + u.haul!.points, 0) + baseOf(sim, 0, 'supply')[0]!.due!;
    const got = sim.sides[0].points - before + onRoad;
    expect(Math.abs(got - incomeOf(sim, 0) * 90)).toBeLessThan(incomeOf(sim, 0) * 4);
    expect(onRoad).toBeLessThan(BASE.supplyIncome * 60);
  }, 60000);

  it('a truck lost takes its load with it, and the next one is a while coming', () => {
    const sim = scene();
    run(sim, 60, () => trucks(sim).length > 0);
    const t = trucks(sim)[0]!;
    run(sim, 5);
    const paid = sim.sides[0].points;
    sim.destroy(t, false, 1);
    run(sim, BASE.haul.replaceS - 5);
    expect(trucks(sim)).toHaveLength(0);
    // only the clock's part came in
    expect(sim.sides[0].points - paid).toBeLessThanOrEqual((incomeOf(sim, 0) - BASE.supplyIncome) * 5);
    run(sim, 30, () => trucks(sim).length > 0);
    expect(trucks(sim)).toHaveLength(1);
  }, 60000);

  it('turns back when the building is gone, and nothing more is sent', () => {
    const sim = scene();
    run(sim, 60, () => trucks(sim).length > 0);
    const t = trucks(sim)[0]!;
    run(sim, 10);
    damageDepot(sim, baseOf(sim, 0, 'supply')[0]!, 1e6, 1);
    run(sim, 3);
    expect(t.haul!.back).toBe(true);
    run(sim, 200, () => !sim.units.has(t.id));
    expect(sim.units.has(t.id)).toBe(false);
    run(sim, 60);
    expect(trucks(sim)).toHaveLength(0);
  }, 60000);

  it('are not the commander\'s to use, do not hand out supplies, and do not keep a beaten side in the battle', () => {
    const sim = scene(1);
    const ai = new AiCommander(1, 1);
    run(sim, 60, () => trucks(sim).length > 0);
    const t = trucks(sim)[0]!;
    const goal = t.path!.at(-1)!;
    for (let i = 0; i < 300; i++) {
      ai.update(sim);
      sim.step();
    }
    expect(t.path!.at(-1)).toEqual(goal);
    expect(t.supplyLeft).toBe(0);
    for (const u of [...sim.unitList]) if (u.side === 1 && !u.haul) sim.destroy(u, false, 0);
    sim.sides[1].queue = [];
    sim.sides[1].points = 0;
    sim.time = Math.max(sim.time, 31);
    updateBattle(sim, 1);
    expect(sim.winner).toBe(0);
  }, 60000);

  it('go on the same after a save', () => {
    const sim = scene();
    const ai = new AiCommander(1, 1);
    run(sim, 60, () => trucks(sim).length > 0);
    run(sim, 5);
    const meta = { seed: 2025, side: 0 as Side, factions: sim.factions, difficulty: 1, camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 1 } };
    const { sim: again } = loadGame(JSON.parse(JSON.stringify(saveGame(sim, ai, meta as never))), map);
    run(sim, 150);
    run(again, 150);
    expect(again.depots).toEqual(sim.depots);
    expect(again.sides[0].points).toBe(sim.sides[0].points);
    expect(again.unitList.map((u) => [u.id, u.x, u.z, u.haul])).toEqual(sim.unitList.map((u) => [u.id, u.x, u.z, u.haul]));
  }, 60000);
});
