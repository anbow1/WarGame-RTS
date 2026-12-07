// Occasional close air support: a ground-attack jet runs in from its own side of the map, lays a
// stick of bombs across the target point and leaves. Enemy AA guns in range shoot at it.

import { AIRSTRIKE, type Round, type Side } from '../config';
import { applyBlast } from './damage';
import type { Sim } from './sim';

export interface Airstrike {
  id: number;
  side: Side;
  tx: number;
  tz: number;
  /** unit direction of the run */
  dx: number;
  dz: number;
  x: number;
  y: number;
  z: number;
  /** distance flown since the start of the run */
  flown: number;
  bombsLeft: number;
  /** bombs falling: position, velocity */
  falling: { x: number; y: number; z: number; vx: number; vy: number; vz: number }[];
  hp: number;
  shotDown: boolean;
  done: boolean;
}

const RUN_IN_M = 6000;
const ALT_M = 160;

/** Requests a strike on (x, z) if the side can pay for it and the aircraft are ready. */
export function callAirstrike(sim: Sim, side: Side, x: number, z: number): boolean {
  const spec = AIRSTRIKE[side];
  const st = sim.sides[side];
  if (st.points < spec.cost || sim.time < st.airReadyAt || sim.winner >= 0) return false;
  st.points -= spec.cost;
  st.airReadyAt = sim.time + spec.cooldown;
  // run in from the friendly side, slightly angled so a line of vehicles on a road is crossed
  const base = side === 0 ? 0 : Math.PI;
  const a = base + (sim.rng.next() - 0.5) * 0.9;
  const dx = Math.cos(a);
  const dz = Math.sin(a);
  sim.airstrikes.push({
    id: sim.nextId++, side, tx: x, tz: z, dx, dz,
    x: x - dx * RUN_IN_M, y: 0, z: z - dz * RUN_IN_M, flown: 0,
    bombsLeft: spec.bombs, falling: [], hp: 1, shotDown: false, done: false,
  });
  sim.message(side, `${spec.aircraft}: w drodze`);
  sim.message(1 - side, 'Uwaga: lotnictwo nieprzyjaciela');
  return true;
}

export function airstrikeReadyIn(sim: Sim, side: Side): number {
  return Math.max(0, sim.sides[side].airReadyAt - sim.time);
}

export function updateAirstrikes(sim: Sim, dt: number): void {
  for (const s of sim.airstrikes) updateStrike(sim, s, dt);
  sim.airstrikes = sim.airstrikes.filter((s) => !s.done);
}

function updateStrike(sim: Sim, s: Airstrike, dt: number): void {
  const spec = AIRSTRIKE[s.side];
  const v = spec.speed;
  if (!s.shotDown) {
    s.x += s.dx * v * dt;
    s.z += s.dz * v * dt;
    s.flown += v * dt;
    s.y = Math.max(sim.map.heightAt(s.x, s.z), 0) + ALT_M;
  } else {
    // going down in a shallow dive
    s.x += s.dx * v * 0.8 * dt;
    s.z += s.dz * v * 0.8 * dt;
    s.y -= 45 * dt;
    if (s.y <= sim.map.heightAt(s.x, s.z)) {
      sim.emit({ t: 'bomb', x: s.x, y: sim.map.heightAt(s.x, s.z), z: s.z });
      s.y = -1000;
    }
  }

  // bomb k is aimed at the target plus its place in the stick, so the middle of the stick lands on
  // the target; it is released when the throw over the actual drop height reaches its aim point
  if (!s.shotDown && s.bombsLeft > 0) {
    const k = spec.bombs - s.bombsLeft;
    const off = (k - (spec.bombs - 1) / 2) * spec.spacing;
    const ax = s.tx + s.dx * off;
    const az = s.tz + s.dz * off;
    const drop = Math.max(10, s.y - 2 - sim.map.heightAt(ax, az));
    const vh = v * 0.93;
    const throwM = vh * Math.sqrt((2 * drop) / 9.81);
    const ahead = (ax - s.x) * s.dx + (az - s.z) * s.dz;
    if (ahead <= throwM) {
      s.bombsLeft--;
      s.falling.push({ x: s.x, y: s.y - 2, z: s.z, vx: s.dx * vh, vy: 0, vz: s.dz * vh });
    }
  }

  for (const b of s.falling) {
    b.vy -= 9.81 * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;
    const g = sim.map.heightAt(b.x, b.z);
    if (b.y <= g) {
      b.y = -1e9;
      sim.emit({ t: 'bomb', x: b.x, y: g, z: b.z });
      applyBlast(sim, b.x, g, b.z, bombRound(s.side), s.side, spec.pen);
    }
  }
  s.falling = s.falling.filter((b) => b.y > -1e8);

  if (!s.shotDown) groundFire(sim, s, dt);
  if (s.flown > RUN_IN_M * 2 && s.falling.length === 0) s.done = true;
  if (s.shotDown && s.y < -500 && s.falling.length === 0) s.done = true;
}

/** Enemy AA guns that can see the jet put bursts into it; enough hits bring it down. */
function groundFire(sim: Sim, s: Airstrike, dt: number): void {
  for (const u of sim.unitList) {
    if (!u.onMap || u.side === s.side) continue;
    const gun = u.weapons.find((w) => w.spec.kind === 'aagun' && w.ammo > 0);
    if (!gun) continue;
    const d = Math.hypot(s.x - u.x, s.y - u.y, s.z - u.z);
    if (d > gun.spec.airRange) continue;
    if (!sim.clearLine(u.x, u.y + 3, u.z, s.x, s.y, s.z)) continue;
    u.firedAt = sim.time;
    if (sim.tick % 10 === 0) {
      gun.ammo = Math.max(0, gun.ammo - gun.spec.burst);
      for (let i = 0; i < 3; i++) {
        sim.emit({ t: 'tracer', x: u.x, y: u.y + 3, z: u.z, tx: s.x + (sim.rng.next() - 0.5) * 60, ty: s.y + (sim.rng.next() - 0.5) * 30, tz: s.z + (sim.rng.next() - 0.5) * 60, delay: sim.rng.next() * 0.3, side: u.side });
      }
    }
    // about a 1 in 3 chance to down a jet crossing a Shilka's full envelope
    s.hp -= dt * 0.11 * (1 - d / gun.spec.airRange);
    if (s.hp <= 0) {
      s.shotDown = true;
      sim.message(u.side, `Zestrzelono ${AIRSTRIKE[s.side].aircraft}!`);
      sim.message(s.side, `${AIRSTRIKE[s.side].aircraft} zestrzelony`);
      return;
    }
  }
}

const BOMBS: Round[] = [0, 1].map((side) => ({
  id: 'HE', label: side === 0 ? 'Mk 82' : 'OFAB-250', v0: 0, k: 0, pen0: 120, penLossPerKm: 0,
  damage: 0.9, ricochetDeg: 90, blastRadius: AIRSTRIKE[side as Side].blastRadius, tracer: [1, 0.5, 0.2],
  effect: 'he', guided: false, lethalRadius: AIRSTRIKE[side as Side].lethalRadius,
}));

function bombRound(side: Side): Round {
  return BOMBS[side]!;
}
