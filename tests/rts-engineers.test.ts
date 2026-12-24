// Minefields, prepared positions and field repairs (sim/engineers.ts).
import { describe, expect, it } from 'vitest';
import { FIELD, packagesFor } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { fieldCorners, groundForWork, insideField, type MineField, orderFieldWork } from '../src/rts/sim/engineers';
import { orderMove } from '../src/rts/sim/orders';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';
import { signatureOf } from '../src/rts/sim/spotting';

const map = new GameMap(2025);
const flat = (() => {
  for (let x = -3000; x <= 3000; x += 50) {
    for (let z = -3000; z <= 3000; z += 50) {
      let ok = true;
      for (let a = -260; a <= 260 && ok; a += 20) for (let b = -100; b <= 100 && ok; b += 20) ok = map.coverAt(x + a, z + b) === 0 && map.slopeAt(x + a, z + b) < 0.25;
      if (ok) return { x, z };
    }
  }
  throw new Error('no open field');
})();

function run(sim: Sim, seconds: number, until?: () => boolean): void {
  for (let i = 0; i < seconds * 30 && !until?.(); i++) {
    sim.step();
    sim.events.length = 0;
  }
}

/** A finished field across the x axis at the middle of the open ground. */
function field(sim: Sim, side: 0 | 1, known = false): MineField {
  const f: MineField = { id: sim.nextId++, side, x: flat.x, z: flat.z, heading: Math.PI / 2, mines: FIELD.mines, knownTo: [side === 0 || known, side === 1 || known] };
  sim.mineFields.push(f);
  return f;
}

