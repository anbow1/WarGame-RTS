// The rules as Godot sees them: the battle is the same as without the messages in between, nothing the
// player cannot see goes out, only own units obey, and the program ends together with Godot.

import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SIM_DT, START_FORCE, type Side } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { LAYOUT } from '../src/rts/map/baseLayout';
import { allTreeSites } from '../src/rts/map/treePlacement';
import { type Message, RemoteBattle } from '../src/rts/most/battle';
import { HOUSE_CATALOG, type MapHeader, PROP, PROP_MODELS, roadLane, TREE, TREE_KINDS } from '../src/rts/most/map';
import { type Aim, type Chosen, CLIPS, type Command, type Crew, type HouseDown, MSG, type Panel, PROTOCOL, type StartCommand, STATE, UNIT_FLAG, type UnitCard, type Works } from '../src/rts/most/protocol';
import { AiCommander } from '../src/rts/sim/ai';
import { setupBases } from '../src/rts/sim/base';
import { groundForWork } from '../src/rts/sim/engineers';
import type { Controls } from '../src/rts/sim/hands';
import { orderMove } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';
import { availableOrders } from '../src/rts/ui/orderAvailability';
import { selectionDetail } from '../src/rts/ui/unitDetail';

const START: StartCommand = { k: 'start', player: 'pl', enemy: 'ru', seed: 2025, difficulty: 1, bases: true };
let map: GameMap;
beforeAll(() => {
  map = new GameMap(2025);
});
// the tests here run a minute without a pause: let vitest get its messages through in between
afterEach(() => new Promise<void>((done) => setTimeout(done, 20)));

const parse = <T>(b: Uint8Array) => JSON.parse(new TextDecoder().decode(b)) as T;
const only = (ms: Message[], kind: number) => ms.filter((m) => m[0] === kind).map((m) => m[1]);
const floats = (b: Uint8Array) => new Float32Array(b.slice().buffer);

interface Seen {
  time: number;
  command: number;
  speed: number;
  units: { id: number; x: number; z: number; flags: number }[];
  length: number;
  read: number;
}

function read(b: Uint8Array): Seen {
  const a = floats(b);
  const units = [];
  let o: number = STATE.HEAD;
  for (let i = 0; i < a[4]!; i++, o += STATE.UNIT) units.push({ id: a[o]!, x: a[o + 1]!, z: a[o + 3]!, flags: a[o + 8]! });
  for (let i = 0; i < a[5]!; i++) o += STATE.SQUAD + a[o + 1]! * STATE.MAN;
  o += a[6]! * STATE.SHELL + a[7]! * STATE.DRONE + a[8]! * STATE.JET;
  return { time: a[0]!, command: a[1]!, speed: a[3]!, units, length: a.length, read: o };
}

/** The cursor over a place, seen from straight above. */
const above = (x: number, z: number) => ({ unit: -1, o: [x, 900, z] as [number, number, number], d: [0, -1, 0] as [number, number, number] });

/** The player's hands on the controls of `id`. */
const hand = (id: number, c: Partial<Controls>): Command => ({ k: 'steer', id, drive: 0, turn: 0, climb: 0, o: [0, 0, 0], d: [0, 0, 1], fire: false, lase: false, weapon: 0, ...c });

const run = (b: RemoteBattle, seconds: number) => {
  for (let t = 0; t < seconds; t += SIM_DT * 4) b.advance(SIM_DT * 4);
};

