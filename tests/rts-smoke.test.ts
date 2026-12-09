import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/rts/map/gameMap';
import { Sim } from '../src/rts/sim/sim';
import { noteThreat, popSmoke } from '../src/rts/sim/support';
import { Projectile, updateProjectiles } from '../src/rts/sim/projectiles';
import { UNITS, WATER_LEVEL_M } from '../src/rts/config';

const map = new GameMap(2025);

/** dry, gentle ground with room 60 m around it, so shots and smoke are not swallowed by water or hills */
function flatSpot(): [number, number] {
  for (let x = -2000; x < 2000; x += 100)
    for (let z = -2000; z < 2000; z += 100) {
      const h = map.heightAt(x, z);
      let ok = h > WATER_LEVEL_M + 2;
      for (let dx = -60; dx <= 60 && ok; dx += 20) for (let dz = -60; dz <= 60 && ok; dz += 20) if (Math.abs(map.heightAt(x + dx, z + dz) - h) > 1) ok = false;
      if (ok) return [x, z];
    }
  throw new Error('no flat ground');
}
const [X0, Z0] = flatSpot();

function setup() {
  const sim = new Sim(map, 4);
  const u = sim.spawn('m1a2', 0, X0, Z0, 0);
  u.turretYaw = 0; // turret points +z, the shooter is at +x
  return { sim, u };
}

function bearingErrDeg(sim: Sim, u: { x: number; z: number }, sx: number, sz: number): number {
  const c = sim.smokes[sim.smokes.length - 1]!;
  const want = Math.atan2(sx - u.x, sz - u.z);
  const got = Math.atan2(c.x - u.x, c.z - u.z);
  return Math.abs(Math.atan2(Math.sin(got - want), Math.cos(got - want))) * (180 / Math.PI);
}

describe('smoke grenades', () => {
  it('smoke lands towards the shooter after a hit', () => {
    const { sim, u } = setup();
    const shooter = sim.spawn('chosta', 1, X0 + 1000, Z0, 0);
    noteThreat(sim, u, shooter.x, shooter.z);
    expect(popSmoke(sim, u)).toBe(true);
    expect(bearingErrDeg(sim, u, shooter.x, shooter.z)).toBeLessThan(45);
  });

  it('without a recent threat it uses the turret direction', () => {
    const { sim, u } = setup();
    noteThreat(sim, u, X0 + 1000, Z0);
    sim.time += 30;
    popSmoke(sim, u);
    expect(bearingErrDeg(sim, u, X0, Z0 + 1000)).toBeLessThan(5);
  });

  it('a surviving hit pops smoke only with autoSmoke on; manual still works', () => {
    const results: number[] = [];
    for (const auto of [true, false]) {
      const { sim, u } = setup();
      u.autoSmoke = auto;
      const shooter = sim.spawn('chosta', 1, X0, Z0 + 40, 0);
      const round = UNITS.bmp2m.weapons.find((w) => w.kind === 'autocannon')!.round!; // a light cannon round: it cannot kill the tank
      let used = 0;
      for (let i = 0; i < 40; i++) {
        u.smokeLeft = 2;
        u.smokeAt = -100;
        u.threatAt = -100;
        sim.projectiles.push(new Projectile(sim.nextId++, round, shooter.id, 1, X0, u.y + 1.0, Z0 + 20, 0, 0, -800, u.id, false, 5000));
        sim.hash.rebuild(sim.unitList);
        updateProjectiles(sim, 1 / 30);
        sim.projectiles.length = 0;
        expect(u.threatAt).toBeGreaterThan(-100); // the hit recorded the shooter
        used += 2 - u.smokeLeft;
      }
      results.push(used);
      u.smokeAt = -100;
      u.smokeLeft = 2;
      expect(popSmoke(sim, u)).toBe(true); // manual works either way
    }
    expect(results[0]).toBeGreaterThan(0);
    expect(results[1]).toBe(0);
  });
});
