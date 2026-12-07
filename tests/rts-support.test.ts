import { describe, expect, it } from 'vitest';
import { SMOKE, type Side, START_FORCE } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { orderFireMission } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';
import { addSmoke, callArtillery, popSmoke } from '../src/rts/sim/support';

const map = new GameMap(1985);

/** Open, gentle ground; with `see`, the points 250 m either side along x see each other. */
function openSpot(see = false): [number, number] {
  for (let x = -2600; x < 2600; x += 100)
    for (let z = -3000; z < 3000; z += 100) {
      let ok = true;
      const r = see ? 0 : 300;
      for (let dx = -r; dx <= r && ok; dx += 50) for (let dz = -r; dz <= r && ok; dz += 50) if (map.coverAt(x + dx, z + dz) !== COVER.OPEN || map.slopeAt(x + dx, z + dz) > 0.15) ok = false;
      if (ok && see) ok = map.coverAt(x - 250, z) === COVER.OPEN && map.coverAt(x + 250, z) === COVER.OPEN && map.coverAt(x, z) === COVER.OPEN && map.lineOfSight(x - 250, map.heightAt(x - 250, z) + 2, z, x + 250, map.heightAt(x + 250, z) + 1.5, z);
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

describe('indirect fire, smoke and supply', () => {
  it('a mortar fire mission lands on the point and hurts infantry there', () => {
    const sim = new Sim(map, 4);
    const [x, z] = openSpot();
    const mortar = sim.spawn('m106', 0, x - 2000, z, Math.PI / 2);
    const squads = [0, 1, 2].map((i) => sim.spawn('sovInf', 1, x + i * 20, z, 0));
    expect(orderFireMission(sim, [mortar], x + 20, z, false, 4)).toBe(1);
    const shells: [number, number][] = [];
    for (let i = 0; i < 30 * 90; i++) {
      sim.step();
      for (const e of sim.events) if (e.t === 'impact') shells.push([e.x, e.z]);
      sim.events.length = 0;
    }
    expect(shells.length).toBeGreaterThanOrEqual(12);
    const near = shells.filter(([sx, sz]) => Math.hypot(sx - x - 20, sz - z) < 120).length;
    expect(near).toBeGreaterThan(shells.length * 0.7);
    const men = squads.reduce((a, s) => a + s.men, 0);
    expect(men).toBeLessThan(24);
    expect(mortar.orders.length).toBe(0);
  });

  it('a mortar fires by itself on infantry the side can see', () => {
    const sim = new Sim(map, 5);
    const [x, z] = openSpot(true);
    const mortar = sim.spawn('sani', 1, x + 2500, z, -Math.PI / 2);
    const spotter = sim.spawn('t72', 1, x + 250, z, -Math.PI / 2);
    spotter.holdFire = true;
    const sq = sim.spawn('usInf', 0, x - 250, z, 0);
    sq.holdFire = true;
    run(sim, 80);
    expect(mortar.weapons[0]!.ammo).toBeLessThan(60);
    expect(sq.men).toBeLessThan(9);
  });

  it('smoke blocks the line of sight and spotting through it', () => {
    const sim = new Sim(map, 6);
    const [x, z] = openSpot(true);
    const a = sim.spawn('m1', 0, x - 250, z, Math.PI / 2);
    const b = sim.spawn('t72', 1, x + 250, z, -Math.PI / 2);
    a.holdFire = true;
    b.holdFire = true;
    run(sim, 2);
    expect(a.los.has(b.id)).toBe(true);
    addSmoke(sim, x, z, 30, 60);
    run(sim, SMOKE.bloom + 1);
    expect(a.los.has(b.id)).toBe(false);
    expect(sim.clearLine(a.x, a.y + 2.5, a.z, b.x, b.y + 2, b.z)).toBe(false);
    run(sim, 70);
    expect(sim.smokes.length).toBe(0);
    expect(a.los.has(b.id)).toBe(true);
  });

  it('vehicles pop smoke salvos, and only as many as they carry', () => {
    const sim = new Sim(map, 7);
    const [x, z] = openSpot();
    const u = sim.spawn('m1', 0, x, z, 0);
    expect(popSmoke(sim, u)).toBe(true);
    expect(popSmoke(sim, u)).toBe(false);
    run(sim, 9);
    expect(popSmoke(sim, u)).toBe(true);
    run(sim, 9);
    expect(popSmoke(sim, u)).toBe(false);
    expect(sim.smokes.length).toBe(2);
  });

  it('off-map artillery costs points, waits for its cooldown and lands near the target', () => {
    const sim = new Sim(map, 8);
    const [x, z] = openSpot();
    sim.sides[0].points = 1000;
    sim.sides[0].artyReadyAt = 0;
    expect(callArtillery(sim, 0, x, z)).toBe(true);
    expect(callArtillery(sim, 0, x, z)).toBe(false);
    const hits: number[] = [];
    for (let i = 0; i < 30 * 45; i++) {
      sim.step();
      for (const e of sim.events) if (e.t === 'impact') hits.push(Math.hypot(e.x - x, e.z - z));
      sim.events.length = 0;
    }
    expect(hits.length).toBe(18);
    expect(hits.filter((d) => d < 120).length).toBeGreaterThan(13);
  });

  it('a supply truck rearms the vehicles halted around it', () => {
    const sim = new Sim(map, 9);
    const [x, z] = openSpot();
    const tank = sim.spawn('m1', 0, x, z, 0);
    const truck = sim.spawn('m35s', 0, x + 30, z, 0);
    tank.weapons[0]!.ammo = 5;
    tank.smokeLeft = 0;
    run(sim, 40);
    expect(tank.weapons[0]!.ammo).toBe(40);
    expect(tank.smokeLeft).toBeGreaterThan(0);
    expect(truck.supplyLeft).toBeLessThan(600);
    expect(truck.supplyLeft).toBeGreaterThan(400);
  });

  it('the AI buys mortars and supply and the battle still runs', () => {
    const sim = new Sim(map, 10);
    for (const s of [0, 1] as Side[]) START_FORCE[s].forEach((pkg, i) => sim.spawnPackage(pkg, s, i, Math.floor(i / 2) * 100));
    for (const s of sim.sides) s.points = 3000;
    const ai = [new AiCommander(0, 1), new AiCommander(1, 1)];
    for (let i = 0; i < 30 * 300; i++) {
      sim.step();
      for (const a of ai) a.update(sim);
      sim.events.length = 0;
    }
    const kinds = new Set(sim.unitList.map((u) => u.spec.cls));
    expect(kinds.has('mortar')).toBe(true);
    expect(kinds.has('supply')).toBe(true);
  }, 60000);
});
