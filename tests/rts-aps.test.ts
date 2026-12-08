import { describe, expect, it } from 'vitest';
import { SPEC, type Round, type UnitKey } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { Projectile, updateProjectiles } from '../src/rts/sim/projectiles';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(2025);

function roundOf(unit: UnitKey, weapon: string): Round {
  const w = SPEC[unit].weapons.find((x) => x.name.includes(weapon));
  if (!w?.round) throw new Error(`no ${weapon} on ${unit}`);
  return w.round;
}

const KORNET = roundOf('bmp2m', 'Kornet');
const JAVELIN = roundOf('usInf', 'Javelin');
const RPG = roundOf('ruInf', 'RPG');
const SABOT = roundOf('t90m', '125 mm');

/** Fires `round` from 60 m west straight at a tank at the origin of an open spot, `n` times; returns the sim and tank. */
function volley(key: UnitKey, round: Round, n: number, seed: number): { sim: Sim; tank: ReturnType<Sim['spawn']>; aps: number; hits: number } {
  const sim = new Sim(map, seed);
  const x = 0;
  const z = 0;
  const tank = sim.spawn(key, 0, x, z, 0);
  sim.step();
  sim.events.length = 0;
  let aps = 0;
  let hits = 0;
  for (let i = 0; i < n; i++) {
    const v = round.v0;
    const p = new Projectile(sim.nextId++, round, 9999, 1, x - 60, tank.y + tank.spec.size.hullH * 0.5, z, v, 0, 0, tank.id, false, 1e9);
    sim.projectiles.push(p);
    for (let t = 0; t < 30 * 4 && sim.projectiles.length > 0; t++) {
      updateProjectiles(sim, 1 / 30);
      for (const e of sim.events) {
        if (e.t === 'aps') aps++;
        if (e.t === 'hit') hits++;
      }
      sim.events.length = 0;
    }
  }
  return { sim, tank, aps, hits };
}

describe('active protection (ASOP)', () => {
  it('only the chosen tanks carry it', () => {
    for (const k of ['m1a2', 'm1a2pl', 'k2'] as const) expect(SPEC[k].aps?.charges).toBeGreaterThan(0);
    for (const k of ['borsuk', 'rosomak', 'm2a4', 't72b3m', 't90m', 'bmp2m'] as const) expect(SPEC[k].aps).toBeUndefined();
  });

  it('a missile at an ASOP tank is intercepted with the given chance and costs one charge', () => {
    let intercepted = 0;
    let tries = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const r = volley('k2', KORNET, 1, seed);
      tries++;
      if (r.aps === 1) {
        intercepted++;
        expect(r.tank.apsLeft).toBe(SPEC.k2.aps!.charges - 1);
      } else expect(r.tank.apsLeft).toBe(SPEC.k2.aps!.charges);
    }
    expect(intercepted / tries).toBeGreaterThan(SPEC.k2.aps!.chance - 0.2);
    expect(intercepted).toBeLessThan(tries);
  });

  it('an intercepted round does not hit the tank, and charges run out', () => {
    // with no charge left every missile reaches the hull
    const sim2 = new Sim(map, 4);
    const tank = sim2.spawn('m1a2', 0, 0, 0, 0);
    tank.apsLeft = 0;
    sim2.step();
    sim2.events.length = 0;
    const p = new Projectile(sim2.nextId++, KORNET, 9999, 1, -60, tank.y + 0.7, 0, KORNET.v0, 0, 0, tank.id, false, 1e9);
    sim2.projectiles.push(p);
    let aps = 0;
    let hit = 0;
    for (let i = 0; i < 120; i++) {
      updateProjectiles(sim2, 1 / 30);
      for (const e of sim2.events) {
        if (e.t === 'aps') aps++;
        if (e.t === 'hit') hit++;
      }
      sim2.events.length = 0;
    }
    expect(aps).toBe(0);
    expect(hit).toBe(1);
  });

  it('rocket grenades are intercepted too', () => {
    const total = Array.from({ length: 30 }, (_, i) => volley('k2', RPG, 1, 100 + i).aps).reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(10);
  });

  it('kinetic rounds are never intercepted', () => {
    const r = volley('k2', SABOT, 1, 5);
    expect(r.aps).toBe(0);
    expect(r.tank.apsLeft).toBe(SPEC.k2.aps!.charges);
  });

  it('top-attack missiles are never intercepted', () => {
    expect(JAVELIN.topAttack).toBe(true);
    for (let seed = 1; seed <= 20; seed++) expect(volley('k2', JAVELIN, 1, seed).aps).toBe(0);
  });

  it('a vehicle without ASOP is never intercepting', () => {
    expect(volley('t72b3m', KORNET, 1, 7).aps).toBe(0);
  });

  it('suppresses infantry near the burst and logs a message', () => {
    for (let seed = 1; seed < 40; seed++) {
      const sim = new Sim(map, seed);
      const tank = sim.spawn('k2', 0, 0, 0, 0);
      const inf = sim.spawn('plInf', 0, -8, 6, 0);
      sim.step();
      sim.events.length = 0;
      sim.projectiles.push(new Projectile(sim.nextId++, KORNET, 9999, 1, -60, tank.y + 0.7, 0, KORNET.v0, 0, 0, tank.id, false, 1e9));
      for (let i = 0; i < 60; i++) updateProjectiles(sim, 1 / 30);
      if (!sim.events.some((e) => e.t === 'aps')) continue;
      expect(inf.suppression).toBeGreaterThan(0);
      expect(sim.events.some((e) => e.t === 'message' && e.text.includes('ASOP'))).toBe(true);
      return;
    }
    throw new Error('never intercepted');
  });

  it('charges are restored by a supply vehicle', () => {
    const sim = new Sim(map, 9);
    const tank = sim.spawn('m1a2', 0, 0, 0, 0);
    sim.spawn('hemtt', 0, 10, 0, 0);
    tank.apsLeft = 0;
    for (let i = 0; i < 30 * 120; i++) {
      sim.step();
      sim.events.length = 0;
    }
    expect(tank.apsLeft).toBeGreaterThan(0);
  });
});
