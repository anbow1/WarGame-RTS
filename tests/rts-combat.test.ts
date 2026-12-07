import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SPEC } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { resolveHit } from '../src/rts/sim/damage';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(2025);

/** An open, flat 1.3 km strip with clear line of sight end to end. */
function openStrip(): [number, number] {
  for (let x = -3600; x < 2000; x += 100) for (let z = -3500; z < 3500; z += 100) {
    let ok = true;
    for (let d = 0; d <= 1300 && ok; d += 50) {
      const c = map.coverAt(x + d, z);
      if ((c !== 0 && c !== 2) || map.slopeAt(x + d, z) > 0.2) ok = false;
    }
    if (
      ok &&
      map.lineOfSight(x, map.heightAt(x, z) + 1.5, z, x + 1000, map.heightAt(x + 1000, z) + 1.6, z) &&
      map.lineOfSight(x, map.heightAt(x, z) + 2.0, z, x + 1250, map.heightAt(x + 1250, z) + 2.0, z) &&
      map.lineOfSight(x, map.heightAt(x, z) + 2.8, z, x + 2200, map.heightAt(x + 2200, z) + 38, z)
    ) return [x, z];
  }
  throw new Error('no open strip on the test map');
}

describe('RTS armour and gunnery', () => {
  it('long rod into a T-90M turret front from 1 km: M829A4 defeats 660 mm, but not at 70°', () => {
    const round = SPEC.m1a2.weapons[0]!.round!;
    const front = new THREE.Vector3(0, 0, 1);
    const head = resolveHit(round, SPEC.t90m.armour, 'turret', front, new THREE.Vector3(0, 0, -1), 1000, 0.5);
    expect(head.outcome).toBe('pen');
    const oblique = resolveHit(round, SPEC.t90m.armour, 'turret', front, new THREE.Vector3(Math.sin(1.22), 0, -Math.cos(1.22)), 1000, 0.5);
    expect(oblique.outcome).not.toBe('pen');
    // and the T-90M's 3BM60 does not go through the M1A2's turret front at 1 km
    const back = resolveHit(SPEC.t90m.weapons[0]!.round!, SPEC.m1a2.armour, 'turret', front, new THREE.Vector3(0, 0, -1), 1000, 1);
    expect(back.outcome).toBe('nopen');
  });

  it('a stationary M1A2 platoon wins a frontal duel against T-72B3Ms at 1.2 km', () => {
    const [x, z] = openStrip();
    const sim = new Sim(map, 3);
    const blue = [0, 1, 2].map((i) => sim.spawn('m1a2', 0, x, z + (i - 1) * 40, Math.PI / 2));
    const red = [0, 1, 2].map((i) => sim.spawn('t72b3m', 1, x + 1200, z + (i - 1) * 40, -Math.PI / 2));
    let shots = 0;
    for (let i = 0; i < 30 * 90; i++) {
      sim.step();
      shots += sim.events.filter((e) => e.t === 'shot' && e.kind === 'gun').length;
      sim.events.length = 0;
    }
    const blueAlive = blue.filter((u) => u.alive).length;
    const redAlive = red.filter((u) => u.alive).length;
    expect(shots).toBeGreaterThan(3);
    expect(redAlive).toBeLessThan(3);
    expect(blueAlive).toBeGreaterThan(redAlive);
  });

  it('infantry in a wood is hard to see: a tank spots it only close in', () => {
    const sim = new Sim(map, 5);
    // find forest
    let fx = 0;
    let fz = 0;
    for (let x = -3000; x < 3000 && !fx; x += 40) for (let z = -3000; z < 3000; z += 40) {
      if (map.coverAt(x, z) === 1 && map.coverAt(x + 30, z) === 1 && map.coverAt(x - 30, z) === 1) {
        fx = x;
        fz = z;
        break;
      }
    }
    const sq = sim.spawn('ruInf', 1, fx, fz, 0);
    sim.spawn('m1a2', 0, fx + 2000, fz, -Math.PI / 2);
    for (let i = 0; i < 30; i++) sim.step();
    expect(sq.visibleTo[0]).toBe(false);
  });

  it('Javelin top-attack defeats T-90M roof armour and M-SHORAD Stingers shoot down a Mi-28NM', () => {
    const [x, z] = openStrip();
    const sim = new Sim(map, 11);
    const inf = sim.spawn('usInf', 0, x, z, Math.PI / 2);
    const tank = sim.spawn('t90m', 1, x + 1000, z, -Math.PI / 2);
    tank.holdFire = true;
    for (let i = 0; i < 30 * 85 && tank.alive; i++) {
      sim.step();
      sim.events.length = 0;
    }
    expect(inf.weapons[0]!.ammo).toBeLessThan(3);
    expect(tank.alive).toBe(false);

    const sim2 = new Sim(map, 12);
    const aa = sim2.spawn('mshorad', 0, x, z, Math.PI / 2);
    const heli = sim2.spawn('mi28', 1, x + 2200, z, -Math.PI / 2);
    heli.y = map.heightAt(heli.x, heli.z) + 38;
    heli.holdFire = true;
    for (let i = 0; i < 30 * 20 && heli.alive; i++) {
      sim2.step();
      sim2.events.length = 0;
    }
    expect(aa.weapons[0]!.ammo).toBeLessThan(4);
    expect(heli.alive).toBe(false);
  });
});
