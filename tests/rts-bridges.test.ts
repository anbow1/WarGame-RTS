import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { setupMission } from '../src/rts/campaign/mission';
import { MISSIONS } from '../src/rts/campaign/missions';
import type { MissionDef } from '../src/rts/campaign/types';
import { BRIDGE, type Faction, type Side, SPEC } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import type { Bridge } from '../src/rts/map/mapgen';
import { AiCommander } from '../src/rts/sim/ai';
import { distToSegment, initDestructibleBridges } from '../src/rts/sim/bridges';
import { applyBlast } from '../src/rts/sim/damage';
import { orderMove } from '../src/rts/sim/orders';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

function makeBridgeMission(overrides?: Partial<MissionDef>): MissionDef {
  const base = MISSIONS[0]!;
  return {
    ...base,
    id: 'test-bridges',
    index: 98,
    title: 'Test mostów',
    area: { x0: -4096, x1: 4096, z0: -4096, z1: 4096 },
    player: { ...base.player, forces: [], points: 0, income: false, roles: [] },
    enemy: { ...base.enemy, forces: [], hardForces: [], buy: false, points: 0, defendSites: [] },
    objectives: [],
    depots: undefined,
    bridges: { destructible: true },
    fail: {},
    ...overrides,
  };
}

function pathLength(ax: number, az: number, pts: readonly [number, number][]): number {
  let len = 0;
  let px = ax;
  let pz = az;
  for (const [qx, qz] of pts) {
    len += Math.hypot(qx - px, qz - pz);
    px = qx;
    pz = qz;
  }
  return len;
}

function pathCrossesNear(ax: number, az: number, pts: readonly [number, number][], b: Bridge, maxDist: number): boolean {
  let px = ax;
  let pz = az;
  for (const [qx, qz] of pts) {
    const segLen = Math.hypot(qx - px, qz - pz);
    const steps = Math.max(1, Math.ceil(segLen / 8));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      if (distToSegment(px + (qx - px) * t, pz + (qz - pz) * t, b.ax, b.az, b.bx, b.bz) <= maxDist) return true;
    }
    px = qx;
    pz = qz;
  }
  return false;
}

