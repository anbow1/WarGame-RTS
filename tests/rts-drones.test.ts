import { describe, expect, it } from 'vitest';
import { WATER_LEVEL_M, type Faction, type Side } from '../src/rts/config';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { callReconMission, launchFpvDrone, launchReconDrone } from '../src/rts/sim/drones';
import { loadGame, saveGame } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

const map = new GameMap(2025);

/** Finds an open point with clear line of sight along x around it. */
function openPoint(minX = -1500, maxX = 1500): [number, number] {
  for (let x = minX; x <= maxX; x += 100) {
    for (let z = -2000; z <= 2000; z += 100) {
      if (
        map.coverAt(x, z) === 0 &&
        map.coverAt(x + 600, z) === 0 &&
        map.coverAt(x - 400, z) === 0 &&
        map.lineOfSight(x - 400, map.heightAt(x - 400, z) + 2.2, z, x, map.heightAt(x, z) + 2.0, z) &&
        map.lineOfSight(x - 400, map.heightAt(x - 400, z) + 2.2, z, x + 120, map.heightAt(x + 120, z) + 2.0, z)
      ) {
        return [x, z];
      }
    }
  }
  return [0, 0];
}

function runTicks(sim: Sim, ticks: number): void {
  for (let i = 0; i < ticks; i++) {
    sim.step();
    sim.events.length = 0;
  }
}

