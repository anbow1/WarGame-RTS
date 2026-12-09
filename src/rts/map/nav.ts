/**
 * Grid path finding (A*, 8-connected) over a square grid of cells, each with a traversal cost in
 * seconds per metre (Infinity = impassable). Pure and DOM-free so tests can build tiny grids.
 */
export class NavGrid {
  /** world x/z of the grid's (0,0) corner */
  readonly origin: number;
  private readonly g: Float32Array;
  private readonly from: Int32Array;
  private readonly stamp: Uint32Array;
  private readonly closed: Uint32Array;
  private gen = 1;
  private readonly heap: Heap;

  constructor(
    readonly n: number,
    readonly cellM: number,
    /** world extent is [-n·cellM/2, +n·cellM/2] on both axes */
  ) {
    this.origin = (-n * cellM) / 2;
    this.g = new Float32Array(n * n);
    this.from = new Int32Array(n * n);
    this.stamp = new Uint32Array(n * n);
    this.closed = new Uint32Array(n * n);
    this.heap = new Heap(n * n);
  }

  cellOf(x: number, z: number): number {
    const i = clampInt(Math.floor((x - this.origin) / this.cellM), 0, this.n - 1);
    const j = clampInt(Math.floor((z - this.origin) / this.cellM), 0, this.n - 1);
    return j * this.n + i;
  }

  centreX(cell: number): number {
    return this.origin + ((cell % this.n) + 0.5) * this.cellM;
  }

  centreZ(cell: number): number {
    return this.origin + (Math.floor(cell / this.n) + 0.5) * this.cellM;
  }

  /**
   * Cheapest path from (ax,az) to (bx,bz) over `cost` (s/m per cell). Returns world waypoints
   * after string pulling, ending exactly at the goal, or null when the goal is unreachable.
   * If the goal cell itself is impassable the nearest passable cell around it is used instead.
   */
  find(cost: Float32Array, ax: number, az: number, bx: number, bz: number, clear?: (ax: number, az: number, bx: number, bz: number) => boolean): [number, number][] | null {
    const n = this.n;
    const start = this.cellOf(ax, az);
    let goal = this.cellOf(bx, bz);
    let exactGoal = true;
    if (!Number.isFinite(cost[goal]!)) {
      const alt = this.nearestPassable(cost, goal, 12);
      if (alt < 0) return null;
      goal = alt;
      exactGoal = false;
    }
    if (start === goal) return [[bx, bz]];

    let minCost = Infinity;
    for (let k = 0; k < cost.length; k += 97) if (cost[k]! < minCost) minCost = cost[k]!;
    minCost = Math.min(minCost, cost[start]!, cost[goal]!);
    if (!Number.isFinite(minCost)) minCost = 0.01;

    const gen = ++this.gen;
    const heap = this.heap;
    heap.clear();
    this.g[start] = 0;
    this.stamp[start] = gen;
    this.from[start] = -1;
    const gi = goal % n;
    const gj = Math.floor(goal / n);
    const h = (c: number) => {
      const dx = Math.abs((c % n) - gi);
      const dz = Math.abs(Math.floor(c / n) - gj);
      return (Math.max(dx, dz) + 0.4142 * Math.min(dx, dz)) * this.cellM * minCost;
    };
    heap.push(start, h(start));
    let found = false;
    while (heap.size > 0) {
      const cur = heap.pop();
      if (cur === goal) {
        found = true;
        break;
      }
      if (this.closed[cur] === gen) continue;
      this.closed[cur] = gen;
      const ci = cur % n;
      const cj = Math.floor(cur / n);
      // a vehicle that ended up in a blocked (built-up) cell still needs a way out: price its own cell as the cheapest
      const cCost = Number.isFinite(cost[cur]!) ? cost[cur]! : minCost;
      for (let k = 0; k < 8; k++) {
        const ni = ci + DI[k]!;
        const nj = cj + DJ[k]!;
        if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
        const nb = nj * n + ni;
        const nCost = cost[nb]!;
        if (!Number.isFinite(nCost) || this.closed[nb] === gen) continue;
        const diagonal = k >= 4;
        if (diagonal) {
          // no corner cutting past impassable cells
          if (!Number.isFinite(cost[cj * n + ni]!) || !Number.isFinite(cost[nj * n + ci]!)) continue;
        }
        const stepM = diagonal ? this.cellM * Math.SQRT2 : this.cellM;
        const tentative = this.g[cur]! + stepM * 0.5 * (cCost + nCost);
        if (this.stamp[nb] !== gen || tentative < this.g[nb]!) {
          this.stamp[nb] = gen;
          this.g[nb] = tentative;
          this.from[nb] = cur;
          heap.push(nb, tentative + h(nb));
        }
      }
    }
    if (!found) return null;

    const cells: number[] = [];
    for (let c = goal; c >= 0; c = this.from[c]!) cells.push(c);
    cells.reverse();
    const pulled = this.stringPull(cost, cells, clear);
    const out: [number, number][] = [];
    for (let k = 1; k < pulled.length - 1; k++) out.push([this.centreX(pulled[k]!), this.centreZ(pulled[k]!)]);
    out.push(exactGoal ? [bx, bz] : [this.centreX(goal), this.centreZ(goal)]);
    return out;
  }

