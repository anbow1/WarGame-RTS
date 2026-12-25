// Enemy howitzers that shell whoever halts in the watched area and change position after every salvo.

import type { Side } from '../config';
import { orderFireMission, orderMove } from '../sim/orders';
import type { Sim } from '../sim/sim';
import { isCounterBatteryReady, isRevealedArtillery } from '../sim/spotting';
import type { Unit } from '../sim/unit';

interface Point {
  x: number;
  z: number;
}

export interface BatteryGun {
  unitId: number;
  positions: Point[];
  /** index of the position it stands on or drives to */
  at: number;
  /** seconds between salvos */
  interval: number;
  readyAt: number;
  /** it has fired from here and has to leave */
  spent: boolean;
  salvos: number;
  /** the stretch its observers watch: halted units in it are shelled without being seen by anyone else */
  watch: Point & { radius: number };
  /** seconds a unit has to stand still in it before it draws fire */
  haltSeconds: number;
}

/** A gun leaves its position when it sees an enemy ground unit closer than this (m). */
const THREAT_M = 900;
const CLUSTER_M = 90;
const OWN_SAFE_M = 200;

export const cloneBatteryGun = (g: BatteryGun): BatteryGun => ({ ...g, positions: g.positions.map((p) => ({ ...p })), watch: { ...g.watch } });

/** Called once per second for every gun of the mission's batteries. */
export function updateBatteries(sim: Sim, guns: BatteryGun[], playerSide: Side): void {
  if (guns.length === 0) return;
  const targets = sim.unitList.filter((u) => u.side === playerSide && u.onMap && !u.isAir);
  const own = sim.unitList.filter((u) => u.side !== playerSide && u.onMap && !u.isAir);
  for (const g of guns) {
    const u = sim.units.get(g.unitId);
    if (!u?.alive || !u.onMap) continue;
    const w = u.weapons[0]!;
    if (u.orders.length > 0 || u.path || w.burstLeft > 0) continue;
    const threat = targets.filter((t) => t.visibleTo[u.side] && Math.hypot(t.x - u.x, t.z - u.z) < THREAT_M);
    if ((g.spent || threat.length > 0) && !u.immobilized) {
      const next = nextPosition(g, threat.length > 0 ? targets.filter((t) => t.visibleTo[u.side]) : []);
      g.spent = false;
      if (next !== g.at) {
        g.at = next;
        // shells wait at the prepared positions
        w.ammo = Math.min(w.spec.ammo, w.ammo + w.spec.burst);
        orderMove(sim, [u], g.positions[next]!.x, g.positions[next]!.z, { fast: true });
        continue;
      }
    }
    if (sim.time < g.readyAt || w.ammo <= 0 || w.cooldown > 0) continue;
    const aim = pickTarget(sim, g, u, targets, own);
    if (!aim) continue;
    orderFireMission(sim, [u], aim.x, aim.z, false, 1);
    g.spent = true;
    g.readyAt = sim.time + g.interval;
    const first = guns.every((o) => o.salvos === 0);
    g.salvos++;
    if (first) sim.message(playerSide, 'Haubica wroga strzela. Radar pokazuje jej stanowisko przez 40 sekund, potem się przeniesie.');
  }
}

/** The next position in turn, or the one farthest from the units that drove the gun out. */
function nextPosition(g: BatteryGun, threats: Unit[]): number {
  if (threats.length === 0) return (g.at + 1) % g.positions.length;
  let best = g.at;
  let bestD = -1;
  g.positions.forEach((p, i) => {
    const d = Math.min(...threats.map((t) => Math.hypot(t.x - p.x, t.z - p.z)));
    if (d > bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

function pickTarget(sim: Sim, g: BatteryGun, u: Unit, targets: Unit[], own: Unit[]): Point | null {
  const spec = u.weapons[0]!.spec;
  const known = targets.filter((t) => {
    // guns and mortars that have just fired show up on the counter-battery radar
    if (isRevealedArtillery(sim, t, u.side)) return isCounterBatteryReady(sim, t, u.side);
    return t.stillTime >= g.haltSeconds && (t.visibleTo[u.side] || Math.hypot(t.x - g.watch.x, t.z - g.watch.z) <= g.watch.radius);
  });
  let best: Unit | null = null;
  let bestScore = 0;
  for (const t of known) {
    const d = Math.hypot(t.x - u.x, t.z - u.z);
    if (d < (spec.minRange ?? 0) || d > spec.range * 0.95) continue;
    if (own.some((f) => Math.hypot(f.x - t.x, f.z - t.z) < OWN_SAFE_M)) continue;
    let score = isRevealedArtillery(sim, t, u.side) ? 4 : 0;
    for (const o of known) if (Math.hypot(o.x - t.x, o.z - t.z) < CLUSTER_M) score += o.isInfantry ? 1.5 : o.spec.cls === 'tank' ? 0.8 : 1.2;
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return best ? { x: best.x, z: best.z } : null;
}
