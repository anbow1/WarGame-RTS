import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SPEC } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { resolveHit } from '../src/rts/sim/damage';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(1985);

/** An open, flat 1.3 km strip with clear line of sight end to end. */
function openStrip(): [number, number] {
  for (let x = -3600; x < 2000; x += 100) for (let z = -3500; z < 3500; z += 100) {
    let ok = true;
    for (let d = 0; d <= 1300 && ok; d += 50) {
      const c = map.coverAt(x + d, z);
      if ((c !== 0 && c !== 2) || map.slopeAt(x + d, z) > 0.2) ok = false;
    }
    if (ok && map.lineOfSight(x, map.heightAt(x, z) + 2.5, z, x + 1250, map.heightAt(x + 1250, z) + 2.5, z)) return [x, z];
  }
  throw new Error('no open strip on the test map');
}

describe('RTS armour and gunnery', () => {
  it('long rod into a T-72 turret front from 1 km: 540 mm M829 defeats ~420 mm, but not at 70°', () => {
    const round = SPEC.m1.weapons[0]!.round!;
    const front = new THREE.Vector3(0, 0, 1);
    const head = resolveHit(round, SPEC.t72.armour, 'turret', front, new THREE.Vector3(0, 0, -1), 1000, 0.5);
    expect(head.outcome).toBe('pen');
    const oblique = resolveHit(round, SPEC.t72.armour, 'turret', front, new THREE.Vector3(Math.sin(1.22), 0, -Math.cos(1.22)), 1000, 0.5);
    expect(oblique.outcome).not.toBe('pen');
    // and the T-72's 3BM22 does not go through the M1A1's front
    const back = resolveHit(SPEC.t72.weapons[0]!.round!, SPEC.m1.armour, 'turret', front, new THREE.Vector3(0, 0, -1), 1000, 1);
    expect(back.outcome).toBe('nopen');
  });

  it('a stationary M1A1 platoon wins a frontal duel against T-72As at 1.2 km', () => {
    const [x, z] = openStrip();
    const sim = new Sim(map, 3);
    const blue = [0, 1, 2].map((i) => sim.spawn('m1', 0, x, z + (i - 1) * 40, Math.PI / 2));
    const red = [0, 1, 2].map((i) => sim.spawn('t72', 1, x + 1200, z + (i - 1) * 40, -Math.PI / 2));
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
    const sq = sim.spawn('sovInf', 1, fx, fz, 0);
    sim.spawn('m1', 0, fx + 2000, fz, -Math.PI / 2);
    for (let i = 0; i < 30; i++) sim.step();
    expect(sq.visibleTo[0]).toBe(false);
  });
});
