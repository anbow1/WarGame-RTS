// The opposing commander's base in a meeting battle (base.ts): what it builds, when and where. It
// pays the same prices from the same points as the player; its first troops come before its walls.

import { BASE, type Side } from '../config';
import { type BuildKind, baseOf, canPlace, countOf, hqOf, limitOf, nextStage, startBuilding, startStage } from './base';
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
      const spot = this.spot(sim, p.what);
      if (!spot) continue;
      if (sim.sides[this.side].points < BASE.buildings[p.what].cost) return true;
      startBuilding(sim, this.side, p.what, spot.x, spot.z, spot.heading);
      return false;
    }
    return false;
  }

  /** Behind the camp for stores and barracks, on its own side of a held place for an outpost, towards the enemy for sandbags. */
  private spot(sim: Sim, what: BuildKind): { x: number; z: number; heading: number } | null {
    const out = this.side === 0 ? 1 : -1;
    const heading = out * (Math.PI / 2);
    const tries: { x: number; z: number; from: number; to: number; dir: number }[] = [];
    if (what === 'outpost') {
      const safe = sim.objectives.filter((o) => o.owner === this.side && !o.contested && !this.danger(sim, o.site.x, o.site.z, 900));
      for (const o of safe.sort((a, b) => (b.site.x - a.site.x) * out)) tries.push({ x: o.site.x, z: o.site.z, from: 60, to: BASE.outpostLand, dir: Math.PI + (out < 0 ? Math.PI : 0) });
    } else if (what === 'nest') {
      for (const d of baseOf(sim, this.side, 'outpost')) {
        if (sim.time >= (d.readyAt ?? 0) && !this.danger(sim, d.x, d.z, 700)) tries.push({ x: d.x, z: d.z, from: 40, to: BASE.outpostBuildLand, dir: out > 0 ? 0 : Math.PI });
      }
    } else {
      const hq = hqOf(sim, this.side)!;
      tries.push({ x: hq.x, z: hq.z, from: 40, to: BASE.stages[hq.level ?? 1]!.land, dir: out > 0 ? Math.PI : 0 });
    }
    for (const t of tries) {
      for (let r = t.from; r < t.to; r += 22) {
        for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5]) {
          const a = t.dir + k * 0.55;
          const x = t.x + Math.cos(a) * r;
          const z = t.z + Math.sin(a) * r;
          if (canPlace(sim, this.side, what, x, z)) return { x, z, heading };
        }
      }
    }
    return null;
  }

  private danger(sim: Sim, x: number, z: number, r: number): boolean {
    return sim.unitList.some((e) => e.onMap && e.side !== this.side && !e.isAir && e.visibleTo[this.side] && Math.hypot(e.x - x, e.z - z) < r);
  }
}
