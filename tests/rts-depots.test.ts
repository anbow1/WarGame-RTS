import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { MissionState, setupMission, updateMission } from '../src/rts/campaign/mission';
import { buildMissionPanel } from '../src/rts/campaign/missionUi';
import { MISSIONS } from '../src/rts/campaign/missions';
import type { MissionDef } from '../src/rts/campaign/types';
import { DEPOT, SPEC, type Faction, type Side } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { missionUnitKeys } from '../src/rts/render/glbModels';
import { AiCommander } from '../src/rts/sim/ai';
import { updateCombat } from '../src/rts/sim/combat';
import { applyBlast } from '../src/rts/sim/damage';
import { orderAttackDepot } from '../src/rts/sim/orders';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';
import { updateSpotting } from '../src/rts/sim/spotting';

function makeTestMission(overrides?: Partial<MissionDef>): MissionDef {
  return {
    id: 'test-depots',
    index: 99,
    title: 'Test magazynów',
    briefing: ['Test'],
    debriefWin: 'Wygrana',
    debriefLose: 'Przegrana',
    playerSide: 0,
    area: { x0: -4096, x1: 4096, z0: -4096, z1: 4096 },
    player: {
      forces: [],
      points: 0,
      income: false,
      roles: [],
    },
    enemy: {
      faction: 'ru',
      forces: [],
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: [],
    },
    depots: [
      { id: 'ammo-1', kind: 'ammo', at: { x: 200, z: 200 }, hp: DEPOT.defaultHp, label: 'Magazyn amunicji pod Rudnikiem' },
      { id: 'fuel-1', kind: 'fuel', at: { x: 450, z: 200 }, hp: DEPOT.defaultHp, label: 'Skład paliwa pod Rudnikiem' },
    ],
    objectives: [
      { id: 'obj-one', kind: 'destroy', depots: ['ammo-1', 'fuel-1'], required: 1, label: 'Zniszcz dowolny skład', primary: false },
      { id: 'obj-all', kind: 'destroy', depots: ['ammo-1', 'fuel-1'], label: 'Zniszcz oba składy', primary: true },
    ],
    fail: {},
    ...overrides,
  };
}

function stepSeconds(sim: Sim, seconds: number): void {
  const ticks = Math.round(seconds * 30);
  for (let i = 0; i < ticks; i++) sim.step();
}