describe('drones', () => {
  it('a recon drone reveals an enemy vehicle 600 m from its loiter point and recovers its charge on return', () => {
    const [x, z] = openPoint(-1200, 1200);
    const sim = new Sim(map, 101);
    // squad 2.4 km away cannot spot the enemy vehicle by itself
    const squad = sim.spawn('usInf', 0, x - 2400, z, Math.PI / 2);
    const enemy = sim.spawn('bmp2m', 1, x + 600, z, -Math.PI / 2);
    enemy.holdFire = true;

    runTicks(sim, 30);
    expect(enemy.visibleTo[0]).toBe(false);
    expect(squad.reconDrones).toBe(1);

    const drone = launchReconDrone(sim, squad, x, z);
    expect(drone).not.toBeNull();
    expect(squad.reconDrones).toBe(0);

    // fly 2.4 km at 20 m/s (~120 s) + settle into loiter
    let spotted = false;
    for (let i = 0; i < 30 * 145; i++) {
      sim.step();
      sim.events.length = 0;
      if (enemy.visibleTo[0]) {
        spotted = true;
        break;
      }
    }
    expect(spotted).toBe(true);

    // let it finish its 90 s loiter and return to the squad (~220 s more)
    runTicks(sim, 30 * 240);
    expect(sim.drones.length).toBe(0);
    expect(squad.reconDrones).toBe(1);
  });

  it('an FPV drone kills an enemy IFV and truck (and requires a spotted target at launch)', () => {
    const [x, z] = openPoint(-1000, 1000);
    const sim = new Sim(map, 202);
    const squad = sim.spawn('plInf', 0, x - 1200, z, Math.PI / 2);
    const ifv = sim.spawn('bmp2m', 1, x, z, -Math.PI / 2);
    const truck = sim.spawn('kamaz', 1, x + 120, z, -Math.PI / 2);
    ifv.holdFire = true;
    truck.holdFire = true;

    // unspotted target cannot be locked by FPV
    expect(launchFpvDrone(sim, squad, ifv.x, ifv.z, ifv.id)).toBeNull();
    expect(squad.fpvDrones).toBe(1);

    // spot the enemy vehicles with a nearby friendly observer
    const spotter = sim.spawn('m1a2', 0, x - 400, z, Math.PI / 2);
    spotter.holdFire = true;
    runTicks(sim, 30);
    expect(ifv.visibleTo[0]).toBe(true);
    expect(truck.visibleTo[0]).toBe(true);

    const fpv1 = launchFpvDrone(sim, squad, ifv.x, ifv.z, ifv.id);
    expect(fpv1).not.toBeNull();
    expect(squad.fpvDrones).toBe(0);

    for (let i = 0; i < 30 * 60 && ifv.alive; i++) {
      sim.step();
      sim.events.length = 0;
    }
    expect(ifv.alive).toBe(false);

    // second squad kills the truck
    const squad2 = sim.spawn('usInf', 0, x - 1000, z + 100, Math.PI / 2);
    const fpv2 = launchFpvDrone(sim, squad2, truck.x, truck.z, truck.id);
    expect(fpv2).not.toBeNull();
    for (let i = 0; i < 30 * 60 && truck.alive; i++) {
      sim.step();
      sim.events.length = 0;
    }
    expect(truck.alive).toBe(false);
  });

  it('an air-defence vehicle shoots down an enemy recon drone (and small arms cannot reach a 300 m mission drone)', () => {
    const [x, z] = openPoint(-1000, 1000);
    const sim = new Sim(map, 303);
    const squad = sim.spawn('usInf', 0, x - 1400, z, Math.PI / 2);
    const aa = sim.spawn('pancyr', 1, x, z, -Math.PI / 2);

    const drone = launchReconDrone(sim, squad, x, z)!;
    expect(drone).not.toBeNull();

    let shotDown = false;
    for (let i = 0; i < 30 * 90; i++) {
      sim.step();
      sim.events.length = 0;
      if (drone.shotDown) {
        shotDown = true;
        break;
      }
    }
    expect(shotDown).toBe(true);
    expect(aa.weapons.some((w) => w.ammo < w.spec.ammo)).toBe(true);
    // finish fall: charge is NOT recovered
    runTicks(sim, 30 * 15);
    expect(squad.reconDrones).toBe(0);

    // 300 m mission drone over enemy infantry (no AA) is NOT shot down by small arms
    const sim2 = new Sim(map, 304);
    const inf = sim2.spawn('ruInf', 1, x, z, 0);
    const mission = callReconMission(sim2, 0, x, z)!;
    expect(mission).not.toBeNull();
    // place mission drone directly over the infantry at 300 m altitude
    mission.x = mission.prevX = x;
    mission.z = mission.prevZ = z;
    mission.y = mission.prevY = map.heightAt(x, z) + 300;
    mission.phase = 'loiter';
    runTicks(sim2, 30 * 15);
    expect(mission.shotDown).toBe(false);
    expect(inf.firedAt).toBeLessThan(0);
  });

  it('a Polish Narew (CAMM) shoots down an enemy recon drone', () => {
    const [x, z] = openPoint(-1000, 1000);
    const sim = new Sim(map, 305);
    const squad = sim.spawn('ruInf', 1, x - 1400, z, Math.PI / 2);
    const aa = sim.spawn('narew', 0, x, z, -Math.PI / 2);
    const drone = launchReconDrone(sim, squad, x, z)!;
    expect(drone).not.toBeNull();
    let shotDown = false;
    for (let i = 0; i < 30 * 90; i++) {
      sim.step();
      sim.events.length = 0;
      if (drone.shotDown) {
        shotDown = true;
        break;
      }
    }
    expect(shotDown).toBe(true);
    expect(aa.weapons[0]!.ammo).toBeLessThan(aa.weapons[0]!.spec.ammo);
  });

  it('support-panel recon mission counter goes 4 → 3 and reveals enemy units within 900 m', () => {
    const [x, z] = openPoint(-1200, 1200);
    const sim = new Sim(map, 404, ['pl', 'ru']);
    const enemy = sim.spawn('t90m', 1, x + 750, z, -Math.PI / 2);
    enemy.holdFire = true;

    runTicks(sim, 30);
    expect(enemy.visibleTo[0]).toBe(false);
    expect(sim.sides[0].reconMissions).toBe(4);

    const drone = callReconMission(sim, 0, x, z);
    expect(drone).not.toBeNull();
    expect(sim.sides[0].reconMissions).toBe(3);

    let spotted = false;
    for (let i = 0; i < 30 * 120; i++) {
      sim.step();
      sim.events.length = 0;
      if (enemy.visibleTo[0]) {
        spotted = true;
        break;
      }
    }
    expect(spotted).toBe(true);
  });

  it('save/load preserves squad drone charges, mission counter, and active drones', () => {
    const [x, z] = openPoint(-1000, 1000);
    const sim = new Sim(map, 505, ['nato', 'ru']);
    const sq1 = sim.spawn('usInf', 0, x - 800, z, Math.PI / 2);
    const sq2 = sim.spawn('usInf', 0, x - 800, z + 60, Math.PI / 2);
    const enemy = sim.spawn('bmp2m', 1, x, z, -Math.PI / 2);
    enemy.holdFire = true;
    enemy.visibleTo[0] = true;

    expect(launchReconDrone(sim, sq1, x, z)).not.toBeNull();
    expect(launchFpvDrone(sim, sq2, enemy.x, enemy.z, enemy.id)).not.toBeNull();
    expect(callReconMission(sim, 0, x, z)).not.toBeNull();
    runTicks(sim, 30 * 5);

    const ai = new AiCommander(1, 1);
    const meta = {
      seed: 2025,
      side: 0 as Side,
      factions: ['nato', 'ru'] as [Faction, Faction],
      difficulty: 1,
      savedAt: 0,
      camera: { tx: 0, tz: 0, dist: 900, yaw: 0, tilt: 0 },
    };
    const raw = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    const loaded = loadGame(raw, new GameMap(2025));

    const lSq1 = loaded.sim.units.get(sq1.id)!;
    const lSq2 = loaded.sim.units.get(sq2.id)!;
    expect(lSq1.reconDrones).toBe(0);
    expect(lSq1.fpvDrones).toBe(1);
    expect(lSq2.reconDrones).toBe(1);
    expect(lSq2.fpvDrones).toBe(0);
    expect(loaded.sim.sides[0].reconMissions).toBe(3);
    expect(loaded.sim.sides[1].reconMissions).toBe(4);
    expect(loaded.sim.drones.length).toBe(sim.drones.length);
  });

  it('a supply truck restores expended squad drones', () => {
    const [x, z] = openPoint(-1000, 1000);
    const sim = new Sim(map, 606);
    const squad = sim.spawn('usInf', 0, x, z, 0);
    sim.spawn('hemtt', 0, x + 25, z, 0);
    squad.reconDrones = 0;
    squad.fpvDrones = 0;

    runTicks(sim, 30 * 25);
    expect(squad.reconDrones).toBe(1);
    expect(squad.fpvDrones).toBe(1);
  });

  it('a tank no longer fires at a low FPV drone', () => {
    const [x, z] = openPoint(-1000, 1000);
    const sim = new Sim(map, 701);
    const tank = sim.spawn('t90m', 1, x, z, -Math.PI / 2);
    // spawn launching squad outside tank optics/LOS so tank cannot shoot at the squad
    const squad = sim.spawn('usInf', 0, x - 3500, z, Math.PI / 2);
    squad.holdFire = true;
    const fpv = launchFpvDrone(sim, squad, x + 500, z)!;
    expect(fpv).not.toBeNull();
    fpv.x = fpv.prevX = x - 120;
    fpv.z = fpv.prevZ = z;
    fpv.y = fpv.prevY = Math.max(map.heightAt(fpv.x, fpv.z), WATER_LEVEL_M) + 30;
    runTicks(sim, 30 * 5);
    expect(tank.firedAt).toBeLessThan(0);
    expect(sim.droneFire).toEqual({});
  });

  it('infantry fires at a low drone (30 m) but not at a high recon drone (60 m)', () => {
    const [x, z] = openPoint(-1000, 1000);
    // Low FPV drone within small-arms range -> infantry fires
    const simLow = new Sim(map, 702);
    const infLow = simLow.spawn('ruInf', 1, x, z, -Math.PI / 2);
    const launcherLow = simLow.spawn('usInf', 0, x - 1500, z, Math.PI / 2);
    launcherLow.holdFire = true;
    const fpv = launchFpvDrone(simLow, launcherLow, x + 500, z)!;
    fpv.x = fpv.prevX = x - 100;
    fpv.z = fpv.prevZ = z;
    fpv.y = fpv.prevY = Math.max(map.heightAt(fpv.x, fpv.z), WATER_LEVEL_M) + 30;
    runTicks(simLow, 30 * 4);
    expect(infLow.firedAt).toBeGreaterThanOrEqual(0);
    expect(simLow.droneFire.smallarms?.shots ?? 0).toBeGreaterThan(0);

    // High recon drone at 60 m directly above infantry -> infantry does not fire
    const simHigh = new Sim(map, 703);
    const infHigh = simHigh.spawn('ruInf', 1, x, z, -Math.PI / 2);
    const launcherHigh = simHigh.spawn('usInf', 0, x - 1500, z, Math.PI / 2);
    launcherHigh.holdFire = true;
    const recon = launchReconDrone(simHigh, launcherHigh, x, z)!;
    recon.x = recon.prevX = x;
    recon.z = recon.prevZ = z;
    recon.y = recon.prevY = Math.max(map.heightAt(x, z), WATER_LEVEL_M) + 60;
    recon.phase = 'loiter';
    runTicks(simHigh, 30 * 8);
    expect(infHigh.firedAt).toBeLessThan(0);
    expect(simHigh.droneFire).toEqual({});
  });

  it('an IFV autocannon engages a high recon drone with lower hit probability than at low altitude', () => {
    const [x, z] = openPoint(-1000, 1000);
    const runBand = (alt: number) => {
      let shots = 0;
      let hits = 0;
      for (let seed = 1; seed <= 120; seed++) {
        const sim = new Sim(map, seed);
        const ifv = sim.spawn('borsuk', 0, x, z, Math.PI / 2);
        for (const w of ifv.weapons) w.cooldown = 0;
        const squad = sim.spawn('ruInf', 1, x - 2500, z, -Math.PI / 2);
        squad.holdFire = true;
        const recon = launchReconDrone(sim, squad, x + 120, z)!;
        recon.x = recon.prevX = x + 120;
        recon.z = recon.prevZ = z;
        recon.y = recon.prevY = Math.max(map.heightAt(recon.x, recon.z), WATER_LEVEL_M) + alt;
        recon.phase = 'loiter';
        sim.step();
        sim.events.length = 0;
        const f = sim.droneFire.autocannon;
        if (f) {
          shots += f.shots;
          hits += f.hits;
        }
        expect(ifv.firedAt).toBeGreaterThanOrEqual(0);
      }
      return { shots, hits, rate: hits / shots };
    };

    const low = runBand(25);
    const high = runBand(60);
    expect(low.shots).toBe(120);
    expect(high.shots).toBe(120);
    expect(high.hits).toBeGreaterThan(0);
    expect(high.rate).toBeLessThan(low.rate);
  });

  it('AA (including infantry MANPADS teams) engages both low and high bands', () => {
    const [x, z] = openPoint(-1000, 1000);
    // Dedicated AA vehicle engages low FPV drone
    const simAaLow = new Sim(map, 704);
    const poprad = simAaLow.spawn('poprad', 0, x, z, Math.PI / 2);
    for (const w of poprad.weapons) w.cooldown = 0;
    const ruSq = simAaLow.spawn('ruInf', 1, x - 2500, z, -Math.PI / 2);
    ruSq.holdFire = true;
    const fpv = launchFpvDrone(simAaLow, ruSq, x + 500, z)!;
    fpv.x = fpv.prevX = x + 100;
    fpv.z = fpv.prevZ = z;
    fpv.y = fpv.prevY = Math.max(map.heightAt(fpv.x, fpv.z), WATER_LEVEL_M) + 30;
    simAaLow.step();
    simAaLow.events.length = 0;
    expect(poprad.firedAt).toBeGreaterThanOrEqual(0);
    expect(simAaLow.droneFire.sam?.shots ?? 0).toBeGreaterThan(0);

    // Infantry AA team (Zespól Piorun + WKM) engages high recon drone with SAM, and only low band with WKM
    const simManpadsHigh = new Sim(map, 705);
    const aaInf = simManpadsHigh.spawn('plAaInf', 0, x, z, Math.PI / 2);
    for (const w of aaInf.weapons) w.cooldown = 0;
    const ruSq2 = simManpadsHigh.spawn('ruInf', 1, x - 2500, z, -Math.PI / 2);
    ruSq2.holdFire = true;
    const recon = launchReconDrone(simManpadsHigh, ruSq2, x + 120, z)!;
    recon.x = recon.prevX = x + 120;
    recon.z = recon.prevZ = z;
    recon.y = recon.prevY = Math.max(map.heightAt(recon.x, recon.z), WATER_LEVEL_M) + 60;
    recon.phase = 'loiter';
    simManpadsHigh.step();
    simManpadsHigh.events.length = 0;
    expect(aaInf.firedAt).toBeGreaterThanOrEqual(0);
    expect(simManpadsHigh.droneFire.sam?.shots ?? 0).toBeGreaterThan(0);
    expect(simManpadsHigh.droneFire.hmg).toBeUndefined();
  });
});