describe('the battle behind the bridge', () => {
  it('is the one the browser version plays', () => {
    const b = new RemoteBattle(START, map);
    const sim = new Sim(map, 2025 * 31 + 7, ['pl', 'ru']);
    sim.playerSide = 0;
    for (const s of [0, 1] as Side[]) START_FORCE[sim.factions[s]].forEach((pkg, i) => sim.spawnPackage(pkg, s, i, Math.floor(i / 2) * 100));
    setupBases(sim);
    const ai = new AiCommander(1, 1);
    const tank = sim.unitList.find((u) => u.key === 'k2')!;
    orderMove(sim, [tank], -1500, 300, { aggressive: true, fast: true });
    b.command({ k: 'point', mode: 'attackMove', ids: [tank.id], ...above(-1500, 300), fast: true });
    run(b, 150);
    while (sim.tick < b.sim.tick) {
      sim.step();
      ai.update(sim);
      sim.events.length = 0;
    }
    expect(b.sim.time).toBeGreaterThan(145);
    expect(b.sim.unitList.map((u) => [u.id, u.x, u.z, u.hp])).toEqual(sim.unitList.map((u) => [u.id, u.x, u.z, u.hp]));
  });

  it('never tells of enemies out of sight', () => {
    const b = new RemoteBattle(START, map);
    b.take();
    const foe = b.sim.unitList.find((u) => u.side === 1 && u.onMap && !u.isAir)!;
    const scout = b.sim.unitList.find((u) => u.side === 0 && u.key === 'k2')!;
    let met = 0;
    const cards = new Set<number>(b.sim.unitList.filter((u) => u.side === 0).map((u) => u.id));
    for (let i = 0; i < 900; i++) {
      // half way through a tank of ours turns up next to an enemy
      if (i === 300) Object.assign(scout, { x: foe.x - 400, z: foe.z, prevX: foe.x - 400, prevZ: foe.z });
      b.advance(SIM_DT);
      const ms = b.take();
      for (const c of only(ms, MSG.CARDS)) for (const u of parse<UnitCard[]>(c)) cards.add(u.id);
      for (const s of only(ms, MSG.STATE)) {
        const st = read(s);
        expect(st.read).toBe(st.length);
        for (const { id, flags } of st.units) {
          const u = b.sim.units.get(id)!;
          expect(cards.has(id)).toBe(true);
          if (u.side === 0) continue;
          met++;
          if (flags & UNIT_FLAG.ALIVE) expect(u.visibleTo[0]).toBe(true);
        }
        const hidden = b.sim.unitList.filter((u) => u.side === 1 && u.alive && !u.visibleTo[0]).map((u) => u.id);
        expect(st.units.filter((u) => hidden.includes(u.id))).toEqual([]);
      }
      for (const e of only(ms, MSG.EVENTS)) {
        for (const ev of parse<{ t: string; unitId?: number; side?: number }[]>(e)) {
          if (ev.t === 'message') expect(ev.side).toBe(0);
          if (ev.t === 'shot') expect(cards.has(ev.unitId!)).toBe(true);
        }
      }
      for (const p of only(ms, MSG.PANEL)) for (const d of parse<Panel>(p).depots) expect(d.side === 0 || b.sim.depots.find((x) => x.id === d.id)!.knownTo[0]).toBe(true);
    }
    expect(met).toBeGreaterThan(0);
  });

  it('shows men who live: every one of a squad near his place, not all in step, and the fallen where they fell', () => {
    const b = new RemoteBattle({ ...START, bases: false }, map);
    const squad = b.sim.spawn('plInf', 0, 0, 0, 0);
    const men = () => {
      const a = new Float32Array(only(b.take(), MSG.STATE).at(-1)!.slice().buffer);
      let o: number = STATE.HEAD + a[4]! * STATE.UNIT;
      for (let i = 0; i < a[5]!; i++, o += STATE.SQUAD + a[o + 1]! * STATE.MAN) {
        if (a[o] !== squad.id) continue;
        return Array.from({ length: a[o + 1]! }, (_, k) => {
          const [x, z, yaw, clip, t] = a.subarray(o + STATE.SQUAD + k * STATE.MAN) as unknown as [number, number, number, number, number];
          return { x: squad.x + x, z: squad.z + z, yaw, clip: CLIPS[clip], t };
        });
      }
      return [];
    };
    run(b, 3);
    const still = men();
    expect(still.length).toBe(squad.soldiers.length);
    for (const m of still) expect(Math.hypot(m.x - squad.x, m.z - squad.z)).toBeLessThan(30);
    expect(new Set(still.map((m) => `${m.clip} ${m.t.toFixed(1)}`)).size).toBeGreaterThan(3);
    b.command({ k: 'point', mode: 'attackMove', ids: [squad.id], ...above(200, 0), fast: true });
    run(b, 8);
    expect(men().filter((m) => /^(run|sprint|walk|creep)/.test(m.clip!)).length).toBeGreaterThan(squad.soldiers.length / 2);
    squad.soldiers[0]!.alive = false;
    run(b, 0.1);
    const fell = men()[0]!;
    expect(fell.clip).toMatch(/^die/);
    run(b, 5);
    const lies = men()[0]!;
    expect(lies.clip).toBe(fell.clip);
    expect(Math.hypot(lies.x - fell.x, lies.z - fell.z)).toBeLessThan(0.05);
    expect(lies.t).toBeGreaterThan(4);
  });

  it('tells of raised guns, open ramps and wrecks', () => {
    const b = new RemoteBattle({ ...START, bases: false }, map);
    const { sim } = b;
    const gun = sim.spawn('krab', 0, -1500, 0, 0);
    const carrier = sim.unitList.find((u) => u.side === 0 && u.passengers.length > 0 && u.key === 'borsuk')!;
    const tank = sim.unitList.find((u) => u.side === 0 && u.key === 'k2')!;
    const heli = sim.spawn('ah64', 0, -1600, 0, 0);
    const row = (id: number) => {
      const a = new Float32Array(only(b.take(), MSG.STATE).at(-1)!.slice().buffer);
      for (let i = 0; i < a[4]!; i++) if (a[STATE.HEAD + i * STATE.UNIT] === id) return a.slice(STATE.HEAD + i * STATE.UNIT);
      throw new Error('unit not told of');
    };
    run(b, 0.2);
    expect(row(gun.id)[9]).toBe(0);
    gun.orders = [{ kind: 'fire', x: 3000, z: 0 } as (typeof gun.orders)[number]];
    b.command({ k: 'unload', ids: [carrier.id] });
    run(b, 2);
    expect(row(gun.id)[9]).toBeGreaterThan(0.5);
    let open = 0;
    for (let i = 0; i < 5; i++) {
      run(b, 1);
      open = Math.max(open, row(carrier.id)[10]!);
    }
    expect(open).toBeGreaterThan(0.9);
    run(b, 0.1);
    expect(row(heli.id)[8]! & UNIT_FLAG.AIRBORNE).toBe(heli.altitude > 0.5 ? UNIT_FLAG.AIRBORNE : 0);
    tank.alive = false;
    tank.hp = -0.5;
    run(b, 0.1);
    expect(row(tank.id)[8]! & (UNIT_FLAG.ALIVE | UNIT_FLAG.BLOWN)).toBe(UNIT_FLAG.BLOWN);
  });

  it('tells once of a house that came down, with its rubble', () => {
    const b = new RemoteBattle(START, map);
    b.take();
    b.sim.buildings[3]!.wrecked = true;
    const told: HouseDown[] = [];
    for (let i = 0; i < 5; i++) {
      b.advance(SIM_DT);
      for (const e of only(b.take(), MSG.EVENTS)) told.push(...parse<HouseDown[]>(e).filter((v) => v.t === 'houseDown'));
    }
    expect(told.length).toBe(1);
    const h = map.buildings[3]!;
    expect(told[0]!.index).toBe(3);
    expect(told[0]!.pieces.length).toBeGreaterThan(3);
    for (const [, x, , z] of told[0]!.pieces) expect(Math.hypot(x - h.x, z - h.z)).toBeLessThan(Math.hypot(h.w, h.d) / 2 + 4);
  });

  it('tells of what is heard, of smoke, flares and rockets, and nothing of it from enemies out of sight', () => {
    const b = new RemoteBattle({ ...START, bases: false }, map);
    const { sim } = b;
    type Told = { t: string; x: number; z: number; cues?: [string, number, number][]; r?: number; life?: number };
    const events = () => only(b.take(), MSG.EVENTS).flatMap((e) => parse<Told[]>(e));
    const mine = sim.unitList.find((u) => u.side === 0 && u.key === 'k2')!;
    const foe = sim.unitList.find((u) => u.side === 1 && u.onMap && !u.isAir)!;
    b.take();
    const shot = (u: typeof mine) => ({ t: 'shot' as const, x: u.x, y: 3, z: u.z, kind: 'gun' as const, side: u.side, unitId: u.id });
    sim.events.push(shot(mine), shot(foe), { t: 'impact', x: 10, y: 3, z: 20, size: 3, water: false });
    sim.smokes.push({ x: 5, y: 1, z: 6, radius: 20, until: sim.time + 40 } as (typeof sim.smokes)[number]);
    b.advance(SIM_DT);
    const told = events();
    const shots = told.filter((e) => e.t === 'shot');
    expect(shots.length).toBe(1);
    expect(shots[0]).toMatchObject({ x: mine.x, cues: [['gun', 1, 1]] });
    expect(told.find((e) => e.t === 'impact')!.cues![0]![0]).toBe('shell');
    const cloud = told.filter((e) => e.t === 'cloud');
    expect(cloud.length).toBe(1);
    expect(cloud[0]!.life).toBeGreaterThan(38);
    b.advance(SIM_DT);
    expect(events().filter((e) => e.t === 'cloud')).toEqual([]);
  });

  it('mixes the steady sounds only for a player who listens, and units answer orders', () => {
    const b = new RemoteBattle({ ...START, bases: false }, map);
    b.take();
    run(b, 1);
    expect(only(b.take(), MSG.MIX)).toEqual([]);
    const mine = b.sim.unitList.find((u) => u.side === 0 && u.key === 'k2')!;
    b.command({ k: 'ear', x: mine.x, z: mine.z, h: 40 });
    run(b, 1);
    const mixes = only(b.take(), MSG.MIX).map((m) => parse<Record<string, { gain: number; rate: number }>>(m));
    expect(mixes.length).toBeGreaterThan(3);
    expect(mixes.length).toBeLessThan(9);
    expect(mixes[0]!.tank!.gain).toBeGreaterThan(0);
    b.command({ k: 'point', mode: 'attackMove', ids: [mine.id], ...above(0, 0), fast: true });
    expect(parse<{ ack: { speech: string; clips: string[] } }>(only(b.take(), MSG.MARK)[0]!).ack.speech).not.toBe('');
  });

  it('obeys only for the player’s own units, and a click finds the ground or a house', () => {
    const b = new RemoteBattle({ ...START, bases: false }, map);
    const { sim } = b;
    const mine = sim.unitList.find((u) => u.side === 0 && u.key === 'k2')!;
    const foe = sim.unitList.find((u) => u.side === 1 && u.onMap)!;
    b.take();
    const down: [number, number, number] = [0, -1, 0];
    const g: [number, number, number] = [mine.x + 200, 500, mine.z + 60];
    b.command({ k: 'click', ids: [foe.id], unit: -1, o: g, d: down });
    b.command({ k: 'stop', ids: [foe.id, 99999] });
    b.command({ k: 'take', ids: [foe.id] });
    b.command(hand(foe.id, { fire: true }));
    expect(foe.orders).toEqual([]);
    expect(sim.hands).toBeNull();
    expect(only(b.take(), MSG.MARK)).toEqual([]);

    const group = sim.unitList.filter((u) => u.groupId === mine.groupId && u.side === 0).map((u) => u.id);
    b.command({ k: 'click', ids: group, unit: -1, o: g, d: down, fast: true, n: 7 });
    expect(parse(only(b.take(), MSG.MARK)[0]!)).toMatchObject({ kind: 'run' });
    b.advance(SIM_DT);
    expect(read(only(b.take(), MSG.STATE)[0]!).command).toBe(7);
    const x0 = mine.x;
    run(b, 12);
    expect(Math.abs(mine.x - x0)).toBeGreaterThan(20);

    const squad = sim.spawn('plInf', 0, 0, 0, 0);
    const house = map.buildings.findIndex((h) => h.kind === 0);
    const h = map.buildings[house]!;
    b.command({ k: 'click', ids: [squad.id], unit: -1, o: [h.x, 500, h.z], d: down });
    expect(squad.orders[0]).toMatchObject({ kind: 'garrison', targetId: house });
  });

  it('gives the player the controls of one unit, tells its crew’s view, and takes them back', () => {
    const b = new RemoteBattle(START, map);
    const mine = b.sim.unitList.find((u) => u.side === 0 && u.key === 'k2')!;
    const foe = b.sim.unitList.find((u) => u.side === 1)!;
    const crew = () => only(b.take(), MSG.CREW).map((m) => parse<Crew | null>(m));
    b.command({ k: 'take', ids: [foe.id] });
    b.command(hand(mine.id, { drive: 1 }));
    b.advance(SIM_DT);
    expect(crew()).toEqual([]);
    expect(b.sim.hands).toBeNull();

    b.command({ k: 'speed', v: 4 });
    b.command({ k: 'take', ids: [mine.id] });
    expect(crew()[0]).toMatchObject({ id: mine.id, kind: 'tank', weapons: [['K279', 24], ['K280', 16]].map(() => expect.any(Array)) });
    b.command(hand(foe.id, { drive: 1 }));
    expect(b.sim.hands!.drive).toBe(0);
    const x0 = mine.x;
    for (let i = 0; i < 30; i++) {
      b.command(hand(mine.id, { drive: 1 }));
      b.advance(1 / 30);
    }
    expect(b.sim.time).toBeLessThan(1.2);
    expect(Math.hypot(mine.speed, mine.x - x0)).toBeGreaterThan(1);
    const told = crew();
    expect(told.length).toBeGreaterThan(20);
    expect(told.at(-1)!.speed).toBeGreaterThan(1);
    b.command({ k: 'release' });
    expect(crew()).toEqual([null]);
    b.advance(1 / 30);
    expect(crew()).toEqual([]);
    expect(b.sim.hands).toBeNull();
  });

  it('stops for a pause, still takes orders, and goes at the asked speed', () => {
    const b = new RemoteBattle(START, map);
    b.take();
    b.command({ k: 'pause', on: true });
    b.advance(0.2);
    expect(b.sim.tick).toBe(0);
    expect(read(only(b.take(), MSG.STATE).at(-1)!).speed).toBe(0);
    b.sim.sides[0].points = 1000;
    b.command({ k: 'buy', pkg: 'p-tank' });
    const panel = parse<Panel>(only(b.take(), MSG.PANEL)[0]!);
    expect(panel.points).toBe(1000 - 495);
    expect(panel.queue.length).toBe(1);
    b.command({ k: 'pause', on: false });
    b.command({ k: 'speed', v: 2 });
    for (let i = 0; i < 30; i++) b.advance(1 / 30);
    expect(b.sim.time).toBeGreaterThan(1.9);
    expect(b.sim.time).toBeLessThan(2.1);
  });
});

