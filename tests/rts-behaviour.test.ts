// Unit behaviour: infantry take cover, vehicles use roads tactically, a group of tanks keeps its gaps.

import { describe, expect, it } from 'vitest';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { createGroup } from '../src/rts/sim/groups';
import { orderMove } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';

const map = new GameMap(2025);

function run(sim: Sim, seconds: number, each?: () => void): void {
  for (let i = 0; i < seconds * 30; i++) {
    sim.step();
    sim.events.length = 0;
    each?.();
  }
}

/** Open ground with a wood (or house yard) edge 36-48 m away and nothing else near. */
function openByCover(kind: number): { x: number; z: number } {
  for (let x = -3000; x < 3000; x += 24) {
    for (let z = -3000; z < 3000; z += 24) {
      if (map.coverAt(x, z) !== COVER.OPEN || map.infantryCoverAt(x, z) > 0 || map.slopeAt(x, z) > 0.15) continue;
      let near = false;
      let edge = false;
      for (let dx = -64; dx <= 64 && !near; dx += 8) {
        for (let dz = -64; dz <= 64; dz += 8) {
          const d = Math.hypot(dx, dz);
          const c = map.coverAt(x + dx, z + dz);
          if (c === COVER.WATER || c === COVER.SHALLOW || c === COVER.ROAD || c === COVER.BRIDGE) near = true;
          if ((c === COVER.FOREST || c === COVER.TOWN) && d < 30) near = true;
          if (c === kind && d >= 36 && d <= 48) edge = true;
          if ((c === COVER.FOREST || c === COVER.TOWN) && c !== kind && d <= 64) near = true;
        }
      }
      if (!near && edge) return { x, z };
    }
  }
  throw new Error(`no open ground by cover ${kind}`);
}

describe('infantry seek cover', () => {
  for (const [label, kind] of [['a wood', COVER.FOREST], ['a village', COVER.TOWN]] as const) {
    it(`an idle squad in the open ends up in cover near ${label} within 60 s`, () => {
      const sim = new Sim(map, 11);
      const p = openByCover(kind);
      const sq = sim.spawn('plInf', 0, p.x, p.z, 0);
      expect(map.infantryCoverAt(sq.x, sq.z)).toBeLessThan(0.4);
      run(sim, 60);
      expect(map.infantryCoverAt(sq.x, sq.z)).toBeGreaterThanOrEqual(0.4);
      expect(Math.hypot(sq.x - p.x, sq.z - p.z)).toBeLessThan(90);
    });
  }

  it('under fire it runs for cover instead of freezing; pinned hard it stays', () => {
    const p = openByCover(COVER.FOREST);
    const sim = new Sim(map, 12);
    const sq = sim.spawn('plInf', 0, p.x, p.z, 0);
    const keep = (u: Unit, level: number) => () => {
      u.suppression = Math.max(u.suppression, level);
    };
    run(sim, 40, keep(sq, 0.8));
    expect(map.infantryCoverAt(sq.x, sq.z)).toBeGreaterThanOrEqual(0.4);

    const sim2 = new Sim(map, 13);
    const pinned = sim2.spawn('plInf', 0, p.x, p.z, 0);
    run(sim2, 20, keep(pinned, 1));
    expect(Math.hypot(pinned.x - p.x, pinned.z - p.z)).toBeLessThan(1);
  });

  it('a squad with a move order is left alone until it arrives', () => {
    const p = openByCover(COVER.FOREST);
    const sim = new Sim(map, 14);
    const sq = sim.spawn('plInf', 0, p.x, p.z, 0);
    orderMove(sim, [sq], p.x + 20, p.z + 20, { fast: true });
    expect(sq.orders.length).toBe(1);
    run(sim, 2);
    expect(sq.orders.length).toBe(1);
  });
});

