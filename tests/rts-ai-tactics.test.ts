import { describe, expect, it } from 'vitest';
import type { Side } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { canReach, OPENING_S, shouldWithdraw } from '../src/rts/sim/aiTactics';
import { createGroup } from '../src/rts/sim/groups';
import { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';

const map = new GameMap(2025);

function battle(): { sim: Sim; ai: AiCommander } {
  const sim = new Sim(map, 5, ['pl', 'ru']);
  return { sim, ai: new AiCommander(1, 1) };
}

/** Open ground about `d` metres from (x, z) where tanks can stand. */
function openNear(x: number, z: number, d: number): { x: number; z: number } {
  for (let k = 0; k < 64; k++) {
    const a = (k / 64) * Math.PI * 2;
    const p = { x: x + Math.sin(a) * d, z: z + Math.cos(a) * d };
    if (Math.abs(p.x) < 3500 && Math.abs(p.z) < 3500 && map.coverAt(p.x, p.z) === COVER.OPEN && map.slopeAt(p.x, p.z) < 0.2) return p;
  }
  throw new Error('no open ground');
}

describe('when a group pulls back', () => {
  it('a beaten one breaks contact, a fresh or supported one fights on', () => {
    expect(shouldWithdraw(3, 9, 0, 6)).toBe(true);
    expect(shouldWithdraw(9, 9, 0, 40)).toBe(false);
    expect(shouldWithdraw(7, 9, 0, 20)).toBe(true);
    expect(shouldWithdraw(7, 9, 12, 20)).toBe(false);
    expect(shouldWithdraw(3, 9, 0, 0)).toBe(false);
  });

  it('it drives away from the enemy instead of dying on the spot', () => {
    const { sim, ai } = battle();
    const o = sim.objectives[2]!.site;
    const at = openNear(o.x, o.z, 900);
    const mine: Unit[] = [0, 1, 2].map((i) => sim.spawn('t72b3m', 1 as Side, at.x + i * 30, at.z, 0));
    const g = createGroup(sim, mine)!;
    ai.tactics.update(sim, [g]);
    expect(ai.tactics.isWithdrawing(g.id)).toBe(false);
    for (const u of mine.slice(1)) u.hp = u.spec.hp * 0.1;
    mine[0]!.hp = mine[0]!.spec.hp * 0.3;
    const foe = [0, 1, 2, 3].map((i) => sim.spawn('k2', 0 as Side, o.x + i * 30, o.z, 0));
    for (const f of foe) f.visibleTo[1] = true;
    ai.tactics.update(sim, [g]);
    expect(ai.tactics.isWithdrawing(g.id)).toBe(true);
    const goal = g.path![g.path!.length - 1]!;
    expect(Math.hypot(goal[0] - o.x, goal[1] - o.z)).toBeGreaterThan(Math.hypot(g.ax - o.x, g.az - o.z));
    // the state survives a save
    const copy = new AiCommander(1, 1);
    copy.loadState(JSON.parse(JSON.stringify(ai.saveState())));
    expect(copy.tactics.isWithdrawing(g.id)).toBe(true);
  });
});

describe('massed assault', () => {
  it('gathers short of a lost objective, then goes in; a lone group does not try it by itself', () => {
    const { sim, ai } = battle();
    const i = 2;
    const o = sim.objectives[i]!;
    o.owner = 0;
    o.control = 1;
    sim.time = OPENING_S + 5;
    expect(ai.tactics.mayTakeAlone(sim, o)).toBe(false);
    const groups = [1700, 2000].map((d) => {
      const p = openNear(o.site.x, o.site.z, d);
      return createGroup(sim, [0, 1, 2].map((k) => sim.spawn('t90m', 1 as Side, p.x + k * 30, p.z, 0)))!;
    });
    ai.tactics.update(sim, groups);
    const plan = ai.tactics.plan!;
    expect(plan.objective).toBe(i);
    expect(plan.phase).toBe('gather');
    expect(ai.tactics.focus()).toBe(-1);
    expect(Math.hypot(plan.x - o.site.x, plan.z - o.site.z)).toBeGreaterThan(600);
    for (const id of plan.groups) {
      const g = groups.find((x) => x.id === id)!;
      g.ax = plan.x;
      g.az = plan.z;
    }
    ai.tactics.update(sim, groups);
    ai.tactics.update(sim, groups);
    expect(ai.tactics.plan!.phase).toBe('assault');
    expect(ai.tactics.focus()).toBe(i);
    o.owner = 1;
    ai.tactics.update(sim, groups);
    expect(ai.tactics.plan).toBeNull();
  });
});

describe('rivers', () => {
  it('tanks can reach every objective, also where the bridges lie slantwise', () => {
    // these maps used to leave the two halves cut off from each other
    for (const seed of [77, 8, 5555]) {
      const m = new GameMap(seed);
      const sim = new Sim(m, 1, ['pl', 'ru']);
      for (const s of [0, 1] as const) {
        const u = sim.spawn('t72b3m', s, sim.pads[s].x, sim.pads[s].z, 0);
        const v = sim.spawn('t72b3m', s, sim.pads[s].x + 20, sim.pads[s].z, 0);
        const g = createGroup(sim, [u, v])!;
        for (const o of sim.objectives) expect(canReach(sim, g, o.site.x, o.site.z), `mapa ${seed}, ${o.site.name}`).toBe(true);
      }
    }
  }, 60_000);

  it('a tank shoved into the water drives out again', () => {
    const sim = new Sim(map, 5, ['pl', 'ru']);
    const b = map.bridges[0]!;
    const len = Math.hypot(b.bx - b.ax, b.bz - b.az);
    let spot: { x: number; z: number } | null = null;
    for (let d = 14; d < 60 && !spot; d += 2) {
      const x = (b.ax + b.bx) / 2 - ((b.bz - b.az) / len) * d;
      const z = (b.az + b.bz) / 2 + ((b.bx - b.ax) / len) * d;
      if (map.coverAt(x, z) === COVER.WATER) spot = { x, z };
    }
    const u = sim.spawn('k2', 0, spot!.x, spot!.z, 0);
    for (let t = 0; t < 30 * 90 && map.coverAt(u.x, u.z) === COVER.WATER; t++) sim.step();
    expect(map.coverAt(u.x, u.z)).not.toBe(COVER.WATER);
  });
});
