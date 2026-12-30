// Attack and defence in a skirmish: who holds what at the start, the clock, the waves, the ways to
// win, saving in the middle, and that other battles know nothing of it.

import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { SIEGE_RAID } from '../src/rts/sim/aiRaid';
import { baseIncome, baseOf, hqOf, isReady, setupBases } from '../src/rts/sim/base';
import { incomeOf } from '../src/rts/sim/battle';
import { damageDepot } from '../src/rts/sim/depots';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { attackerHolds, isDefender, parseBattleKind, setupSiege, SIEGE, siegeTimeLeft, wants } from '../src/rts/sim/siege';
import { Sim } from '../src/rts/sim/sim';
import type { Side } from '../src/rts/config';

const maps = new Map<number, GameMap>();
const mapOf = (seed: number) => {
  let m = maps.get(seed);
  if (!m) maps.set(seed, (m = new GameMap(seed)));
  return m;
};

function battle(attacker: Side, prep: number, seed = 2025): Sim {
  const sim = new Sim(mapOf(seed), 5, ['pl', 'ru']);
  setupSiege(sim, attacker, prep);
  return sim;
}

function run(sim: Sim, seconds: number): void {
  for (let i = 0; i < seconds * 30 && sim.winner < 0; i++) {
    sim.step();
    sim.events.length = 0;
  }
}

/** Takes everybody of one side away, as if they had never come. */
function clear(sim: Sim, side: Side): void {
  for (const u of sim.unitList) if (u.side === side) sim.units.delete(u.id);
  for (const g of [...sim.groups.values()]) if (g.side === side) sim.groups.delete(g.id);
  sim.unitList = sim.unitList.filter((u) => u.side !== side);
}

describe('siege: setting up', () => {
  it('reads the menu choice and falls back to the meeting battle', () => {
    expect(parseBattleKind('defend')).toBe('defend');
    expect(parseBattleKind('attack')).toBe('attack');
    expect(parseBattleKind('x')).toBe('meeting');
    expect(parseBattleKind(null)).toBe('meeting');
  });

  it.each([[2025], [42], [7]])('gives the defender the three objectives on its side, dug in, on map %i', (seed) => {
    for (const attacker of [0, 1] as Side[]) {
      const sim = battle(attacker, 180, seed);
      const defender = (1 - attacker) as Side;
      const s = sim.siege!;
      expect(s.defended).toHaveLength(3);
      for (const [i, o] of sim.objectives.entries()) expect(o.owner).toBe(s.defended.includes(i) ? defender : attacker);
      const own = sim.unitList.filter((u) => u.side === defender && !u.isAir);
      expect(own.length).toBeGreaterThan(15);
      for (const u of own) {
        const d = Math.min(...s.defended.map((i) => Math.hypot(sim.objectives[i]!.site.x - u.x, sim.objectives[i]!.site.z - u.z)));
        expect(d).toBeLessThan(900);
        expect(u.carrierId).toBe(-1);
      }
      // each place has troops in it, and works of its own
      for (const i of s.defended) {
        const { x, z } = sim.objectives[i]!.site;
        expect(own.filter((u) => Math.hypot(u.x - x, u.z - z) < 600).length).toBeGreaterThan(2);
      }
      expect(sim.mineFields.length).toBeGreaterThan(1);
      expect(sim.works.length).toBeGreaterThan(1);
      for (const f of sim.mineFields) expect(f.knownTo[attacker]).toBe(false);
      // the attacker is still on the road
      expect(sim.unitList.filter((u) => u.side === attacker)).toHaveLength(0);
      expect(sim.sides[attacker].queue.length).toBeGreaterThan(4);
    }
  });

  it('starts an attacking player at once, in columns', () => {
    const sim = battle(0, 0);
    expect(sim.unitList.filter((u) => u.side === 0).length).toBeGreaterThan(10);
    expect(siegeTimeLeft(sim, sim.siege!)).toBe(SIEGE.limitS);
  });

  it('no vehicle starts on top of another', () => {
    const sim = battle(1, 180);
    const v = sim.unitList.filter((u) => u.onMap && !u.isInfantry && !u.isAir);
    for (const a of v) for (const b of v) if (a.id < b.id) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(6);
  });
});

