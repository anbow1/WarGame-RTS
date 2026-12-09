import { expect, it } from 'vitest';
import { GameMap, COVER } from '../src/rts/map/gameMap';
import { Sim } from '../src/rts/sim/sim';
import { orderFireMission } from '../src/rts/sim/orders';

const map = new GameMap(2025);
function spot(wantCover: boolean): { x: number; z: number; ax: number; az: number } | null {
  for (let x = -2500; x < 2500; x += 40) for (let z = -2500; z < 2500; z += 40) {
    const c = map.coverAt(x, z);
    const q = map.infantryCoverAt(x, z);
    if (wantCover ? !(c === COVER.TOWN && q >= 0.6 && map.buildingHeightAt(x, z) === 0) : !(c === COVER.OPEN && q === 0)) continue;
    if (map.slopeAt(x, z) > 0.04) continue;
    for (const D of [600]) for (let a = 0; a < 8; a++) {
      const ax = x + Math.cos(a * 0.785) * D, az = z + Math.sin(a * 0.785) * D;
      const k = map.coverAt(ax, az);
      if (k !== COVER.OPEN || map.slopeAt(ax, az) > 0.04) continue;
      let clear = true;
      for (let k = 1; k < 40; k++) { const f = k / 40; const hx = ax + (x - ax) * f, hz = az + (z - az) * f; const ly = map.heightAt(ax, az) + 2.4 + (map.heightAt(x, z) + 0.7 - map.heightAt(ax, az) - 2.4) * f; if (map.heightAt(hx, hz) > ly - 1) clear = false; }
      if (wantCover) clear = true;
      if (clear && map.lineOfSight(ax, map.heightAt(ax, az) + 2.4, az, x, map.heightAt(x, z) + 0.5, z)) return { x, z, ax, az };
    }
  }
  return null;
}
function run(atk: 'm2a4' | 'm1a2' | 'rak' | 'mg', cov: boolean, D: number) {
  const s = spot(cov)!;
  const dx = s.ax - s.x, dz = s.az - s.z, l = Math.hypot(dx, dz);
  const ax = s.x + (dx / l) * D, az = s.z + (dz / l) * D;
  const sim = new Sim(map, 5, ['pl', 'ru']);
  const sq = sim.spawn('ruInf', 1, s.x, s.z, 0);
  sq.coverCheckAt = 1e9;
  for (const w of sq.weapons) w.ammo = 0;
  const key = atk === 'mg' ? 'm2a4' : atk;
  const a = sim.spawn(key, 0, atk === 'rak' ? s.x + 1500 : ax, atk === 'rak' ? s.z : az, Math.atan2(-dx, -dz));
  if (atk === 'rak') { sim.spawn('plInf', 0, s.x + 1400, s.z, 0); orderFireMission(sim, [a], s.x, s.z, false, 8); }
  if (atk === 'mg') { a.weapons[0]!.ammo = 0; a.weapons[1]!.ammo = 0; }
  if (atk !== 'rak') { const sp = sim.spawn('plInf', 0, s.x + (dx / l) * 80, s.z + (dz / l) * 80, 0); for (const w of sp.weapons) w.ammo = 0; sp.coverCheckAt = 1e9; }
  const out: number[] = [];
  let first = -1, half = -1, dead = -1;
  let vis = 0, los = 0, shots = 0;
  for (let i = 0; i < 30 * 180; i++) {
    sim.step();
    for (const e of sim.events) { if (e.t === 'shot' && e.unitId === a.id) shots++; }
    sim.events.length = 0; if (sq.visibleTo[0]) vis++; if (a.los.has(sq.id)) los++;
    if (sq.men < 8 && first < 0) first = Math.round(i / 30);
    if (sq.men <= 4 && half < 0) half = Math.round(i / 30);
    if (sq.men === 0 && dead < 0) dead = Math.round(i / 30);
    if (i % (30 * 30) === 30 * 30 - 1) out.push(sq.alive ? sq.men : 0);
  }
  return { first, half, dead, left: out };
}
it('autocannon and MG fire kills infantry in the open in a plausible time, and cover slows it', () => {
  const open = run('m2a4', false, 600);
  const cover = run('m2a4', true, 600);
  expect(open.first).toBeGreaterThan(0);
  expect(open.first).toBeLessThan(60);
  expect(open.left[5]).toBeLessThanOrEqual(2);
  expect(cover.left[5]).toBeGreaterThan(open.left[5]!);
  const mg = run('mg', false, 400);
  expect(mg.left[5]).toBeLessThanOrEqual(5);
}, 120000);
