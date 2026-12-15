import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { extractSurvivors, makeFreshCarriedUnit } from '../src/rts/campaign/campaignSave';
import { setupMission } from '../src/rts/campaign/mission';
import type { MissionDef } from '../src/rts/campaign/types';
import { type Faction, type Side, SUPPLY } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import {
  CARRY_MIN_FUEL,
  ENEMY_MIN_FUEL,
  FUEL_PER_M,
  REFUEL_PER_S,
  REFUEL_SUPPLY_PER_TANK,
  usesFuel,
} from '../src/rts/sim/fuel';
import { orderMove, orderUnload } from '../src/rts/sim/orders';
import { loadGame, saveGame, type SaveMeta } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

function openGround(minSpan = 700): [number, number] {
  for (let x = -1800; x <= 1800 - minSpan; x += 100) {
    for (let z = -2200; z <= 2200; z += 100) {
      let ok = true;
      for (let dx = 0; dx <= minSpan; dx += 10) {
        const px = x + dx;
        if (
          map.coverAt(px, z) !== COVER.OPEN ||
          map.buildingHeightAt(px, z) > 0 ||
          map.buildingsNear(px, z, 20).length > 0 ||
          map.slopeAt(px, z) > 0.15
        ) {
          ok = false;
          break;
        }
      }
      if (
        ok &&
        map.lineOfSight(x, map.heightAt(x, z) + 1.2, z, x + minSpan, map.heightAt(x + minSpan, z) + 1.2, z)
      ) {
        return [x, z];
      }
    }
  }
  throw new Error('no open ground found');
}

function stepSeconds(sim: Sim, seconds: number): void {
  const ticks = Math.round(seconds * 30);
  for (let i = 0; i < ticks; i++) {
    sim.step();
    sim.events.length = 0;
  }
}

function makeTinyMission(overrides: Partial<MissionDef> = {}): MissionDef {
  return {
    id: 'test-fuel-mission',
    index: 99,
    title: 'Test paliwa',
    briefing: ['Test'],
    debriefWin: 'Wygrana',
    debriefLose: 'Porażka',
    playerSide: 0,
    area: { x0: -3800, z0: -3800, x1: 3800, z1: 3800 },
    player: {
      forces: [{ units: ['k2'], at: { x: -1200, z: 0 } }],
      points: 0,
      income: false,
      roles: [],
    },
    enemy: {
      faction: 'ru',
      forces: [{ units: ['t72b3m', 'ruInf'], at: { x: 1200, z: 0 }, heading: -Math.PI / 2 }],
      posture: 'defend',
      buy: false,
      points: 0,
      defendSites: [],
    },
    objectives: [{ id: 'obj', kind: 'clear', site: 'Lipnik', label: 'Oczyść', primary: true }],
    fail: { timeLimit: 2400 },
    ...overrides,
  };
}

