// One machine in the player's own hands (sim/hands.ts): it obeys the rules of every other unit.

import { describe, expect, it } from 'vitest';
import { DRONE, SIM_DT, type UnitKey } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { muzzleHeight } from '../src/rts/sim/combat';
import { callFire, canTake, type Controls, HANDS, type Hands, releaseControls, rounds, setControls, takeControls } from '../src/rts/sim/hands';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { AiCommander } from '../src/rts/sim/ai';
import { orderMove } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';
import { crewOf } from '../src/rts/most/panels';

const map = new GameMap(2025);

/** Open ground 900 m long to the east with a clear view. */
function field(): [number, number] {
  for (let x = -3000; x <= 2000; x += 50) {
    for (let z = -3000; z <= 3000; z += 50) {
      let clear = true;
      for (let k = 0; clear && k <= 850; k += 20) clear = map.coverAt(x + k, z) === COVER.OPEN && map.slopeAt(x + k, z) < 0.25;
      if (!clear) continue;
      for (const k of [300, 600, 700, 800]) clear &&= map.lineOfSight(x, map.heightAt(x, z) + 2, z, x + k, map.heightAt(x + k, z) + 1, z);
      if (clear) return [x, z];
    }
  }
  throw new Error('no open field');
}
const [X, Z] = field();
const EAST = Math.PI / 2;

const NONE: Controls = { drive: 0, turn: 0, climb: 0, o: [0, 0, 0], d: [1, 0, 0], fire: false, lase: false, weapon: 0 };

/** Looks from the machine at a place. */
function at(from: { x: number; y: number; z: number }, x: number, y: number, z: number): Pick<Controls, 'o' | 'd'> {
  return { o: [from.x, from.y, from.z], d: [x - from.x, y - from.y, z - from.z] };
}
const eye = (u: Unit) => ({ x: u.x, y: u.y + muzzleHeight(u), z: u.z });

function steps(sim: Sim, seconds: number, each: () => Partial<Controls> | void = () => {}): void {
  for (let i = 0; i < seconds / SIM_DT; i++) {
    const c = each();
    if (c && sim.hands) setControls(sim.hands, { ...NONE, ...c });
    sim.step();
  }
}
const said = (sim: Sim) => sim.events.flatMap((e) => (e.t === 'message' ? [e.text] : []));