describe('the panels behind the bridge', () => {
  const start = (more: Partial<StartCommand> = {}) => {
    const b = new RemoteBattle({ ...START, ...more }, map);
    b.take();
    const last = <T>(kind: number) => {
      const all = only(b.take(), kind);
      return all.length > 0 ? parse<T>(all.at(-1)!) : null;
    };
    const news = () => b.sim.events.flatMap((e) => (e.t === 'message' && e.side === b.side ? [e.text] : []));
    return { b, sim: b.sim, last, news };
  };

  it('offers the orders and words of the browser for whom the player has chosen', () => {
    const { b, sim, last } = start({ bases: false });
    const tanks = sim.unitList.filter((u) => u.side === 0 && u.key === 'k2').map((u) => u.id);
    b.command({ k: 'select', ids: tanks });
    const two = last<Chosen>(MSG.CHOSEN)!;
    // the same, and one of them can be taken over
    expect(new Set(two.orders)).toEqual(new Set([...availableOrders(tanks.map((id) => sim.units.get(id)!)), 'take']));
    expect(two.detail).toEqual(selectionDetail(sim, 0, tanks.map((id) => sim.units.get(id)!), undefined));
    expect(two.ranges.length).toBe(1);
    // the unit bar knows everyone in it by name, also those still inside a vehicle
    const fresh = new RemoteBattle({ ...START, bases: false }, map);
    run(fresh, 0.4);
    const out = fresh.take();
    const named = new Set(only(out, MSG.CARDS).flatMap((m) => parse<UnitCard[]>(m)).map((c) => c.id));
    const bar = parse<Panel>(only(out, MSG.PANEL).at(-1)!).own;
    expect(bar.some((u) => !u.on)).toBe(true);
    expect(bar.every((u) => named.has(u.id))).toBe(true);
    b.command({ k: 'shape', ids: tanks, shape: 'wedge' });
    expect(last<Chosen>(MSG.CHOSEN)!.shape).toBe('wedge');
    b.command({ k: 'disband', ids: tanks });
    expect(last<Chosen>(MSG.CHOSEN)!.orders).not.toContain('wedge');
    b.command({ k: 'group', ids: tanks });
    expect(last<Chosen>(MSG.CHOSEN)!.orders).toContain('wedge');
    const from = sim.units.get(tanks[0]!)!;
    b.command({ k: 'front', ids: tanks, a: [from.x + 300, from.z], b: [from.x + 300, from.z + 200] });
    expect(last<Chosen>(MSG.CHOSEN)!.paths.length).toBeGreaterThan(0);

    // of an enemy only what is seen, and nothing once he is out of sight
    const foe = sim.unitList.find((u) => u.side === 1 && u.onMap)!;
    b.command({ k: 'select', ids: [foe.id] });
    expect(last<Chosen>(MSG.CHOSEN)).toMatchObject({ ids: [], detail: null, orders: [] });
    foe.visibleTo[0] = true;
    b.command({ k: 'select', ids: [foe.id] });
    const seen = last<Chosen>(MSG.CHOSEN)!;
    expect(seen.detail!.title).toContain('nieprzyjaciel');
    expect(seen.detail!.lines).toEqual([]);
    expect(seen.orders).toEqual([]);
  });

  it('builds the base: tells where, how long and what is missing, and shows it growing', () => {
    const { b, sim, last, news } = start();
    const hq = sim.depots.find((d) => d.kind === 'hq' && d.side === 0)!;
    b.command({ k: 'aim', q: 5, mode: 'build', build: 'supply', ids: [], ...above(hq.x + 60, hq.z) });
    const aim = last<Aim>(MSG.AIM)!;
    expect(aim.q).toBe(5);
    expect(aim.land!.cells.length).toBeGreaterThan(20);
    const { cell, cells } = aim.land!;
    const [x, z] = [(cells[0]! + 0.5) * cell, (cells[1]! + 0.5) * cell];
    b.command({ k: 'aim', q: 6, mode: 'build', build: 'supply', ids: [], ...above(x, z) });
    const good = last<Aim>(MSG.AIM)!;
    expect(good.ok).toBe(true);
    expect(good.land).toBeUndefined();
    sim.sides[0].points = 0;
    b.command({ k: 'point', mode: 'build', build: 'supply', ids: [], ...above(x, z) });
    expect(sim.depots.filter((d) => d.kind === 'supply').length).toBe(0);
    sim.sides[0].points = 1000;
    b.command({ k: 'point', mode: 'build', build: 'supply', ids: [], ...above(0, 0) });
    expect(news()).toContain('Tu nie można budować: wybierz podświetlony teren');
    b.command({ k: 'point', mode: 'build', build: 'supply', ids: [], ...above(x, z) });
    b.command({ k: 'stage' });
    run(b, 0.4);
    const p = last<Panel>(MSG.PANEL)!;
    expect(p.base!.up).toMatchObject({ off: true, note: 'najpierw zaopatrzenie lub koszary' });
    const site = p.depots.find((d) => d.kind === 'supply')!;
    expect(site.parts).toMatch(/^g+$/);
    expect(site.parts.length).toBe(LAYOUT.supply.length);
    const d = sim.depots.find((o) => o.kind === 'supply')!;
    d.readyAt = sim.time;
    run(b, 0.4);
    b.command({ k: 'stage' });
    run(b, 0.4);
    const after = last<Panel>(MSG.PANEL)!;
    expect(after.depots.find((o) => o.kind === 'supply')!.parts).toMatch(/^r+$/);
    expect(after.base!.up.title).toMatch(/^Budowa trwa/);
    expect(after.depots.every((o) => o.side === 0)).toBe(true);
  });

  it('calls support, drones and engineers to a place', () => {
    const { b, sim, last, news } = start({ bases: false });
    sim.airstrikes.length = 0;
    sim.sides[0].airReadyAt = 0;
    sim.sides[0].points = 1000;
    b.command({ k: 'point', mode: 'airstrike', ids: [], ...above(0, 0) });
    expect(sim.airstrikes.length).toBeGreaterThan(0);
    b.command({ k: 'point', mode: 'reconMission', ids: [], ...above(0, 0) });
    b.command({ k: 'point', mode: 'rally', ids: [], ...above(-1000, 50) });
    const squad = sim.unitList.find((u) => u.side === 0 && u.onMap && u.isInfantry && u.fpvDrones > 0) ?? sim.spawn('plInf', 0, -1000, 0, 0);
    b.command({ k: 'point', mode: 'droneFpv', ids: [squad.id], ...above(squad.x + 5600, squad.z) });
    expect(news().some((t) => t.startsWith('Poza zasięgiem drona FPV'))).toBe(true);
    b.command({ k: 'point', mode: 'droneFpv', ids: [squad.id], ...above(squad.x + 800, squad.z) });
    run(b, 0.4);
    const p = last<Panel>(MSG.PANEL)!;
    expect(p.recon).toBe(sim.sides[0].reconMissions);
    expect(p.drones.length).toBe(2);
    expect(p.rally).toEqual([-1000, 50]);
    expect(p.air.length).toBe(1);
    expect(p.air[0]!.off).toBe(true);

    const eng = sim.spawn('plSap', 0, -1000, 0, 0);
    const spot = [40, 80, 120, 160].flatMap((d) => [-60, 0, 60].map((z) => [-1000 + d, z] as const)).find(([x, z]) => groundForWork(sim, 'mine', x, z))!;
    b.command({ k: 'aim', q: 1, mode: 'layMines', ids: [eng.id], ...above(...spot) });
    const aim = last<Aim>(MSG.AIM)!;
    expect(aim).toMatchObject({ ok: true });
    expect(aim.corners.length).toBe(4);
    b.command({ k: 'point', mode: 'layMines', ids: [eng.id], ...above(...spot) });
    b.command({ k: 'select', ids: [eng.id] });
    expect(last<Chosen>(MSG.CHOSEN)!.jobs[0]).toMatchObject({ mine: true });
    sim.mineFields.push({ id: 90001, side: 0, x: 0, z: 0, heading: 0, mines: 5, knownTo: [true, false] }, { id: 90002, side: 1, x: 200, z: 0, heading: 0, mines: 5, knownTo: [false, true] });
    run(b, 0.4);
    const works = last<Works>(MSG.WORKS)!;
    expect(works.fields.map((f) => f.id)).toEqual([90001]);
    expect(works.fields[0]!.mines.length).toBe(5);
    run(b, 0.4);
    expect(last<Works>(MSG.WORKS)).toBeNull();
  });

  it('plays the defence and the attack, and tells how they stand', () => {
    for (const kind of ['defend', 'attack'] as const) {
      const { b, sim, last } = start({ kind });
      run(b, 0.4);
      const p = last<Panel>(MSG.PANEL)!;
      // the defender has had time to build his up
      expect(p.base!.stage).toBe(kind === 'defend' ? 'baza ogniowa' : 'obóz');
      expect(p.siege!.defended.length).toBe(3);
      expect(p.siege!.attacker).toBe(kind === 'attack' ? 0 : 1);
      expect(p.siege!.startsIn > 0).toBe(kind === 'defend');
      expect(p.own.length).toBeGreaterThan(5);
      expect(sim.siege).not.toBeNull();
      const bare = start({ kind, bases: false });
      run(bare.b, 0.4);
      expect(bare.last<Panel>(MSG.PANEL)!.base).toBeNull();
    }
  });
});