describe('supply depots', () => {
  const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

  it('ships depot GLBs and sidecars within triangle and size budgets and loads them only on depot missions', () => {
    const modelsDir = new URL('../public/models/rts/', import.meta.url);
    const manifest = JSON.parse(readFileSync(new URL('models.json', modelsDir), 'utf8')) as Record<string, { file: string }>;

    for (const [key, file] of [
      ['depot_ammo', 'depot_ammo.glb'],
      ['depot_fuel', 'depot_fuel.glb'],
    ] as const) {
      expect(manifest[key]?.file).toBe(file);
      const glbUrl = new URL(file, modelsDir);
      expect(existsSync(glbUrl)).toBe(true);

      const jsonUrl = new URL(file.replace(/\.glb$/, '.json'), modelsDir);
      expect(existsSync(jsonUrl)).toBe(true);
      const sidecar = JSON.parse(readFileSync(jsonUrl, 'utf8')) as { triangles: number; size: [number, number, number] };
      expect(sidecar.triangles).toBeGreaterThan(0);
      expect(sidecar.triangles).toBeLessThanOrEqual(15000);
      expect(sidecar.size).toHaveLength(3);
    }

    // Missions 1..3 have no depots, so depot models must not be requested; mission 4 has both ammo and fuel depots
    for (const m of MISSIONS.filter((x) => x.index <= 3)) {
      const keys = missionUnitKeys(m, 'pl');
      expect(keys).not.toContain('depot_ammo');
      expect(keys).not.toContain('depot_fuel');
    }
    const m4 = MISSIONS.find((x) => x.id === 'm4-magazyny')!;
    const m4Keys = missionUnitKeys(m4, 'pl');
    expect(m4Keys).toContain('depot_ammo');
    expect(m4Keys).toContain('depot_fuel');
    const depotKeys = missionUnitKeys(makeTestMission(), 'pl');
    expect(depotKeys).toContain('depot_ammo');
    expect(depotKeys).toContain('depot_fuel');
  });

  it('damages depots from HE within footprint, deals more to fuel than ammo, and ignores small arms / KE', () => {
    const def = makeTestMission();
    const sim = new Sim(map, 1, ['pl', 'ru'], def);
    setupMission(sim, def, 'pl');

    const ammo = sim.depots.find((d) => d.id === 'ammo-1')!;
    const fuel = sim.depots.find((d) => d.id === 'fuel-1')!;
    const tankHe = SPEC.k2.weapons[0]!.roundSoft!; // 120 mm DM11 HE
    const tankKe = SPEC.k2.weapons[0]!.round!; // 120 mm DM63A1 APFSDS

    // Outside footprint + blastRadius does nothing
    applyBlast(sim, ammo.x + ammo.radius + tankHe.blastRadius + 5, ammo.y, ammo.z, tankHe, 0);
    expect(ammo.hp).toBe(ammo.maxHp);

    // KE penetrator does nothing
    applyBlast(sim, ammo.x, ammo.y, ammo.z, tankKe, 0);
    expect(ammo.hp).toBe(ammo.maxHp);

    // Small arms squad does not target or damage a depot
    const rifleSquad = sim.spawn('plInf', 0, ammo.x - 100, ammo.z, Math.PI / 2);
    // Strip AT/rocket weapons to isolate pure small arms
    rifleSquad.weapons = rifleSquad.weapons.filter((w) => w.spec.kind === 'smallarms');
    ammo.knownTo[0] = true;
    for (let i = 0; i < 60; i++) updateCombat(sim, rifleSquad, 1 / 30);
    expect(ammo.hp).toBe(ammo.maxHp);

    // Direct HE hit within footprint damages both, fuel takes more than ammo
    applyBlast(sim, ammo.x + 2, ammo.y, ammo.z, tankHe, 0);
    applyBlast(sim, fuel.x + 2, fuel.y, fuel.z, tankHe, 0);
    const ammoDmg = ammo.maxHp - ammo.hp;
    const fuelDmg = fuel.maxHp - fuel.hp;
    expect(ammoDmg).toBeGreaterThan(0);
    expect(fuelDmg).toBeGreaterThan(ammoDmg);

    // About 6 to 10 tank HE rounds destroy an ammo depot
    let hits = 1;
    while (!ammo.destroyed && hits < 20) {
      applyBlast(sim, ammo.x, ammo.y, ammo.z, tankHe, 0);
      hits++;
    }
    expect(ammo.destroyed).toBe(true);
    expect(hits).toBeGreaterThanOrEqual(6);
    expect(hits).toBeLessThanOrEqual(10);
  });

  it('destroys at 0 HP, emits depotDestroyed event and message, and tracks destroy objectives (required 1 of 2 and all)', () => {
    const def = makeTestMission();
    const sim = new Sim(map, 2, ['pl', 'ru'], def);
    const state = setupMission(sim, def, 'pl');
    const ammo = sim.depots.find((d) => d.id === 'ammo-1')!;
    const fuel = sim.depots.find((d) => d.id === 'fuel-1')!;
    const bomb = SPEC.krab.weapons[0]!.round!;

    expect(buildMissionPanel(sim)!.objectives.map((o) => o.text)).toEqual([
      '☐ Zniszcz dowolny skład (0/1)',
      '☐ Zniszcz oba składy (0/2)',
    ]);

    // Destroy ammo depot
    for (let i = 0; i < 4 && !ammo.destroyed; i++) {
      applyBlast(sim, ammo.x, ammo.y, ammo.z, bomb, 0);
    }
    expect(ammo.hp).toBe(0);
    expect(ammo.destroyed).toBe(true);
    expect(sim.events.some((e) => e.t === 'depotDestroyed' && e.depotId === 'ammo-1' && e.kind === 'ammo')).toBe(true);
    expect(sim.events.some((e) => e.t === 'message' && e.text === `Zniszczono: ${ammo.label}`)).toBe(true);

    updateMission(sim);
    expect(state.objectives.find((o) => o.id === 'obj-one')!.status).toBe('done');
    expect(state.objectives.find((o) => o.id === 'obj-all')!.status).toBe('active');
    expect(state.result).toBe(-1);
    expect(buildMissionPanel(sim)!.objectives.map((o) => o.text)).toEqual([
      '☑ Zniszcz dowolny skład (1/1)',
      '☐ Zniszcz oba składy (1/2)',
    ]);

    // Destroy fuel depot -> all destroy objectives complete and mission is won
    for (let i = 0; i < 4 && !fuel.destroyed; i++) {
      applyBlast(sim, fuel.x, fuel.y, fuel.z, bomb, 0);
    }
    expect(fuel.destroyed).toBe(true);
    updateMission(sim);
    expect(state.objectives.find((o) => o.id === 'obj-all')!.status).toBe('done');
    expect(state.result).toBe(1);
    expect(sim.winner).toBe(0);
  });

  it('ammo depot secondary cook-off blasts hurt nearby units within 40 m', () => {
    const def = makeTestMission({
      depots: [{ id: 'ammo-1', kind: 'ammo', at: { x: 0, z: 0 }, hp: DEPOT.defaultHp, label: 'Magazyn amunicji' }],
      objectives: [{ id: 'obj-all', kind: 'destroy', depots: ['ammo-1'], label: 'Zniszcz skład', primary: true }],
    });
    const sim = new Sim(map, 3, ['pl', 'ru'], def);
    setupMission(sim, def, 'pl');
    const ammo = sim.depots[0]!;

    // Place a friendly truck 24 m away and an infantry squad 22 m away, plus a far unit at 90 m
    const nearTruck = sim.spawn('jelcz', 0, ammo.x + 24, ammo.z, 0);
    const nearSquad = sim.spawn('plInf', 0, ammo.x, ammo.z + 22, 0);
    const farTruck = sim.spawn('jelcz', 0, ammo.x + 90, ammo.z, 0);

    // Destroy the depot using a small-radius rocket right at centre so initial blast doesn't reach 22-24 m
    const smallHe = SPEC.ah64.weapons[0]!.round!; // 3 m blastRadius
    for (let i = 0; i < 8 && !ammo.destroyed; i++) {
      applyBlast(sim, ammo.x, ammo.y, ammo.z, smallHe, 0);
    }
    expect(ammo.destroyed).toBe(true);
    expect(nearTruck.hp).toBe(nearTruck.spec.hp);
    expect(nearSquad.men).toBe(nearSquad.spec.hp);

    // Step 5 seconds so all secondary explosions detonate
    stepSeconds(sim, 5);
    expect(nearTruck.hp).toBeLessThan(nearTruck.spec.hp);
    expect(nearSquad.men < nearSquad.spec.hp || nearSquad.suppression > 0).toBe(true);
    expect(farTruck.hp).toBe(farTruck.spec.hp);
  });

  it('records alarmAt and alarmDepotId on MissionState and preserves depot state across save/load', () => {
    const def = makeTestMission();
    MISSIONS.push(def);
    try {
      const sim = new Sim(map, 4, ['pl', 'ru'], def);
      const state = setupMission(sim, def, 'pl');
      expect(state.alarmAt).toBeNull();
      expect(state.alarmDepotId).toBeNull();

      stepSeconds(sim, 3);
      const ammo = sim.depots.find((d) => d.id === 'ammo-1')!;
      const fuel = sim.depots.find((d) => d.id === 'fuel-1')!;
      const tankHe = SPEC.k2.weapons[0]!.roundSoft!;
      applyBlast(sim, fuel.x, fuel.y, fuel.z, tankHe, 0);

      expect(state.alarmAt).toBeCloseTo(3, 1);
      expect(state.alarmDepotId).toBe('fuel-1');

      // Destroy ammo depot so secondaryTimes + destroyed state are also populated
      ammo.knownTo[0] = true;
      for (let i = 0; i < 10 && !ammo.destroyed; i++) {
        applyBlast(sim, ammo.x, ammo.y, ammo.z, tankHe, 0);
      }

      const ai = new AiCommander(1 as Side, 1);
      const meta = {
        seed: CAMPAIGN_LAYOUT.seed,
        side: 0 as Side,
        factions: ['pl', 'ru'] as [Faction, Faction],
        difficulty: 1,
        savedAt: 0,
        camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 },
        mission: { id: def.id, faction: 'pl' as const },
      };
      const saved = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
      const loaded = loadGame(saved, map);

      expect(loaded.sim.depots).toHaveLength(2);
      const lAmmo = loaded.sim.depots.find((d) => d.id === 'ammo-1')!;
      const lFuel = loaded.sim.depots.find((d) => d.id === 'fuel-1')!;
      expect(lAmmo.destroyed).toBe(true);
      expect(lAmmo.hp).toBe(0);
      expect(lAmmo.knownTo).toEqual([true, true]);
      expect(lAmmo.secondaryTimes?.length).toBe(DEPOT.ammoSecondaryCount);
      expect(lFuel.destroyed).toBe(false);
      expect(lFuel.hp).toBeCloseTo(fuel.hp, 4);
      expect(loaded.sim.mission?.alarmAt).toBeCloseTo(state.alarmAt!, 4);
      expect(loaded.sim.mission?.alarmDepotId).toBe('fuel-1');

      // Verify MissionState round-trip standalone too
      const rt = MissionState.fromPlain(state.toPlain());
      expect(rt.alarmAt).toBe(state.alarmAt);
      expect(rt.alarmDepotId).toBe(state.alarmDepotId);
    } finally {
      const idx = MISSIONS.indexOf(def);
      if (idx >= 0) MISSIONS.splice(idx, 1);
    }
  });

  it('spots depots persistently and lets units auto-target or follow attack orders (unless on hold fire)', () => {
    const def = makeTestMission({
      depots: [{ id: 'ammo-1', kind: 'ammo', at: { site: 'Lipnik', dx: 600, dz: 0 }, hp: DEPOT.defaultHp, label: 'Magazyn' }],
      objectives: [{ id: 'obj-all', kind: 'destroy', depots: ['ammo-1'], label: 'Zniszcz', primary: true }],
    });
    const sim = new Sim(map, 5, ['pl', 'ru'], def);
    setupMission(sim, def, 'pl');
    const ammo = sim.depots[0]!;
    expect(ammo.knownTo[0]).toBe(false);

    // Spawn a tank 250 m west in open ground -> spotting discovers the depot and it stays known even if moved far away
    const tank = sim.spawn('k2', 0, ammo.x - 250, ammo.z, Math.PI / 2);
    for (let t = 0; t < 20; t++) updateSpotting(sim, t);
    expect(ammo.knownTo[0]).toBe(true);

    // Move tank far away and verify depot stays known
    tank.x = tank.prevX = -3800;
    for (let t = 0; t < 20; t++) updateSpotting(sim, t);
    expect(ammo.knownTo[0]).toBe(true);

    // Bring tank back into range on holdFire: tank does NOT auto-target depot
    tank.x = tank.prevX = ammo.x - 250;
    tank.holdFire = true;
    stepSeconds(sim, 2);
    expect(ammo.hp).toBe(ammo.maxHp);

    // Off holdFire: tank auto-targets and fires at visible depot when no better target exists
    tank.holdFire = false;
    stepSeconds(sim, 12);
    expect(ammo.hp).toBeLessThan(ammo.maxHp);

    // Explicit orderAttackDepot works even when tank was on holdFire
    const tank2 = sim.spawn('m1a2', 0, ammo.x - 260, ammo.z + 30, Math.PI / 2);
    tank2.holdFire = true;
    orderAttackDepot(sim, [tank2], ammo);
    expect(tank2.orders[0]?.kind).toBe('attack');
    expect(tank2.orders[0]?.targetDepotId).toBe('ammo-1');
  });
});