describe('siege: rules', () => {
  it('the attacker drives in when the time to prepare is over', () => {
    const sim = battle(1, 30);
    run(sim, 28);
    expect(sim.unitList.filter((u) => u.side === 1)).toHaveLength(0);
    run(sim, 6);
    expect(sim.unitList.filter((u) => u.side === 1).length).toBeGreaterThan(3);
  });

  it('time out is a win for the defender', () => {
    const sim = battle(1, 0);
    clear(sim, 1);
    sim.siege!.endsAt = 3;
    sim.siege!.wave = SIEGE.wavesS.length;
    run(sim, 6);
    expect(sim.winner).toBe(0);
  });

  it('each objective taken for the first time adds time, all three win', () => {
    const sim = battle(1, 0);
    const s = sim.siege!;
    clear(sim, 0);
    const end = s.endsAt;
    const take = (i: number, side: Side) => {
      sim.objectives[i]!.owner = side;
      sim.objectives[i]!.control = side === 0 ? 1 : -1;
    };
    take(s.defended[0]!, 1);
    run(sim, 1.1);
    expect(s.endsAt).toBe(end + SIEGE.extendS);
    expect(attackerHolds(sim)).toBe(1);
    // lost and taken again: no more time for it
    take(s.defended[0]!, 0);
    run(sim, 1.1);
    take(s.defended[0]!, 1);
    run(sim, 1.1);
    expect(s.endsAt).toBe(end + SIEGE.extendS);
    take(s.defended[1]!, 1);
    take(s.defended[2]!, 1);
    run(sim, 1.1);
    expect(sim.winner).toBe(1);
  });

  it('fighting over an objective holds up the clock, but not for ever', () => {
    const sim = battle(1, 0);
    const s = sim.siege!;
    s.endsAt = 2;
    const o = sim.objectives[s.defended[0]!]!;
    clear(sim, 1);
    clear(sim, 0);
    // one squad each inside, with nothing to shoot
    for (const [k, side] of ([0, 1] as Side[]).entries()) {
      const u = sim.spawn(side === 0 ? 'k2' : 't72b3m', side, o.site.x + k * 40, o.site.z, 0);
      for (const w of u.weapons) w.ammo = 0;
    }
    run(sim, 20);
    expect(sim.winner).toBe(-1);
    expect(s.overtime).toBe(true);
    run(sim, SIEGE.overtimeS + 5);
    expect(sim.winner).toBe(0);
  });

  it('income goes with the role, waves are free', () => {
    const sim = battle(1, 0);
    expect(incomeOf(sim, 1)).toBe(SIEGE.attackerIncome);
    expect(incomeOf(sim, 0)).toBe(SIEGE.defenderIncome);
    clear(sim, 0);
    clear(sim, 1);
    sim.time = SIEGE.wavesS[0]! - 1;
    const before = sim.sides[1].queue.length;
    const pts = sim.sides[1].points;
    run(sim, 2.2);
    expect(sim.siege!.wave).toBe(1);
    expect(sim.sides[1].queue.length).toBeGreaterThan(before);
    expect(sim.sides[1].points).toBeGreaterThanOrEqual(pts);
  });
});

