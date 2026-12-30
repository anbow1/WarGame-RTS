// What the men of a squad do with the movements their soldiers' model knows (squadMen.ts).
import { describe, expect, it } from 'vitest';
import { CLIP_SECONDS, type ClipName, deathClips, DEFAULT_CLIP_SPEED, MORE_SECONDS, MORE_SPEED, ONE_SHOT, VARIANTS, wayClip } from '../src/rts/render/infantryAnim';
import { type Clips, type ManState, newMan, SquadNow } from '../src/rts/render/squadMen';
import type { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';

const OLD: Clips = { length: (c) => (CLIP_SECONDS as Partial<Record<ClipName, number>>)[c], speeds: DEFAULT_CLIP_SPEED };
const ALL: Clips = { length: (c) => ({ ...CLIP_SECONDS, ...MORE_SECONDS })[c], speeds: { ...DEFAULT_CLIP_SPEED, ...MORE_SPEED } };

/** A squad of `n` men on open ground, without the rest of the battle. */
function squad(n: number, more: Partial<Unit> = {}) {
  const u = {
    id: 7, x: 0, z: 0, prevX: 0, prevZ: 0, heading: 0, speed: 0, moving: false, marching: false, suppression: 0, firedAt: -99, smokeAt: -99, alive: true,
    weapons: [], soldiers: Array.from({ length: n }, (_, i) => ({ ox: i * 3, oz: 0, alive: true })), ...more,
  } as unknown as Unit;
  const sim = { time: 0, map: { coverAt: () => 0 }, hash: { query: () => {} }, units: new Map() } as unknown as Sim;
  const men: ManState[] = [];
  const seen = new Set<ClipName>();
  const run = (seconds: number, clips: Clips, turret = 0) => {
    const dt = 1 / 30;
    for (let k = 0; k < seconds * 30; k++) {
      sim.time += dt;
      const now = new SquadNow(sim, u, 1, u.heading, turret);
      for (let i = 0; i < n; i++) {
        const st = (men[i] ??= newMan(sim, u, i, u.heading));
        const alive = u.soldiers[i]!.alive;
        const [x, z, step] = now.place(i, st, alive, dt);
        now.live(i, st, x, z, step, alive, dt, sim.time, clips, (clip, t) => Object.assign(st, { clip, t }));
        seen.add(st.clip);
      }
    }
  };
  return { u, sim, men, seen, run };
}

describe('men of a squad', () => {
  it('who know only the old movements use only those', () => {
    const s = squad(9);
    s.run(30, OLD);
    Object.assign(s.u, { speed: 1.6, moving: true, suppression: 0.2, firedAt: s.sim.time });
    s.run(5, OLD, 1.5);
    for (const m of s.u.soldiers) m.alive = false;
    s.run(1, OLD);
    for (const c of s.seen) expect(c in CLIP_SECONDS).toBe(true);
    expect(s.men.every((m) => m.clip === 'die')).toBe(true);
  });

  it('stand, aim and kneel in different ways', () => {
    const s = squad(9);
    s.run(60, ALL);
    for (const c of ['idle', 'idle_2', 'aim', 'aim_2', 'crouch_idle', 'crouch_idle_2', 'crouch_idle_3'] as const) expect(s.seen.has(c), c).toBe(true);
    expect(s.seen.has('turn_l') || s.seen.has('turn_r')).toBe(true);
  });

  it('do not all fall alike, and fall from the pose they were in', () => {
    const s = squad(40);
    s.run(2, ALL);
    for (const m of s.u.soldiers) m.alive = false;
    s.run(5, ALL);
    expect(new Set(s.men.map((m) => m.clip)).size).toBeGreaterThan(4);
    expect(s.men.every((m) => ONE_SHOT.has(m.clip))).toBe(true);
    expect(deathClips({ prone: true, crouching: false, moving: true })).toEqual(['die_prone']);
  });

  it('shooting on the move face the target and step the way the squad goes', () => {
    const s = squad(9, { speed: 1.6, moving: true });
    s.run(2, ALL);
    s.u.firedAt = s.sim.time;
    s.run(2, ALL, Math.PI / 2); // the target is on their left, so they go to their right
    expect(s.men.filter((m) => m.clip === 'walk_r').length).toBeGreaterThan(6);
    for (const m of s.men) expect(Math.abs(m.yaw - Math.PI / 2)).toBeLessThan(0.2);
    expect(wayClip('walk', 0)).toBe('walk_f');
    expect(wayClip('creep', Math.PI)).toBe('creep_b');
    expect(wayClip('walk', -Math.PI / 4)).toBe('walk_fr');
  });

  it('go bent low under fire, and turn on the spot with their feet', () => {
    const s = squad(9, { speed: 1.6, moving: true, suppression: 0.25 });
    s.run(3, ALL);
    expect(s.men.filter((m) => m.clip === 'creep_f').length).toBeGreaterThan(4);
    const t = squad(9, { firedAt: -0.5 });
    t.run(0.5, ALL);
    t.u.heading = 1.5;
    t.u.firedAt = t.sim.time;
    t.run(0.3, ALL);
    expect(t.men.filter((m) => m.clip.endsWith('turn_l')).length).toBeGreaterThan(5);
    t.run(1, ALL);
    for (const m of t.men) expect(Math.abs(m.yaw - 1.5)).toBeLessThan(0.1);
  });

  it('every variant is a clip somebody has', () => {
    for (const [base, of] of Object.entries(VARIANTS)) for (const c of [base as ClipName, ...of!]) expect(ALL.length(c), c).toBeGreaterThan(0);
  });
});
