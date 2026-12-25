import { describe, expect, it } from 'vitest';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { createGroup } from '../src/rts/sim/groups';
import { wrapPi } from '../src/rts/sim/movement';
import { orderAttack, orderFront, orderMove } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(2025);

function openSpot(): [number, number] {
  for (let x = -2600; x < 2600; x += 100)
    for (let z = -3000; z < 3000; z += 100) {
      let ok = true;
      for (let dx = -300; dx <= 300 && ok; dx += 50) for (let dz = -300; dz <= 300 && ok; dz += 50) if (map.coverAt(x + dx, z + dz) !== COVER.OPEN || map.slopeAt(x + dx, z + dz) > 0.2) ok = false;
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
    const us = [0, 1, 2, 3].map((i) => sim.spawn('m1a2', 0, x - 150 + i * 12, z - 120, 0));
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
    const us = [0, 1, 2].map((i) => sim.spawn(i === 0 ? 'm1a2' : 'm2a4', 0, x - 200, z - 150 + i * 30, 0));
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
      const u = sim.spawn('m1a2', 0, x - 250, z, Math.PI / 2);
      orderMove(sim, [u], x + 250, z, { fast });
      run(sim, 20);
      return u.x - (x - 250);
    };
    expect(far(false)).toBeLessThan(far(true) * 0.85);
  });
});

describe('default formation of a loose mixed force', () => {
  const along = (u: { x: number; z: number }, dx: number, dz: number) => u.x * dx + u.z * dz;

  it('a move order puts tanks in front, IFVs behind them, infantry last', () => {
    const sim = new Sim(map, 4);
    const [x, z] = openSpot();
    const keys = ['m2a4', 'usInf', 'm1a2', 'm1a2', 'm2a4', 'usInf', 'm1a2', 'fmtv', 'usInf'] as const;
    const us = keys.map((k, i) => sim.spawn(k, 0, x - 300 + (i % 3) * 40, z + (i % 5) * 25 - 50, Math.PI / 2));
    orderMove(sim, us, x + 250, z);
    const dir = Math.atan2(250, 0);
    const dx = Math.sin(dir);
    const dz = Math.cos(dir);
    const tgt = (u: (typeof us)[number]) => ({ x: u.orders[0]!.x, z: u.orders[0]!.z });
    const of = (k: string) => us.filter((u) => u.spec.key === k).map((u) => along(tgt(u), dx, dz));
    expect(Math.min(...of('m1a2'))).toBeGreaterThan(Math.max(...of('m2a4')));
    expect(Math.min(...of('m2a4'))).toBeGreaterThan(Math.max(...of('fmtv')));
    expect(Math.min(...of('fmtv'))).toBeGreaterThan(Math.max(...of('usInf')));
    // after driving there the ranks hold
    run(sim, 90);
    const pos = (k: string) => us.filter((u) => u.spec.key === k).map((u) => along(u, dx, dz));
    expect(Math.min(...pos('m1a2'))).toBeGreaterThan(Math.max(...pos('usInf')));
  });

  it('a front order stacks the classes in ranks behind the front line', () => {
    const sim = new Sim(map, 5);
    const [x, z] = openSpot();
    const us = ['usInf', 'm1a2', 'm2a4', 'm1a2'].map((k, i) => sim.spawn(k as 'm1a2', 0, x - 200, z - 90 + i * 40, 0));
    const heading = Math.PI / 2; // facing +x
    orderFront(sim, us, x, z + 90, x, z - 90, heading);
    const fx = us.map((u) => u.orders[0]!.x);
    expect(fx[1]!).toBeGreaterThan(fx[2]!);
    expect(fx[2]!).toBeGreaterThan(fx[0]!);
    expect(Math.abs(fx[1]! - x)).toBeLessThan(1);
  });
});

describe('attack orders', () => {
  it('a target that cannot be reached does not start a search over the whole map on every tick', () => {
    const sim = new Sim(map, 5);
    const [x, z] = openSpot();
    const foe = sim.spawn('ruInf', 1, x + 900, z, 0);
    const us = [sim.spawn('m1a2', 0, x, z, 0), sim.spawn('m2a4', 0, x, z + 30, 0)];
    for (const u of us) u.holdFire = true;
    foe.holdFire = true;
    let searches = 0;
    sim.findPath = () => {
      searches++;
      return null;
    };
    // out of sight: the order can only be carried out by driving closer
    sim.clearLine = () => false;
    orderAttack(sim, us, foe);
    run(sim, 12);
    expect(us.every((u) => u.orders[0]?.kind === 'attack')).toBe(true);
    expect(searches).toBeGreaterThanOrEqual(2);
    expect(searches).toBeLessThanOrEqual(12);
  });
});
