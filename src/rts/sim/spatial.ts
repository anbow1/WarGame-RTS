import { MAP_HALF_M } from '../config';
import type { Unit } from './unit';

/** Uniform bucket grid over the map, rebuilt every tick; neighbour queries for steering and hits. */
export class SpatialHash {
  private readonly n: number;
  private readonly buckets: Unit[][];

  constructor(readonly cellM = 100) {
    this.n = Math.ceil((MAP_HALF_M * 2) / cellM);
    this.buckets = Array.from({ length: this.n * this.n }, () => []);
  }

  rebuild(units: Iterable<Unit>): void {
    for (const b of this.buckets) b.length = 0;
    for (const u of units) if (u.onMap) this.buckets[this.index(u.x, u.z)]!.push(u);
  }

  /** Calls `f` for every unit whose bucket overlaps the circle; `f` does the exact distance test. */
  query(x: number, z: number, r: number, f: (u: Unit) => void): void {
    const i0 = this.cell(x - r);
    const i1 = this.cell(x + r);
    const j0 = this.cell(z - r);
    const j1 = this.cell(z + r);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (const u of this.buckets[j * this.n + i]!) f(u);
  }

  private cell(v: number): number {
    return Math.min(this.n - 1, Math.max(0, Math.floor((v + MAP_HALF_M) / this.cellM)));
  }

  private index(x: number, z: number): number {
    return this.cell(z) * this.n + this.cell(x);
  }
}
