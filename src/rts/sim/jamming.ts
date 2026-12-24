// Electronic warfare. A jammer at a halt with its mast up cuts the radio link of enemy drones around
// it: an FPV drone falls out of the sky, a recon quadcopter flies home blind, a fixed-wing one sends
// no picture while it is inside. Drones on a fibre-optic cable and the last dive are immune. The
// price: a transmitter can be heard, so the enemy gets a rough bearing on it every so often.

import { JAM, type Side } from '../config';
import type { Drone } from './drones';
import type { Sim } from './sim';
import type { Unit } from './unit';

/** Transmitting right now: switched on, halted and with the mast up. */
export function isJamming(sim: Sim, u: Unit): boolean {
  return u.spec.jammer !== undefined && u.onMap && u.jamOn && !u.moving && sim.time - u.movedAt >= JAM.setupS;
}

export function jammersOf(sim: Sim, side: Side): Unit[] {
  return sim.unitList.filter((u) => u.side === side && isJamming(sim, u));
}

/** Switches the selected jammers on or off (any on: all off). Returns the new state. */
export function toggleJamming(units: Unit[]): boolean {
  const js = units.filter((u) => u.spec.jammer);
  const on = !js.some((u) => u.jamOn);
  for (const u of js) {
    u.jamOn = on;
    u.jamFixAt = 0;
  }
  return on;
}

/** Once per tick, before the drones fly. */
export function updateJamming(sim: Sim, dt: number): void {
  let any = false;
  for (const u of sim.unitList) {
    if (!u.spec.jammer || !u.alive) continue;
    if (!isJamming(sim, u)) {
      u.jamFixAt = 0;
      continue;
    }
    any = true;
    if (u.jamFixAt === 0) u.jamFixAt = sim.time + JAM.fixEveryS * 0.6;
    else if (sim.time >= u.jamFixAt) {
      u.jamFixAt = sim.time + JAM.fixEveryS;
      const enemy = (1 - u.side) as Side;
      if (!u.visibleTo[enemy]) {
        const a = sim.rng.next() * Math.PI * 2;
        const r = JAM.fixErrorM * (0.35 + 0.65 * sim.rng.next());
        u.ghost[enemy] = { x: u.x + Math.sin(a) * r, z: u.z + Math.cos(a) * r, time: sim.time };
        sim.message(enemy, 'Namiar radiowy: przybliżone położenie zakłócacza na mapie');
      }
    }
  }
  if (sim.drones.length === 0) return;
  for (const d of sim.drones) {
    if (!any && !d.jammed) continue;
    d.jammed = false;
    if (d.done || d.shotDown || d.kind === 'lancet' || d.fibre) continue;
    const near = nearestJammer(sim, d);
    if (near < 0) continue;
    cutLink(sim, d, near, dt);
  }
}

/** Distance to the closest enemy jammer over its radius (0..1), -1 outside of all. */
function nearestJammer(sim: Sim, d: Drone): number {
  let best = -1;
  for (const u of sim.unitList) {
    if (u.side === d.side || !u.spec.jammer || !isJamming(sim, u)) continue;
    const q = Math.hypot(u.x - d.x, u.z - d.z) / u.spec.jammer.radius;
    if (q < 1 && (best < 0 || q < best)) best = q;
  }
  return best;
}

function cutLink(sim: Sim, d: Drone, q: number, dt: number): void {
  const strength = 0.1 + 0.9 * (1 - q);
  if (d.kind === 'mission') {
    d.jammed = true;
    return;
  }
  if (d.kind === 'recon') {
    d.jammed = true;
    if (d.phase === 'return' || sim.rng.next() >= JAM.reconLoss * strength * dt) return;
    d.phase = 'return';
    sim.message(d.side, `${d.name}: zakłócony, wraca do drużyny`);
    return;
  }
  // a dive is flown on momentum
  if (d.phase === 'dive') return;
  if (d.fibre === undefined) {
    d.fibre = d.ownerId >= 0 && sim.rng.next() < JAM.fibreShare;
    if (d.fibre) return;
  }
  if (sim.rng.next() >= JAM.fpvLoss * strength * dt) return;
  d.hp = 0;
  d.shotDown = true;
  d.vy = 0;
  sim.message(d.side, `${d.name}: utracono łączność (zakłócanie)`);
  sim.message(1 - d.side, 'Zakłócono drona nieprzyjaciela');
}