describe('siege: with bases', () => {
  const based = (attacker: Side, prep: number, seed = 2025) => {
    const sim = battle(attacker, prep, seed);
    setupBases(sim);
    return sim;
  };

  it.each([[2025, 0], [2025, 1], [42, 0], [42, 1], [7, 1], [11, 0]] as [number, Side][])('the defender starts from a base he has built up, map %i, attacker %i', (seed, attacker) => {
    const sim = based(attacker, SIEGE.prepS, seed);
    const defender = (1 - attacker) as Side;
    expect(hqOf(sim, attacker)!.level).toBe(1);
    expect(baseOf(sim, attacker)).toHaveLength(1);
    expect(hqOf(sim, defender)!.level).toBe(2);
    expect(baseOf(sim, defender).map((d) => d.kind).sort()).toEqual(['barracks', 'hq', 'supply']);
    for (const d of sim.depots) {
      expect(isReady(sim, d)).toBe(true);
      expect(d.hp).toBe(d.maxHp);
    }
    // his stores bring about what his income is without them
    expect(incomeOf(sim, defender)).toBe(SIEGE.defenderIncomeBases + baseIncome(sim, defender));
    expect(Math.abs(incomeOf(sim, defender) - SIEGE.defenderIncome)).toBeLessThanOrEqual(2);
    expect(incomeOf(sim, attacker)).toBe(SIEGE.attackerIncome);
  });

  it('a camp brought down moves the clock, once for each side, and leaves the attacker some time', () => {
    const sim = based(1, 0);
    const end = sim.siege!.endsAt;
    const fall = (side: Side) => {
      const hq = hqOf(sim, side)!;
      hq.destroyed = false;
      hq.hp = 1;
      damageDepot(sim, hq, 1e6, 1 - side);
    };
    const points = [...sim.sides].map((s) => s.victory);
    fall(0);
    expect(sim.siege!.endsAt).toBe(end + SIEGE.campS);
    fall(0);
    expect(sim.siege!.endsAt).toBe(end + SIEGE.campS);
    sim.time = end - 20;
    fall(1);
    expect(sim.siege!.endsAt).toBe(sim.time + SIEGE.campLeastS);
    expect([...sim.sides].map((s) => s.victory)).toEqual(points);
  });

  it('the attacking opponent builds, and sends a few vehicles back when its camp is in danger', () => {
    const sim = based(1, 0);
    const ai = new AiCommander(1, 1);
    const play = (seconds: number) => {
      for (let i = 0; i < seconds * 30 && sim.winner < 0; i++) {
        ai.update(sim);
        sim.step();
        sim.events.length = 0;
      }
    };
    play(100);
    expect(baseOf(sim, 1, 'supply').length).toBeGreaterThan(0);
    const hq = hqOf(sim, 1)!;
    const raiders = [-60, 0, 60].map((k) => sim.spawn('k2', 0, hq.x - 700, hq.z + k, Math.PI / 2));
    for (const r of raiders) r.revealedUntil[1] = 1e6;
    play(6);
    const st = (ai as unknown as { assault: { st: { recalled: number[]; force: number[] } } }).assault.st;
    expect(st.recalled.length).toBeGreaterThan(0);
    expect(st.recalled.length).toBeLessThanOrEqual(6);
    for (const id of st.recalled) expect(st.force).not.toContain(id);
    // and lets them go again once the danger is over
    for (const r of raiders) sim.units.delete(r.id);
    sim.unitList = sim.unitList.filter((u) => !raiders.includes(u));
    play(60);
    expect(st.recalled.length === 0 || (ai as unknown as { assault: { st: typeof st } }).assault.st.recalled.length === 0).toBe(true);
  }, 60000);

  it('the attacking opponent sends a few vehicles round the front against the defender\'s base', () => {
    const sim = based(1, 0);
    // nobody to stop them: one tank of the defender is left, in a far corner
    const off = new Set(sim.unitList.filter((u) => u.side === 0));
    sim.unitList = sim.unitList.filter((u) => !off.has(u));
    for (const u of off) sim.units.delete(u.id);
    sim.groups.clear();
    sim.spawn('k2', 0, 3000, -3400, 0).holdFire = true;
    for (const d of sim.depots) d.knownTo[1] = true;
    const ai = new AiCommander(1, 1);
    const hq = hqOf(sim, 0)!;
    // five tanks already past the front, and a reserve that only just arrives
    const team = [0, 1, 2, 3, 4].map((i) => sim.spawn('t90m', 1, hq.x + 1900 + i * 30, hq.z + 900, 0));
    for (const u of sim.unitList) if (u.side === 1 && !team.includes(u)) u.fuel = 0.5;
    for (let i = 0; i < 6; i++) sim.spawn('t90m', 1, sim.pads[1].x - 200, sim.pads[1].z + (i - 2.5) * 500, 0);
    sim.time = SIEGE_RAID.first + 1;
    const raids = () => ai.raids.raid;
    let began: number[] = [];
    const hurt = () => sim.depots.some((d) => d.side === 0 && d.hp < d.maxHp * 0.6);
    for (let i = 0; i < 360 * 30 && sim.winner < 0 && !hurt(); i++) {
      ai.update(sim);
      sim.step();
      sim.events.length = 0;
      if (raids() && began.length === 0) began = [...sim.groups.get(raids()!.groupId)!.members];
    }
    expect(began.length).toBeGreaterThanOrEqual(2);
    expect(began.length).toBeLessThanOrEqual(SIEGE_RAID.max);
    expect(began.every((id) => team.some((t) => t.id === id))).toBe(true);
    expect(hurt()).toBe(true);
    // the rest goes on with the attack and leaves the raiders alone
    const st = (ai as unknown as { assault: { st: { force: number[] } } }).assault.st;
    for (const id of began) expect(st.force).not.toContain(id);
  }, 60000);

  it('goes on the same after a save in the middle', () => {
    const sim = based(1, 20);
    const ai = new AiCommander(1, 1);
    const play = (s: Sim, a: AiCommander, seconds: number) => {
      for (let i = 0; i < seconds * 30; i++) {
        a.update(s);
        s.step();
        s.events.length = 0;
      }
    };
    play(sim, ai, 90);
    const meta = { seed: 2025, side: 0 as Side, factions: sim.factions, difficulty: 1, camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 1 } };
    const { sim: again, ai: ai2 } = loadGame(JSON.parse(JSON.stringify(saveGame(sim, ai, meta as never))), mapOf(2025));
    play(sim, ai, 30);
    play(again, ai2, 30);
    expect(again.depots).toEqual(sim.depots);
    expect(again.siege).toEqual(sim.siege);
    expect(again.unitList.map((u) => [u.id, u.x, u.z, u.hp])).toEqual(sim.unitList.map((u) => [u.id, u.x, u.z, u.hp]));
  }, 60000);
});

