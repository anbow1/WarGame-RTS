import { describe, expect, it } from 'vitest';
import { SPEC, WATER_LEVEL_M, type Round, type UnitKey } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { launchFpvDrone } from '../src/rts/sim/drones';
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
  it('only the chosen tanks carry it, each with 2 charges', () => {
    for (const k of ['m1a2', 'm1a2pl', 'k2'] as const) expect(SPEC[k].aps?.charges).toBe(2);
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

  it('intercepts a shallow-diving FPV drone on an ASOP tank and consumes one charge', () => {
    let intercepted = 0;
    let passed = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const sim = new Sim(map, seed);
      const tank = sim.spawn('k2', 0, 0, 0, 0);
      tank.holdFire = true;
      const squad = sim.spawn('ruInf', 1, -200, 0, 0);
      squad.holdFire = true;
      sim.step();
      tank.visibleTo[1] = true;
      sim.events.length = 0;
      const d = launchFpvDrone(sim, squad, tank.x, tank.z, tank.id)!;
      expect(d).not.toBeNull();
      // place FPV just before terminal dive (~18° angle)
      d.x = d.prevX = tank.x - 80;
      d.z = d.prevZ = tank.z;
      d.y = d.prevY = Math.max(map.heightAt(d.x, d.z), WATER_LEVEL_M) + 28;
      let sawAps = false;
      let ownerMsg = false;
      let attackerMsg = false;
      for (let t = 0; t < 120 && !d.done; t++) {
        sim.step();
        for (const e of sim.events) {
          if (e.t === 'aps') sawAps = true;
          if (e.t === 'message' && e.side === 0 && e.text === 'ASOP przechwycił drona') ownerMsg = true;
          if (e.t === 'message' && e.side === 1 && e.text === 'Dron zestrzelony przez ASOP') attackerMsg = true;
        }
        sim.events.length = 0;
      }
      if (sawAps) {
        intercepted++;
        expect(tank.apsLeft).toBe(1);
        expect(tank.alive).toBe(true);
        expect(ownerMsg).toBe(true);
        expect(attackerMsg).toBe(true);
      } else {
        passed++;
        expect(tank.apsLeft).toBe(2);
      }
    }
    expect(intercepted).toBeGreaterThan(10);
    expect(passed).toBeGreaterThan(3);
  });

  it('does not intercept a steep top-down FPV dive (> 60 deg)', () => {
    for (let seed = 1; seed <= 15; seed++) {
      const sim = new Sim(map, seed);
      const tank = sim.spawn('m1a2', 0, 0, 0, 0);
      tank.holdFire = true;
      const squad = sim.spawn('ruInf', 1, -200, 0, 0);
      squad.holdFire = true;
      sim.step();
      tank.visibleTo[1] = true;
      sim.events.length = 0;
      const d = launchFpvDrone(sim, squad, tank.x, tank.z, tank.id)!;
      // drop straight down from directly above the tank (90° dive)
      d.x = d.prevX = tank.x;
      d.z = d.prevZ = tank.z;
      d.y = d.prevY = Math.max(map.heightAt(tank.x, tank.z), WATER_LEVEL_M) + 25;
      let sawAps = false;
      for (let t = 0; t < 60 && !d.done; t++) {
        sim.step();
        if (sim.events.some((e) => e.t === 'aps')) sawAps = true;
        sim.events.length = 0;
      }
      expect(sawAps).toBe(false);
      expect(tank.apsLeft).toBe(2);
    }
  });

  it('never protects an IFV without ASOP from an FPV drone', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const sim = new Sim(map, seed);
      const ifv = sim.spawn('borsuk', 0, 0, 0, 0);
      ifv.holdFire = true;
      const squad = sim.spawn('ruInf', 1, -200, 0, 0);
      squad.holdFire = true;
      sim.step();
      ifv.visibleTo[1] = true;
      sim.events.length = 0;
      const d = launchFpvDrone(sim, squad, ifv.x, ifv.z, ifv.id)!;
      d.x = d.prevX = ifv.x - 80;
      d.z = d.prevZ = ifv.z;
      d.y = d.prevY = Math.max(map.heightAt(d.x, d.z), WATER_LEVEL_M) + 28;
      let sawAps = false;
      for (let t = 0; t < 120 && !d.done; t++) {
        sim.step();
        if (sim.events.some((e) => e.t === 'aps')) sawAps = true;
        sim.events.length = 0;
      }
      expect(sawAps).toBe(false);
      expect(ifv.apsLeft).toBe(0);
      expect(ifv.alive).toBe(false);
    }
  });
});
