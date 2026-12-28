// What a right click means: attack an enemy, board a carrier, shell a building, occupy a house, fire
// artillery at a far point, or move there. Shared by the browser's controls and the Godot version;
// they only find out what lies under the cursor.

import { isIndirectWeapon, type Side } from '../config';
import type { DepotState } from './depots';
import { canGarrison } from './garrison';
import { orderAttack, orderAttackDepot, orderEmbark, orderFireMission, orderGarrison, orderMove } from './orders';
import type { Sim } from './sim';
import type { Unit } from './unit';

/** What is under the cursor. Everything but the unit is looked up only when it matters. */
export interface ClickTarget {
  unit: Unit | null;
  depot(): DepotState | null;
  /** index in map.buildings, -1 for none */
  building(): number;
  ground(): [number, number] | null;
}

export interface OrderMark {
  x: number;
  z: number;
  kind: 'move' | 'run' | 'attack';
}

/** Gives the order; false when there is nothing to do, else the mark to show (null: none). */
export function contextOrder(sim: Sim, side: Side, sel: Unit[], at: ClickTarget, queue: boolean, fast: boolean): OrderMark | null | false {
  if (sel.length === 0) return false;
  const target = at.unit;
  if (target && target.side !== side) {
    orderAttack(sim, sel, target);
    return { x: target.x, z: target.z, kind: 'attack' };
  }
  if (target && target.spec.capacity > 0 && sel.some((u) => u.isInfantry)) {
    orderEmbark(sim, sel.filter((u) => u.isInfantry), target);
    const rest = sel.filter((u) => !u.isInfantry && u !== target);
    if (rest.length > 0) orderMove(sim, rest, target.x, target.z, { queue, fast });
    return null;
  }
  const depot = at.depot();
  if (depot) {
    orderAttackDepot(sim, sel, depot);
    return { x: depot.x, z: depot.z, kind: 'attack' };
  }
  const bi = at.building();
  if (bi >= 0 && sel.some(canGarrison)) {
    orderGarrison(sim, sel.filter(canGarrison), bi, queue, fast);
    const rest = sel.filter((u) => !canGarrison(u));
    const b = sim.map.buildings[bi]!;
    if (rest.length > 0) orderMove(sim, rest, b.x, b.z, { queue, fast });
    return { x: b.x, z: b.z, kind: fast ? 'run' : 'move' };
  }
  const g = at.ground();
  if (!g) return false;
  if (sel.every((u) => u.spec.cls === 'artillery')) {
    const gy = sim.map.heightAt(g[0], g[1]) + 1.5;
    const indirectShot = sel.some((u) => {
      const w = u.weapons.find((ws) => isIndirectWeapon(ws.spec.kind));
      if (!w || w.ammo < (w.spec.kind === 'mlrs' ? w.spec.burst : 1)) return false;
      const d = Math.hypot(g[0] - u.x, g[1] - u.z);
      if (d < (w.spec.minRange ?? 0) || d > w.spec.range) return false;
      return d > u.spec.optics || !sim.clearLine(u.x, u.y + u.eyeHeight, u.z, g[0], gy, g[1]);
    });
    if (indirectShot && orderFireMission(sim, sel, g[0], g[1], false, undefined, { scoot: true }) > 0) return { x: g[0], z: g[1], kind: 'attack' };
  }
  orderMove(sim, sel, g[0], g[1], { queue, fast });
  return { x: g[0], z: g[1], kind: fast ? 'run' : 'move' };
}
