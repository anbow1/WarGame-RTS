import { describe, expect, it } from 'vitest';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { createGroup } from '../src/rts/sim/groups';
import { wrapPi } from '../src/rts/sim/movement';
import { orderFront, orderMove } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(1985);

function openSpot(): [number, number] {
  for (let x = -2600; x < 2600; x += 100)
    for (let z = -3000; z < 3000; z += 100) {
      let ok = true;
      for (let dx = -300; dx <= 300 && ok; dx += 50) for (let dz = -300; dz <= 300 && ok; dz += 50) if (map.coverAt(x + dx, z + dz) !== COVER.OPEN || map.slopeAt(x + dx, z + dz) > 0.15) ok = false;
      if (ok) return [x, z];
    }
  throw new Error('no open ground');
}

function run(sim: Sim, seconds: number): void {
  for (let i = 0; i < seconds * 30; i++) {
    sim.step();
    sim.events.length = 0;
  }
}

describe('front order (right-drag, as in Marchland)', () => {
  it('loose units stand side by side on the line, facing left of the drag', () => {
    const sim = new Sim(map, 1);
    const [x, z] = openSpot();
    const us = [0, 1, 2, 3].map((i) => sim.spawn('m1', 0, x - 150 + i * 12, z - 120, 0));
    // drag along +x: they face -z... heading = atan2(dz, -dx) = atan2(0, -200)
    const heading = Math.atan2(0, -200);
    orderFront(sim, us, x - 100, z, x + 100, z, heading);
    run(sim, 60);
    const xs = us.map((u) => u.x).sort((a, b) => a - b);
    for (const u of us) {
      expect(Math.abs(u.z - z)).toBeLessThan(8);
      expect(Math.abs(wrapPi(u.heading - heading))).toBeLessThan(0.1);
    }
    expect(xs[0]!).toBeLessThan(x - 50);
    expect(xs[3]!).toBeGreaterThan(x + 50);
  });

  it('a battle group deploys in line on the front and faces it', () => {
    const sim = new Sim(map, 2);
    const [x, z] = openSpot();
    const us = [0, 1, 2].map((i) => sim.spawn(i === 0 ? 'm1' : 'bradley', 0, x - 200, z - 150 + i * 30, 0));
    const g = createGroup(sim, us)!;
    const heading = Math.PI / 2;
    orderFront(sim, us, x, z + 90, x, z - 90, heading);
    run(sim, 90);
    expect(g.formation).toBe('line');
    for (const u of us) {
      expect(Math.abs(u.x - x)).toBeLessThan(10);
      expect(Math.abs(wrapPi(u.heading - heading))).toBeLessThan(0.15);
    }
    const zs = us.map((u) => u.z).sort((a, b) => a - b);
    expect(zs[2]! - zs[0]!).toBeGreaterThan(80);
  });

  it('the march pace is slower than full speed', () => {
    const far = (fast: boolean) => {
      const sim = new Sim(map, 3);
      const [x, z] = openSpot();
      const u = sim.spawn('m1', 0, x - 250, z, Math.PI / 2);
      orderMove(sim, [u], x + 250, z, { fast });
      run(sim, 20);
      return u.x - (x - 250);
    };
    expect(far(false)).toBeLessThan(far(true) * 0.85);
  });
});
