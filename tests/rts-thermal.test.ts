import { describe, expect, it } from 'vitest';
import { DRONE, SPEC, type UnitSpec } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { callReconMission, launchReconDrone } from '../src/rts/sim/drones';
import { orderGarrison, orderMove } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';
import { detectionRange, signatureOf } from '../src/rts/sim/spotting';
import { addSmoke } from '../src/rts/sim/support';
import { unitOpticsLabel } from '../src/rts/ui/rangeDisplay';

const map = new GameMap(2025);

/** Finds a forest-edge spot `(fx, fz)` with clear LOS from open ground `(ox, oz)` at `dist` m west. */
function findForestEdge(dist: number): { fx: number; fz: number; ox: number; oz: number } {
  for (let x = -2800; x <= 2800; x += 24) {
    for (let z = -2800; z <= 2800; z += 24) {
      if (map.coverAt(x, z) !== COVER.FOREST) continue;
      const ox = x - dist;
      const oz = z;
      if (map.coverAt(ox, oz) !== COVER.OPEN) continue;
      const ay = map.heightAt(ox, oz) + 2.3;
      const by = map.heightAt(x, z) + 1.2;
      if (map.lineOfSight(ox, ay, oz, x, by, z)) {
        return { fx: x, fz: z, ox, oz };
      }
    }
  }
  throw new Error(`no forest edge with ${dist} m clear LOS`);
}

function findBuildingForGarrison(): { bi: number; x: number; z: number; ox: number; oz: number } {
  for (let i = 0; i < map.buildings.length; i++) {
    const b = map.buildings[i]!;
    if (b.kind !== 0 && b.kind !== 3 && b.kind !== 7) continue;
    const doorCov = map.coverAt(b.x + b.w * 0.5 + 8, b.z);
    if (doorCov === COVER.WATER || doorCov === COVER.SHALLOW) continue;
    const ox = b.x + 260;
    const oz = b.z;
    if (map.coverAt(ox, oz) !== COVER.OPEN) continue;
    if (map.lineOfSight(ox, map.heightAt(ox, oz) + 2.3, oz, b.x, map.heightAt(b.x, b.z) + 2.5, b.z)) {
      return { bi: i, x: b.x, z: b.z, ox, oz };
    }
  }
  throw new Error('no suitable building found');
}

function findOpenPair(dist: number): { x: number; z: number; tx: number; tz: number } {
  for (let x = -2600; x <= 2000; x += 80) {
    for (let z = -2600; z <= 2600; z += 80) {
      const tx = x + dist;
      if (map.coverAt(x, z) !== COVER.OPEN || map.coverAt(tx, z) !== COVER.OPEN) continue;
      if (map.lineOfSight(x, map.heightAt(x, z) + 2.3, z, tx, map.heightAt(tx, z) + 2.0, z)) {
        return { x, z, tx, tz: z };
      }
    }
  }
  throw new Error(`no open pair at ${dist} m`);
}

function findTownSpot(): [number, number] {
  for (let x = -3000; x <= 3000; x += 24) {
    for (let z = -3000; z <= 3000; z += 24) {
      if (map.coverAt(x, z) === COVER.TOWN && map.buildingAt(x, z, 2) < 0) return [x, z];
    }
  }
  throw new Error('no town open spot found');
}

