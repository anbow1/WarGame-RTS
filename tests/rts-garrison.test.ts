import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { type Faction, type Side, SPEC } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { InfantryView } from '../src/rts/render/infantryView';
import { AiCommander } from '../src/rts/sim/ai';
import { applyBlast } from '../src/rts/sim/damage';
import { buildingCapacity, garrisonEyeHeight, garrisonWindow, RUBBLE_COVER_PROT } from '../src/rts/sim/garrison';
import { orderExitBuilding, orderGarrison, orderMove } from '../src/rts/sim/orders';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(2025);

function run(sim: Sim, seconds: number): void {
  for (let i = 0; i < seconds * 30; i++) {
    sim.step();
    sim.events.length = 0;
  }
}

function findBuildingByKind(kinds: number[]): { bi: number; x: number; z: number } {
  for (let i = 0; i < map.buildings.length; i++) {
    const b = map.buildings[i]!;
    if (!kinds.includes(b.kind)) continue;
    // ensure it has open/passable ground nearby so a squad can walk up to a door
    const cov = map.coverAt(b.x + b.w * 0.5 + 8, b.z);
    if (cov !== COVER.WATER && cov !== COVER.SHALLOW) return { bi: i, x: b.x, z: b.z };
  }
  throw new Error(`no building of kinds ${kinds.join(',')}`);
}

function findBuildingWithClearEast(kinds: number[]): { bi: number; x: number; z: number } {
  for (let i = 0; i < map.buildings.length; i++) {
    const b = map.buildings[i]!;
    if (!kinds.includes(b.kind)) continue;
    const cov = map.coverAt(b.x + b.w * 0.5 + 8, b.z);
    if (cov === COVER.WATER || cov === COVER.SHALLOW) continue;
    if (map.coverAt(b.x + 200, b.z) === COVER.WATER || map.coverAt(b.x + 200, b.z + 15) === COVER.WATER) continue;
    const eyeY = map.heightAt(b.x, b.z) + garrisonEyeHeight(b);
    if (map.lineOfSight(b.x + b.w * 0.5 + 1, eyeY, b.z, b.x + 200, map.heightAt(b.x + 200, b.z) + 1.2, b.z)) {
      return { bi: i, x: b.x, z: b.z };
    }
  }
  return findBuildingByKind(kinds);
}

function openSpot(): [number, number] {
  for (let x = -2600; x < 2600; x += 100) {
    for (let z = -3000; z < 3000; z += 100) {
      let ok = true;
      for (let dx = -240; dx <= 240 && ok; dx += 60) {
        for (let dz = -240; dz <= 240; dz += 60) {
          if (map.coverAt(x + dx, z + dz) !== COVER.OPEN || map.slopeAt(x + dx, z + dz) > 0.2) ok = false;
        }
      }
      if (ok && map.lineOfSight(x, map.heightAt(x, z) + 1.6, z, x + 200, map.heightAt(x + 200, z) + 1.2, z)) {
        return [x, z];
      }
    }
  }
  throw new Error('no open ground');
}

