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

  describe('lost cargo messages', () => {
    type Msg = { side: number; text: string; time: number };
    const drain = (sim: Sim): Msg[] => {
      const out = sim.events
        .filter((e): e is Extract<typeof e, { t: 'message' }> => e.t === 'message')
        .map((e) => ({ side: e.side, text: e.text, time: sim.time }));
      sim.events.length = 0;
      return out;
    };
    const collect = (sim: Sim, seconds: number, out: Msg[], until: () => boolean = () => false) => {
      for (let i = 0; i < seconds * 30 && !until(); i++) {
        sim.step();
        out.push(...drain(sim));
      }
    };
    const haulMsgs = (msgs: Msg[]) => msgs.filter((m) => m.text.startsWith('Stracono dowóz'));
    const spawnLoaded = (sim: Sim, side: Side, depotId: string, points: number): Unit => {
      const u = sim.spawn(side === 0 ? 'jelczS' : 'kamazS', side, 3000, -3000, 0);
      u.aiControlled = true;
      u.supplyLeft = 0;
      u.haul = { to: depotId, points, back: false, since: sim.time, unloadUntil: 0 };
      return u;
    };

    it.each([0, 1] as Side[])('reports exact text to the owner only and counts each truck once (side %i)', (side) => {
      const sim = scene(side);
      run(sim, 60, () => trucks(sim).length > 0);
      const t = trucks(sim)[0]!;
      const expected = `Stracono dowóz: ${Math.round(t.haul!.points)} PD`;
      sim.events.length = 0;
      sim.destroy(t, false, (1 - side) as Side);
      sim.destroy(t, false, (1 - side) as Side);
      const msgs = haulMsgs(drain(sim));
      expect(msgs).toHaveLength(1);
      expect(msgs[0]!.side).toBe(side);
      expect(msgs[0]!.text).toBe(expected);
      expect(msgs.some((m) => m.side === 1 - side)).toBe(false);
    }, 60000);

    it('sums losses during the cooldown and sends one message after it, even without buildings left', () => {
      const sim = scene(0);
      run(sim, 60, () => trucks(sim).length > 0);
      const supply = baseOf(sim, 0, 'supply')[0]!;
      const t1 = trucks(sim)[0]!;
      const load1 = Math.round(t1.haul!.points);
      const msgs: Msg[] = [];
      sim.events.length = 0;
      sim.destroy(t1, false, 1);
      msgs.push(...drain(sim));
      expect(haulMsgs(msgs).map((m) => [m.side, m.text])).toEqual([[0, `Stracono dowóz: ${load1} PD`]]);

      collect(sim, 5, msgs);
      sim.destroy(spawnLoaded(sim, 0, supply.id, 17.4), false, 1);
      msgs.push(...drain(sim));
      collect(sim, 5, msgs);
      sim.destroy(spawnLoaded(sim, 0, supply.id, 12.6), false, 1);
      msgs.push(...drain(sim));
      // remove every building of side 0 while the summed loss is still waiting
      for (const d of baseOf(sim, 0)) damageDepot(sim, d, 1e6, 1);
      msgs.push(...drain(sim));

      // still inside the 30 s cooldown (10 s elapsed since t1)
      collect(sim, BASE.haul.lostEveryS - 12, msgs);
      expect(haulMsgs(msgs)).toHaveLength(1);

      // after the cooldown expires: one message with the sum
      collect(sim, 5, msgs);
      expect(haulMsgs(msgs).map((m) => [m.side, m.text])).toEqual([
        [0, `Stracono dowóz: ${load1} PD`],
        [0, 'Stracono dowóz: 30 PD'],
      ]);
    }, 60000);

    it('sends no message for an empty truck or a truck removed via remove()', () => {
      const sim = scene(0);
      run(sim, 60, () => trucks(sim).length > 0);
      const t = trucks(sim)[0]!;
      run(sim, 600, () => t.haul!.points === 0 && t.haul!.back);
      expect(t.haul!.points).toBe(0);
      sim.events.length = 0;
      sim.destroy(t, false, 1);
      expect(haulMsgs(drain(sim))).toHaveLength(0);

      // loaded truck exits map after its building is destroyed (goes through remove())
      const sim2 = scene(0);
      run(sim2, 60, () => trucks(sim2).length > 0);
      const t2 = trucks(sim2)[0]!;
      expect(t2.haul!.points).toBeGreaterThan(0);
      const msgs: Msg[] = [];
      sim2.events.length = 0;
      damageDepot(sim2, baseOf(sim2, 0, 'supply')[0]!, 1e6, 1);
      collect(sim2, 200, msgs, () => !sim2.units.has(t2.id));
      expect(sim2.units.has(t2.id)).toBe(false);
      expect(haulMsgs(msgs)).toHaveLength(0);
    }, 60000);

    it('produces the same message at the same time after save and load mid-cooldown', () => {
      const sim = scene(0);
      const ai = new AiCommander(1, 1);
      run(sim, 60, () => trucks(sim).length > 0);
      const supply = baseOf(sim, 0, 'supply')[0]!;
      sim.destroy(trucks(sim)[0]!, false, 1);
      sim.events.length = 0;
      run(sim, 10);
      sim.destroy(spawnLoaded(sim, 0, supply.id, 25), false, 1);
      expect(haulMsgs(drain(sim))).toHaveLength(0);

      const meta = { seed: 2025, side: 0 as Side, factions: sim.factions, difficulty: 1, camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 1 } };
      const { sim: again } = loadGame(JSON.parse(JSON.stringify(saveGame(sim, ai, meta as never))), map);

      const origMsgs: Msg[] = [];
      const loadedMsgs: Msg[] = [];
      collect(sim, BASE.haul.lostEveryS, origMsgs);
      collect(again, BASE.haul.lostEveryS, loadedMsgs);
      expect(haulMsgs(origMsgs)).toEqual([{ side: 0, text: 'Stracono dowóz: 25 PD', time: expect.any(Number) }]);
      expect(haulMsgs(loadedMsgs)).toEqual(haulMsgs(origMsgs));
    }, 60000);

    it('loads an old save without haulLost fields', () => {
      const sim = scene(0);
      const ai = new AiCommander(1, 1);
      run(sim, 60, () => trucks(sim).length > 0);
      const meta = { seed: 2025, side: 0 as Side, factions: sim.factions, difficulty: 1, camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 1 } };
      const saved = JSON.parse(JSON.stringify(saveGame(sim, ai, meta as never)));
      for (const st of saved.sim.sides) {
        delete st.haulLost;
        delete st.haulLostReadyAt;
      }
      const { sim: loaded } = loadGame(saved, map);
      expect(loaded.sides[0].haulLost).toBe(0);
      expect(loaded.sides[0].haulLostReadyAt).toBe(0);
      const t = trucks(loaded)[0]!;
      const expected = `Stracono dowóz: ${Math.round(t.haul!.points)} PD`;
      loaded.events.length = 0;
      loaded.destroy(t, false, 1);
      expect(haulMsgs(drain(loaded)).map((m) => [m.side, m.text])).toEqual([[0, expected]]);
    }, 60000);
  });
});
