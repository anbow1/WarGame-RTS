// The opposing commander's base in a skirmish (base.ts): what it builds, when and where. It
// pays the same prices from the same points as the player; its first troops come before its walls.

import { BASE, type Side } from '../config';
import { type BuildKind, countOf, findSpot, hqOf, limitOf, nextStage, startBuilding, startStage } from './base';
import type { Sim } from './sim';

/** The order of works: from when (s) each is wanted. `stage` is the camp's next stage. */
const PLAN: readonly { what: BuildKind | 'stage'; count: number; from: number }[] = [
  { what: 'supply', count: 1, from: 40 },
  { what: 'outpost', count: 1, from: 210 },
  { what: 'stage', count: 2, from: 270 },
  { what: 'supply', count: 2, from: 330 },
  { what: 'barracks', count: 1, from: 420 },
  { what: 'nest', count: 2, from: 450 },
  { what: 'outpost', count: 2, from: 540 },
  { what: 'stage', count: 3, from: 660 },
  { what: 'supply', count: 4, from: 720 },
  { what: 'nest', count: 5, from: 780 },
];

export class BaseBuilder {
  constructor(private readonly side: Side) {}

  /** True while it is saving for the next work: nothing else is bought meanwhile. */
  update(sim: Sim): boolean {
    if (!sim.bases) return false;
    const hq = hqOf(sim, this.side);
    if (!hq) return false;
    if (hq.destroyed) {
      startStage(sim, this.side);
      return false;
    }
    for (const p of PLAN) {
      if (sim.time < p.from) continue;
      if (p.what === 'stage') {
        if ((hq.level ?? 1) >= p.count) continue;
        const n = nextStage(sim, this.side);
        if (!n) continue;
        if (n.blocked === '') startStage(sim, this.side);
        return n.blocked === 'za mało punktów';
      }
      if (countOf(sim, this.side, p.what) >= Math.min(p.count, limitOf(sim, this.side, p.what))) continue;
      const spot = findSpot(sim, this.side, p.what);
      if (!spot) continue;
      if (sim.sides[this.side].points < BASE.buildings[p.what].cost) return true;
      startBuilding(sim, this.side, p.what, spot.x, spot.z, spot.heading);
      return false;
    }
    return false;
  }
}
