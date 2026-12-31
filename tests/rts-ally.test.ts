// Tests for the western coalition (`ally`): Poland and NATO fighting together on side 0 in a skirmish.

import { beforeAll, describe, expect, it } from 'vitest';
import { missionPackages } from '../src/rts/campaign/mission';
import { describeSave } from '../src/rts/campaign/screens';
import { ALLIED_START, packagesFor, type Side, SIM_DT, START_FORCE } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { RemoteBattle } from '../src/rts/most/battle';
import { type Begin, MSG, type StartCommand, type UnitCard } from '../src/rts/most/protocol';
import { matchUnitKeys } from '../src/rts/render/glbModels';
import { AiCommander } from '../src/rts/sim/ai';
import { allyOf, armyOf, packagesOf, parseWestChoice, resolveAlly, sideName, sideShort, startForceOf } from '../src/rts/sim/armies';
import { buyPackage } from '../src/rts/sim/battle';
import { updateHauls } from '../src/rts/sim/haul';
import { saveMeta, skirmish } from '../src/rts/sim/launch';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { SIEGE, updateSiege } from '../src/rts/sim/siege';
import { Sim } from '../src/rts/sim/sim';

let map: GameMap;
beforeAll(() => {
  map = new GameMap(2025);
});

const cost = (list: readonly { cost: number }[]) => list.reduce((a, p) => a + p.cost, 0);
const parse = <T>(b: Uint8Array) => JSON.parse(new TextDecoder().decode(b)) as T;
const stepFor = (sim: Sim, seconds: number, ais: AiCommander[] = []) => {
  const ticks = Math.round(seconds / SIM_DT);
  for (let i = 0; i < ticks; i++) {
    for (const a of ais) a.update(sim);
    sim.step();
    sim.events.length = 0;
  }
};
const unitSnapshot = (sim: Sim) =>
  sim.unitList.map((u) => [u.id, u.key, u.side, +u.x.toFixed(3), +u.z.toFixed(3), +u.hp.toFixed(4), u.alive]);

const hasArmyUnits = (sim: Sim, side: Side, faction: 'pl' | 'nato') => {
  const keys = new Set(packagesFor(faction).flatMap((p) => [...p.units, ...p.passengers]));
  const ownKeys = new Set(packagesFor(faction === 'pl' ? 'nato' : 'pl').flatMap((p) => [...p.units, ...p.passengers]));
  const unique = new Set([...keys].filter((k) => !ownKeys.has(k)));
  return sim.unitList.some((u) => u.side === side && unique.has(u.key));
};