describe('a tank in the player’s hands', () => {
  it('drives and turns no faster than its engine, and leaves its group', () => {
    const sim = new Sim(map, 1);
    const u = sim.spawn('k2', 0, X, Z, EAST);
    orderMove(sim, [u], X, Z + 500);
    const h = takeControls(sim, 0, u)!;
    expect(u.orders).toEqual([]);
    expect(h.kind).toBe('tank');
    let top = 0;
    steps(sim, 15, () => { top = Math.max(top, u.speed); return { drive: 5 }; });
    expect(top).toBeGreaterThan(u.spec.offSpeed * 0.6);
    expect(top).toBeLessThanOrEqual(u.spec.roadSpeed);
    expect(u.x - X).toBeGreaterThan(100);
    expect(u.fuel).toBeLessThan(1);
    steps(sim, 6, () => ({}));
    expect(u.speed).toBe(0);
    const heading = u.heading;
    steps(sim, 1, () => ({ turn: 1 }));
    // to the right: from the east towards the south (heading falls)
    expect(heading - u.heading).toBeCloseTo(u.spec.turnRate, 1);
    steps(sim, 4, () => ({ drive: -1 }));
    expect(u.speed).toBeLessThan(-0.5);
    expect(u.speed).toBeGreaterThan(-u.spec.roadSpeed * 0.5);
  });

  it('is stopped by water, houses, a broken track and an empty tank', () => {
    const sim = new Sim(map, 1);
    const wet = (() => {
      for (let x = -3000; x < 3000; x += 10) for (let z = -3000; z < 3000; z += 10) if (map.coverAt(x, z) === COVER.WATER) return [x, z] as const;
      throw new Error('no water');
    })();
    let start: [number, number] | null = null;
    for (let r = 20; !start && r < 400; r += 5) for (let a = 0; !start && a < 6.28; a += 0.2) {
      const x = wet[0] + Math.cos(a) * r;
      const z = wet[1] + Math.sin(a) * r;
      if (map.coverAt(x, z) === COVER.OPEN) start = [x, z];
    }
    const u = sim.spawn('k2', 0, start![0], start![1], Math.atan2(wet[0] - start![0], wet[1] - start![1]));
    takeControls(sim, 0, u);
    steps(sim, 40, () => ({ drive: 1 }));
    expect(map.coverAt(u.x, u.z)).not.toBe(COVER.WATER);
    expect(Math.hypot(u.x - start![0], u.z - start![1])).toBeGreaterThan(3);

    const b = map.buildings.find((k) => k.kind === 0)!;
    const v = sim.spawn('k2', 0, b.x - 40, b.z, EAST);
    takeControls(sim, 0, v);
    steps(sim, 20, () => {
      expect(Math.hypot(v.x - b.x, v.z - b.z)).toBeGreaterThan(Math.min(b.w, b.d) / 2);
      return { drive: 1 };
    });

    const w = sim.spawn('k2', 0, X, Z, EAST);
    w.immobilized = true;
    takeControls(sim, 0, w);
    steps(sim, 3, () => ({ drive: 1 }));
    expect(w.x).toBe(X);
    expect(crewOf(sim)!.note).toBe('GĄSIENICA ZERWANA');
    w.immobilized = false;
    w.fuel = 0;
    steps(sim, 1, () => ({ drive: 1 }));
    expect(w.x).toBe(X);
    expect(crewOf(sim)!.note).toBe('BRAK PALIWA');
  });

  it('hits what the cross lies on, with the ammunition and the loading time of any crew', () => {
    const sim = new Sim(map, 3);
    const u = sim.spawn('k2', 0, X, Z, EAST);
    const foe = sim.spawn('bmp2m', 1, X + 700, Z, -EAST);
    foe.holdFire = true;
    const h = takeControls(sim, 0, u)!;
    const list = rounds(u);
    expect(list.map((r) => r.round.guided)).toEqual([false, false]);
    expect(list[0]!.name).not.toBe(list[1]!.name);
    const ammo = list[0]!.w.ammo;
    steps(sim, 2);
    expect(foe.visibleTo[0]).toBe(true);
    let shots = 0;
    let last = -100;
    const gaps: number[] = [];
    steps(sim, 25, () => {
      for (const e of sim.events) if (e.t === 'shot' && e.unitId === u.id && e.kind === 'gun') { shots++; if (last > 0) gaps.push(sim.time - last); last = sim.time; }
      sim.events.length = 0;
      return foe.alive ? { ...at(eye(u), foe.x, foe.y + 1.2, foe.z), fire: true } : { ...at(eye(u), foe.x, foe.y + 1.2, foe.z) };
    });
    expect(foe.alive).toBe(false);
    expect(list[0]!.w.ammo).toBe(ammo - shots);
    for (const g of gaps) expect(g).toBeGreaterThan(list[0]!.w.spec.reload * 0.7);
    expect(h.range).toBeGreaterThan(500);
    expect(h.range).toBeLessThan(900);
  });

  it('turns its turret no faster than any other and does not fire before it is laid', () => {
    const sim = new Sim(map, 3);
    const u = sim.spawn('k2', 0, X, Z, EAST);
    takeControls(sim, 0, u);
    let firedAt = -1;
    const back = { ...at(eye(u), X - 300, map.heightAt(X - 300, Z) + 1, Z), fire: true };
    steps(sim, 8, () => {
      if (firedAt < 0 && sim.events.some((e) => e.t === 'shot' && e.kind === 'gun')) firedAt = sim.time;
      return back;
    });
    expect(firedAt).toBeGreaterThan(Math.PI / 0.76);
    expect(firedAt).toBeLessThan(6);
  });

  it('the rangefinder follows an enemy and leads it; a unit out of sight cannot be taken', () => {
    const sim = new Sim(map, 5);
    const u = sim.spawn('k2', 0, X, Z, EAST);
    const foe = sim.spawn('bmp3', 1, X + 600, Z - 10, 0);
    foe.holdFire = true;
    const h = takeControls(sim, 0, u)!;
    foe.visibleTo[0] = false;
    const look = () => at(eye(u), foe.x, foe.y + 1, foe.z);
    setControls(h, { ...NONE, ...look(), lase: true });
    h.lased = true;
    foe.visibleTo[0] = false;
    // the first spotting has not run yet
    sim.step();
    steps(sim, 2, () => ({ ...look() }));
    expect(foe.visibleTo[0]).toBe(true);
    if (h.lock < 0) steps(sim, 0.1, () => ({ ...look(), lase: true }));
    expect(h.lock).toBe(foe.id);
    steps(sim, 1, () => ({ ...look() }));
    foe.heading = 0;
    foe.speed = 10;
    const steady = u.turretYaw;
    // the gun points ahead of it: it goes towards +z, which seen to the east is a smaller heading
    setControls(h, { ...NONE, ...look() });
    foe.speed = 10;
    steps(sim, 0.4, () => { foe.speed = 10; foe.heading = 0; return look(); });
    expect(u.turretYaw).toBeLessThan(steady - 0.002);
    // look away: the target is let go
    steps(sim, 0.2, () => at(eye(u), X, u.y + 2, Z + 500));
    expect(h.lock).toBe(-1);
  });

  it('gives command back when the tank is lost, let go, or the battle ends, and is not saved', () => {
    const sim = new Sim(map, 1);
    const u = sim.spawn('k2', 0, X, Z, EAST);
    const foe = sim.spawn('t90m', 1, X + 500, Z, 0);
    expect(takeControls(sim, 0, foe)).toBeNull();
    expect(takeControls(sim, 0, sim.spawn('krab', 0, X, Z + 60, 0))).toBeNull();
    takeControls(sim, 0, u);
    const data = saveGame(sim, new AiCommander(1, 1), { seed: 2025, side: 0, factions: ['pl', 'ru'], difficulty: 1, savedAt: 0, camera: { tx: 0, tz: 0, dist: 1, yaw: 0, tilt: 1 } });
    expect(JSON.stringify(data)).not.toContain('hands');
    expect(loadGame(data, map).sim.hands).toBeNull();
    releaseControls(sim);
    expect(sim.hands).toBeNull();
    takeControls(sim, 0, u);
    sim.destroy(u, false, 1);
    sim.step();
    expect(sim.hands).toBeNull();
    expect(crewOf(sim)).toBeNull();
  });
});