describe('engineers', () => {
  it('every faction can buy a squad and a jammer', () => {
    for (const f of ['pl', 'nato', 'ru'] as const) expect(packagesFor(f).filter((p) => p.special).length).toBe(2);
  });

  it('lay a field after walking there, and know only their own', () => {
    const sim = new Sim(map, 3);
    const sq = sim.spawn('plSap', 0, flat.x - 40, flat.z, 0);
    expect(groundForWork(sim, 'mine', flat.x, flat.z)).toBe(true);
    expect(orderFieldWork(sim, [sq], 'mine', flat.x, flat.z, Math.PI / 2)).toBe(sq);
    run(sim, 20);
    expect(sim.mineFields.length).toBe(0);
    run(sim, 120, () => sim.mineFields.length > 0);
    const f = sim.mineFields[0]!;
    expect(f.knownTo).toEqual([true, false]);
    expect(sq.minesLeft).toBe(2);
    expect(sq.orders.length).toBe(0);
    // the front lies across the heading (here along z)
    expect(insideField(f, flat.x, flat.z + 40)).toBe(true);
    expect(insideField(f, flat.x + 40, flat.z)).toBe(false);
    for (const [x, z] of fieldCorners(f)) expect(insideField(f, x, z, 0.01)).toBe(true);
    expect(groundForWork(sim, 'mine', flat.x, flat.z)).toBe(false);
  });

  it('stop enemy tanks, spare their own side and the infantry', () => {
    const cross = (key: 't90m' | 'k2' | 'ruInf', side: 0 | 1, seed: number) => {
      const sim = new Sim(map, seed);
      const f = field(sim, 0);
      const u = sim.spawn(key, side, flat.x - 150, flat.z, Math.PI / 2);
      u.path = [[flat.x + 150, flat.z]];
      u.pathIdx = 0;
      u.orders = [{ kind: 'move', x: flat.x + 150, z: flat.z }];
      run(sim, key === 'ruInf' ? 200 : 60, () => u.x > flat.x + 40 || u.immobilized || !u.alive);
      return { hit: u.immobilized || !u.alive, f };
    };
    let hits = 0;
    for (let s = 0; s < 12; s++) hits += cross('t90m', 1, 40 + s).hit ? 1 : 0;
    // 26 m deep at 0.026 a metre: about every second tank
    expect(hits).toBeGreaterThanOrEqual(3);
    expect(hits).toBeLessThanOrEqual(10);
    expect(cross('k2', 0, 1).hit).toBe(false);
    const inf = cross('ruInf', 1, 2);
    expect(inf.hit).toBe(false);
    expect(inf.f.knownTo[1]).toBe(true);
  }, 30_000);

  it('a known field is driven around', () => {
    const go = (known: boolean) => {
      const sim = new Sim(map, 9);
      const f = field(sim, 0, known);
      const t = sim.spawn('t90m', 1, flat.x - 250, flat.z, Math.PI / 2);
      orderMove(sim, [t], flat.x + 250, flat.z, { fast: true });
      let x = t.x;
      let z = t.z;
      let through = false;
      for (const [qx, qz] of t.path!) {
        for (let k = 0; k <= 50; k++) if (insideField(f, x + ((qx - x) * k) / 50, z + ((qz - z) * k) / 50)) through = true;
        x = qx;
        z = qz;
      }
      return through;
    };
    expect(go(false)).toBe(true);
    expect(go(true)).toBe(false);
  });

  it('find and lift enemy mines', () => {
    const sim = new Sim(map, 4);
    const f = field(sim, 1);
    sim.spawn('plSap', 0, flat.x - 45, flat.z, 0);
    run(sim, 3);
    expect(f.knownTo[0]).toBe(true);
    run(sim, FIELD.mines * FIELD.liftS + 20);
    expect(f.mines).toBe(0);
  });

  it('a prepared position covers and hides the infantry in it', () => {
    const sim = new Sim(map, 6);
    const sq = sim.spawn('ruSap', 1, flat.x, flat.z, 0);
    const before = signatureOf(sim, sq);
    const open = sim.coverProtectionAt(flat.x, flat.z);
    orderFieldWork(sim, [sq], 'dig', flat.x, flat.z, 0);
    run(sim, FIELD.digS + 30, () => sim.works.length > 0);
    expect(sim.works.length).toBe(1);
    expect(sim.coverProtectionAt(flat.x, flat.z)).toBeLessThan(open * 0.5);
    expect(sim.infantryCoverAt(flat.x, flat.z)).toBeGreaterThan(0.9);
    expect(signatureOf(sim, sq)).toBeLessThan(before);
  });

  it('mend a halted vehicle: tracks, then the gun, then part of the hull', () => {
    const sim = new Sim(map, 8);
    const tank = sim.spawn('k2', 0, flat.x, flat.z, 0);
    tank.immobilized = true;
    tank.gunDamaged = true;
    tank.hp = 0.4;
    sim.time = 60;
    run(sim, 30);
    expect(tank.immobilized).toBe(true);
    sim.spawn('plSap', 0, flat.x + 15, flat.z, 0);
    run(sim, FIELD.trackS + 5);
    expect(tank.immobilized).toBe(false);
    expect(tank.gunDamaged).toBe(true);
    run(sim, FIELD.gunS + 20);
    expect(tank.gunDamaged).toBe(false);
    expect(tank.hp).toBeCloseTo(FIELD.hpMax, 1);
  });

  it('fields, positions, flares and the weather survive a save', () => {
    const sim = new Sim(map, 8, ['pl', 'ru']);
    sim.setWeather('night');
    field(sim, 0);
    sim.works.push({ id: sim.nextId++, side: 0, x: flat.x, z: flat.z, heading: 1 });
    sim.flares.push({ x: 1, z: 2, y: 3, born: 0, until: 40 });
    const sq = sim.spawn('plSap', 0, flat.x, flat.z, 0);
    sq.minesLeft = 1;
    const back = loadGame(JSON.parse(JSON.stringify(saveGame(sim, new AiCommander(1, 1), { seed: 2025, side: 0, factions: ['pl', 'ru'] } as never))), map).sim;
    expect(back.weather).toBe('night');
    expect(back.wx.night).toBe(true);
    expect(back.mineFields).toEqual(sim.mineFields);
    expect(back.works).toEqual(sim.works);
    expect(back.flares).toEqual(sim.flares);
    expect(back.unitList[0]!.minesLeft).toBe(1);
  });
});
