import { describe, expect, it } from 'vitest';
import { type Faction, type Side, START_FORCE } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { orderFireMission } from '../src/rts/sim/orders';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';
import { addSmoke } from '../src/rts/sim/support';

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
    const map = new GameMap(2025);
    const sim = new Sim(map, 77);
    for (const s of [0, 1] as Side[]) START_FORCE[sim.factions[s]].forEach((pkg, i) => sim.spawnPackage(pkg, s, i, Math.floor(i / 2) * 100));
    const ais = [new AiCommander(0, 1), new AiCommander(1, 1)];
    steps(sim, ais, 30 * 200);
    const paladin = sim.spawn('paladin', 0, -3000, 0, Math.PI / 2);
    orderFireMission(sim, [paladin], 3000, 0, false, 1);
    steps(sim, ais, 30 * 2);
    addSmoke(sim, 100, 100, 20, 60);
    const meta = { seed: 2025, side: 0 as Side, factions: ['nato', 'ru'] as [Faction, Faction], difficulty: 1, savedAt: 0, camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 } };
    // the player's side is AI 0 here; save carries the enemy AI only, so drive side 0 by a fresh AI in both
    const data = JSON.parse(JSON.stringify(saveGame(sim, ais[1]!, meta)));
    const loaded = loadGame(data, new GameMap(2025));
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

  it('stores both factions and refuses saves from older versions', () => {
    const map = new GameMap(2025);
    const sim = new Sim(map, 13, ['pl', 'ru']);
    for (const s of [0, 1] as Side[]) START_FORCE[sim.factions[s]].forEach((pkg, i) => sim.spawnPackage(pkg, s, i, Math.floor(i / 2) * 100));
    const ai = new AiCommander(0, 1);
    const meta = { seed: 2025, side: 1 as Side, factions: ['pl', 'ru'] as [Faction, Faction], difficulty: 1, savedAt: 0, camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 } };
    const saved = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    const loaded = loadGame(saved, new GameMap(2025));
    expect(loaded.sim.factions).toEqual(['pl', 'ru']);
    expect(loaded.ai.side).toBe(0);
    saved.version = 2;
    expect(() => loadGame(saved, new GameMap(2025))).toThrow('zapis z innej wersji gry');
  }, 30000);

  it('maps the retired leo2pl key from old saves to m1a2pl', () => {
    const map = new GameMap(2025);
    const sim = new Sim(map, 14, ['pl', 'ru']);
    sim.spawn('m1a2pl', 0, 0, 0, 0);
    const ai = new AiCommander(0, 1);
    const meta = { seed: 2025, side: 1 as Side, factions: ['pl', 'ru'] as [Faction, Faction], difficulty: 1, savedAt: 0, camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 } };
    const saved = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    for (const u of saved.sim.units) u.key = 'leo2pl';
    const loaded = loadGame(saved, new GameMap(2025));
    expect(loaded.sim.unitList.some((u) => u.key === 'm1a2pl')).toBe(true);
  }, 30000);
});
