// Electronic warfare against drones (sim/jamming.ts).
import { describe, expect, it } from 'vitest';
import { JAM, SPEC } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { callReconMission, launchFpvDrone, launchReconDrone } from '../src/rts/sim/drones';
import { isJamming, toggleJamming } from '../src/rts/sim/jamming';
import { orderMove } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(2025);
const at = map.alongEntryRoad(map.entries[0]!, 900);

function run(sim: Sim, seconds: number, until?: () => boolean): void {
  for (let i = 0; i < seconds * 30 && !until?.(); i++) {
    sim.step();
    sim.events.length = 0;
  }
}

describe('jamming', () => {
  it('works at a halt with the mast up, and can be switched off', () => {
    const sim = new Sim(map, 1);
    const j = sim.spawn('ruEw', 1, at.x, at.z, 0);
    run(sim, JAM.setupS + 1);
    expect(isJamming(sim, j)).toBe(true);
    expect(toggleJamming([j])).toBe(false);
    expect(isJamming(sim, j)).toBe(false);
    expect(toggleJamming([j])).toBe(true);
    orderMove(sim, [j], at.x + 300, at.z);
    run(sim, 3);
    expect(isJamming(sim, j)).toBe(false);
  });

  it('brings down most enemy FPV drones on the way, not its own side\'s', () => {
    const arrived = (jam: boolean) => {
      let hits = 0;
      for (let k = 0; k < 16; k++) {
        const sim = new Sim(map, 200 + k);
        const sq = sim.spawn('plInf', 0, at.x, at.z, 0);
        const t = sim.spawn('kamaz', 1, at.x + 1400, at.z, 0);
        const j = sim.spawn('ruEw', 1, at.x + 1500, at.z + 60, 0);
        j.jamOn = jam;
        run(sim, JAM.setupS + 1);
        t.visibleTo[0] = true;
        launchFpvDrone(sim, sq, t.x, t.z, t.id);
        for (let i = 0; i < 30 * 90 && sim.drones.length > 0; i++) {
          t.lastSpotted[0] = sim.time;
          sim.step();
        }
        if (!t.alive || t.hp < 1) hits++;
      }
      return hits;
    };
    const open = arrived(false);
    const jammed = arrived(true);
    expect(open).toBeGreaterThanOrEqual(11);
    // what gets through flies on a cable
    expect(jammed).toBeLessThanOrEqual(open * 0.6);
  }, 60_000);

  it('blinds recon drones', () => {
    const sim = new Sim(map, 7);
    const sq = sim.spawn('plInf', 0, at.x, at.z, 0);
    sim.spawn('ruEw', 1, at.x + 900, at.z, 0);
    run(sim, JAM.setupS + 1);
    const quad = launchReconDrone(sim, sq, at.x + 700, at.z)!;
    run(sim, 30, () => quad.jammed === true);
    expect(quad.jammed).toBe(true);
    run(sim, 90, () => quad.phase === 'return');
    expect(quad.phase).toBe('return');
    sim.sides[0].points = 500;
    const plane = callReconMission(sim, 0, at.x + 900, at.z);
    expect(plane).toBeTruthy();
    run(sim, 200, () => sim.drones.some((d) => d.kind === 'mission' && d.jammed === true));
    expect(sim.drones.some((d) => d.kind === 'mission' && d.jammed === true && !d.shotDown)).toBe(true);
  });

  it('gives itself away by its transmissions', () => {
    const sim = new Sim(map, 9);
    const j = sim.spawn('plEw', 0, at.x, at.z, 0);
    run(sim, JAM.setupS + JAM.fixEveryS + 2);
    const g = j.ghost[1]!;
    expect(j.visibleTo[1]).toBe(false);
    expect(Math.hypot(g.x - j.x, g.z - j.z)).toBeGreaterThan(20);
    expect(Math.hypot(g.x - j.x, g.z - j.z)).toBeLessThanOrEqual(JAM.fixErrorM);
    expect(SPEC.plEw.jammer).toBeTruthy();
  });
});