describe('thermal sights and spotting', () => {
  it('assigns thermal sights to modern combat units and omits them on trucks/mortars/legacy squads', () => {
    for (const k of ['m1a2', 'k2', 'm1a2pl', 't90m', 't72b3m', 'm2a4', 'borsuk', 'rosomak', 'bmp2m', 'mshorad', 'poprad', 'pancyr', 'narew', 'ah64', 'ka52', 'mi28', 'usInf', 'plInf'] as const) {
      expect(SPEC[k].thermal).toBe(true);
    }
    for (const k of ['fmtv', 'jelcz', 'kamaz', 'hemtt', 'jelczS', 'kamazS', 'm1129', 'rak', 'chosta', 'paladin', 'krab', 'msta', 'himars', 'homar', 'tornado', 'ruInf'] as const) {
      expect(SPEC[k].thermal).toBeFalsy();
    }
    expect(DRONE.missionThermal).toBe(true);
    expect(DRONE.reconThermal).toBe(false);
  });

  it('a thermal tank spots infantry in a forest at a longer range than a non-thermal truck with the same optics', () => {
    const { fx, fz, ox, oz } = findForestEdge(380);

    // Thermal M1A2 (optics 3800) spots Russian infantry in forest at 380 m (3800 * 0.3 * 0.45 = 513 m)
    const simThermal = new Sim(map, 101);
    const tank = simThermal.spawn('m1a2', 0, ox, oz, Math.PI / 2);
    tank.holdFire = true;
    const infThermal = simThermal.spawn('ruInf', 1, fx, fz, -Math.PI / 2);
    infThermal.holdFire = true;
    infThermal.coverCheckAt = 1e9;

    // Non-thermal truck given the exact same 3800 m optics (3800 * 0.3 * 0.22 = 250.8 m)
    const simOptic = new Sim(map, 101);
    const truck = simOptic.spawn('fmtv', 0, ox, oz, Math.PI / 2);
    (truck as { spec: UnitSpec }).spec = { ...SPEC.fmtv, optics: SPEC.m1a2.optics };
    const infOptic = simOptic.spawn('ruInf', 1, fx, fz, -Math.PI / 2);
    infOptic.holdFire = true;
    infOptic.coverCheckAt = 1e9;

    expect(detectionRange(simThermal, tank, infThermal)).toBeGreaterThan(detectionRange(simOptic, truck, infOptic));
    expect(detectionRange(simThermal, tank, infThermal)).toBeCloseTo(3800 * 0.3 * 0.45, 5);
    expect(detectionRange(simOptic, truck, infOptic)).toBeCloseTo(3800 * 0.3 * 0.22, 5);

    for (let i = 0; i < 30; i++) {
      simThermal.step();
      simOptic.step();
      simThermal.events.length = 0;
      simOptic.events.length = 0;
    }

    expect(infThermal.visibleTo[0]).toBe(true);
    expect(infOptic.visibleTo[0]).toBe(false);
  });

  it('a garrisoned squad gets no thermal bonus (walls block thermal, firing gives the same reveal)', () => {
    const { bi, ox, oz } = findBuildingForGarrison();
    const b = map.buildings[bi]!;

    const sim = new Sim(map, 202);
    const sq = sim.spawn('plInf', 0, b.x + b.w + 15, b.z, 0);
    for (const w of sq.weapons) w.ammo = 0;
    const tank = sim.spawn('t90m', 1, ox, oz, -Math.PI / 2); // thermal, optics 3500
    const truck = sim.spawn('fmtv', 1, ox + 20, oz, -Math.PI / 2);
    (truck as { spec: UnitSpec }).spec = { ...SPEC.fmtv, optics: SPEC.t90m.optics };

    orderGarrison(sim, [sq], bi);
    for (let i = 0; i < 30 * 35; i++) {
      sim.step();
      sim.events.length = 0;
    }
    expect(sq.garrison).toBe(bi);

    // 3500 * 0.3 * 0.15 = 157.5 m for both thermal and non-thermal observers
    expect(signatureOf(sim, sq, tank)).toBeCloseTo(signatureOf(sim, sq, truck), 6);
    expect(detectionRange(sim, tank, sq)).toBeCloseTo(detectionRange(sim, truck, sq), 6);
    expect(sq.visibleTo[1]).toBe(false);

    // Firing from a window yields the exact same muzzle-flash signature for both
    sq.firedAt = sim.time;
    expect(signatureOf(sim, sq, tank)).toBeCloseTo(signatureOf(sim, sq, truck), 6);
  }, 30000);

  it('applies town/forest thermal factors, hot-vehicle 30 s window, and smoke LOS blocking', () => {
    const [tx, tz] = findTownSpot();
    const { fx, fz } = findForestEdge(300);
    const { x, z, tx: vx, tz: vz } = findOpenPair(800);
    const sim = new Sim(map, 303);
    const thermalObs = sim.spawn('m1a2', 0, x, z, Math.PI / 2);
    const plainObs = sim.spawn('fmtv', 0, x, z + 20, Math.PI / 2);

    const townInf = sim.spawn('ruInf', 1, tx, tz, 0);
    expect(signatureOf(sim, townInf, thermalObs)).toBeCloseTo(0.3 * 0.45, 5);
    expect(signatureOf(sim, townInf, plainObs)).toBeCloseTo(0.3 * 0.3, 5);

    const forestVeh = sim.spawn('t72b3m', 1, fx, fz, 0);
    expect(signatureOf(sim, forestVeh, thermalObs)).toBeCloseTo(0.9 * 0.75, 5);
    expect(signatureOf(sim, forestVeh, plainObs)).toBeCloseTo(0.9 * 0.5, 5);

    // Hot vehicle: moving within last 30 s boosts signature ×1.15 for thermal observers
    const targetVeh = sim.spawn('t72b3m', 1, vx, vz, -Math.PI / 2);
    targetVeh.holdFire = true;
    expect(signatureOf(sim, targetVeh, thermalObs)).toBeCloseTo(0.9, 5);
    targetVeh.movedAt = sim.time;
    expect(signatureOf(sim, targetVeh, thermalObs)).toBeCloseTo(0.9 * 1.15, 5);
    expect(signatureOf(sim, targetVeh, plainObs)).toBeCloseTo(0.9, 5);
    sim.time += 31;
    expect(signatureOf(sim, targetVeh, thermalObs)).toBeCloseTo(0.9, 5);

    // Smoke still blocks line of sight even for thermal observers
    sim.time = 0;
    addSmoke(sim, (x + vx) / 2, (z + vz) / 2, 30, 60);
    for (let i = 0; i < 30 * 5; i++) {
      sim.step();
      sim.events.length = 0;
    }
    expect(targetVeh.visibleTo[0]).toBe(false);
  });

  it('recon drones follow DRONE thermal config and spotting is deterministic', () => {
    const { fx, fz, ox, oz } = findForestEdge(380);
    const run = () => {
      const sim = new Sim(map, 404);
      const tank = sim.spawn('m1a2', 0, ox - 200, oz, Math.PI / 2);
      const sq = sim.spawn('usInf', 0, ox - 500, oz + 40, Math.PI / 2);
      const enemy = sim.spawn('ruInf', 1, fx, fz, -Math.PI / 2);
      tank.holdFire = true;
      sq.holdFire = true;
      enemy.holdFire = true;
      enemy.coverCheckAt = 1e9;

      const recon = launchReconDrone(sim, sq, fx, fz)!;
      const mission = callReconMission(sim, 0, fx, fz)!;
      expect(recon.thermal).toBe(false);
      expect(mission.thermal).toBe(true);
      expect(signatureOf(sim, enemy, mission)).toBeGreaterThan(signatureOf(sim, enemy, recon));

      orderMove(sim, [tank], fx - 250, fz, { aggressive: true });
      const trace: string[] = [];
      for (let i = 0; i < 30 * 30; i++) {
        sim.step();
        sim.events.length = 0;
        if (i % 15 === 0) {
          trace.push(`${enemy.visibleTo[0]}:${enemy.lastSpotted[0].toFixed(3)}:${[...tank.los].join(',')}`);
        }
      }
      return trace;
    };

    expect(run()).toEqual(run());
  });

  it('formats unit optics label with Termowizja only for thermal units', () => {
    expect(unitOpticsLabel(SPEC.m1a2)).toContain('Termowizja');
    expect(unitOpticsLabel(SPEC.usInf)).toContain('Termowizja');
    expect(unitOpticsLabel(SPEC.fmtv)).not.toContain('Termowizja');
    expect(unitOpticsLabel(SPEC.ruInf)).not.toContain('Termowizja');
  });
});