describe('destructible bridges', () => {
  const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
  // Pick a bridge on the campaign map that crosses the river cleanly
  const bridgeIdx = 0;
  const bridge = map.bridges[bridgeIdx]!;
  const midX = (bridge.ax + bridge.bx) / 2;
  const midZ = (bridge.az + bridge.bz) / 2;
  const len = Math.hypot(bridge.bx - bridge.ax, bridge.bz - bridge.az);
  const ux = (bridge.bx - bridge.ax) / len;
  const uz = (bridge.bz - bridge.az) / len;
  // Points on opposite banks just beyond the bridge endpoints
  const bankAx = bridge.ax - ux * 40;
  const bankAz = bridge.az - uz * 40;
  const bankBx = bridge.bx + ux * 40;
  const bankBz = bridge.bz + uz * 40;

  it('(a) keeps sim.bridges empty and ignores blasts without opt-in', () => {
    const simNoOptIn = new Sim(map, 1);
    expect(simNoOptIn.bridges).toEqual([]);

    const defNoOptIn = makeBridgeMission({ bridges: undefined });
    const simMissionNoOptIn = new Sim(map, 2, ['pl', 'ru'], defNoOptIn);
    setupMission(simMissionNoOptIn, defNoOptIn, 'pl');
    expect(simMissionNoOptIn.bridges).toEqual([]);

    const bomb = SPEC.krab.weapons[0]!.round!;
    applyBlast(simMissionNoOptIn, midX, bridge.deckY, midZ, bomb, 0);
    expect(simMissionNoOptIn.bridges).toEqual([]);
    expect(simMissionNoOptIn.events.some((e) => e.t === 'bridgeDamaged' || e.t === 'bridgeDestroyed')).toBe(false);
    expect(simMissionNoOptIn.findPath('wheeled', 0, 'other', bankAx, bankAz, bankBx, bankBz, true)).not.toBeNull();
  });

  it('(b) HE blasts damage and destroy opted-in bridges, emit events/messages, and KE does nothing', () => {
    const def = makeBridgeMission();
    const sim = new Sim(map, 3, ['pl', 'ru'], def);
    setupMission(sim, def, 'pl');

    expect(sim.bridges).toHaveLength(map.bridges.length);
    const bs = sim.bridges[bridgeIdx]!;
    expect(bs.hp).toBe(BRIDGE.hp);
    expect(bs.maxHp).toBe(BRIDGE.hp);
    expect(bs.state).toBe('intact');
    expect(bs.destroyedAt).toBe(-1);

    const tankKe = SPEC.k2.weapons[0]!.round!; // APFSDS
    const howitzerHe = SPEC.krab.weapons[0]!.round!; // 155 mm M795 HE

    // Outside blastRadius + 6 m does nothing
    const bLen = Math.hypot(bridge.bx - bridge.ax, bridge.bz - bridge.az);
    const off = howitzerHe.blastRadius + 8;
    const px = midX - ((bridge.bz - bridge.az) / bLen) * off;
    const pz = midZ + ((bridge.bx - bridge.ax) / bLen) * off;
    applyBlast(sim, px, bridge.deckY, pz, howitzerHe, 0);
    expect(bs.hp).toBe(BRIDGE.hp);

    // KE round does nothing
    applyBlast(sim, midX, bridge.deckY, midZ, tankKe, 0);
    expect(bs.hp).toBe(BRIDGE.hp);
    expect(bs.state).toBe('intact');

    // Step sim time so destroyedAt > 0
    sim.step();

    // Repeated HE hits cross damaged threshold (<= 50%) and then destroy
    let sawDamaged = false;
    let hits = 0;
    while (bs.state !== 'destroyed' && hits < 100) {
      applyBlast(sim, midX, bridge.deckY, midZ, howitzerHe, 0);
      hits++;
      if (bs.state === 'damaged') sawDamaged = true;
    }

    expect(sawDamaged).toBe(true);
    expect(bs.hp).toBe(0);
    expect(bs.state).toBe('destroyed');
    expect(bs.destroyedAt).toBeCloseTo(sim.time, 5);
    expect(sim.events.some((e) => e.t === 'bridgeDamaged' && e.index === bridgeIdx)).toBe(true);
    expect(sim.events.some((e) => e.t === 'bridgeDestroyed' && e.index === bridgeIdx)).toBe(true);
    expect(sim.events.some((e) => e.t === 'message' && e.side === 0)).toBe(true);
    expect(sim.events.some((e) => e.t === 'message' && e.side === 1)).toBe(true);
  });

  it('(c) blocks pathing across the destroyed bridge for that sim only (no shared-map leak) and repaths existing routes', () => {
    const simA = new Sim(map, 4);
    const simB = new Sim(map, 5);
    initDestructibleBridges(simA, 100);

    const beforePath = simA.findPath('wheeled', 0, 'other', bankAx, bankAz, bankBx, bankBz, true);
    expect(beforePath).not.toBeNull();
    const beforeLen = pathLength(bankAx, bankAz, beforePath!);
    expect(pathCrossesNear(bankAx, bankAz, beforePath!, bridge, 25)).toBe(true);

    // Unit queued across the bridge before destruction must repath when the bridge falls
    const truck = simA.spawn('jelcz', 0, bankAx, bankAz, 0);
    orderMove(simA, [truck], bankBx, bankBz, { fast: true });
    expect(truck.path).not.toBeNull();

    // Destroy the bridge
    const howitzerHe = SPEC.krab.weapons[0]!.round!;
    for (let i = 0; i < 6 && simA.bridges[bridgeIdx]!.state !== 'destroyed'; i++) {
      applyBlast(simA, midX, bridge.deckY, midZ, howitzerHe, 1);
    }
    expect(simA.bridges[bridgeIdx]!.state).toBe('destroyed');

    // Path on simA no longer crosses the destroyed bridge (either null or much longer detour)
    const afterPath = simA.findPath('wheeled', 0, 'other', bankAx, bankAz, bankBx, bankBz, true);
    if (afterPath !== null) {
      expect(pathCrossesNear(bankAx, bankAz, afterPath, bridge, 15)).toBe(false);
      expect(pathLength(bankAx, bankAz, afterPath)).toBeGreaterThan(beforeLen * 2);
    }
    // Tactical nav cost also blocks the destroyed bridge
    const afterTactical = simA.tacticalNavCostFor('tracked');
    expect(simA.map.nav.find(afterTactical, bankAx, bankAz, bankBx, bankBz)).toEqual(
      simA.map.nav.find(simA.navCostFor('tracked'), bankAx, bankAz, bankBx, bankBz),
    );
    // Truck's path was updated away from the destroyed bridge (or cleared)
    if (truck.path !== null) {
      expect(pathCrossesNear(truck.x, truck.z, truck.path, bridge, 15)).toBe(false);
    }

    // Second Sim sharing the exact same GameMap still routes directly over the bridge
    const simBPath = simB.findPath('wheeled', 0, 'other', bankAx, bankAz, bankBx, bankBz, true);
    expect(simBPath).not.toBeNull();
    expect(pathCrossesNear(bankAx, bankAz, simBPath!, bridge, 25)).toBe(true);
    expect(pathLength(bankAx, bankAz, simBPath!)).toBeCloseTo(beforeLen, 1);
  });

  it('(d) kills ground vehicles and infantry on the destroyed span while sparing units at the dry-land ends', () => {
    const sim = new Sim(map, 6);
    initDestructibleBridges(sim, 50);

    const onDeckTank = sim.spawn('k2', 0, midX, midZ, 0);
    const onDeckInf = sim.spawn('plInf', 0, midX + ux * 4, midZ + uz * 4, 0);
    const atEndTruck = sim.spawn('jelcz', 0, bridge.ax, bridge.az, 0);
    const heliAbove = sim.spawn('ah64', 0, midX, midZ, 0);
    const lossesBefore = sim.sides[0].losses;

    const howitzerHe = SPEC.krab.weapons[0]!.round!;
    for (let i = 0; i < 4 && sim.bridges[bridgeIdx]!.state !== 'destroyed'; i++) {
      applyBlast(sim, midX, bridge.deckY, midZ, howitzerHe, 1);
    }
    expect(sim.bridges[bridgeIdx]!.state).toBe('destroyed');

    expect(onDeckTank.alive).toBe(false);
    expect(onDeckTank.hp).toBe(0);
    expect(onDeckInf.alive).toBe(false);
    expect(onDeckInf.men).toBe(0);
    expect(atEndTruck.alive).toBe(true);
    expect(heliAbove.alive).toBe(true);
    expect(sim.sides[0].losses).toBe(lossesBefore + 2);
    expect(sim.sides[1].kills).toBe(2);
  });

  it('(e) preserves bridge hp/state and blocked pathing across save/load, and defaults missing bridges to []', () => {
    const def = makeBridgeMission();
    MISSIONS.push(def);
    try {
      const sim = new Sim(map, 7, ['pl', 'ru'], def);
      setupMission(sim, def, 'pl');
      const howitzerHe = SPEC.krab.weapons[0]!.round!;

      // Damage bridge 1 (if present) partially, and destroy bridge 0 completely
      const otherIdx = map.bridges.length > 1 ? 1 : 0;
      if (otherIdx !== bridgeIdx) {
        const b1 = map.bridges[otherIdx]!;
        applyBlast(sim, (b1.ax + b1.bx) / 2, b1.deckY, (b1.az + b1.bz) / 2, howitzerHe, 0);
      }
      while (sim.bridges[bridgeIdx]!.state !== 'destroyed') {
        applyBlast(sim, midX, bridge.deckY, midZ, howitzerHe, 0);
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

      expect(loaded.sim.bridges).toHaveLength(sim.bridges.length);
      expect(loaded.sim.bridges[bridgeIdx]!.state).toBe('destroyed');
      expect(loaded.sim.bridges[bridgeIdx]!.hp).toBe(0);
      if (otherIdx !== bridgeIdx) {
        expect(loaded.sim.bridges[otherIdx]!.hp).toBeCloseTo(sim.bridges[otherIdx]!.hp, 4);
      }

      // Blocked pathing persists after load
      const loadedPath = loaded.sim.findPath('wheeled', 0, 'other', bankAx, bankAz, bankBx, bankBz, true);
      if (loadedPath !== null) {
        expect(pathCrossesNear(bankAx, bankAz, loadedPath, bridge, 15)).toBe(false);
      }

      // Old save missing `bridges` loads cleanly with empty array
      delete saved.sim.bridges;
      const legacyLoaded = loadGame(saved, map);
      expect(legacyLoaded.sim.bridges).toEqual([]);
    } finally {
      const idx = MISSIONS.indexOf(def);
      if (idx >= 0) MISSIONS.splice(idx, 1);
    }
  });
});

describe('crossing the Mostki bridge', () => {
  it('a tank ordered from the west bank to the east bank drives over the two bridge halves without stopping mid-river', () => {
    const def = MISSIONS.find((m) => m.id === 'm7-mostki')!;
    const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
    const quiet: MissionDef = { ...def, enemy: { ...def.enemy, forces: [], hardForces: [] }, events: [] };
    const sim = new Sim(map, 1, ['pl', 'ru'], quiet);
    setupMission(sim, quiet, 'pl');
    const m = map.settlements.find((s) => s.name === 'Mostki')!;
    const tank = sim.unitList.find((u) => u.side === 0 && u.onMap && u.spec.cls === 'tank')!;
    orderMove(sim, [tank], m.x + 70, m.z - 2, { fast: true });
    let crossedAt = -1;
    for (let i = 0; i < 30 * 300 && crossedAt < 0; i++) {
      sim.step();
      if (tank.x > m.x + 50) crossedAt = sim.time;
    }
    expect(crossedAt).toBeGreaterThan(0);
  }, 60000);
});

describe('bridges of random maps', () => {
  it('no bridge ends in the middle of the river, and a tank gets across where only one bank has roads', () => {
    for (const seed of [2, 33, 40, 42]) {
      const map = new GameMap(seed);
      map.bridges.forEach((b, i) => {
        for (const [x, z] of [[b.ax, b.az], [b.bx, b.bz]] as const) {
          const joined = map.bridges.some((o, j) => j !== i && distToSegment(x, z, o.ax, o.az, o.bx, o.bz) < 16);
          expect(joined || map.river.distance(x, z) > map.river.halfWidth(z), `map ${seed}, bridge ${i}`).toBe(true);
        }
      });
      if (seed !== 42) continue;
      const b = map.bridges[0]!;
      const sim = new Sim(map, 1, ['pl', 'ru']);
      const tank = sim.spawn('k2', 0, b.ax + (b.ax > b.bx ? 40 : -40), b.az, 0);
      const goal = b.bx + (b.bx > b.ax ? 40 : -40);
      orderMove(sim, [tank], goal, b.bz, { fast: true });
      for (let i = 0; i < 30 * 120 && Math.abs(tank.x - goal) > 12; i++) sim.step();
      expect(tank.alive).toBe(true);
      expect(Math.abs(tank.x - goal)).toBeLessThan(15);
    }
  }, 60000);

  it('a vehicle that plans its way anew on a slanting bridge goes on, not back to where it drove on', () => {
    const map = new GameMap(2025);
    const sim = new Sim(map, 1, ['pl', 'ru']);
    let n = 0;
    for (const b of map.bridges) {
      const len = Math.hypot(b.bx - b.ax, b.bz - b.az);
      if (len < 60) continue;
      const [ux, uz] = [(b.bx - b.ax) / len, (b.bz - b.az) / len];
      for (const t of [0.35, 0.5, 0.65]) {
        for (const off of [-4, 0, 4]) {
          const at: [number, number] = [b.ax + ux * len * t - uz * off, b.az + uz * len * t + ux * off];
          for (const [ex, ez, s] of [[b.ax, b.az, -1], [b.bx, b.bz, 1]] as const) {
            const goal: [number, number] = [ex + ux * s * 150, ez + uz * s * 150];
            if (map.coverAt(...goal) === COVER.WATER) continue;
            const path = sim.findPath('tracked', 0, 'other', ...at, ...goal, true);
            if (!path) continue;
            n++;
            // never the far end first, and no going to and fro
            const back = s === 1 ? [b.ax, b.az] : [b.bx, b.bz];
            expect(Math.hypot(path[0]![0] - back[0]!, path[0]![1] - back[1]!), `${at} -> ${goal}`).toBeGreaterThan(5);
            expect(new Set(path.map(String)).size).toBe(path.length);
          }
        }
      }
    }
    expect(n).toBeGreaterThan(20);
  });
});