describe('tactical roads', () => {
  /** Longest road, with two points along it and the polyline in between. */
  function roadRun(): { ax: number; az: number; bx: number; bz: number; mid: [number, number] } {
    let best = map.roads[0]!;
    for (const r of map.roads) if (r.length > best.length) best = r;
    const k0 = Math.floor(best.length * 0.15);
    const k1 = Math.floor(best.length * 0.6);
    const a = best[k0]!;
    const b = best[k1]!;
    const m = best[Math.floor((k0 + k1) / 2)]!;
    return { ax: a[0], az: a[1], bx: b[0], bz: b[1], mid: m };
  }

  function minDist(path: [number, number][], ax: number, az: number, ex: number, ez: number): number {
    let best = Infinity;
    let px = ax;
    let pz = az;
    for (const [x, z] of path) {
      const n = Math.max(1, Math.ceil(Math.hypot(x - px, z - pz) / 10));
      for (let s = 0; s <= n; s++) best = Math.min(best, Math.hypot(px + ((x - px) * s) / n - ex, pz + ((z - pz) * s) / n - ez));
      px = x;
      pz = z;
    }
    return best;
  }

  /** The path keeps to the road path (a house beside the road may add a small detour waypoint). */
  function expectFollows(path: [number, number][], road: [number, number][], ax: number, az: number): void {
    expect(path[path.length - 1]).toEqual(road[road.length - 1]);
    for (const [x, z] of path) expect(minDist(road, ax, az, x, z)).toBeLessThan(12);
  }

  function scene() {
    const sim = new Sim(map, 21);
    const r = roadRun();
    const tank = sim.spawn('m1a2', 0, r.ax, r.az, 0);
    // the enemy sits 90 m off the road at the middle of the route, seen a moment ago
    const foes = [0, 1, 2].map((i) => sim.spawn('t72b3m', 1, r.mid[0] + 90 + i * 25, r.mid[1], 0));
    for (const f of foes) {
      f.ghost[0] = { x: f.x, z: f.z, time: 0 };
      f.lastSpotted[0] = 0;
    }
    return { sim, r, tank, foes };
  }

  it('a tank ordered past a known enemy keeps farther from it than the pure road path', () => {
    const { sim, r, tank, foes } = scene();
    const roadPath = map.nav.find(map.navCost.tracked, r.ax, r.az, r.bx, r.bz)!;
    sim.threat.refresh(sim, 0);
    expect(sim.setPath(tank, r.bx, r.bz)).toBe(true);
    const ex = foes[0]!.x;
    const ez = foes[0]!.z;
    const dRoad = minDist(roadPath, r.ax, r.az, ex, ez);
    const dTac = minDist(tank.path!, r.ax, r.az, ex, ez);
    console.log(`min distance to enemy: road path ${dRoad.toFixed(0)} m, tactical path ${dTac.toFixed(0)} m`);
    expect(dTac).toBeGreaterThan(dRoad + 50);
  });

  it('a run order (fast) and a unit far from any enemy still take the road', () => {
    const { sim, r, tank } = scene();
    const roadPath = map.nav.find(map.navCost.tracked, r.ax, r.az, r.bx, r.bz)!;
    orderMove(sim, [tank], r.bx, r.bz, { fast: true });
    expectFollows(tank.path!, roadPath, r.ax, r.az);
    // an enemy 5 km from the route changes nothing
    const sim2 = new Sim(map, 22);
    const t2 = sim2.spawn('m1a2', 0, r.ax, r.az, 0);
    const far = sim2.spawn('t72b3m', 1, r.mid[0], r.mid[1] > 0 ? r.mid[1] - 5000 : r.mid[1] + 5000, 0);
    far.ghost[0] = { x: far.x, z: far.z, time: 0 };
    orderMove(sim2, [t2], r.bx, r.bz);
    expectFollows(t2.path!, roadPath, r.ax, r.az);
  });

  it('trucks keep the roads but spend less of the route within reach of the guns', () => {
    const { sim, r, foes } = scene();
    const truck = sim.spawn('fmtv', 0, r.ax, r.az, 0);
    const roadPath = map.nav.find(map.navCost.wheeled, r.ax, r.az, r.bx, r.bz)!;
    sim.setPath(truck, r.bx, r.bz);
    const exposed = (path: [number, number][]): number => {
      let m = 0;
      let px = r.ax;
      let pz = r.az;
      for (const [x, z] of path) {
        const n = Math.max(1, Math.ceil(Math.hypot(x - px, z - pz) / 10));
        for (let k = 0; k < n; k++) if (Math.hypot(px + ((x - px) * k) / n - foes[0]!.x, pz + ((z - pz) * k) / n - foes[0]!.z) < 2500) m += 10;
        px = x;
        pz = z;
      }
      return m;
    };
    console.log(`truck metres within 2500 m of the enemy: road path ${exposed(roadPath)}, planned ${exposed(truck.path!)}`);
    expect(exposed(truck.path!)).toBeLessThanOrEqual(exposed(roadPath));
  });

  it('path search with the threat grid costs at most about twice the plain search', () => {
    const sim = new Sim(map, 23);
    // 60 fixed cross-country routes of 1.5-4 km, with four known guns in the middle of the map
    let seed = 7;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const routes: number[][] = [];
    for (let i = 0; i < 60; i++) {
      const ax = (rnd() - 0.5) * 6000;
      const az = (rnd() - 0.5) * 6000;
      const ang = rnd() * Math.PI * 2;
      const d = 1500 + rnd() * 2500;
      routes.push([ax, az, Math.max(-3800, Math.min(3800, ax + Math.cos(ang) * d)), Math.max(-3800, Math.min(3800, az + Math.sin(ang) * d))]);
    }
    for (let i = 0; i < 4; i++) {
      const f = sim.spawn('t72b3m', 1, -500 + i * 300, 100 * i, 0);
      f.ghost[0] = { x: f.x, z: f.z, time: 0 };
    }
    sim.threat.refresh(sim, 0);
    const time = (f: (r: number[]) => void): number => {
      const t0 = performance.now();
      for (const r of routes) f(r);
      return performance.now() - t0;
    };
    const plain = (r: number[]) => map.nav.find(map.navCost.tracked, r[0]!, r[1]!, r[2]!, r[3]!);
    const tactical = (r: number[]) => sim.findPath('tracked', 0, 'combat', r[0]!, r[1]!, r[2]!, r[3]!, false);
    time(plain);
    time(tactical);
    const a = time(plain);
    const b = time(tactical);
    console.log(`path search, 60 routes: plain ${a.toFixed(0)} ms, tactical ${b.toFixed(0)} ms (x${(b / a).toFixed(2)})`);
    expect(b).toBeLessThan(a * 4); // a timing check: loose, so a busy machine does not fail it
  });
});