  /** Total cost (s) of the last path's cells, for tests and estimates. */
  pathCost(cost: Float32Array, pts: [number, number][], ax: number, az: number): number {
    let total = 0;
    let px = ax;
    let pz = az;
    for (const [x, z] of pts) {
      const len = Math.hypot(x - px, z - pz);
      const steps = Math.max(1, Math.ceil(len / (this.cellM * 0.5)));
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        total += (len / steps) * cost[this.cellOf(px + (x - px) * t, pz + (z - pz) * t)]!;
      }
      px = x;
      pz = z;
    }
    return total;
  }

  private nearestPassable(cost: Float32Array, cell: number, maxRing: number): number {
    const n = this.n;
    const ci = cell % n;
    const cj = Math.floor(cell / n);
    for (let r = 1; r <= maxRing; r++) {
      let best = -1;
      let bestD = Infinity;
      for (let dj = -r; dj <= r; dj++) {
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const i = ci + di;
          const j = cj + dj;
          if (i < 0 || j < 0 || i >= n || j >= n) continue;
          const c = j * n + i;
          const d = di * di + dj * dj;
          if (Number.isFinite(cost[c]!) && d < bestD) {
            bestD = d;
            best = c;
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /**
   * Drops intermediate cells while the straight line stays on cells no dearer than the ones the
   * path itself used, so a path that follows a road is not pulled across the field beside it.
   */
  private stringPull(cost: Float32Array, cells: number[], clear?: (ax: number, az: number, bx: number, bz: number) => boolean): number[] {
    if (cells.length <= 2) return cells;
    const out = [cells[0]!];
    let i = 0;
    while (i < cells.length - 1) {
      let best = i + 1;
      let maxAlong = Math.max(cost[cells[i]!]!, cost[cells[i + 1]!]!);
      for (let j = i + 2; j < cells.length && j <= i + 48; j++) {
        maxAlong = Math.max(maxAlong, cost[cells[j]!]!);
        if (this.lineWithin(cost, cells[i]!, cells[j]!, maxAlong * 1.02)) best = j;
      }
      // the caller's own check (e.g. houses in the way): fall back to a nearer cell until the line is clear
      while (clear && best > i + 1 && !clear(this.centreX(cells[i]!), this.centreZ(cells[i]!), this.centreX(cells[best]!), this.centreZ(cells[best]!))) best--;
      out.push(cells[best]!);
      i = best;
    }
    return out;
  }

  private lineWithin(cost: Float32Array, a: number, b: number, limit: number): boolean {
    const n = this.n;
    const ax = (a % n) + 0.5;
    const az = Math.floor(a / n) + 0.5;
    const bx = (b % n) + 0.5;
    const bz = Math.floor(b / n) + 0.5;
    const steps = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(bz - az)) * 3);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const c = Math.floor(az + (bz - az) * t) * n + Math.floor(ax + (bx - ax) * t);
      const v = cost[c]!;
      if (!(v <= limit)) return false;
    }
    return true;
  }
}

const DI = [1, -1, 0, 0, 1, 1, -1, -1];
const DJ = [0, 0, 1, -1, 1, -1, 1, -1];

function clampInt(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Binary min-heap of cell indices keyed by f-score. Stale entries are skipped by the caller. */
class Heap {
  private readonly items: Int32Array;
  private readonly keys: Float32Array;
  size = 0;

  constructor(capacity: number) {
    // a cell can be pushed several times (decrease-key by re-push)
    this.items = new Int32Array(capacity * 4);
    this.keys = new Float32Array(capacity * 4);
  }

  clear(): void {
    this.size = 0;
  }

  push(item: number, key: number): void {
    if (this.size >= this.items.length) throw new Error(`A* heap overflow at ${this.size} entries`);
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= key) break;
      this.items[i] = this.items[p]!;
      this.keys[i] = this.keys[p]!;
      i = p;
    }
    this.items[i] = item;
    this.keys[i] = key;
  }

  pop(): number {
    const top = this.items[0]!;
    const lastItem = this.items[--this.size]!;
    const lastKey = this.keys[this.size]!;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      if (l >= this.size) break;
      const r = l + 1;
      const c = r < this.size && this.keys[r]! < this.keys[l]! ? r : l;
      if (this.keys[c]! >= lastKey) break;
      this.items[i] = this.items[c]!;
      this.keys[i] = this.keys[c]!;
      i = c;
    }
    this.items[i] = lastItem;
    this.keys[i] = lastKey;
    return top;
  }
}
