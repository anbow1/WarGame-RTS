// Bases in a meeting battle: where the camps stand, what may be built and where, what it costs and
// brings, how it falls, saving in the middle, and that other battles know nothing of it.

import { beforeAll, describe, expect, it } from 'vitest';
import { BASE, ECONOMY, type Side } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { COVER } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { type BuildKind, baseIncome, baseOf, canPlace, hqOf, isReady, nextStage, setupBases, startBuilding, startStage, whyNot } from '../src/rts/sim/base';
import { incomeOf } from '../src/rts/sim/battle';
import { damageDepot } from '../src/rts/sim/depots';
import { orderMove } from '../src/rts/sim/orders';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

let map: GameMap;
beforeAll(() => {
  map = new GameMap(2025);
});

function battle(m = map): Sim {
  const sim = new Sim(m, 5, ['pl', 'ru']);
  setupBases(sim);
  // somebody must be alive or the battle is over at once
  for (const s of [0, 1] as Side[]) sim.spawn(s === 0 ? 'k2' : 't90m', s, sim.pads[s].x, sim.pads[s].z, 0);
  return sim;
}

function run(sim: Sim, seconds: number): void {
  for (let i = 0; i < seconds * 30 && sim.winner < 0; i++) {
    sim.step();
    sim.events.length = 0;
  }
}

function placeFor(sim: Sim, side: Side, kind: BuildKind, cx: number, cz: number): { x: number; z: number } {
  for (let r = 0; r < 420; r += 14) {
    for (let a = 0; a < 6.28; a += 0.4) {
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (canPlace(sim, side, kind, x, z)) return { x, z };
    }
  }
  throw new Error(`no place for ${kind}`);
}

function build(sim: Sim, side: Side, kind: BuildKind, at?: { x: number; z: number }): void {
  const hq = hqOf(sim, side)!;
  sim.sides[side].points = 5000;
  const p = placeFor(sim, side, kind, at?.x ?? hq.x, at?.z ?? hq.z);
  expect(startBuilding(sim, side, kind, p.x, p.z)).toBe(true);
}

