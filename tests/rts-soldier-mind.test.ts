import { describe, expect, it } from 'vitest';
import { type ClipName, pickInfantryAnim } from '../src/rts/render/infantryAnim';
import { MAX_LAG, type Mind, newMind, think } from '../src/rts/render/soldierMind';

const DT = 1 / 30;
interface Squad { speed: number; suppression: number; sinceFired: number }

/** Eight men through a scripted fight: stand, run, halt and shoot, get pinned, rest. */
function play(script: (t: number) => Squad, seconds: number) {
  const seeds = [0.07, 0.19, 0.31, 0.44, 0.58, 0.69, 0.81, 0.95];
  const minds: Mind[] = seeds.map((s) => newMind(s, 0));
  const prone = seeds.map(() => false);
  const clips: ClipName[][] = [];
  let maxLag = 0;
  let maxStep = 0;
  for (let t = 0; t < seconds; t += DT) {
    const q = script(t);
    clips.push(seeds.map((seed, k) => {
      const m = minds[k]!;
      const px = m.lagX;
      const pz = m.lagZ;
      const d = think(m, { time: t, dt: DT, seed, vx: 0, vz: q.speed, suppression: q.suppression, sinceFired: q.sinceFired, inCover: false });
      maxLag = Math.max(maxLag, Math.hypot(m.lagX, m.lagZ));
      // where he really is: his place goes on at the squad's speed
      maxStep = Math.max(maxStep, Math.hypot(m.lagX - px, m.lagZ - pz + q.speed * DT));
      const a = pickInfantryAnim({
        alive: true, marching: false, wasProne: prone[k]!, inCover: false, launcher: false, hash: seed,
        speed: d.speed, suppression: d.suppression, sinceFired: d.sinceFired, pose: d.pose, kneels: d.kneels,
      });
      prone[k] = a.prone;
      return a.clip;
    }));
  }
  return { clips, minds, maxLag, maxStep };
}
const at = (r: ReturnType<typeof play>, t: number) => r.clips[Math.round(t / DT)]!;
const fight = (t: number): Squad => ({
  speed: t > 5 && t < 15 ? 3 : 0,
  suppression: t > 30 && t < 40 ? 0.38 : 0,
  sinceFired: t > 18 && t < 30 ? (t * 10) % 8 / 10 : t < 18 ? 99 : t - 30,
});

describe('soldiers with a mind of their own', () => {
  const r = play(fight, 60);

  it('a squad seldom does all the same thing, and never changes it all at once', () => {
    const same = (from: number, to: number) => {
      const part = r.clips.slice(Math.round(from / DT), Math.round(to / DT));
      return part.filter((c) => new Set(c).size === 1).length / part.length;
    };
    expect(same(0, 5)).toBeLessThan(0.1);
    expect(same(18.5, 30)).toBeLessThan(0.1);
    expect(same(45, 60)).toBeLessThan(0.1);
    const changes = r.clips.map((now, k) => (k === 0 ? 0 : now.filter((c, i) => c !== r.clips[k - 1]![i]).length));
    const worst = changes.indexOf(Math.max(...changes));
    expect(changes[worst], `at ${(worst * DT).toFixed(2)} s`).toBeLessThanOrEqual(5);
  });

  it('they set off and halt one after another, but within a second or so', () => {
    const running = (t: number) => at(r, t).filter((c) => c === 'run' || c === 'sprint').length;
    expect(running(5.2)).toBeLessThan(8);
    expect(running(6.2)).toBe(8);
    expect(running(15.2)).toBeGreaterThan(0);
    expect(running(16.2)).toBe(0);
  });

  it('nobody strays from his place or jumps', () => {
    expect(r.maxLag).toBeLessThanOrEqual(MAX_LAG + 1e-6);
    expect(r.maxStep / DT).toBeLessThan(5);
    for (const m of r.minds) expect(Math.hypot(m.lagX, m.lagZ)).toBeLessThan(0.05);
  });

  it('light fire sends some men down, heavy fire all of them', () => {
    const down = at(r, 38).filter((c) => c.includes('prone')).length;
    expect(down).toBeGreaterThan(1);
    expect(down).toBeLessThan(8);
    const heavy = play(() => ({ speed: 0, suppression: 0.8, sinceFired: 99 }), 5);
    expect(at(heavy, 4).every((c) => c === 'prone_idle')).toBe(true);
  });

  it('most of them shoot during a fight, in bursts', () => {
    const shots = r.clips.slice(Math.round(18.5 / DT), Math.round(30 / DT)).map((c) => c.filter((x) => x.startsWith('fire')).length);
    const mean = shots.reduce((a, b) => a + b, 0) / shots.length;
    expect(mean).toBeGreaterThan(1.8);
    expect(mean).toBeLessThan(6.5);
  });

  it('a battle loaded at an earlier time goes on', () => {
    const m = newMind(0.4, 900);
    m.nextBurst = 900;
    let shot = false;
    for (let t = 10; t < 14; t += DT) if (think(m, { time: t, dt: DT, seed: 0.4, vx: 0, vz: 0, suppression: 0, sinceFired: 0.1, inCover: false }).sinceFired === 0) shot = true;
    expect(shot).toBe(true);
  });
});