describe('western coalition (ally)', () => {
  it('balances ALLIED_START within 5% of both PL and NATO and deploys the same list for both orderings', () => {
    const alliedCost = cost(ALLIED_START);
    const plCost = cost(START_FORCE.pl);
    const natoCost = cost(START_FORCE.nato);
    expect(Math.abs(alliedCost - plCost) / plCost).toBeLessThanOrEqual(0.05);
    expect(Math.abs(alliedCost - natoCost) / natoCost).toBeLessThanOrEqual(0.05);

    const f1 = skirmish(map, { seed: 2025, side: 0, factions: ['pl', 'ru'], ally: 'nato', difficulty: 1, kind: 'meeting', bases: false, weather: 'fair' });
    const f2 = skirmish(map, { seed: 2025, side: 0, factions: ['nato', 'ru'], ally: 'pl', difficulty: 1, kind: 'meeting', bases: false, weather: 'fair' });

    expect(startForceOf(f1.sim, 0).map((p) => p.id)).toEqual(ALLIED_START.map((p) => p.id));
    expect(startForceOf(f2.sim, 0).map((p) => p.id)).toEqual(ALLIED_START.map((p) => p.id));
    expect(hasArmyUnits(f1.sim, 0, 'pl')).toBe(true);
    expect(hasArmyUnits(f1.sim, 0, 'nato')).toBe(true);
    expect(hasArmyUnits(f2.sim, 0, 'pl')).toBe(true);
    expect(hasArmyUnits(f2.sim, 0, 'nato')).toBe(true);

    const keys1 = f1.sim.unitList.filter((u) => u.side === 0).map((u) => u.key);
    const keys2 = f2.sim.unitList.filter((u) => u.side === 0).map((u) => u.key);
    expect(keys1).toEqual(keys2);
  });

  it('lists both armies in side 0 shop without duplicate ids and keeps side 1 Russian only', () => {
    const withAlly = skirmish(map, { seed: 2025, side: 0, factions: ['pl', 'ru'], ally: 'nato', difficulty: 1, kind: 'meeting', bases: false, weather: 'fair' });
    const shop0 = missionPackages(withAlly.sim, 0);
    const ids0 = shop0.map((p) => p.id);
    expect(new Set(ids0).size).toBe(ids0.length);
    expect(ids0.some((id) => id.startsWith('p-'))).toBe(true);
    expect(ids0.some((id) => id.startsWith('n-'))).toBe(true);
    expect(shop0.length).toBe(packagesFor('pl').length + packagesFor('nato').length);
    expect(missionPackages(withAlly.sim, 1).every((p) => p.faction === 'ru')).toBe(true);

    const solo = skirmish(map, { seed: 2025, side: 0, factions: ['pl', 'ru'], difficulty: 1, kind: 'meeting', bases: false, weather: 'fair' });
    expect(missionPackages(solo.sim, 0).map((p) => p.id)).toEqual(packagesFor('pl').map((p) => p.id));
    expect(allyOf(solo.sim, 0)).toBeNull();
  });

  it('buys an ally package and brings it onto the map', () => {
    const { sim } = skirmish(map, { seed: 2025, side: 0, factions: ['pl', 'ru'], ally: 'nato', difficulty: 1, kind: 'meeting', bases: false, weather: 'fair' });
    const m1a2 = packagesOf(sim, 0).find((p) => p.id === 'n-tank')!;
    sim.sides[0].points = 1000;
    const before = sim.unitList.filter((u) => u.key === 'm1a2').length;
    expect(buyPackage(sim, 0, m1a2, 0)).toBe(true);
    expect(sim.sides[0].queue.some((q) => q.pkg.id === 'n-tank')).toBe(true);
    stepFor(sim, 15);
    expect(sim.unitList.filter((u) => u.key === 'm1a2').length).toBe(before + 3);
  });

  it('saves and loads ally and queued ally packages with identical continuation after 60 s', () => {
    const f = skirmish(map, { seed: 2025, side: 0, factions: ['pl', 'ru'], ally: 'nato', difficulty: 1, kind: 'meeting', bases: true, weather: 'fair' });
    const { sim, ai } = f;
    sim.sides[0].points = 1000;
    const allyPkg = packagesOf(sim, 0).find((p) => p.id === 'n-ifv')!;
    expect(buyPackage(sim, 0, allyPkg, 1)).toBe(true);

    const meta = saveMeta(sim, 0, 2025, 1, 'normal', undefined, { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 }, 123);
    expect(meta.ally).toBe('nato');
    const raw = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    const loaded = loadGame(raw, map);
    loaded.sim.playerSide = 0;

    expect(loaded.sim.ally).toBe('nato');
    expect(loaded.sim.sides[0].queue.map((q) => q.pkg.id)).toEqual(['n-ifv']);

    stepFor(sim, 60, [ai]);
    stepFor(loaded.sim, 60, [loaded.ai]);

    expect(loaded.sim.rng.state).toBe(sim.rng.state);
    expect(loaded.sim.time).toBeCloseTo(sim.time, 6);
    expect(unitSnapshot(loaded.sim)).toEqual(unitSnapshot(sim));
    expect(loaded.sim.unitList.filter((u) => u.key === 'm2a4').length).toBe(sim.unitList.filter((u) => u.key === 'm2a4').length);
  });

  it('loads old saves without ally field as single-army', () => {
    const f = skirmish(map, { seed: 2025, side: 0, factions: ['pl', 'ru'], difficulty: 1, kind: 'meeting', bases: false, weather: 'fair' });
    const meta = saveMeta(f.sim, 0, 2025, 1, 'normal', undefined, { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 }, 123);
    expect('ally' in meta).toBe(false);
    const data = JSON.parse(JSON.stringify(saveGame(f.sim, f.ai, meta)));
    delete data.meta.ally;
    const loaded = loadGame(data, map);
    expect(loaded.sim.ally).toBeNull();
    expect(allyOf(loaded.sim, 0)).toBeNull();
  });

  it('ignores invalid ally values', () => {
    expect(resolveAlly('pl', 'ru')).toBeNull();
    expect(resolveAlly('pl', 'pl')).toBeNull();
    expect(resolveAlly('nato', 'nato')).toBeNull();
    expect(resolveAlly('ru', 'pl')).toBeNull();
    expect(resolveAlly('pl', 'nato')).toBe('nato');
    expect(resolveAlly('nato', 'pl')).toBe('pl');

    const same = skirmish(map, { seed: 2025, side: 0, factions: ['pl', 'ru'], ally: 'pl', difficulty: 1, kind: 'meeting', bases: false, weather: 'fair' });
    expect(same.sim.ally).toBeNull();
    const east = skirmish(map, { seed: 2025, side: 0, factions: ['nato', 'ru'], ally: 'ru', difficulty: 1, kind: 'meeting', bases: false, weather: 'fair' });
    expect(east.sim.ally).toBeNull();
    expect(startForceOf(east.sim, 0)).toBe(START_FORCE.nato);
  });

  it('mixes both armies in defence, attack waves, and AI purchases', () => {
    const def = skirmish(map, { seed: 2025, side: 0, factions: ['pl', 'ru'], ally: 'nato', difficulty: 1, kind: 'defend', bases: false, weather: 'fair' });
    expect(hasArmyUnits(def.sim, 0, 'pl')).toBe(true);
    expect(hasArmyUnits(def.sim, 0, 'nato')).toBe(true);
    // exactly one mortar package (2 tubes) and one engineer squad
    expect(def.sim.unitList.filter((u) => u.side === 0 && u.spec.cls === 'mortar').length).toBe(2);
    expect(def.sim.unitList.filter((u) => u.side === 0 && u.spec.engineer).length).toBe(1);

    const atk = skirmish(map, { seed: 2025, side: 0, factions: ['nato', 'ru'], ally: 'pl', difficulty: 1, kind: 'attack', bases: false, weather: 'fair' });
    expect(hasArmyUnits(atk.sim, 0, 'pl')).toBe(true);
    expect(hasArmyUnits(atk.sim, 0, 'nato')).toBe(true);

    // trigger wave 2 (first reinforcement wave) and wave 3, verify both mix armies and alternate trucks
    atk.sim.time = atk.sim.siege!.startsAt + SIEGE.wavesS[0]! + 1;
    updateSiege(atk.sim);
    const wave1Ids = atk.sim.sides[0].queue.map((q) => q.pkg.id);
    expect(wave1Ids.length).toBe(5);
    expect(wave1Ids.some((id) => id.startsWith('n-'))).toBe(true);
    expect(wave1Ids.some((id) => id.startsWith('p-'))).toBe(true);

    atk.sim.sides[0].queue = [];
    atk.sim.time = atk.sim.siege!.startsAt + SIEGE.wavesS[1]! + 1;
    updateSiege(atk.sim);
    const wave2Ids = atk.sim.sides[0].queue.map((q) => q.pkg.id);
    expect(wave2Ids.length).toBe(5);
    expect(wave2Ids.find((id) => id.endsWith('-truck'))).not.toBe(wave1Ids.find((id) => id.endsWith('-truck')));

    // AI playing side 0 buys packages from both armies over time
    const sim = new Sim(map, 42, ['pl', 'ru']);
    sim.ally = 'nato';
    sim.sides[0].points = 5000;
    const ai0 = new AiCommander(0, 1);
    const bought = new Set<string>();
    for (let i = 0; i < 60; i++) {
      sim.time += 10;
      ai0.update(sim);
      for (const q of sim.sides[0].queue) bought.add(q.pkg.id);
      sim.sides[0].queue = [];
    }
    expect([...bought].some((id) => id.startsWith('p-'))).toBe(true);
    expect([...bought].some((id) => id.startsWith('n-'))).toBe(true);
  });

  it('alternates haul trucks between both western armies deterministically', () => {
    const { sim } = skirmish(map, { seed: 2025, side: 0, factions: ['pl', 'ru'], ally: 'nato', difficulty: 1, kind: 'meeting', bases: true, weather: 'fair' });
    const entries = sim.map.entries.filter((e) => e.side === 0);
    const addSupply = (id: string, x: number, z: number) =>
      sim.depots.push({
        id, kind: 'supply', side: 0, x, y: sim.map.groundY(x, z), z, rotation: 0,
        hp: 160, maxHp: 160, destroyed: false, radius: 9, label: 'Punkt zaopatrzenia',
        knownTo: [true, false], destroyedAt: -1, level: 1, startedAt: 0, readyAt: 0,
      });
    // place near the two separate entry roads so both trucks spawn on the same update
    addSupply('s1', entries[0]!.x + 400, entries[0]!.z);
    addSupply('s2', entries[1]!.x + 400, entries[1]!.z);
    updateHauls(sim, 1);
    const trucks = sim.unitList.filter((u) => u.side === 0 && u.haul).map((u) => u.key).sort();
    expect(trucks).toEqual(['hemtt', 'jelczS']);
  });

  it('passes ally through the Godot bridge protocol, shop and buy command', () => {
    const startWith: StartCommand = { k: 'start', player: 'pl', enemy: 'ru', ally: 'nato', seed: 2025, difficulty: 1, bases: false };
    const bWith = new RemoteBattle(startWith, map);
    const beginWith = parse<Begin>(bWith.take().find((m) => m[0] === MSG.BEGIN)![1]);
    expect(beginWith.ally).toBe('nato');
    expect(beginWith.shop.some((p) => p.id.startsWith('p-'))).toBe(true);
    expect(beginWith.shop.some((p) => p.id.startsWith('n-'))).toBe(true);

    bWith.sim.sides[0].points = 1000;
    bWith.command({ k: 'buy', pkg: 'n-tank' });
    expect(bWith.sim.sides[0].queue.some((q) => q.pkg.id === 'n-tank')).toBe(true);

    // Russian player sees the opponent's ally, while keeping a Russian-only shop
    const startRu: StartCommand = { k: 'start', player: 'ru', enemy: 'pl', ally: 'nato', seed: 2025, difficulty: 1, bases: false };
    const bRu = new RemoteBattle(startRu, map);
    const beginRu = parse<Begin>(bRu.take().find((m) => m[0] === MSG.BEGIN)![1]);
    expect(beginRu.ally).toBe('nato');
    expect(beginRu.shop.every((p) => p.id.startsWith('r-'))).toBe(true);

    // Without ally the field is omitted
    const startSolo: StartCommand = { k: 'start', player: 'pl', enemy: 'ru', seed: 2025, difficulty: 1, bases: false };
    const bSolo = new RemoteBattle(startSolo, map);
    const beginSolo = parse<Begin>(bSolo.take().find((m) => m[0] === MSG.BEGIN)![1]);
    expect('ally' in beginSolo).toBe(false);
    expect(beginSolo.shop.every((p) => p.id.startsWith('p-'))).toBe(true);
  });

  it('identifies unit army with and without ally, including shared keys and both orders', () => {
    const plNato = new Sim(map, 1, ['pl', 'ru']);
    plNato.ally = 'nato';
    expect(armyOf(plNato, 0, 'usInf')).toBe('nato');
    expect(armyOf(plNato, 0, 'usAaInf')).toBe('nato');
    expect(armyOf(plNato, 0, 'usSap')).toBe('nato');
    expect(armyOf(plNato, 0, 'plInf')).toBe('pl');
    expect(armyOf(plNato, 0, 'plAaInf')).toBe('pl');
    expect(armyOf(plNato, 0, 'plSap')).toBe('pl');
    expect(armyOf(plNato, 0, 'ah64')).toBe('pl');
    expect(armyOf(plNato, 0, 't90m')).toBe('pl');
    expect(armyOf(plNato, 1, 'usInf')).toBe('ru');

    const natoPl = new Sim(map, 1, ['nato', 'ru']);
    natoPl.ally = 'pl';
    expect(armyOf(natoPl, 0, 'usInf')).toBe('nato');
    expect(armyOf(natoPl, 0, 'plInf')).toBe('pl');
    expect(armyOf(natoPl, 0, 'ah64')).toBe('nato');
    expect(armyOf(natoPl, 0, 't90m')).toBe('nato');

    const solo = new Sim(map, 1, ['pl', 'ru']);
    expect(armyOf(solo, 0, 'usInf')).toBe('pl');
    expect(armyOf(solo, 0, 'ah64')).toBe('pl');
  });

  it('parses menu choice and formats coalition names and save descriptions', () => {
    expect(parseWestChoice('pl')).toEqual({ main: 'pl', ally: null });
    expect(parseWestChoice('nato')).toEqual({ main: 'nato', ally: null });
    expect(parseWestChoice('pl+nato')).toEqual({ main: 'pl', ally: 'nato' });

    expect(sideName('pl', 'nato')).toBe('Polska i NATO');
    expect(sideName('nato', 'pl')).toBe('Polska i NATO');
    expect(sideName('pl', null)).toBe('Polska');
    expect(sideName('nato', 'nato')).toBe('NATO');
    expect(sideName('ru', 'pl')).toBe('Rosja');

    expect(sideShort('pl', 'nato')).toBe('PL+NATO');
    expect(sideShort('nato', 'pl')).toBe('PL+NATO');
    expect(sideShort('pl')).toBe('PL');
    expect(sideShort('nato')).toBe('NATO');
    expect(sideShort('ru')).toBe('RU');

    const coalition = skirmish(map, { seed: 2025, side: 0, factions: ['pl', 'ru'], ally: 'nato', difficulty: 1, kind: 'meeting', bases: false, weather: 'fair' });
    const cMeta = saveMeta(coalition.sim, 0, 2025, 1, 'normal', undefined, { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 }, 123);
    expect(describeSave(saveGame(coalition.sim, coalition.ai, cMeta))).toContain('Polska i NATO');

    const ruVsCoalition = skirmish(map, { seed: 2025, side: 1, factions: ['pl', 'ru'], ally: 'nato', difficulty: 1, kind: 'meeting', bases: false, weather: 'fair' });
    const rMeta = saveMeta(ruVsCoalition.sim, 1, 2025, 1, 'normal', undefined, { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 }, 123);
    expect(describeSave(saveGame(ruVsCoalition.sim, ruVsCoalition.ai, rMeta))).toContain('Rosja');
    expect(describeSave(saveGame(ruVsCoalition.sim, ruVsCoalition.ai, rMeta))).not.toContain('Polska i NATO');

    const solo = skirmish(map, { seed: 2025, side: 0, factions: ['pl', 'ru'], difficulty: 1, kind: 'meeting', bases: false, weather: 'fair' });
    const sMeta = saveMeta(solo.sim, 0, 2025, 1, 'normal', undefined, { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 }, 123);
    expect(describeSave(saveGame(solo.sim, solo.ai, sMeta))).not.toContain('Polska i NATO');
    expect(describeSave(saveGame(solo.sim, solo.ai, sMeta))).toContain('Polska');
  });

  it('includes both armies in matchUnitKeys without changing single-army results', () => {
    const both = new Set(matchUnitKeys(['pl', 'ru', 'nato']));
    for (const pkg of [...ALLIED_START, ...packagesFor('pl'), ...packagesFor('nato')]) {
      for (const k of [...pkg.units, ...pkg.passengers]) expect(both.has(k), k).toBe(true);
    }
    expect(both.has('jet_west')).toBe(true);
    expect(both.has('jet_east')).toBe(true);

    const plOnly = matchUnitKeys(['pl', 'ru']);
    const expectedPl = new Set<string>(['jet_west', 'jet_east', 'drone_fpv', 'drone_orlan']);
    for (const f of ['pl', 'ru'] as const) {
      for (const pkg of [...packagesFor(f), ...START_FORCE[f]]) {
        for (const k of [...pkg.units, ...pkg.passengers]) expectedPl.add(k);
      }
    }
    expect(new Set(plOnly)).toEqual(expectedPl);
    expect(plOnly.includes('m1a2')).toBe(false);
    expect(plOnly.includes('usInf')).toBe(false);
  });

  it('picks order ack clips from the speaking unit army in both coalition orders', () => {
    const ackClips = (b: RemoteBattle, unitId: number): readonly string[] => {
      b.take();
      b.command({ k: 'click', ids: [unitId], unit: -1, o: [0, 500, 0], d: [0, -1, 0] });
      const msg = b.take().find((m) => m[0] === MSG.MARK);
      expect(msg).toBeDefined();
      return parse<{ ack: { clips: string[] } | null }>(msg![1]).ack!.clips;
    };

    const plNato = new RemoteBattle({ k: 'start', player: 'pl', enemy: 'ru', ally: 'nato', seed: 2025, difficulty: 1, bases: false }, map);
    const begin1 = parse<Begin>(plNato.take().find((m) => m[0] === MSG.BEGIN)![1]);
    expect(begin1.news[0]).toContain('Dowodzisz siłami: Polska i NATO.');
    const us1 = plNato.sim.unitList.find((u) => u.side === 0 && u.key === 'usInf')!;
    const pl1 = plNato.sim.unitList.find((u) => u.side === 0 && u.key === 'plInf')!;
    expect(ackClips(plNato, us1.id).length).toBeGreaterThan(0);
    expect(ackClips(plNato, us1.id).every((c) => c.startsWith('us_'))).toBe(true);
    expect(ackClips(plNato, pl1.id)).toEqual([]);

    const natoPl = new RemoteBattle({ k: 'start', player: 'nato', enemy: 'ru', ally: 'pl', seed: 2025, difficulty: 1, bases: false }, map);
    const begin2 = parse<Begin>(natoPl.take().find((m) => m[0] === MSG.BEGIN)![1]);
    expect(begin2.news[0]).toContain('Dowodzisz siłami: Polska i NATO.');
    const us2 = natoPl.sim.unitList.find((u) => u.side === 0 && u.key === 'usInf')!;
    const pl2 = natoPl.sim.unitList.find((u) => u.side === 0 && u.key === 'plInf')!;
    expect(ackClips(natoPl, us2.id).length).toBeGreaterThan(0);
    expect(ackClips(natoPl, us2.id).every((c) => c.startsWith('us_'))).toBe(true);
    expect(ackClips(natoPl, pl2.id)).toEqual([]);

    const natoSolo = new RemoteBattle({ k: 'start', player: 'nato', enemy: 'ru', seed: 2025, difficulty: 1, bases: false }, map);
    const usSolo = natoSolo.sim.unitList.find((u) => u.side === 0 && u.key === 'usInf')!;
    expect(ackClips(natoSolo, usSolo.id).length).toBeGreaterThan(0);
    expect(ackClips(natoSolo, usSolo.id).every((c) => c.startsWith('us_'))).toBe(true);
  });

  it('sends army on infantry cards and shop items only when a side has an ally', () => {
    const plNato = new RemoteBattle({ k: 'start', player: 'pl', enemy: 'ru', ally: 'nato', seed: 2025, difficulty: 1, bases: false }, map);
    const msgs1 = plNato.take();
    const begin1 = parse<Begin>(msgs1.find((m) => m[0] === MSG.BEGIN)![1]);
    const cards1 = msgs1.filter((m) => m[0] === MSG.CARDS).flatMap((m) => parse<UnitCard[]>(m[1]));
    expect(cards1.find((c) => c.key === 'usInf')?.army).toBe('nato');
    expect(cards1.find((c) => c.key === 'plInf')?.army).toBe('pl');
    expect(cards1.filter((c) => c.cls !== 'infantry').every((c) => !('army' in c))).toBe(true);
    expect(begin1.shop.length).toBe(packagesFor('pl').length + packagesFor('nato').length);
    expect(begin1.shop.slice(0, packagesFor('pl').length).every((p) => p.army === 'pl')).toBe(true);
    expect(begin1.shop.slice(packagesFor('pl').length).every((p) => p.army === 'nato')).toBe(true);

    const natoPl = new RemoteBattle({ k: 'start', player: 'nato', enemy: 'ru', ally: 'pl', seed: 2025, difficulty: 1, bases: false }, map);
    const msgs2 = natoPl.take();
    const begin2 = parse<Begin>(msgs2.find((m) => m[0] === MSG.BEGIN)![1]);
    const cards2 = msgs2.filter((m) => m[0] === MSG.CARDS).flatMap((m) => parse<UnitCard[]>(m[1]));
    expect(cards2.find((c) => c.key === 'usInf')?.army).toBe('nato');
    expect(cards2.find((c) => c.key === 'plInf')?.army).toBe('pl');
    expect(begin2.shop.length).toBe(packagesFor('nato').length + packagesFor('pl').length);
    expect(begin2.shop.slice(0, packagesFor('nato').length).every((p) => p.army === 'nato')).toBe(true);
    expect(begin2.shop.slice(packagesFor('nato').length).every((p) => p.army === 'pl')).toBe(true);

    const solo = new RemoteBattle({ k: 'start', player: 'pl', enemy: 'ru', seed: 2025, difficulty: 1, bases: false }, map);
    const msgsSolo = solo.take();
    const beginSolo = parse<Begin>(msgsSolo.find((m) => m[0] === MSG.BEGIN)![1]);
    const cardsSolo = msgsSolo.filter((m) => m[0] === MSG.CARDS).flatMap((m) => parse<UnitCard[]>(m[1]));
    expect(cardsSolo.length).toBeGreaterThan(0);
    expect(cardsSolo.every((c) => !('army' in c))).toBe(true);
    expect(beginSolo.shop.every((p) => !('army' in p))).toBe(true);

    const ruVs = new RemoteBattle({ k: 'start', player: 'ru', enemy: 'pl', ally: 'nato', seed: 2025, difficulty: 1, bases: false }, map);
    const msgsRu = ruVs.take();
    const beginRu = parse<Begin>(msgsRu.find((m) => m[0] === MSG.BEGIN)![1]);
    const cardsRu = msgsRu.filter((m) => m[0] === MSG.CARDS).flatMap((m) => parse<UnitCard[]>(m[1]));
    expect(cardsRu.every((c) => !('army' in c))).toBe(true);
    expect(beginRu.shop.every((p) => !('army' in p))).toBe(true);
  });
});