describe('bases', () => {
  it.each([[2025], [42], [7], [11]])('puts a camp for each side near its own edge on dry open ground, map %i', (seed) => {
    const sim = battle(seed === 2025 ? map : new GameMap(seed));
    for (const s of [0, 1] as Side[]) {
      const hq = hqOf(sim, s)!;
      expect(s === 0 ? hq.x : -hq.x).toBeLessThan(-2200);
      expect(sim.map.heightAt(hq.x, hq.z)).toBeGreaterThan(0);
      expect([COVER.WATER, COVER.ROAD, COVER.FOREST]).not.toContain(sim.map.coverAt(hq.x, hq.z));
      expect(sim.map.pushOutOfBuildings(hq.x, hq.z, 12)).toBeNull();
      for (const kind of ['supply', 'barracks', 'nest'] as BuildKind[]) placeFor(sim, s, kind, hq.x, hq.z);
    }
  });

  it('takes the price, then the time, and then brings income', () => {
    const sim = battle();
    const before = incomeOf(sim, 0);
    const hq = hqOf(sim, 0)!;
    const p = placeFor(sim, 0, 'supply', hq.x, hq.z);
    sim.sides[0].points = BASE.buildings.supply.cost - 1;
    expect(startBuilding(sim, 0, 'supply', p.x, p.z)).toBe(false);
    sim.sides[0].points = BASE.buildings.supply.cost;
    expect(startBuilding(sim, 0, 'supply', p.x, p.z)).toBe(true);
    expect(sim.sides[0].points).toBe(0);
    const d = baseOf(sim, 0, 'supply')[0]!;
    expect(isReady(sim, d)).toBe(false);
    expect(d.hp).toBeLessThan(d.maxHp * 0.5);
    expect(incomeOf(sim, 0)).toBe(before);
    run(sim, d.readyAt! + 2);
    expect(d.hp).toBeCloseTo(d.maxHp, 0);
    expect(incomeOf(sim, 0)).toBe(before + BASE.supplyIncome);
  });

  it('allows building only on own land, clear of roads, houses and other buildings', () => {
    const sim = battle();
    sim.sides[0].points = 5000;
    const foe = hqOf(sim, 1)!;
    const hq = hqOf(sim, 0)!;
    expect(canPlace(sim, 0, 'supply', foe.x, foe.z + 60)).toBe(false);
    expect(canPlace(sim, 0, 'supply', hq.x + 5, hq.z)).toBe(false);
    for (let i = 0; i < 400; i++) {
      const x = hq.x + ((i % 20) - 10) * 24;
      const z = hq.z + (Math.floor(i / 20) - 10) * 24;
      if (canPlace(sim, 0, 'supply', x, z)) expect(sim.map.coverAt(x, z)).not.toBe(COVER.ROAD);
    }
  });

  it('opens an outpost only at a held place, one there, and land for building with it', () => {
    const sim = battle();
    sim.sides[0].points = 5000;
    expect(whyNot(sim, 0, 'outpost')).toBe('zajmij punkt');
    const o = sim.objectives[2]!;
    o.owner = 0;
    o.control = 1;
    const p = placeFor(sim, 0, 'outpost', o.site.x, o.site.z);
    expect(startBuilding(sim, 0, 'outpost', p.x, p.z)).toBe(true);
    expect(() => placeFor(sim, 0, 'supply', p.x, p.z)).toThrow();
    run(sim, baseOf(sim, 0, 'outpost')[0]!.readyAt! + 1);
    placeFor(sim, 0, 'supply', p.x, p.z);
    expect(whyNot(sim, 0, 'outpost')).toContain('baza ogniowa');
  });

  it('raises the camp by stages, each with its condition', () => {
    const sim = battle();
    sim.sides[0].points = 5000;
    expect(nextStage(sim, 0)!.blocked).not.toBe('');
    build(sim, 0, 'supply');
    run(sim, 90);
    sim.sides[0].points = 5000;
    expect(startStage(sim, 0)).toBe(true);
    expect(nextStage(sim, 0)).toBeNull();
    run(sim, BASE.stages[2]!.buildS + 1);
    const hq = hqOf(sim, 0)!;
    expect(hq.level).toBe(2);
    expect(hq.maxHp).toBe(BASE.stages[2]!.hp);
    expect(baseIncome(sim, 0)).toBe(BASE.stages[2]!.income + BASE.supplyIncome);
    expect(nextStage(sim, 0)!.blocked).toContain('posterunek');
  });

  it('gives the enemy points for a camp brought down, which can be put up again', () => {
    const sim = battle();
    const hq = hqOf(sim, 0)!;
    damageDepot(sim, hq, 1e6, 1);
    expect(hq.destroyed).toBe(true);
    expect(sim.sides[1].victory).toBe(BASE.hqVictory);
    expect(whyNot(sim, 0, 'supply')).toContain('odbuduj');
    run(sim, BASE.rebuildAfterS + 2);
    sim.sides[0].points = BASE.rebuildCost;
    expect(startStage(sim, 0)).toBe(true);
    run(sim, BASE.rebuildS + 2);
    expect(hq.destroyed).toBe(false);
    expect(hq.hp).toBeCloseTo(hq.maxHp, 0);
  });

  it('feeds, heals and mends what stands by the buildings', () => {
    const sim = battle();
    build(sim, 0, 'supply');
    build(sim, 0, 'barracks');
    run(sim, 100);
    const sup = baseOf(sim, 0, 'supply')[0]!;
    const bar = baseOf(sim, 0, 'barracks')[0]!;
    const hq = hqOf(sim, 0)!;
    hq.level = 3;
    const tank = sim.spawn('k2', 0, sup.x + 20, sup.z, 0);
    tank.weapons[0]!.ammo = 1;
    tank.fuel = 0.4;
    const squad = sim.spawn('plInf', 0, bar.x + 16, bar.z, 0);
    for (let i = 1; i < 5; i++) squad.soldiers[i]!.alive = false;
    const men = squad.men;
    const hurt = sim.spawn('k2', 0, hq.x + 28, hq.z, 0);
    hurt.immobilized = true;
    run(sim, 60);
    expect(tank.weapons[0]!.ammo).toBeGreaterThan(3);
    expect(tank.fuel).toBeGreaterThan(0.5);
    expect(squad.men).toBeGreaterThanOrEqual(men + 3);
    expect(hurt.immobilized).toBe(false);
  });

  it('lets no vehicle through a building, yet through to the other side', () => {
    const sim = battle();
    const hq = hqOf(sim, 0)!;
    const tanks = [-6, 0, 6].map((dz) => sim.spawn('k2', 0, hq.x - 70, hq.z + dz * 4, Math.PI / 2));
    tanks.forEach((t, i) => orderMove(sim, [t], hq.x + 90, hq.z + (i - 1) * 24));
    let nearest = Infinity;
    for (let i = 0; i < 60 * 30; i++) {
      sim.step();
      for (const t of tanks) nearest = Math.min(nearest, Math.hypot(t.x - hq.x, t.z - hq.z));
    }
    expect(nearest).toBeGreaterThan(hq.radius);
    for (const t of tanks) expect(t.x).toBeGreaterThan(hq.x + 40);
    orderMove(sim, [tanks[0]!], hq.x, hq.z);
    run(sim, 40);
    expect(tanks[0]!.orders).toHaveLength(0);
  });

  it('is saved and goes on the same after loading', () => {
    const sim = battle();
    build(sim, 0, 'supply');
    build(sim, 0, 'nest');
    run(sim, 10);
    const ai = new AiCommander(1, 1);
    const meta = { seed: 2025, side: 0 as Side, difficulty: 1, factions: ['pl', 'ru'] as ['pl', 'ru'], speed: 1, camera: { tx: 0, tz: 0, dist: 500, yaw: 0, tilt: 0 }, savedAt: 0 };
    const data = JSON.parse(JSON.stringify(saveGame(sim, ai, meta as never)));
    const again = loadGame(data, map).sim;
    expect(again.bases).toBe(true);
    run(sim, 120);
    run(again, 120);
    expect(again.depots).toEqual(sim.depots);
    expect(again.nests).toEqual(sim.nests);
    expect(sim.works).toHaveLength(1);
    expect(again.works).toEqual(sim.works);
  });

  it('is no part of other battles', () => {
    const sim = new Sim(map, 5, ['pl', 'ru']);
    expect(sim.bases).toBe(false);
    expect(startBuilding(sim, 0, 'supply', sim.pads[0].x, sim.pads[0].z)).toBe(false);
    expect(incomeOf(sim, 0)).toBe(ECONOMY.baseIncome);
    run(sim, 2);
    expect(sim.depots).toHaveLength(0);
  });

  it('the opposing commander builds as well, and still brings up its troops', () => {
    const sim = new Sim(map, 5, ['pl', 'ru']);
    setupBases(sim);
    sim.spawn('k2', 0, sim.pads[0].x, sim.pads[0].z, 0);
    for (const o of sim.objectives.slice(3)) {
      o.owner = 1;
      o.control = -1;
    }
    const ai = new AiCommander(1, 1);
    for (let i = 0; i < 700 * 30 && sim.winner < 0; i++) {
      sim.step();
      ai.update(sim);
      sim.events.length = 0;
    }
    expect(baseOf(sim, 1, 'supply').length).toBeGreaterThanOrEqual(1);
    expect(baseOf(sim, 1, 'outpost').length).toBeGreaterThanOrEqual(1);
    expect(hqOf(sim, 1)!.level).toBeGreaterThanOrEqual(2);
    expect(sim.unitList.filter((u) => u.side === 1).length).toBeGreaterThan(8);
  });
});
