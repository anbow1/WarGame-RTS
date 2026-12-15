import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { sendConvoyDetour, setConvoySlow, setConvoyStopped, updateConvoy } from '../src/rts/campaign/convoy';
import { setupMission, updateMission } from '../src/rts/campaign/mission';
import { buildMissionPanel, describeMissionForces } from '../src/rts/campaign/missionUi';
import { CAMPAIGN_CATALOG, MISSIONS } from '../src/rts/campaign/missions';
import type { MissionDef } from '../src/rts/campaign/types';
import { DRONE, type Faction, type Side } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { loadGame, mapForSave, saveGame, type SaveMeta } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

const m3 = MISSIONS[2]!;
const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

function stepSeconds(sim: Sim, seconds: number, ai?: AiCommander): void {
  const ticks = Math.round(seconds * 30);
  for (let i = 0; i < ticks; i++) {
    sim.step();
    if (ai) ai.update(sim);
    sim.events.length = 0;
  }
}

describe('mission 3 convoy, ambush, FPV waves, distance trigger', () => {
  it('unlocks mission 3 in catalog, builds extra Z1->Stara Wies road, and describes forces for pl and nato', () => {
    expect(CAMPAIGN_CATALOG.find((c) => c.id === 'm3-konwoj')?.available).toBe(true);
    expect(describeMissionForces(m3, 'pl')).toEqual([
      '2× KTO Rosomak',
      '2× Drużyna piechoty',
      'Plot. Poprad',
      '8× Jelcz 442',
    ]);
    expect(describeMissionForces(m3, 'nato')).toEqual([
      '2× BWP M2A4 Bradley',
      '2× Drużyna piechoty zmech.',
      'Plot. M-SHORAD',
      '8× Ciężarówka M1083 FMTV',
    ]);
    // Extra road connects entry 0 toward Stara Wieś without buildings on it
    const r0 = map.roads[0]!;
    const entry0 = map.entries[0]!;
    expect(Math.hypot(r0[0]![0] - entry0.x, r0[0]![1] - entry0.z)).toBeLessThan(10);
    for (const [x, z] of r0) {
      expect(map.buildingAt(x, z, 2)).toBe(-1);
    }
  });

  it('convoy follows route in column keeping spacing and recovers if path is cleared', () => {
    // Isolate convoy movement without enemies so spacing and recovery are deterministic.
    const cleanConvoy: MissionDef = {
      ...m3,
      id: 'test-convoy-move',
      player: { ...m3.player, forces: [] },
      enemy: { ...m3.enemy, forces: [] },
      events: [],
    };
    const sim = new Sim(map, 301, ['pl', 'ru'], cleanConvoy);
    const state = setupMission(sim, cleanConvoy, 'pl');
    const convoy = state.convoy!;
    expect(convoy.truckIds).toHaveLength(8);

    const leadStart = { x: sim.units.get(convoy.truckIds[0]!)!.x, z: sim.units.get(convoy.truckIds[0]!)!.z };
    stepSeconds(sim, 30);

    const trucks = convoy.truckIds.map((id) => sim.units.get(id)!);
    const leadDist = Math.hypot(trucks[0]!.x - leadStart.x, trucks[0]!.z - leadStart.z);
    expect(leadDist).toBeGreaterThan(250);

    // Adjacent convoy trucks maintain safe separation (no piling up)
    let minSep = Infinity;
    for (let i = 0; i < trucks.length; i++) {
      for (let j = i + 1; j < trucks.length; j++) {
        minSep = Math.min(minSep, Math.hypot(trucks[i]!.x - trucks[j]!.x, trucks[i]!.z - trucks[j]!.z));
      }
    }
    expect(minSep).toBeGreaterThan(12);

    // Drop path on a truck to simulate path loss -> convoy controller restores it
    const mid = trucks[3]!;
    mid.path = null;
    mid.orders = [];
    updateConvoy(sim, 0.5);
    expect(mid.orders.length).toBeGreaterThan(0);
    expect(mid.path).not.toBeNull();
  });

  it('supports stop, resume, slow speed, and detour route switching', () => {
    const cleanConvoy: MissionDef = {
      ...m3,
      id: 'test-convoy-controls',
      player: { ...m3.player, forces: [] },
      enemy: { ...m3.enemy, forces: [] },
      events: [],
    };
    const sim = new Sim(map, 302, ['pl', 'ru'], cleanConvoy);
    const state = setupMission(sim, cleanConvoy, 'pl');
    const convoy = state.convoy!;
    const lead = sim.units.get(convoy.truckIds[0]!)!;

    // Drive normally for 10 s
    stepSeconds(sim, 10);
    expect(lead.speed).toBeGreaterThan(8);

    // Stop -> trucks halt
    setConvoyStopped(sim, true);
    expect(convoy.stopped).toBe(true);
    stepSeconds(sim, 5);
    expect(lead.speed).toBeLessThan(0.5);
    const stoppedPos = { x: lead.x, z: lead.z };
    stepSeconds(sim, 5);
    expect(Math.hypot(lead.x - stoppedPos.x, lead.z - stoppedPos.z)).toBeLessThan(1);

    // Slow -> resumes at reduced speed
    setConvoySlow(sim, true);
    expect(convoy.stopped).toBe(false);
    expect(convoy.slow).toBe(true);
    stepSeconds(sim, 10);
    expect(lead.speed).toBeGreaterThan(4);
    expect(lead.speed).toBeLessThan(10.5);

    // Resume normal speed
    setConvoySlow(sim, false);
    stepSeconds(sim, 10);
    expect(lead.speed).toBeGreaterThan(11);

    // Detour -> switches to detourRoute and advances toward Grabowo
    sendConvoyDetour(sim, true);
    expect(convoy.detour).toBe(true);
    const targetOrder = lead.orders[0];
    expect(targetOrder).toBeDefined();
    const detourTargets = convoy.detourRoute;
    expect(detourTargets.some((p) => Math.hypot(p.x - targetOrder!.x, p.z - targetOrder!.z) < 5)).toBe(true);
  });

  it('tracks escort objective counting, HUD panel counter, victory at >=5, and failure when <5 can arrive', () => {
    const sim = new Sim(map, 303, ['nato', 'ru'], m3);
    const state = setupMission(sim, m3, 'nato');
    const convoy = state.convoy!;
    const dest = convoy.destination;

    // Initial HUD panel shows 0/5 and 0/8
    const p0 = buildMissionPanel(sim)!;
    expect(p0.objectives[0]!.text).toContain('(0/5)');
    expect(p0.objectives[1]!.text).toContain('(0/8)');

    // Move 4 trucks into Grabowo destination zone
    for (let i = 0; i < 4; i++) {
      const u = sim.units.get(convoy.truckIds[i]!)!;
      u.x = u.prevX = dest.x + (i - 1.5) * 20;
      u.z = u.prevZ = dest.z;
    }
    updateConvoy(sim, 0.5);
    updateMission(sim);
    expect(convoy.arrivedIds).toHaveLength(4);
    expect(state.objectives[0]!.status).toBe('active');
    expect(sim.winner).toBe(-1);

    const p4 = buildMissionPanel(sim)!;
    expect(p4.objectives[0]!.text).toContain('(4/5)');

    // Move 5th truck into zone -> primary done, waits while 3 remain movable; kill those 3 -> wins!
    const t5 = sim.units.get(convoy.truckIds[4]!)!;
    t5.x = t5.prevX = dest.x;
    t5.z = t5.prevZ = dest.z;
    updateConvoy(sim, 0.5);
    updateMission(sim);
    expect(convoy.arrivedIds).toHaveLength(5);
    expect(state.objectives[0]!.status).toBe('done');
    expect(sim.winner).toBe(-1); // 3 trucks still on road

    for (let i = 5; i < 8; i++) sim.destroy(sim.units.get(convoy.truckIds[i]!)!, false, 1);
    updateMission(sim);
    expect(state.result).toBe(1);
    expect(sim.winner).toBe(0);

    // Separate test: if 4 trucks are destroyed before 5 arrive, mission fails immediately
    const simFail = new Sim(map, 304, ['pl', 'ru'], m3);
    const stateFail = setupMission(simFail, m3, 'pl');
    for (let i = 0; i < 4; i++) simFail.destroy(simFail.units.get(stateFail.convoy!.truckIds[i]!)!, false, 1);
    updateMission(simFail);
    expect(stateFail.objectives[0]!.status).toBe('failed');
    expect(stateFail.result).toBe(0);
    expect(simFail.winner).toBe(1);
  });

  it('ambush AI holds fire until trigger range, then fires, then withdraws to retreat point', () => {
    const sim = new Sim(map, 305, ['pl', 'ru']);
    // Find an open clear strip with unobstructed LOS
    let ax = -2500;
    let az = -1250;
    for (let x = -2800; x <= -1500; x += 100) {
      for (let z = -1400; z <= -1000; z += 100) {
        if (
          map.coverAt(x, z) === COVER.OPEN &&
          map.coverAt(x - 320, z) === COVER.OPEN &&
          map.lineOfSight(x, map.heightAt(x, z) + 2.2, z, x - 320, map.heightAt(x - 320, z) + 2.2, z) &&
          map.lineOfSight(x, map.heightAt(x, z) + 2.2, z, x - 1400, map.heightAt(x - 1400, z) + 2.2, z)
        ) {
          ax = x;
          az = z;
          break;
        }
      }
    }
    const retreatPt = { x: ax + 400, z: az };
    const ambusher = sim.spawn('bmp2m', 1, ax, az, -Math.PI / 2);
    // Keep target unarmed/passive so it does not kill ambusher before timeout withdrawal
    const target = sim.spawn('jelcz', 0, ax - 1400, az, Math.PI / 2);
    target.holdFire = true;

    const ai = new AiCommander(1, 1, {
      posture: 'ambush',
      buy: false,
      ambush: {
        triggerRange: 500,
        holdSeconds: 8,
        retreatStrength: 0.65,
        retreatTo: retreatPt,
      },
    });

    // At 1400 m (> 500 m triggerRange), ambusher holds fire even with clear LOS
    stepSeconds(sim, 4, ai);
    expect(ambusher.holdFire).toBe(true);
    expect(ambusher.firedAt).toBeLessThan(0);

    // Move target inside triggerRange (320 m) -> ambusher opens fire
    target.x = target.prevX = ax - 320;
    target.z = target.prevZ = az;
    stepSeconds(sim, 3, ai);
    expect(ambusher.holdFire).toBe(false);
    expect(ambusher.firedAt).toBeGreaterThanOrEqual(0);

    // After holdSeconds (8 s) elapse, ambusher turns around and withdraws toward retreatPt
    stepSeconds(sim, 20, ai);
    expect(ambusher.x).toBeGreaterThan(ax + 80);
  });

  it('fires distance trigger once when convoy approaches Place and spawns scripted FPV and Lancet waves', () => {
    const trigTest: MissionDef = {
      ...m3,
      id: 'test-m3-triggers',
      enemy: { ...m3.enemy, forces: [] },
      events: [
        {
          id: 'dist-arty',
          when: { kind: 'distance', to: { site: 'Grabowo', dx: 270, dz: -250 }, maxDist: 420, who: 'convoy' },
          actions: [
            { kind: 'message', text: 'Ostrzał na przejazd!' },
            { kind: 'bombardment', weapon: 'howitzer', at: { site: 'Grabowo', dx: 270, dz: -250 }, radius: 140, duration: 20 },
          ],
        },
        {
          id: 'fpv-scripted',
          when: { kind: 'time', seconds: 5 },
          actions: [
            { kind: 'fpvWave', count: 3, from: { site: 'Grabowo', dx: 800, dz: -400 }, preferConvoy: true },
          ],
        },
        {
          id: 'lancet-hard',
          when: { kind: 'time', seconds: 8 },
          hardOnly: true,
          actions: [
            { kind: 'fpvWave', count: 1, from: { site: 'Grabowo', dx: 900, dz: -300 }, lancet: true },
          ],
        },
      ],
    };

    const sim = new Sim(map, 306, ['pl', 'ru'], trigTest);
    const state = setupMission(sim, trigTest, 'pl', 'hard');

    // Before reaching Place: distance trigger has not fired
    stepSeconds(sim, 6);
    expect(state.firedTriggers).not.toContain('dist-arty');
    expect(state.firedTriggers).toContain('fpv-scripted');
    // 3 FPV drones targeting convoy trucks
    const fpvs = sim.drones.filter((d) => d.kind === 'fpv');
    expect(fpvs).toHaveLength(3);
    const truckSet = new Set(state.convoy!.truckIds);
    expect(fpvs.every((d) => truckSet.has(d.targetId))).toBe(true);

    // At 8 s on Hard: Lancet spawns at high altitude targeting AA (Poprad)
    stepSeconds(sim, 3);
    expect(state.firedTriggers).toContain('lancet-hard');
    const lancet = sim.drones.find((d) => d.kind === 'lancet');
    expect(lancet).toBeDefined();
    expect(lancet!.alt).toBeGreaterThanOrEqual(DRONE.lowBandAlt);
    const poprad = sim.unitList.find((u) => u.key === 'poprad')!;
    expect(lancet!.targetId).toBe(poprad.id);

    // Move one truck within 420 m of Grabowo crossing -> distance trigger fires bombardment
    const grabowo = map.settlements.find((s) => s.name === 'Grabowo')!;
    const lead = sim.units.get(state.convoy!.truckIds[0]!)!;
    lead.x = lead.prevX = grabowo.x + 270 - 200;
    lead.z = lead.prevZ = grabowo.z - 250;
    updateMission(sim);
    expect(state.firedTriggers).toContain('dist-arty');
    expect(state.bombardments).toHaveLength(1);
    expect(sim.shells.length).toBeGreaterThan(0);

    // Save / load round-trip preserves convoy state and ambush AI state
    const ai = new AiCommander(1, 1.35, { posture: 'ambush', buy: false });
    const meta: SaveMeta = {
      seed: CAMPAIGN_LAYOUT.seed,
      side: 0 as Side,
      factions: ['pl', 'ru'] as [Faction, Faction],
      difficulty: 1.35,
      savedAt: 1000,
      camera: { tx: -2500, tz: -2000, dist: 900, yaw: 0, tilt: 0 },
      mission: { id: m3.id, faction: 'pl', difficulty: 'hard' },
    };
    const raw = JSON.parse(JSON.stringify(saveGame(sim, ai, meta)));
    const loaded = loadGame(raw, mapForSave(raw.meta));
    expect(loaded.sim.mission?.convoy?.truckIds).toEqual(state.convoy!.truckIds);
    expect(loaded.ai.saveState().posture).toBe('ambush');
  });

  it('high-altitude Lancet is engaged by AA and ignored by IFV autocannon and infantry small arms', () => {
    const sim = new Sim(map, 307, ['pl', 'ru']);
    const aa = sim.spawn('poprad', 0, -500, 0, Math.PI / 2);
    const ifv = sim.spawn('rosomak', 0, 0, 0, Math.PI / 2);
    const inf = sim.spawn('plInf', 0, 50, 0, Math.PI / 2);
    aa.holdFire = true; // First verify IFV and inf do NOT shoot at Lancet overhead

    const lancet = sim.drones;
    expect(lancet).toHaveLength(0);

    // Spawn a high-altitude Lancet directly over IFV and infantry
    const d = {
      id: sim.nextId++,
      kind: 'lancet' as const,
      side: 1 as Side,
      name: 'Lancet',
      ownerId: -1,
      homeX: 1200,
      homeZ: 0,
      x: 20,
      y: map.heightAt(20, 0) + 120,
      z: 0,
      prevX: 20,
      prevY: map.heightAt(20, 0) + 120,
      prevZ: 0,
      vx: -42,
      vy: 0,
      vz: 0,
      heading: -Math.PI / 2,
      prevHeading: -Math.PI / 2,
      tx: -500,
      tz: 0,
      targetId: aa.id,
      alt: 120,
      speed: 42,
      visionRadius: 0,
      thermal: false,
      phase: 'fly' as const,
      loiterLeft: 0,
      orbitAngle: 0,
      hp: 1,
      shotDown: false,
      done: false,
      visibleTo: [true, true] as [boolean, boolean],
      seekerRange: 1800,
    };
    sim.drones.push(d);
    stepSeconds(sim, 3);
    expect(ifv.firedAt).toBeLessThan(0);
    expect(inf.firedAt).toBeLessThan(0);

    // Enable AA -> Poprad engages and shoots down the Lancet
    aa.holdFire = false;
    stepSeconds(sim, 12);
    expect(d.shotDown || d.done).toBe(true);
    expect(aa.weapons[0]!.ammo).toBeLessThan(aa.weapons[0]!.spec.ammo);
  });
});