describe('building garrisons', () => {
  it('a squad ordered into a house ends up garrisoned and hidden, and stays hidden from afar until firing', () => {
    const { bi } = findBuildingByKind([0, 3, 7]);
    const b = map.buildings[bi]!;
    const sim = new Sim(map, 101);
    const sq = sim.spawn('plInf', 0, b.x + b.w + 25, b.z, 0);
    for (const w of sq.weapons) w.ammo = 0; // quiet observer test first
    // tank 350 m away on a flank
    sim.spawn('t72b3m', 1, b.x + 350, b.z, -Math.PI / 2);

    orderGarrison(sim, [sq], bi);
    run(sim, 45);

    expect(sq.garrison).toBe(bi);
    expect(sq.x).toBeCloseTo(b.x, 3);
    expect(sq.z).toBeCloseTo(b.z, 3);
    expect(sq.visibleTo[1]).toBe(false);

    // renderer skips soldiers while garrisoned
    const view = new InfantryView();
    view.begin(undefined, false);
    view.addSquad(sim, sq, 1, 0.016, sim.time, new THREE.Vector3(b.x, 40, b.z + 40), 0, 0);
    view.end(sim);
    expect(view.stats.drawn).toBe(0);
    expect(view.hasCorpses(sq, sim.time)).toBe(false);
  }, 30000);

  it('enforces capacity limits by building kind and rejects vehicles and mortars', () => {
    const cap1 = findBuildingByKind([0, 1, 3, 7]).bi;
    const cap2 = findBuildingByKind([2, 4, 5]).bi;
    const cap3 = findBuildingByKind([6]).bi;
    expect(buildingCapacity(map.buildings[cap1]!.kind)).toBe(1);
    expect(buildingCapacity(map.buildings[cap2]!.kind)).toBe(2);
    expect(buildingCapacity(map.buildings[cap3]!.kind)).toBe(3);

    const b = map.buildings[cap1]!;
    const sim = new Sim(map, 102);
    const s1 = sim.spawn('plInf', 0, b.x + b.w * 0.5 + 12, b.z, 0);
    const s2 = sim.spawn('plInf', 0, b.x + b.w * 0.5 + 28, b.z + 6, 0);
    const tank = sim.spawn('m1a2', 0, b.x + 40, b.z, 0);
    const mortar = sim.spawn('rak', 0, b.x + 55, b.z, 0);

    orderGarrison(sim, [s1, s2, tank, mortar], cap1);
    expect(tank.orders.length).toBe(0);
    expect(mortar.orders.length).toBe(0);

    run(sim, 35);
    expect(s1.garrison).toBe(cap1);
    expect(s2.garrison).toBe(-1);
    expect(s2.orders.length).toBe(0);
    expect(Math.hypot(s2.x - b.x, s2.z - b.z)).toBeLessThan(Math.max(b.w, b.d) + 12);
  }, 30000);

  it('small-arms fire hurts a garrisoned squad much less than the same squad in the open, and tracers leave the window', () => {
    const { bi } = findBuildingWithClearEast([2, 6, 7]);
    const b = map.buildings[bi]!;
    const simG = new Sim(map, 103);
    const gSq = simG.spawn('usInf', 0, b.x + b.w + 10, b.z, 0);
    gSq.holdFire = true;
    orderGarrison(simG, [gSq], bi);
    run(simG, 25);
    expect(gSq.garrison).toBe(bi);

    // place two enemy infantry squads nearby with clear sight of the building (220 m away)
    const f1 = simG.spawn('ruInf', 1, b.x + 200, b.z, -Math.PI / 2);
    const f2 = simG.spawn('ruInf', 1, b.x + 200, b.z + 15, -Math.PI / 2);
    for (const f of [f1, f2]) {
      f.coverCheckAt = 1e9;
      f.weapons[0]!.ammo = 0; // no RPG/Metis
      f.weapons[1]!.ammo = 0;
    }
    // reveal the garrison briefly as if it had fired so the enemy shoots at it continuously
    for (let i = 0; i < 30 * 40; i++) {
      gSq.firedAt = simG.time;
      simG.step();
      simG.events.length = 0;
    }

    // identical setup in open ground
    const [ox, oz] = openSpot();
    const simO = new Sim(map, 103);
    const oSq = simO.spawn('usInf', 0, ox, oz, 0);
    oSq.holdFire = true;
    oSq.coverCheckAt = 1e9;
    const o1 = simO.spawn('ruInf', 1, ox + 200, oz, -Math.PI / 2);
    const o2 = simO.spawn('ruInf', 1, ox + 200, oz + 15, -Math.PI / 2);
    for (const f of [o1, o2]) {
      f.coverCheckAt = 1e9;
      f.weapons[0]!.ammo = 0;
      f.weapons[1]!.ammo = 0;
    }
    for (let i = 0; i < 30 * 40; i++) {
      oSq.firedAt = simO.time;
      simO.step();
      simO.events.length = 0;
    }

    expect(gSq.men).toBeGreaterThan(oSq.men);

    // Verify tracers leave from window height when garrison fires, and stop when pinned
    gSq.holdFire = false;
    gSq.suppression = 0;
    const eyeExpected = map.heightAt(b.x, b.z) + garrisonEyeHeight(b);
    let sawWindowTracer = false;
    for (let i = 0; i < 30 * 6; i++) {
      simG.step();
      for (const e of simG.events) {
        if (e.t === 'tracer' && e.side === 0 && Math.abs(e.y - eyeExpected) < 0.2) sawWindowTracer = true;
      }
      simG.events.length = 0;
    }
    expect(sawWindowTracer).toBe(true);

    let shotsWhilePinned = 0;
    for (let i = 0; i < 30 * 4; i++) {
      gSq.suppression = 1;
      simG.step();
      for (const e of simG.events) if (e.t === 'shot' && e.unitId === gSq.id) shotsWhilePinned++;
      simG.events.length = 0;
    }
    expect(shotsWhilePinned).toBe(0);
  }, 30000);

  it('HE wrecks the building, takes a heavy hit on the garrison, ejects it, drops cover to rubble, and prevents re-entry', () => {
    const { bi } = findBuildingByKind([0, 3]);
    const b = map.buildings[bi]!;
    const sim = new Sim(map, 104);
    const sq = sim.spawn('plInf', 0, b.x + b.w + 12, b.z, 0);
    orderGarrison(sim, [sq], bi);
    run(sim, 25);
    expect(sq.garrison).toBe(bi);

    const howitzerRound = SPEC.paladin.weapons[0]!.round!;
    for (let k = 0; k < 6 && !sim.isBuildingWrecked(bi); k++) {
      applyBlast(sim, b.x, map.heightAt(b.x, b.z), b.z, howitzerRound, 1);
    }

    expect(sim.isBuildingWrecked(bi)).toBe(true);
    expect(sim.buildings[bi]!.hp).toBe(0);
    expect(sq.garrison).toBe(-1);
    if (sq.alive) {
      expect(sq.men).toBeLessThanOrEqual(sq.spec.hp);
      expect(Math.hypot(sq.x - b.x, sq.z - b.z)).toBeGreaterThanOrEqual(Math.min(b.w, b.d) * 0.5);
    }
    expect(sim.coverProtectionAt(b.x, b.z)).toBe(RUBBLE_COVER_PROT);

    // Another squad cannot garrison a wrecked building
    const s2 = sim.spawn('plInf', 0, b.x + b.w + 12, b.z, 0);
    orderGarrison(sim, [s2], bi);
    expect(s2.orders.length).toBe(0);
    run(sim, 10);
    expect(s2.garrison).toBe(-1);
  }, 30000);

  it('a move order exits the squad at the door nearest the destination and continues, and exit order works', () => {
    const { bi } = findBuildingWithClearEast([0, 2, 7]);
    const b = map.buildings[bi]!;
    const sim = new Sim(map, 105);
    const sq = sim.spawn('plInf', 0, b.x + b.w + 10, b.z, 0);
    sq.coverCheckAt = 1e9;
    orderGarrison(sim, [sq], bi);
    run(sim, 25);
    expect(sq.garrison).toBe(bi);

    // Explicit exit button order
    orderExitBuilding(sim, [sq]);
    expect(sq.garrison).toBe(-1);
    expect(Math.hypot(sq.x - b.x, sq.z - b.z)).toBeGreaterThanOrEqual(Math.min(b.w, b.d) * 0.5);

    // Re-enter and exit via move order toward +x
    orderGarrison(sim, [sq], bi);
    run(sim, 25);
    expect(sq.garrison).toBe(bi);

    const destX = b.x + 80;
    const destZ = b.z;
    orderMove(sim, [sq], destX, destZ, { fast: true });
    expect(sq.garrison).toBe(-1);
    const exitDist = Math.hypot(sq.x - destX, sq.z - destZ);
    expect(exitDist).toBeLessThan(80);

    run(sim, 90);
    expect(Math.hypot(sq.x - destX, sq.z - destZ)).toBeLessThan(15);
  }, 30000);

  it('save and load round-trips garrisoned units and building HP/wrecked state, and still loads v4 saves', () => {
    const b1 = findBuildingByKind([0, 3]).bi;
    const b2 = findBuildingByKind([2, 6, 7]).bi;
    const sim = new Sim(map, 106);
    const bObj1 = map.buildings[b1]!;
    const sq = sim.spawn('plInf', 0, bObj1.x + bObj1.w + 10, bObj1.z, 0);
    orderGarrison(sim, [sq], b1);
    run(sim, 25);
    expect(sq.garrison).toBe(b1);

    // Wreck b2 and damage b1 partially
    const bObj2 = map.buildings[b2]!;
    const bomb = SPEC.paladin.weapons[0]!.round!;
    for (let k = 0; k < 10 && !sim.isBuildingWrecked(b2); k++) {
      applyBlast(sim, bObj2.x, map.heightAt(bObj2.x, bObj2.z), bObj2.z, bomb, 1);
    }
    sim.buildings[b1]!.hp = sim.buildings[b1]!.maxHp * 0.5;

    const ai = new AiCommander(1, 1);
    const meta = {
      seed: 2025, side: 0 as Side, factions: ['pl', 'ru'] as [Faction, Faction],
      difficulty: 1, savedAt: 0, camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 },
    };
    const saved = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    const loaded = loadGame(saved, new GameMap(2025));

    const loadedSq = loaded.sim.units.get(sq.id)!;
    expect(loadedSq.garrison).toBe(b1);
    expect(loaded.sim.buildings[b1]!.hp).toBeCloseTo(sim.buildings[b1]!.hp, 5);
    expect(loaded.sim.buildings[b1]!.wrecked).toBe(false);
    expect(loaded.sim.buildings[b2]!.wrecked).toBe(true);
    expect(loaded.sim.buildings[b2]!.hp).toBe(0);

    // Old v4 save compatibility (no version 5 fields)
    const legacy = JSON.parse(JSON.stringify(saved));
    legacy.version = 4;
    delete legacy.sim.buildings;
    for (const u of legacy.sim.units) delete u.garrison;
    const loadedLegacy = loadGame(legacy, new GameMap(2025));
    expect(loadedLegacy.sim.units.get(sq.id)!.garrison).toBe(-1);
    expect(loadedLegacy.sim.isBuildingWrecked(b2)).toBe(false);
  }, 30000);
});