describe('vehicle fuel mechanic', () => {
  it('applies usesFuel only to ground vehicles (not infantry or aircraft)', () => {
    const sim = new Sim(map, 1, ['pl', 'ru']);
    const tank = sim.spawn('k2', 0, -500, 0, Math.PI / 2);
    const ifv = sim.spawn('borsuk', 0, -550, 0, Math.PI / 2);
    const supply = sim.spawn('jelczS', 0, -600, 0, Math.PI / 2);
    const inf = sim.spawn('plInf', 0, -650, 0, Math.PI / 2);
    const heli = sim.spawn('ah64', 0, -700, 0, Math.PI / 2);

    expect(usesFuel(tank)).toBe(true);
    expect(usesFuel(ifv)).toBe(true);
    expect(usesFuel(supply)).toBe(true);
    expect(usesFuel(inf)).toBe(false);
    expect(usesFuel(heli)).toBe(false);
    expect(tank.fuel).toBe(1);
    expect(inf.fuel).toBe(1);
    expect(heli.fuel).toBe(1);
  });

  it('a tank driving ~600 m loses ~0.05 fuel, while infantry and helicopters do not consume fuel', () => {
    const [x0, z0] = openGround(750);
    const sim = new Sim(map, 2, ['pl', 'ru']);
    const tank = sim.spawn('k2', 0, x0, z0, Math.PI / 2);
    const inf = sim.spawn('plInf', 0, x0, z0 + 60, Math.PI / 2);
    const heli = sim.spawn('ah64', 0, x0, z0 + 120, Math.PI / 2);

    orderMove(sim, [tank], x0 + 600, z0);
    orderMove(sim, [inf], x0 + 250, z0 + 60);
    orderMove(sim, [heli], x0 + 600, z0 + 120);

    let traveled = 0;
    for (let i = 0; i < 120 * 30; i++) {
      const px = tank.x;
      const pz = tank.z;
      sim.step();
      sim.events.length = 0;
      traveled += Math.hypot(tank.x - px, tank.z - pz);
      if (traveled >= 595 && tank.orders.length === 0) break;
    }

    expect(traveled).toBeGreaterThan(550);
    expect(traveled).toBeLessThan(650);
    expect(tank.fuel).toBeCloseTo(1 - traveled * FUEL_PER_M, 3);
    expect(1 - tank.fuel).toBeGreaterThan(0.045);
    expect(1 - tank.fuel).toBeLessThan(0.055);
    expect(inf.fuel).toBe(1);
    expect(heli.fuel).toBe(1);
  }, 60000);

  it('at fuel <= 0 a vehicle stops, ignores move orders, still fires & turns turret, and passengers can dismount', () => {
    const [x0, z0] = openGround(500);
    const sim = new Sim(map, 3, ['pl', 'ru']);
    sim.playerSide = 0;

    const ifv = sim.spawn('borsuk', 0, x0, z0, 0);
    const squad = sim.spawn('plInf', 0, ifv.x, ifv.z, 0);
    squad.carrierId = ifv.id;
    ifv.passengers.push(squad.id);

    // Enemy tank 400 m east while IFV faces north (heading 0), so turret must turn ~pi/2 to fire
    const enemy = sim.spawn('t72b3m', 1, x0 + 400, z0, 0);
    enemy.holdFire = true;

    ifv.fuel = 0;
    const startAmmo = ifv.weapons[0]!.ammo;

    orderMove(sim, [ifv], x0 + 400, z0);
    let maxTurretAbs = 0;
    for (let i = 0; i < 6 * 30; i++) {
      sim.step();
      sim.events.length = 0;
      maxTurretAbs = Math.max(maxTurretAbs, Math.abs(ifv.turretYaw));
    }

    // Did not move
    expect(Math.hypot(ifv.x - x0, ifv.z - z0)).toBeLessThan(0.1);
    expect(ifv.speed).toBe(0);
    expect(ifv.fuel).toBe(0);
    // Turret turned and weapons fired
    expect(maxTurretAbs).toBeGreaterThan(0.5);
    expect(ifv.weapons[0]!.ammo).toBeLessThan(startAmmo);

    // Carried passengers can still dismount and march on foot unaffected
    orderUnload(sim, [ifv]);
    stepSeconds(sim, 2);
    expect(ifv.passengers.length).toBe(0);
    expect(squad.carrierId).toBe(-1);
    expect(squad.onMap).toBe(true);
    expect(squad.fuel).toBe(1);

    const sqX0 = squad.x;
    const sqZ0 = squad.z;
    orderMove(sim, [squad], sqX0 + 40, sqZ0, { fast: true });
    stepSeconds(sim, 10);
    expect(Math.hypot(squad.x - sqX0, squad.z - sqZ0)).toBeGreaterThan(10);
    expect(squad.fuel).toBe(1);
  }, 60000);

  it('a halted supply vehicle refuels nearby vehicles (even needing only fuel) and respects range and cutOff', () => {
    const [x0, z0] = openGround(400);
    const sim = new Sim(map, 4, ['pl', 'ru']);
    const supply = sim.spawn('jelczS', 0, x0, z0, 0);
    // Needs only fuel (full ammo)
    const nearTank = sim.spawn('k2', 0, x0 + 40, z0, 0);
    nearTank.fuel = 0.2;
    // Out of supply radius
    const farTank = sim.spawn('k2', 0, x0 + SUPPLY.radius + 40, z0, 0);
    farTank.fuel = 0.2;
    // Cut off in encirclement pocket
    const cutOffTank = sim.spawn('k2', 0, x0 - 40, z0, 0);
    cutOffTank.fuel = 0.2;
    cutOffTank.cutOff = true;

    const initialSupply = supply.supplyLeft;
    stepSeconds(sim, 5);

    expect(nearTank.fuel).toBeCloseTo(0.2 + REFUEL_PER_S * 5, 3);
    expect(supply.supplyLeft).toBeCloseTo(initialSupply - REFUEL_PER_S * 5 * REFUEL_SUPPLY_PER_TANK, 3);
    expect(farTank.fuel).toBe(0.2);
    expect(cutOffTank.fuel).toBe(0.2);
  }, 60000);

  it('saveGame and loadGame preserve fuel and default missing fuel in legacy saves to 1', () => {
    const sim = new Sim(map, 5, ['pl', 'ru']);
    const tank = sim.spawn('k2', 0, -500, 0, 0);
    tank.fuel = 0.37;
    const ai = new AiCommander(1, 1);
    const meta: SaveMeta = {
      seed: CAMPAIGN_LAYOUT.seed,
      side: 0 as Side,
      factions: ['pl', 'ru'] as [Faction, Faction],
      difficulty: 1,
      savedAt: 1,
      camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 },
    };

    const raw = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    const loaded = loadGame(raw, map);
    expect(loaded.sim.units.get(tank.id)!.fuel).toBeCloseTo(0.37, 5);

    const legacy = JSON.parse(JSON.stringify(raw));
    for (const u of legacy.sim.units) delete u.fuel;
    const loadedLegacy = loadGame(legacy, map);
    expect(loadedLegacy.sim.units.get(tank.id)!.fuel).toBe(1);
  });

  it('campaign extractSurvivors saves real fuel for vehicles (null otherwise) and setupMission restores >= CARRY_MIN_FUEL', () => {
    const sim = new Sim(map, 6, ['pl', 'ru']);
    const lowTank = sim.spawn('k2', 0, -1000, 0, 0);
    lowTank.fuel = 0.25;
    const highTank = sim.spawn('m1a2pl', 0, -1000, 60, 0);
    highTank.fuel = 0.85;
    sim.spawn('plInf', 0, -1000, 120, 0);
    sim.spawn('ah64', 0, -1000, 180, 0);

    const { survivors } = extractSurvivors(sim, 0, 1);
    expect(survivors[0]!.fuel).toBeCloseTo(0.25, 4);
    expect(survivors[1]!.fuel).toBeCloseTo(0.85, 4);
    expect(survivors[2]!.fuel).toBeNull();
    expect(survivors[3]!.fuel).toBeNull();

    const fresh = makeFreshCarriedUnit('u99', 'borsuk');
    expect(fresh.fuel).toBeNull();

    const def = makeTinyMission();
    const sim2 = new Sim(map, 7, ['pl', 'ru'], def);
    setupMission(sim2, def, 'pl', 'normal', {
      carriedUnits: [...survivors, fresh],
      campaign: true,
      skipFloor: true,
    });
    const spawned = sim2.unitList.filter((u) => u.side === 0);
    const sLow = spawned.find((u) => u.key === 'k2')!;
    const sHigh = spawned.find((u) => u.key === 'm1a2pl')!;
    const sInf = spawned.find((u) => u.key === 'plInf')!;
    const sFresh = spawned.find((u) => u.key === 'borsuk')!;
    expect(sLow.fuel).toBeCloseTo(CARRY_MIN_FUEL, 4);
    expect(sHigh.fuel).toBeCloseTo(0.85, 4);
    expect(sInf.fuel).toBe(1);
    expect(sFresh.fuel).toBe(1);
  });

  it('ForceDef.fuel and enemySupply.fuel scale enemy initial forces and trigger waves (clamped to >= 0.05)', () => {
    const def = makeTinyMission({
      applyEnemySupply: true,
      enemy: {
        faction: 'ru',
        posture: 'defend',
        buy: false,
        points: 0,
        defendSites: [],
        forces: [
          { units: ['t72b3m', 'ruInf'], at: { x: 1000, z: 0 }, fuel: 0.8 },
          { units: ['bmp2m'], at: { x: 1100, z: 0 }, fuel: 0.05 },
        ],
      },
      events: [
        {
          id: 'wave-1',
          when: { kind: 'time', seconds: 1 },
          actions: [
            {
              kind: 'wave',
              wave: {
                forces: [{ units: ['t90m'], at: { x: 1400, z: 0 } }],
                target: { x: 0, z: 0 },
              },
            },
          ],
        },
      ],
    });

    const sim = new Sim(map, 8, ['pl', 'ru'], def);
    setupMission(sim, def, 'pl', 'normal', {
      campaign: true,
      enemySupply: { ammo: 1, fuel: 0.5 },
    });

    const t72 = sim.unitList.find((u) => u.key === 't72b3m')!;
    const bmp = sim.unitList.find((u) => u.key === 'bmp2m')!;
    const ruInf = sim.unitList.find((u) => u.key === 'ruInf')!;
    // 0.8 * 0.5 = 0.4
    expect(t72.fuel).toBeCloseTo(0.4, 4);
    // 0.05 * 0.5 = 0.025 -> clamped up to ENEMY_MIN_FUEL (0.05)
    expect(bmp.fuel).toBeCloseTo(ENEMY_MIN_FUEL, 4);
    // infantry unaffected
    expect(ruInf.fuel).toBe(1);

    stepSeconds(sim, 2);
    const waveTank = sim.unitList.find((u) => u.key === 't90m')!;
    expect(waveTank).toBeDefined();
    // 1.0 * 0.5 = 0.5
    expect(waveTank.fuel).toBeCloseTo(0.5, 4);

    // Non-campaign run applies ForceDef.fuel without enemySupply scaling
    const simSingle = new Sim(map, 9, ['pl', 'ru'], def);
    setupMission(simSingle, def, 'pl', 'normal', {
      campaign: false,
      enemySupply: { ammo: 0.5, fuel: 0.5 },
    });
    expect(simSingle.unitList.find((u) => u.key === 't72b3m')!.fuel).toBeCloseTo(0.8, 4);
  });
});