describe('siege: saving, the AI and other battles', () => {
  it('goes on the same after a save in the middle', () => {
    const sim = battle(1, 20);
    const ai = new AiCommander(1, 1);
    for (let i = 0; i < 30 * 60; i++) {
      sim.step();
      ai.update(sim);
      sim.events.length = 0;
    }
    const meta = { seed: 2025, side: 0 as Side, factions: sim.factions, difficulty: 1, camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 1 } };
    const data = JSON.parse(JSON.stringify(saveGame(sim, ai, meta as never)));
    const back = loadGame(data, mapOf(2025));
    expect(back.sim.siege).toEqual(sim.siege);
    for (let i = 0; i < 30 * 40; i++) {
      sim.step();
      ai.update(sim);
      back.sim.step();
      back.ai.update(back.sim);
      sim.events.length = 0;
      back.sim.events.length = 0;
    }
    const where = (s: Sim) => s.unitList.map((u) => [u.id, Math.round(u.x), Math.round(u.z), u.hp]);
    expect(where(back.sim)).toEqual(where(sim));
  });

  it('an attacking AI brings fuel to its vehicles, and trucks to bring it', () => {
    const sim = battle(1, 0);
    const ai = new AiCommander(1, 1);
    const tank = sim.spawn('t90m', 1, 2600, -200, 0);
    tank.fuel = 0;
    const truck = sim.spawn('kamazS', 1, 3000, -200, 0);
    let most = 0;
    for (let i = 0; i < 30 * 170; i++) {
      ai.update(sim);
      sim.step();
      sim.events.length = 0;
      most = Math.max(most, tank.fuel);
    }
    expect(truck.alive).toBe(true);
    expect(most).toBeGreaterThan(0.8);
    const trucks = sim.unitList.filter((u) => u.side === 1 && u.alive && u.spec.cls === 'supply').length;
    expect(trucks + sim.sides[1].queue.filter((q) => q.pkg.units.includes('kamazS')).length).toBeGreaterThanOrEqual(3);
  }, 30000);

  it('a defending AI stays at its objectives and leaves the others alone', () => {
    const sim = battle(0, 0);
    const ai = new AiCommander(1, 1);
    clear(sim, 0);
    for (let i = 0; i < 30 * 100; i++) {
      sim.step();
      ai.update(sim);
      sim.events.length = 0;
    }
    expect(isDefender(sim, 1)).toBe(true);
    const s = sim.siege!;
    for (const u of sim.unitList) {
      if (u.side !== 1 || !u.onMap || (u.spec.cls !== 'tank' && !u.isInfantry)) continue;
      expect(Math.min(...s.defended.map((i) => Math.hypot(sim.objectives[i]!.site.x - u.x, sim.objectives[i]!.site.z - u.z)))).toBeLessThan(900);
    }
    for (const i of sim.objectives.keys()) expect(wants(sim, 1, i)).toBe(s.defended.includes(i));
  });

  it('a meeting battle has no siege and keeps its income', () => {
    const sim = new Sim(mapOf(2025), 5, ['pl', 'ru']);
    expect(sim.siege).toBeNull();
    expect(incomeOf(sim, 0)).toBe(12 + 6 * sim.objectives.filter((o) => o.owner === 0).length);
    expect(isDefender(sim, 0)).toBe(false);
    expect(wants(sim, 0, 0)).toBe(true);
  });
});
