// Light of fires, explosions, gun flashes and illumination rounds on the ground at night. The
// strongest few near the camera go into one small uniform array that every lit material reads
// (see installAtmosphere), so there are no extra passes, no three.js lights and nothing to pay
// for by day.

import { FLARE } from '../config';
import type { Sim } from '../sim/sim';
import { flareHeight } from '../sim/weatherRules';
import { POOLS } from './atmosphere';

interface Source {
  x: number;
  y: number;
  z: number;
  radius: number;
  r: number;
  g: number;
  b: number;
  /** 0: even inside the radius; larger: falls off faster around the source */
  soft: number;
  score: number;
}

interface Flash {
  x: number;
  y: number;
  z: number;
  radius: number;
  power: number;
  born: number;
  life: number;
}

const MAX_FLASHES = 64;

/** Brightness of a flare over its life: a quick rise, then even, then dying down. */
export function flareGlow(age: number): number {
  if (age < 0 || age > FLARE.life) return 0;
  return Math.min(1, age / 1.2) * Math.min(1, (FLARE.life - age) / 6);
}

export class LightPools {
  private readonly flashes: Flash[] = [];
  private readonly list: Source[] = [];
  private used = 0;
  private time = 0;
  private fx = 0;
  private fz = 0;

  constructor(readonly slots: number) {}

  /** The ground point the camera looks at: lights near it matter most. */
  focus(x: number, z: number): void {
    this.fx = x;
    this.fz = z;
  }

  /** A short warm flash (muzzle, hit, explosion). */
  flash(x: number, y: number, z: number, radius: number, power: number, life: number): void {
    if (this.slots === 0) return;
    if (this.flashes.length >= MAX_FLASHES) this.flashes.shift();
    this.flashes.push({ x, y, z, radius, power, born: this.time, life });
  }

  begin(dt: number): void {
    this.time += dt;
    this.used = 0;
  }

  /** A fire burning at (x, y, z); `seed` keeps two of them from flickering together. */
  fire(x: number, y: number, z: number, radius: number, power: number, seed: number): void {
    const t = this.time + seed * 7.3;
    const k = power * (0.82 + 0.12 * Math.sin(t * 9.1) + 0.1 * Math.sin(t * 15.7 + 1.3));
    this.add(x, y, z, radius, k, k * 0.42, k * 0.11, 1 / (radius * 0.3) ** 2);
  }

  add(x: number, y: number, z: number, radius: number, r: number, g: number, b: number, soft: number): void {
    const d = Math.hypot(x - this.fx, z - this.fz);
    const s = this.list[this.used] ?? (this.list[this.used] = { x: 0, y: 0, z: 0, radius: 0, r: 0, g: 0, b: 0, soft: 0, score: 0 });
    this.used++;
    s.x = x;
    s.y = y;
    s.z = z;
    s.radius = radius;
    s.r = r;
    s.g = g;
    s.b = b;
    s.soft = soft;
    s.score = (r * radius) / (1 + (d / (radius + 60)) ** 2);
  }

  /** Adds the flashes and flares, picks the strongest and writes them to the shaders. */
  commit(sim: Sim): void {
    if (this.slots === 0) return;
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i]!;
      const k = 1 - (this.time - f.born) / f.life;
      if (k <= 0) this.flashes.splice(i, 1);
      else this.add(f.x, f.y, f.z, f.radius, f.power * k, f.power * k * 0.62, f.power * k * 0.28, 1 / (f.radius * 0.35) ** 2);
    }
    for (const f of sim.flares) {
      const k = flareGlow(sim.time - f.born) * (0.95 + 0.05 * Math.sin(this.time * 23 + f.x));
      if (k > 0) this.add(f.x, flareHeight(sim, f), f.z, Math.hypot(FLARE.radius, FLARE.height) * 1.12, 2.6 * k, 2.4 * k, 1.95 * k, 0);
    }
    const n = Math.min(this.slots, this.used);
    const list = this.list;
    for (let i = 0; i < n; i++) {
      let best = i;
      for (let j = i + 1; j < this.used; j++) if (list[j]!.score > list[best]!.score) best = j;
      const s = list[best]!;
      list[best] = list[i]!;
      list[i] = s;
      POOLS.pos.set([s.x, s.y, s.z, s.radius], i * 4);
      POOLS.col.set([s.r, s.g, s.b, s.soft], i * 4);
    }
    for (let i = n; i < this.slots; i++) POOLS.pos[i * 4 + 3] = 0;
  }
}
