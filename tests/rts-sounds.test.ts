import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { airCutoff, cuesFor, gainAt, GROUPS, LOOPS, loopMix, passesIn, SHOTS } from '../src/rts/render/soundBank';
import type { SimEvent } from '../src/rts/sim/sim';
import { Sim } from '../src/rts/sim/sim';
import { GameMap } from '../src/rts/map/gameMap';

const DIR = 'public/sounds';

describe('battle sound recordings', () => {
  it('has a file for every sound, credited, and small enough for a tablet', () => {
    const credits = readFileSync(`${DIR}/CREDITS.md`, 'utf8');
    for (const name of [...Object.values(SHOTS).flat(), ...LOOPS]) {
      expect(existsSync(`${DIR}/${name}.mp3`), name).toBe(true);
      expect(new RegExp(`\\b${name}\\b`).test(credits), name).toBe(true);
    }
    const bytes = readdirSync(DIR).reduce((sum, f) => sum + statSync(`${DIR}/${f}`).size, 0);
    expect(bytes).toBeLessThan(1.5e6);
    expect(credits).not.toMatch(/by-nc|sampling/i);
  });

  it('plays a recording for every weapon kind', () => {
    for (const kind of ['gun', 'howitzer', 'mlrs', 'mortar', 'autocannon', 'aagun', 'atgm', 'rocket', 'sam', 'smallarms'] as const) {
      const cues = cuesFor({ t: 'shot', x: 1, y: 0, z: 2, kind, side: 0, unitId: 1 }, undefined);
      expect(cues.length, kind).toBeGreaterThan(0);
      expect(cues[0]).toMatchObject({ x: 1, z: 2 });
    }
  });

  it('keeps shells louder than cannon rounds, and says nothing for messages', () => {
    const loud = (size: number) => cuesFor({ t: 'impact', x: 0, y: 0, z: 0, size, water: false }, undefined).reduce((g, c) => g + c.gain * GROUPS[c.group].gain, 0);
    expect(loud(0.6)).toBeLessThan(loud(1.1));
    expect(loud(1.1)).toBeLessThan(loud(2));
    expect(loud(0.4)).toBe(0);
    expect(cuesFor({ t: 'message', side: 0, text: '' } as SimEvent, undefined)).toEqual([]);
  });

  it('fades and dulls with distance', () => {
    expect(gainAt(100, 2000)).toBe(1);
    expect(gainAt(800, 2000)).toBeLessThan(gainAt(400, 2000));
    expect(gainAt(1500, 1200)).toBeLessThan(gainAt(1500, 6000));
    expect(airCutoff(60)).toBeGreaterThan(14000);
    expect(airCutoff(3000)).toBeLessThan(2000);
  });

  it('times a jet by its closest pass', () => {
    const p = passesIn(-1000, 100, 1, 0, 250, { x: 0, z: 0, h: 0 });
    expect(p.t).toBeCloseTo(4);
    expect(p.d).toBeCloseTo(100);
  });
});

describe('steady sounds', () => {
  const sim = new Sim(new GameMap(2025), 3, ['pl', 'ru']);
  const tank = sim.spawn('k2', 0, 0, 0, 0);
  const enemy = sim.spawn('t90m', 1, 3000, 3000, 0);
  const by = (x: number, z: number, h = 40) => ({ x, z, h });

  it('hears engines close by, louder and faster on the move', () => {
    const idle = loopMix(sim, 0, by(tank.x, tank.z), 'fair').tank;
    tank.speed = tank.spec.roadSpeed;
    const moving = loopMix(sim, 0, by(tank.x, tank.z), 'fair').tank;
    tank.speed = 0;
    expect(idle.gain).toBeGreaterThan(0.05);
    expect(moving.gain).toBeGreaterThan(idle.gain * 1.5);
    expect(moving.rate).toBeGreaterThan(idle.rate);
    expect(loopMix(sim, 0, by(tank.x + 2500, tank.z), 'fair').tank.gain).toBeLessThan(0.01);
  });

  it('does not betray an enemy vehicle that is out of sight', () => {
    enemy.visibleTo = [false, true];
    expect(loopMix(sim, 0, by(enemy.x, enemy.z), 'fair').tank.gain).toBeLessThan(0.01);
    enemy.visibleTo = [true, true];
    expect(loopMix(sim, 0, by(enemy.x, enemy.z), 'fair').tank.gain).toBeGreaterThan(0.05);
  });

  it('follows the weather and the height of the camera', () => {
    expect(loopMix(sim, 0, by(0, 0), 'rain').rain.gain).toBeGreaterThan(0.3);
    expect(loopMix(sim, 0, by(0, 0), 'fair').rain.gain).toBe(0);
    expect(loopMix(sim, 0, by(0, 0), 'night').crickets.gain).toBeGreaterThan(0.2);
    expect(loopMix(sim, 0, by(0, 0), 'night').birds.gain).toBe(0);
    expect(loopMix(sim, 0, by(0, 0, 1500), 'fair').birds.gain).toBeLessThan(0.02);
    expect(loopMix(sim, 0, by(0, 0, 1500), 'fair').wind.gain).toBeGreaterThan(loopMix(sim, 0, by(0, 0, 30), 'fair').wind.gain);
  });
});