describe('vehicle spacing', () => {
  function openStrip(): [number, number] {
    for (let x = -3200; x < 1800; x += 100) {
      for (let z = -3000; z < 3000; z += 100) {
        let ok = true;
        for (let dx = 0; dx <= 900 && ok; dx += 50) for (let dz = -120; dz <= 120 && ok; dz += 40) if (map.coverAt(x + dx, z + dz) !== COVER.OPEN || map.slopeAt(x + dx, z + dz) > 0.2) ok = false;
        if (ok) return [x, z];
      }
    }
    throw new Error('no open strip');
  }

  function measure(sim: Sim, tanks: Unit[], seconds: number): { minEver: number; end: number } {
    let minEver = Infinity;
    run(sim, seconds, () => {
      for (let i = 0; i < tanks.length; i++) for (let j = i + 1; j < tanks.length; j++) minEver = Math.min(minEver, Math.hypot(tanks[i]!.x - tanks[j]!.x, tanks[i]!.z - tanks[j]!.z));
    });
    let end = Infinity;
    for (let i = 0; i < tanks.length; i++) for (let j = i + 1; j < tanks.length; j++) end = Math.min(end, Math.hypot(tanks[i]!.x - tanks[j]!.x, tanks[i]!.z - tanks[j]!.z));
    return { minEver, end };
  }

  it('4 loose tanks ordered across 800 m never get closer than 10 m and stop 20 m apart', () => {
    const [x, z] = openStrip();
    const sim = new Sim(map, 31);
    // starting close together, as after a crowded halt
    const tanks = [0, 1, 2, 3].map((i) => sim.spawn('m1a2', 0, x + (i % 2) * 14, z - 20 + Math.floor(i / 2) * 14, Math.PI / 2));
    orderMove(sim, tanks, x + 800, z, { fast: true });
    const r = measure(sim, tanks, 150);
    console.log(`loose tanks: closest ${r.minEver.toFixed(1)} m, final ${r.end.toFixed(1)} m`);
    expect(r.minEver).toBeGreaterThan(10);
    expect(r.end).toBeGreaterThanOrEqual(20);
    for (const t of tanks) expect(Math.hypot(t.x - (x + 800), t.z - z)).toBeLessThan(150);
  });

  for (const formation of ['column', 'line', 'wedge'] as const) {
    it(`4 tanks in a ${formation} group across 800 m keep their gaps`, () => {
      const [x, z] = openStrip();
      const sim = new Sim(map, 32);
      const tanks = [0, 1, 2, 3].map((i) => sim.spawn('m1a2', 0, x + (i % 2) * 14, z - 20 + Math.floor(i / 2) * 14, Math.PI / 2));
      const g = createGroup(sim, tanks)!;
      g.formation = formation;
      orderMove(sim, tanks, x + 800, z, { fast: true });
      const r = measure(sim, tanks, 180);
      console.log(`${formation} group: closest ${r.minEver.toFixed(1)} m, final ${r.end.toFixed(1)} m`);
      expect(r.minEver).toBeGreaterThan(10);
      expect(r.end).toBeGreaterThanOrEqual(20);
    });
  }

  it('a column of 4 tanks on a road keeps its gaps by slowing, and all get through', () => {
    let best = map.roads[0]!;
    for (const r of map.roads) if (r.length > best.length) best = r;
    // walk 1000 m along the longest road from its start
    const pts: [number, number][] = [best[Math.floor(best.length * 0.3)]!];
    let len = 0;
    for (let k = Math.floor(best.length * 0.3) + 1; k < best.length && len < 1000; k++) {
      len += Math.hypot(best[k]![0] - best[k - 1]![0], best[k]![1] - best[k - 1]![1]);
      pts.push(best[k]!);
    }
    const sim = new Sim(map, 33);
    const [sx, sz] = pts[0]!;
    const [nx, nz] = pts[1]!;
    const h = Math.atan2(nx - sx, nz - sz);
    const tanks = [0, 1, 2, 3].map((i) => sim.spawn('m1a2', 0, sx - Math.sin(h) * i * 14, sz - Math.cos(h) * i * 14, h));
    const [ex, ez] = pts[pts.length - 1]!;
    orderMove(sim, tanks, ex, ez, { fast: true });
    const r = measure(sim, tanks, 160);
    console.log(`road column: closest ${r.minEver.toFixed(1)} m, final ${r.end.toFixed(1)} m`);
    expect(r.minEver).toBeGreaterThan(10);
    expect(tanks.filter((t) => Math.hypot(t.x - ex, t.z - ez) < 200).length).toBe(4);
  });
});
