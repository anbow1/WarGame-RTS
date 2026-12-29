// What stands along the roads: electricity poles and the wires between them, a high voltage line across
// the fields, street lamps, road signs, bus stops, rails at the bridges, wayside crosses, wells, stacks
// of logs. Plain sums from the map, shared by the browser and the Godot version. Visual only: the
// simulation knows nothing of it, and all of it stands clear of the roads.

import { Rng } from '../../core/rng';
import { MAP_HALF_M, WATER_LEVEL_M } from '../config';
import type { Prop } from './farmPlacement';
import { COVER, type GameMap } from './gameMap';

export const ROADSIDE_MODELS = [
  'pole', 'pole_end', 'pylon', 'lamp', 'stop', 'logs', 'rail', 'well', 'cross', 'cabinet',
  'sign_city', 'sign_main', 'sign_yield', 'sign_stop', 'sign_turn', 'sign_tons',
] as const;
export type RoadsideModel = (typeof ROADSIDE_MODELS)[number];

/** Wires from one pole or pylon to the next (indices into the things). */
export interface WireSpan {
  a: number;
  b: number;
  high: boolean;
}

export interface Roadside {
  /** `model` counts in ROADSIDE_MODELS */
  things: Prop[];
  spans: WireSpan[];
}

type V = [number, number];
/** a place on a road and the direction there */
interface Step {
  p: V;
  d: V;
}

const HASH_M = 24;
const POLE_STEP_M = 46;
/** no span between two poles is longer (m) */
export const POLE_SPAN_MAX_M = 105;
const PYLON_STEP_M = 250;
/** height (m) of the lowest wire on a pole, and its sag as a share of the span */
export const POLE_LOW_WIRE_M = 7.9;
export const POLE_SAG = 0.018;
/** what must stay free under a wire (m) */
const HEADROOM_M = 4.6;

const dist = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const along = (p: V, d: V, m: number): V => [p[0] + d[0] * m, p[1] + d[1] * m];
const back = (d: V): V => [-d[0], -d[1]];
/** to the right of who drives along d */
const right = (d: V): V => [-d[1], d[0]];
/** the heading at which a model's own +z looks along d */
const turn = (d: V) => Math.atan2(d[0], d[1]);

function nearest(p: V, a: V, b: V): V {
  const x = b[0] - a[0];
  const z = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * z) / (x * x + z * z || 1)));
  return [a[0] + x * t, a[1] + z * t];
}

/** A road as places every `step` metres. */
function walk(road: V[], step: number, from = 0): Step[] {
  const out: Step[] = [];
  let gone = 0;
  let next = from;
  for (let i = 1; i < road.length; i++) {
    const a = road[i - 1]!;
    const b = road[i]!;
    const l = dist(a, b);
    if (l < 0.01) continue;
    const d: V = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    for (; next <= gone + l; next += step) out.push({ p: along(a, d, next - gone), d });
    gone += l;
  }
  return out;
}

