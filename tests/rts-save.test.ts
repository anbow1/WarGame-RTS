import { describe, expect, it } from 'vitest';
import { type Side, START_FORCE } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';
import { addSmoke, callArtillery } from '../src/rts/sim/support';

function steps(sim: Sim, ais: AiCommander[], n: number): void {
  for (let i = 0; i < n; i++) {
    sim.step();
    for (const a of ais) a.update(sim);
    sim.events.length = 0;
  }
}

function fingerprint(sim: Sim): string {
  return JSON.stringify({
    t: sim.tick,
    u: sim.unitList.map((u) => [u.id, u.alive, u.x.toFixed(3), u.z.toFixed(3), u.hp.toFixed(4), u.men, u.weapons.map((w) => w.ammo)]),
    s: sim.sides.map((s) => [s.points.toFixed(2), s.victory.toFixed(2), s.losses]),
    o: sim.objectives.map((o) => o.control.toFixed(4)),
  });
}

describe('save and load', () => {
  it('a loaded battle carries on exactly as the original', () => {
    const map = new GameMap(1985);
    const sim = new Sim(map, 77);
    for (const s of [0, 1] as Side[]) START_FORCE[s].forEach((pkg, i) => sim.spawnPackage(pkg, s, i, Math.floor(i / 2) * 100));
    const ais = [new AiCommander(0, 1), new AiCommander(1, 1)];
    steps(sim, ais, 30 * 200);
    sim.sides[0].points = 500;
    sim.sides[0].artyReadyAt = 0;
    callArtillery(sim, 0, 0, 0);
    addSmoke(sim, 100, 100, 20, 60);
    const meta = { seed: 1985, side: 0 as Side, difficulty: 1, savedAt: 0, camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 } };
    // the player's side is AI 0 here; save carries the enemy AI only, so drive side 0 by a fresh AI in both
    const data = JSON.parse(JSON.stringify(saveGame(sim, ais[1]!, meta)));
    const loaded = loadGame(data, new GameMap(1985));
    expect(fingerprint(loaded.sim)).toBe(fingerprint(sim));
    const a0 = new AiCommander(0, 1);
    const b0 = new AiCommander(0, 1);
    a0.loadState(ais[0]!.saveState());
    b0.loadState(ais[0]!.saveState());
    steps(sim, [a0, ais[1]!], 30 * 60);
    steps(loaded.sim, [b0, loaded.ai], 30 * 60);
    expect(fingerprint(loaded.sim)).toBe(fingerprint(sim));
    expect(loaded.sim.groups.size).toBe(sim.groups.size);
  }, 60000);
});