describe('a helicopter in the player’s hands', () => {
  it('flies where told with its own inertia, hovers when let go and keeps its height over the ground', () => {
    const sim = new Sim(map, 1);
    const u = sim.spawn('ah64', 0, X, Z, EAST);
    u.y = map.heightAt(X, Z) + 35;
    const h = takeControls(sim, 0, u)!;
    steps(sim, 1, () => ({ drive: 1 }));
    expect(u.speed).toBeLessThanOrEqual(u.spec.accel * 1.01);
    let lowest = 1e9;
    steps(sim, 18, () => { lowest = Math.min(lowest, u.y - Math.max(map.heightAt(u.x, u.z), 0)); return { drive: 1 }; });
    expect(u.speed).toBeGreaterThan(u.spec.roadSpeed * 0.95);
    expect(u.speed).toBeLessThanOrEqual(u.spec.roadSpeed * 1.001);
    expect(lowest).toBeGreaterThan(5);
    steps(sim, 12, () => ({}));
    expect(u.speed).toBeLessThan(0.1);
    const x = u.x;
    const z = u.z;
    steps(sim, 3, () => ({ turn: 1 }));
    // right of the east is the south
    expect(u.z - z).toBeGreaterThan(10);
    expect(Math.abs(u.x - x)).toBeLessThan(3);
    const y = u.y;
    steps(sim, 4, () => ({ climb: 1 }));
    expect(u.y - y).toBeGreaterThan(20);
    steps(sim, 60, () => ({ climb: 1 }));
    expect(h.alt).toBeLessThanOrEqual(HANDS.heliHigh);
  });

  it('stays on the ground of a mission', () => {
    const sim = new Sim(map, 1);
    sim.area = { x0: X - 100, x1: X + 200, z0: Z - 100, z1: Z + 100 };
    const u = sim.spawn('ah64', 0, X, Z, EAST);
    takeControls(sim, 0, u);
    steps(sim, 15, () => ({ drive: 1 }));
    expect(u.x).toBe(X + 200);
  });

  const hover = (seed: number, foes: [UnitKey, number, number][] = [], key: UnitKey = 'ah64') => {
    const sim = new Sim(map, seed);
    const u = sim.spawn(key, key === 'ah64' ? 0 : 1, X, Z, EAST);
    u.y = map.heightAt(X, Z) + 40;
    const them = foes.map(([k, x, z]) => sim.spawn(k, key === 'ah64' ? 1 : 0, X + x, Z + z, 0));
    for (const f of them) f.holdFire = true;
    takeControls(sim, u.side, u);
    const list = rounds(u);
    return { sim, u, them, list, missile: 0, gun: 1, pods: 2 };
  };

  it('has guided missiles, a cannon and unguided rockets', () => {
    for (const key of ['ah64', 'ka52', 'mi28'] as const) {
      const { list, u } = hover(1, [], key);
      expect(list.map((r) => r.round.guided)).toEqual([true, false, false]);
      expect(list[2]!.w).toBe(u.pods);
      expect(list[2]!.w.ammo).toBeGreaterThan(30);
    }
  });

  it('sends a missile at the enemy under the cross, also in flight, and the cannon goes with the look', () => {
    const { sim, u, them: [foe], list, missile, gun } = hover(2, [['t72b3m', 800, 0]]);
    const look = () => at(u, foe!.x, foe!.y + 1, foe!.z);
    steps(sim, 2, look);
    expect(foe!.visibleTo[0]).toBe(true);
    steps(sim, 1, () => ({ ...look(), drive: 0.5 }));
    expect(u.speed).toBeGreaterThan(5);
    expect(sim.hands!.aimed).toBe(foe!.id);
    expect(crewOf(sim)!.note).toBe('');
    const left = list[missile]!.w.ammo;
    steps(sim, 1, () => ({ ...look(), drive: 0.5, weapon: missile, fire: true }));
    expect(list[missile]!.w.ammo).toBe(left - 1);
    steps(sim, 20, () => (foe!.alive ? { ...look(), weapon: missile, fire: true } : {}));
    expect(foe!.alive).toBe(false);
    // with all its missiles gone it still belongs to the player
    sim.events.length = 0;
    list[missile]!.w.ammo = 0;
    steps(sim, 1);
    expect(said(sim)).toEqual([]);
    expect(crewOf(sim)!.note).toBe('BRAK RAKIET');
    const shells = list[gun]!.w.ammo;
    steps(sim, 2, () => ({ ...at(u, X + 300, map.heightAt(X + 300, Z + 60), Z + 60), weapon: gun, fire: true }));
    expect(list[gun]!.w.ammo).toBeLessThan(shells);
  });

  it('sends a missile at lorries and at squads too, and with no enemy there at the place under the cross', () => {
    for (const key of ['kamaz', 'ruInf'] as UnitKey[]) {
      const { sim, u, them: [foe], list, missile } = hover(3, [[key, 600, 0]]);
      const before = foe!.strength();
      steps(sim, 2, () => at(u, foe!.x, foe!.y + 1, foe!.z));
      expect(sim.hands!.aimed).toBe(foe!.id);
      steps(sim, 14, () => (foe!.alive ? { ...at(u, foe!.x, foe!.y + 1, foe!.z), weapon: missile, fire: true } : {}));
      expect(list[missile]!.w.ammo).toBeLessThan(list[missile]!.w.spec.ammo);
      expect(foe!.strength()).toBeLessThan(before);
    }
    for (const key of ['ah64', 'ka52', 'mi28'] as const) {
      const { sim, u, list, missile } = hover(4, [], key);
      const spot: [number, number, number] = [X + 500, map.heightAt(X + 500, Z + 40), Z + 40];
      steps(sim, 2.5, () => at(u, ...spot));
      expect(crewOf(sim)!.aimed).toBe(-1);
      const booms: { x: number; z: number }[] = [];
      let first = true;
      steps(sim, 5, () => {
        for (const e of sim.events) if (e.t === 'impact') booms.push(e);
        sim.events.length = 0;
        const fire = first;
        first = false;
        return { ...at(u, ...spot), weapon: missile, fire };
      });
      expect(list[missile]!.w.ammo).toBe(list[missile]!.w.spec.ammo - 1);
      expect(list[missile]!.w.guiding).toBe(-1);
      expect(booms.length).toBe(1);
      expect(Math.hypot(booms[0]!.x - spot[0], booms[0]!.z - spot[2])).toBeLessThan(8);
      // the sky and its own side are no targets
      const kept = list[missile]!.w.ammo;
      steps(sim, 4, () => ({ o: [u.x, u.y, u.z], d: [1, 1, 0], weapon: missile, fire: true }));
      expect(list[missile]!.w.ammo).toBe(kept);
      expect(crewOf(sim)!.note).toBe('WYCELUJ W CEL ALBO W ZIEMIĘ');
    }
  });

  it('a missile sent at a place is kept in a save', () => {
    const { sim, u, missile, pods, list } = hover(4);
    const spot: [number, number, number] = [X + 700, map.heightAt(X + 700, Z), Z];
    list[pods]!.w.ammo = 7;
    steps(sim, 2.5, () => at(u, ...spot));
    steps(sim, 0.5, () => ({ ...at(u, ...spot), weapon: missile, fire: true }));
    expect(sim.projectiles.length).toBe(1);
    const data = saveGame(sim, new AiCommander(1, 1), { seed: 2025, side: 0, factions: ['pl', 'ru'], difficulty: 1, savedAt: 0, camera: { tx: 0, tz: 0, dist: 1, yaw: 0, tilt: 1 } });
    const back = loadGame(JSON.parse(JSON.stringify(data)), map).sim;
    expect(back.projectiles[0]!.spot).toEqual(sim.projectiles[0]!.spot);
    expect(back.units.get(u.id)!.pods!.ammo).toBe(7);
    expect(back.units.get(u.id)!.weapons.length).toBe(2);
  });

  it('fires its rockets in salvos where the nose points, scattered, and leaves them alone when commanded', () => {
    const { sim, u, them: [foe], list, pods } = hover(5, [['ruInf', 700, 0]]);
    const before = foe!.men;
    const falls: number[] = [];
    steps(sim, 2.5, () => at(u, foe!.x, foe!.y, foe!.z));
    steps(sim, 9, () => {
      for (const e of sim.events) if (e.t === 'impact') falls.push(Math.hypot(e.x - foe!.x, e.z - foe!.z));
      sim.events.length = 0;
      return { ...at(u, foe!.x, foe!.y, foe!.z), weapon: pods, fire: true };
    });
    const shot = list[pods]!.w.spec.ammo - list[pods]!.w.ammo;
    expect(shot).toBeGreaterThanOrEqual(12);
    expect(shot).toBeLessThanOrEqual(32);
    falls.sort((a, b) => a - b);
    expect(falls[Math.floor(falls.length / 2)]).toBeLessThan(60);
    expect(falls[falls.length - 1]).toBeGreaterThan(3);
    expect(foe!.men).toBeLessThan(before);
    // looking aside it does not fire before the nose is there
    const kept = list[pods]!.w.ammo;
    steps(sim, 0.4, () => ({ o: [u.x, u.y, u.z], d: [-1, -0.1, 0.3], weapon: pods, fire: true }));
    expect(list[pods]!.w.ammo).toBe(kept);
    expect(crewOf(sim)!.note).toBe('OBRÓĆ NOS W STRONĘ CELU');
    releaseControls(sim);
    u.weapons.forEach((w) => { w.ammo = 0; });
    steps(sim, 3);
    expect(u.pods!.ammo).toBe(kept);
  });
});