export function placeRoadside(map: GameMap): Roadside {
  const things: Prop[] = [];
  const spans: WireSpan[] = [];
  const rng = new Rng(map.seed * 7 + 3);
  const roads = map.roads as V[][];
  const streets = map.streetStart;
  const key = (x: number, z: number, s = HASH_M) => Math.floor((x + 9000) / s) * 4096 + Math.floor((z + 9000) / s);

  const cells = new Map<number, number[]>();
  const add = (model: RoadsideModel, p: V, yaw: number): number => {
    const i = things.length;
    things.push({ model: ROADSIDE_MODELS.indexOf(model), x: p[0], z: p[1], yaw });
    const k = key(p[0], p[1]);
    const l = cells.get(k);
    if (l) l.push(i);
    else cells.set(k, [i]);
    return i;
  };
  const name = (i: number) => ROADSIDE_MODELS[things[i]!.model]!;
  const at = (i: number): V => [things[i]!.x, things[i]!.z];
  const ground = (p: V) => Math.max(0, map.heightAt(p[0], p[1]));

  /** metres to the nearest thing whose model begins with `alike`, at most `most` */
  const fromThing = (p: V, alike = '', most = HASH_M): number => {
    let d = most;
    const n = Math.ceil(most / HASH_M);
    for (let i = -n; i <= n; i++) {
      for (let j = -n; j <= n; j++) {
        for (const k of cells.get(key(p[0] + i * HASH_M, p[1] + j * HASH_M)) ?? []) {
          if (name(k).startsWith(alike)) d = Math.min(d, dist(at(k), p));
        }
      }
    }
    return d;
  };

  const ways = new Map<number, Set<[V, V]>>();
  for (const road of roads) {
    for (let i = 1; i < road.length; i++) {
      const s: [V, V] = [road[i - 1]!, road[i]!];
      const n = Math.max(1, Math.ceil(dist(s[0], s[1]) / 12));
      for (let j = 0; j <= n; j++) {
        const k = key(s[0][0] + ((s[1][0] - s[0][0]) * j) / n, s[0][1] + ((s[1][1] - s[0][1]) * j) / n);
        let l = ways.get(k);
        if (!l) ways.set(k, (l = new Set()));
        l.add(s);
      }
    }
  }
  /** metres to the middle of the nearest road, at most 16 */
  const fromRoad = (p: V): number => {
    let d = 16;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const [a, b] of ways.get(key(p[0] + i * HASH_M, p[1] + j * HASH_M)) ?? []) d = Math.min(d, dist(nearest(p, a, b), p));
      }
    }
    return d;
  };
  /** the nearest place on a road within 6 m of p */
  const wayAt = (p: V): Step | null => {
    let best: Step | null = null;
    let d = 6;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const [a, b] of ways.get(key(p[0] + i * HASH_M, p[1] + j * HASH_M)) ?? []) {
          const q = nearest(p, a, b);
          const l = dist(a, b);
          if (dist(q, p) >= d || l < 0.1) continue;
          d = dist(q, p);
          best = { p: q, d: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
        }
      }
    }
    return best;
  };

  /** dry, not steep, `road` m off every road, `house` m from the walls, `gap` m from other things */
  const free = (p: V, road: number, house: number, gap: number): boolean => {
    const [x, z] = p;
    if (Math.abs(x) > MAP_HALF_M - 30 || Math.abs(z) > MAP_HALF_M - 30) return false;
    if (map.heightAt(x, z) < WATER_LEVEL_M + 0.6 || map.slopeAt(x, z) > 0.39) return false;
    return fromRoad(p) >= road && map.buildingAt(x, z, house) < 0 && fromThing(p) >= gap;
  };

  // ---------------------------------------------------------------- the high voltage line
  /** one straight line from edge to edge, the way that keeps to the fields best */
  const highVoltage = (): void => {
    const cost: Record<number, number> = { [COVER.FOREST]: 1, [COVER.TOWN]: 4 };
    let best: { off: V; d: V } | null = null;
    let least = Infinity;
    const edge = MAP_HALF_M * 1.5;
    for (let k = 0; k < 40; k++) {
      const a = rng.next() * Math.PI;
      const d: V = [Math.cos(a), Math.sin(a)];
      const off = along([0, 0], right(d), rng.range(-0.55, 0.55) * MAP_HALF_M);
      let bad = 0;
      let n = 0;
      for (let t = -edge; t < edge; t += PYLON_STEP_M / 5) {
        const p = along(off, d, t);
        if (Math.abs(p[0]) > MAP_HALF_M - 60 || Math.abs(p[1]) > MAP_HALF_M - 60) continue;
        n++;
        bad += cost[map.coverAt(p[0], p[1])] ?? 0;
        for (const s of map.settlements) if (dist(p, [s.x, s.z]) < s.r + 60) bad += 6;
      }
      if (n > 60 && bad / n < least) {
        least = bad / n;
        best = { off, d };
      }
    }
    if (!best) return;
    let last = -1;
    for (let t = -edge; t < edge; t += PYLON_STEP_M) {
      let here = -1;
      for (const shift of [0, 25, -25, 50, -50, 75, -75]) {
        const p = along(best.off, best.d, t + shift);
        if (Math.abs(p[0]) > MAP_HALF_M - 40 || Math.abs(p[1]) > MAP_HALF_M - 40) continue;
        const c = map.coverAt(p[0], p[1]);
        if ((c !== COVER.OPEN && c !== COVER.FOREST) || !free(p, 13, 25, 20)) continue;
        here = add('pylon', p, turn(best.d));
        break;
      }
      if (here < 0) continue;
      if (last >= 0 && dist(at(last), at(here)) < PYLON_STEP_M * 2.4) spans.push({ a: last, b: here, high: true });
      last = here;
    }
  };

  // ---------------------------------------------------------------- signs
  /** a sign at the right hand of who drives along d, looking at them */
  const sign = (model: RoadsideModel, p: V, d: V): void => {
    const q = along(p, right(d), 5.6);
    if (free(q, 4.6, 0.8, 3) && fromThing(q, 'sign') > 9) add(model, q, turn(d));
  };
  /** something looking at the road, `off` m from its middle, on whichever side there is room */
  const byRoad = (model: RoadsideModel, s: Step, off: number, road: number, house = 2, extra = 0): boolean => {
    for (const side of [1, -1]) {
      const out: V = [right(s.d)[0] * side, right(s.d)[1] * side];
      const q = along(s.p, out, off);
      if (!free(q, road, house, 4)) continue;
      add(model, q, turn(back(out)) + extra);
      return true;
    }
    return false;
  };
  /** where a road passes within 5 m of p, unless it ends there */
  const meets = (road: V[], p: V): Step | null => {
    for (let k = 1; k < road.length; k++) {
      const a = road[k - 1]!;
      const b = road[k]!;
      const l = dist(a, b);
      const q = nearest(p, a, b);
      if (dist(q, p) >= 5 || l < 0.1) continue;
      if ((k === 1 && dist(q, a) < 8) || (k === road.length - 1 && dist(q, b) < 8)) return null;
      return { p: q, d: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
    }
    return null;
  };
  const signs = (): void => {
    roads.forEach((road, i) => {
      const list = walk(road, 6);
      if (list.length < 12) return;
      // where this road runs into another
      for (const end of [0, 1]) {
        const e = end === 0 ? list[0]! : list[list.length - 1]!;
        const d = end === 0 ? back(e.d) : e.d;
        for (let j = 0; j < roads.length; j++) {
          if (j === i || (j >= streets && i < streets)) continue;
          const hit = meets(roads[j]!, e.p);
          if (!hit) continue;
          sign(rng.next() < 0.3 ? 'sign_stop' : 'sign_yield', along(e.p, d, -13), d);
          if (j < streets) {
            sign('sign_main', along(hit.p, hit.d, -45), hit.d);
            sign('sign_main', along(hit.p, hit.d, 45), back(hit.d));
          }
          if (i < streets && rng.next() < 0.3) byRoad('cross', hit, 11, 6);
          break;
        }
      }
      if (i >= streets) return;
      let inside = '';
      list.forEach((s, k) => {
        let now = '';
        for (const t of map.settlements) if (dist(s.p, [t.x, t.z]) < t.r * 1.05 + 20) now = t.name;
        if (k > 0 && now !== inside) sign('sign_city', s.p, now ? s.d : back(s.d));
        inside = now;
        // a sharp bend: three arrows on its outer side. They point left, so they look at those for whom
        // the road turns left
        if (k <= 5 || k >= list.length - 5 || now) return;
        const a = list[k - 4]!.d;
        const b = list[k + 4]!.d;
        const bend = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
        if (Math.abs(bend) <= 0.85 || fromThing(s.p, 'sign_turn') < 23) return;
        for (const m of [-2, 0, 2]) {
          const w = list[k + m]!;
          const q = along(w.p, right(w.d), -Math.sign(bend) * 5.8);
          if (free(q, 4.6, 0.8, 2)) add('sign_turn', q, turn(bend > 0 ? back(w.d) : w.d) - 0.25);
        }
      });
    });
  };

  const atBridges = (): void => {
    for (const b of map.bridges) {
      const a: V = [b.ax, b.az];
      const c: V = [b.bx, b.bz];
      const l = dist(a, c) || 1;
      const d: V = [(c[0] - a[0]) / l, (c[1] - a[1]) / l];
      for (const [e, out] of [[a, back(d)], [c, d]] as [V, V][]) {
        sign('sign_tons', along(e, out, 42), back(out));
        for (const side of [1, -1]) {
          for (let k = 0; k < 5; k++) {
            // along the road where it leaves the bridge
            const way = wayAt(along(e, out, 3 + 4 * k));
            if (!way) continue;
            const o: V = [right(way.d)[0] * side, right(way.d)[1] * side];
            const q = along(way.p, o, 5);
            if (map.heightAt(q[0], q[1]) > WATER_LEVEL_M + 0.3 && map.buildingAt(q[0], q[1], 1) < 0 && fromRoad(q) > 4) add('rail', q, turn(o));
          }
        }
      }
    }
  };

  const byVillages = (): void => {
    for (const s of map.settlements) {
      let stops = 0;
      let crosses = 0;
      for (const road of roads.slice(0, streets)) {
        for (const w of walk(road, 20, 10)) {
          const far = dist(w.p, [s.x, s.z]);
          // its open side is the model's +x
          if (stops < (s.r < 300 ? 2 : 4) && far < s.r * 0.8 && fromThing(w.p, 'stop', 320) >= 320 && rng.next() < 0.25 && byRoad('stop', w, 7, 5.8, 1.6, -Math.PI / 2)) stops++;
          if (crosses < 1 && far > s.r && far < s.r + 220 && rng.next() < 0.3 && byRoad('cross', w, 8.5, 6)) crosses++;
        }
      }
    }
  };

  // ---------------------------------------------------------------- poles and lamps
  /** whether the lowest wire between two poles leaves room for a tank under it */
  const clear = (a: number, b: number): boolean => {
    const p = at(a);
    const q = at(b);
    const ya = ground(p);
    const yb = ground(q);
    const l = dist(p, q);
    for (let i = 1; i < 8; i++) {
      const k = i / 8;
      const y = ya + (yb - ya) * k + POLE_LOW_WIRE_M - l * POLE_SAG * 4 * k * (1 - k);
      if (y - map.heightAt(p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k) < HEADROOM_M) return false;
    }
    return true;
  };
  const poles = (road: V[]): void => {
    let len = 0;
    for (let i = 1; i < road.length; i++) len += dist(road[i - 1]!, road[i]!);
    if (len < 260 || rng.next() < 0.2) return;
    const side = rng.next() < 0.5 ? 1 : -1;
    const runs: number[][] = [];
    let run: number[] = [];
    const close = (): void => {
      if (run.length > 1) runs.push(run);
      run = [];
    };
    for (const w of walk(road, 6, 24)) {
      const p = along(w.p, right(w.d), side * 8);
      const last = run[run.length - 1];
      if (last !== undefined && dist(p, at(last)) < POLE_STEP_M) continue;
      // another road's poles already stand here
      if (fromThing(p, 'pole', 40) < 38) {
        close();
        continue;
      }
      if (!free(p, 6.4, 2.2, 3)) continue;
      const here = add('pole', p, turn(w.d));
      if (last !== undefined && (dist(at(last), p) > POLE_SPAN_MAX_M || !clear(last, here))) close();
      run.push(here);
    }
    close();
    for (const r of runs) {
      r.forEach((t, i) => {
        // a pole looks half way between its two wires; the first and the last are propped on the side of the pull
        const a = at(r[Math.max(0, i - 1)]!);
        const b = at(r[Math.min(r.length - 1, i + 1)]!);
        const d: V = [b[0] - a[0], b[1] - a[1]];
        const end = r.length > 3 && (i === 0 || i === r.length - 1);
        if (end) things[t]!.model = ROADSIDE_MODELS.indexOf('pole_end');
        things[t]!.yaw = turn(end && i === 0 ? back(d) : d);
        if (i > 0) spans.push({ a: r[i - 1]!, b: t, high: false });
      });
    }
  };
  const lamps = (road: V[]): void => {
    const side = rng.next() < 0.5 ? 1 : -1;
    walk(road, 34, 12).forEach((w, n) => {
      const out: V = [right(w.d)[0] * side, right(w.d)[1] * side];
      for (const o of [out, back(out)]) {
        const p = along(w.p, o, 4.8);
        if (!free(p, 4, 0.4, 4) || fromThing(p, 'lamp') <= 20) continue;
        // its arm is the model's -x
        add('lamp', p, turn(o) - Math.PI / 2);
        break;
      }
      if (n % 5 !== 4) return;
      const q = along(w.p, out, -7);
      if (free(q, 5.5, 0.8, 4)) add('cabinet', q, turn(out));
    });
  };

  // ---------------------------------------------------------------- yards and woods
  const yards = (): void => {
    for (const b of map.buildings) {
      if (b.kind > 1 || rng.next() > 0.13) continue;
      const a = rng.next() * Math.PI * 2;
      const p = along([b.x, b.z], [Math.cos(a), Math.sin(a)], Math.max(b.w, b.d) / 2 + 5);
      if (free(p, 7, 2.6, 5)) add('well', p, rng.next() * Math.PI * 2);
    }
  };
  const byTheWoods = (): void => {
    for (const road of roads.slice(0, streets)) {
      for (const w of walk(road, 90, 40)) {
        if (rng.next() > 0.4) continue;
        for (const side of [1, -1]) {
          const out: V = [right(w.d)[0] * side, right(w.d)[1] * side];
          const q = along(w.p, out, 8.6);
          const deep = along(w.p, out, 26);
          if (map.coverAt(deep[0], deep[1]) !== COVER.FOREST || !free(q, 6.8, 3, 5)) continue;
          add('logs', q, turn(out) + rng.range(-0.15, 0.15));
          break;
        }
      }
    }
  };

  highVoltage();
  signs();
  atBridges();
  byVillages();
  roads.forEach((road, i) => (i < streets ? poles(road) : lamps(road)));
  yards();
  byTheWoods();
  return { things, spans };
}