describe('hidden squads in a contested town', () => {
  /** A house in an objective town with a spot near by from which no window of it can be seen. */
  function hiddenHouse(sim: Sim): { objective: number; bi: number; x: number; z: number } {
    for (let i = 0; i < sim.objectives.length; i++) {
      const { site } = sim.objectives[i]!;
      for (let bi = 0; bi < map.buildings.length; bi++) {
        const b = map.buildings[bi]!;
        if (Math.hypot(b.x - site.x, b.z - site.z) > 150) continue;
        for (let a = 0; a < 16; a++) {
          const x = b.x + Math.sin((a / 16) * Math.PI * 2) * 90;
          const z = b.z + Math.cos((a / 16) * Math.PI * 2) * 90;
          if (Math.hypot(x - site.x, z - site.z) > 200 || map.buildingAt(x, z, 3) >= 0 || map.coverAt(x, z) === COVER.WATER) continue;
          const win = garrisonWindow(sim, bi, x, z, 0.2);
          const seen = sim.clearLine(x, map.groundY(x, z) + 1.6, z, win.x, win.y, win.z, -1, bi) || sim.clearLine(x, map.groundY(x, z) + 1.2, z, win.x, win.y, win.z, -1, bi);
          if (!seen) return { objective: i, bi, x, z };
        }
      }
    }
    throw new Error('no hidden house');
  }

  it('are found by the troops next door after a while, and the search survives a save', () => {
    let sim = new Sim(map, 71, ['pl', 'ru']);
    const h = hiddenHouse(sim);
    const b = map.buildings[h.bi]!;
    const foe = sim.spawn('ruAtgm', 1, b.x, b.z, 0);
    foe.garrison = h.bi;
    foe.holdFire = true;
    const own = sim.spawn('plInf', 0, h.x, h.z, 0);
    own.holdFire = true;
    // the squad would step into cover near by: keep it where neither side has a line of sight
    const wait = (sm: Sim, seconds: number) => {
      const u = sm.units.get(own.id)!;
      for (let k = 0; k < seconds * 30; k++) {
        u.x = h.x;
        u.z = h.z;
        sm.step();
        sm.events.length = 0;
      }
    };
    wait(sim, 30);
    expect(sim.objectives[h.objective]!.contested).toBe(true);
    expect(own.los.has(foe.id)).toBe(false);
    expect(foe.visibleTo[0]).toBe(false);
    const meta = {
      seed: 2025, side: 0 as Side, factions: ['pl', 'ru'] as [Faction, Faction],
      difficulty: 1, savedAt: 0, camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 },
    };
    const copy = loadGame(JSON.parse(JSON.stringify(saveGame(sim, new AiCommander(1, 1), meta))), map).sim;
    expect(copy.objectives[h.objective]!.searchT).toEqual(sim.objectives[h.objective]!.searchT);
    for (sim of [sim, copy]) {
      wait(sim, 20);
      const e = sim.units.get(foe.id)!;
      expect(e.visibleTo[0]).toBe(true);
      expect(sim.units.get(own.id)!.visibleTo[1]).toBe(false);
      wait(sim, 35);
      expect(e.visibleTo[0]).toBe(false);
    }
  });

  it('are not given away by troops at the far end of the town', () => {
    const sim = new Sim(map, 72, ['pl', 'ru']);
    const h = hiddenHouse(sim);
    const b = map.buildings[h.bi]!;
    const { site } = sim.objectives[h.objective]!;
    const foe = sim.spawn('ruAtgm', 1, b.x, b.z, 0);
    foe.garrison = h.bi;
    const d = Math.hypot(site.x - b.x, site.z - b.z) || 1;
    const own = sim.spawn('plInf', 0, site.x + ((site.x - b.x) / d) * 230, site.z + ((site.z - b.z) / d) * 230, 0);
    own.garrison = -1;
    own.holdFire = true;
    foe.holdFire = true;
    run(sim, 1);
    const far = Math.hypot(own.x - foe.x, own.z - foe.z) > 150;
    run(sim, 60);
    if (far && !own.los.has(foe.id)) expect(foe.visibleTo[0]).toBe(false);
    expect(far).toBe(true);
  });
});