describe('the map message', () => {
  it('gives every building a model the Godot version has, and keeps small things off the roads', () => {
    const m = only(new RemoteBattle(START, map).take(), MSG.MAP)[0]!;
    const n = new DataView(m.buffer, m.byteOffset).getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(m.subarray(4, 4 + n))) as MapHeader;
    expect(head.houses.map((h) => h[0])).toEqual(map.buildings.map((_, i) => i));
    const known = new Set([...HOUSE_CATALOG.map((v) => v.name), 'church_pl']);
    for (const h of head.houses) expect(known.has(h[8])).toBe(true);
    const at = 4 + n + head.parts.props!.at;
    const things = floats(m.subarray(at, at + head.parts.props!.bytes));
    expect(things.length % PROP).toBe(0);
    expect(things.length / PROP).toBeGreaterThan(1000);
    const first = PROP_MODELS.findIndex((f) => f.startsWith('cars/'));
    for (let i = 0; i < things.length; i += PROP) {
      const [model, x, y, z] = things.subarray(i, i + 4) as unknown as [number, number, number, number];
      expect(PROP_MODELS[model]).toBeDefined();
      expect(Math.abs(y - map.heightAt(x, z))).toBeLessThan(0.01);
      if (model < first) expect(map.buildingAt(x, z, 0)).toBe(-1);
    }
  });

  it('knows the two sides of a road apart', () => {
    const N = 2048;
    const lane = roadLane(map, N);
    const texel = 8192 / N;
    const side = (x: number, z: number) => (lane[(Math.floor((z + 4096) / texel) * N + Math.floor((x + 4096) / texel)) * 2]! - 128) / 127 * 8;
    let checked = 0;
    for (const road of map.roads.slice(0, map.streetStart)) {
      for (let k = 1; k < road.length; k += 7) {
        const [ax, az] = road[k - 1]!;
        const [bx, bz] = road[k]!;
        const len = Math.hypot(bx - ax, bz - az);
        const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
        const [px, pz] = [((bz - az) / len) * 6, (-(bx - ax) / len) * 6];
        const alone = map.roads.every((o) => o === road || o.every(([x, z]) => Math.hypot(x - mx, z - mz) > 60));
        if (len < 8 || !alone) continue;
        checked++;
        expect(side(mx + px, mz + pz)).toBeGreaterThan(2);
        expect(side(mx - px, mz - pz)).toBeLessThan(-2);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('carries the heights and exactly the trees that hide units', () => {
    const m = only(new RemoteBattle(START, map).take(), MSG.MAP)[0]!;
    const size = new DataView(m.buffer, m.byteOffset).getUint32(0, true);
    const h = parse<MapHeader>(m.subarray(4, 4 + size));
    const data = m.subarray(4 + size);
    const part = (n: string) => data.slice(h.parts[n]!.at, h.parts[n]!.at + h.parts[n]!.bytes);
    expect(new Float32Array(part('heights').buffer)).toEqual(map.heights);
    expect(part('cover')).toEqual(map.cover);
    const trees = TREE_KINDS.reduce((n, k) => n + h.parts[`trees_${k}`]!.bytes / 4 / TREE, 0);
    expect(trees).toBe(allTreeSites(map).length);
    expect(h.buildings.length).toBe(map.buildings.length);
  });
});

describe('the program', () => {
  it('greets, starts a battle, and ends when Godot is gone', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'most-'));
    try {
      const file = join(dir, 'zasady.cjs');
      await build({ entryPoints: ['src/rts/most/server.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: file, logLevel: 'error' });
      const p = spawn('node', [file]);
      const kinds = new Set<number>();
      let hello = '';
      let buf = new Uint8Array(0);
      let parts: Uint8Array[] = [];
      let have = 0;
      let need = 5;
      const seen = new Promise<void>((done) => p.stdout.on('data', (d: Uint8Array) => {
        parts.push(d);
        have += d.length;
        // the map is tens of megabytes in small pieces: put them together only once a message is whole
        if (have < need) return;
        buf = new Uint8Array(have);
        let at = 0;
        for (const q of parts) {
          buf.set(q, at);
          at += q.length;
        }
        for (need = 5; buf.length >= 5; need = 5) {
          const n = new DataView(buf.buffer, buf.byteOffset).getUint32(0, true);
          if (buf.length < 5 + n) {
            need = 5 + n;
            break;
          }
          if (buf[4] === MSG.HELLO) hello = new TextDecoder().decode(buf.subarray(5, 5 + n));
          kinds.add(buf[4]!);
          buf = buf.subarray(5 + n);
          if (kinds.has(MSG.PANEL) && kinds.has(MSG.STATE)) done();
        }
        parts = [buf];
        have = buf.length;
      }));
      p.stdin.write(`${JSON.stringify(START)}\n`);
      await seen;
      expect(JSON.parse(hello)).toMatchObject({ protocol: PROTOCOL });
      expect(kinds.has(MSG.MAP) && kinds.has(MSG.CARDS)).toBe(true);
      const ended = new Promise<number | null>((done) => p.on('exit', done));
      p.stdin.end();
      expect(await ended).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});