describe('a drone in the player’s hands', () => {
  it('a quadcopter goes up from its squad, holds its height, marks a target and circles when let go', () => {
    const sim = new Sim(map, 4);
    const squad = sim.spawn('plInf', 0, X, Z, EAST);
    const foe = sim.spawn('bmp2m', 1, X + 700, Z, 0);
    foe.holdFire = true;
    foe.smokeLeft = 0;
    squad.holdFire = true;
    const h = takeControls(sim, 0, squad, 'recon')!;
    expect(squad.reconDrones).toBe(0);
    const d = sim.drones[0]!;
    steps(sim, 12, () => ({ climb: d.y - map.heightAt(d.x, d.z) < 50 ? 1 : 0, drive: 1 }));
    expect(Math.hypot(d.vx, d.vz)).toBeCloseTo(DRONE.reconSpeed, 0);
    expect(d.x - X).toBeGreaterThan(150);
    steps(sim, 14, () => ({ drive: 1, d: [1, -0.3, 0] }));
    steps(sim, 2, () => at(d, foe.x, foe.y + 1, foe.z));
    expect(foe.visibleTo[0]).toBe(true);
    expect(foe.revealedUntil[0]).toBeLessThan(sim.time);
    steps(sim, 0.2, () => ({ ...at(d, foe.x, foe.y + 1, foe.z), lase: true }));
    expect(foe.revealedUntil[0]).toBeGreaterThan(sim.time + HANDS.markS - 2);
    expect(said(sim).some((m) => m.startsWith('Cel oznaczony'))).toBe(true);
    expect(h.left).toBeLessThan(HANDS.reconS);
    releaseControls(sim);
    expect(d.phase).toBe('fly');
    steps(sim, 3);
    expect(d.phase).toBe('loiter');
    // the same one again, with what its battery has left, and none left on the ground
    const again = takeControls(sim, 0, squad, 'recon')!;
    expect(again.id).toBe(d.id);
    expect(again.left).toBeCloseTo(h.left, 1);
    expect(sim.drones.length).toBe(1);
  });

  it('comes home with an empty battery, beyond its radio and when jammed', () => {
    const sim = new Sim(map, 4);
    const squad = sim.spawn('plInf', 0, X, Z, EAST);
    const h = takeControls(sim, 0, squad, 'recon')!;
    const d = sim.drones[0]!;
    steps(sim, 10, () => ({ drive: 1 }));
    h.left = 0.1;
    steps(sim, 1);
    expect(sim.hands).toBeNull();
    expect(d.phase).toBe('return');
    d.x = X + 200;
    // empty, it cannot be called back out
    expect(canTake(sim, squad, 'recon')).toBe(false);
    expect(takeControls(sim, 0, squad, 'recon')).toBeNull();
    d.battery = 100;
    expect(takeControls(sim, 0, squad, 'recon')!.id).toBe(d.id);
    const away = X > 0 ? -1 : 1;
    d.x = X + away * DRONE.reconRange * 0.9;
    steps(sim, 0.1);
    expect(crewOf(sim)!.note).toBe('SŁABY SYGNAŁ');
    d.x = X + away * DRONE.reconRange * 1.01;
    steps(sim, 0.1);
    expect(sim.hands).toBeNull();
    expect(d.phase).toBe('return');
    d.x = X + 400;
    const jam = sim.unitList.length;
    const j = sim.spawn('ruEw', 1, X + 500, Z + 40, 0);
    expect(sim.unitList.length).toBe(jam + 1);
    j.jamOn = true;
    steps(sim, 12);
    takeControls(sim, 0, squad, 'recon');
    steps(sim, 4);
    expect(sim.hands === null || d.jammed === true).toBe(true);
  });

  it('a strike drone goes off on what it is flown into, and only there', () => {
    let kills = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const sim = new Sim(map, seed);
      const squad = sim.spawn('plInf', 0, X, Z, EAST);
      squad.holdFire = true;
      const foe = sim.spawn('bmp2m', 1, X + 600, Z, 0);
      foe.holdFire = true;
      const h: Hands = takeControls(sim, 0, squad, 'fpv')!;
      expect(h.kind).toBe('fpv');
      const d = sim.drones[0]!;
      let best = 1e9;
      steps(sim, 40, () => {
        const near = Math.hypot(d.x - foe.x, d.z - foe.z);
        best = Math.min(best, near);
        return near > 150 ? { drive: 0.5, d: [foe.x - d.x, foe.y + 35 - d.y, foe.z - d.z] } : { drive: 1, d: [foe.x - d.x, foe.y + 1.2 - d.y, foe.z - d.z] };
      });
      expect(sim.hands).toBeNull();
      expect(best).toBeLessThan(10);
      if (!foe.alive || foe.hp < foe.spec.hp || foe.immobilized || foe.gunDamaged) kills++;
    }
    expect(kills).toBeGreaterThanOrEqual(4);
  });

  it('calls the fire of the artillery on the place looked at, only from guns that reach it', () => {
    const sim = new Sim(map, 1);
    const squad = sim.spawn('plInf', 0, X, Z, EAST);
    const gun = sim.spawn('krab', 0, X + 100, Z + 2600, 0);
    const tank = sim.spawn('k2', 0, X, Z + 40, EAST);
    takeControls(sim, 0, squad, 'recon');
    const d = sim.drones[0]!;
    steps(sim, 4, () => ({ ...at(d, X + 400, map.heightAt(X + 400, Z), Z), climb: 1 }));
    expect(callFire(sim)).toBe(1);
    expect(tank.orders).toEqual([]);
    expect(gun.orders[0]).toMatchObject({ kind: 'fire' });
    expect(Math.hypot(gun.orders[0]!.x - X - 400, gun.orders[0]!.z - Z)).toBeLessThan(40);
    expect(callFire(sim)).toBe(0);
    // the sky is no target
    gun.orders = [];
    steps(sim, 0.1, () => ({ o: [d.x, d.y, d.z], d: [0, 1, 0] }));
    expect(callFire(sim)).toBe(0);
  });

  it('a strike drone let go flies on to the place looked at', () => {
    const sim = new Sim(map, 1);
    const squad = sim.spawn('plInf', 0, X, Z, EAST);
    takeControls(sim, 0, squad, 'fpv');
    const d = sim.drones[0]!;
    steps(sim, 3, () => at(d, X + 500, map.heightAt(X + 500, Z), Z));
    releaseControls(sim);
    expect(Math.hypot(d.tx - X - 500, d.tz - Z)).toBeLessThan(40);
    steps(sim, 30);
    expect(d.done || !sim.drones.includes(d)).toBe(true);
  });
});
