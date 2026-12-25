import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import {
  applyMissionFloor,
  buyRefitPackage,
  CAMPAIGN_SAVE_KEY,
  CAMPAIGN_SAVE_VERSION,
  commitPreMissionSnapshot,
  computeMissionPoints,
  createNewCampaign,
  infantryRefillCost,
  makeFreshCarriedUnit,
  migrateCampaignSave,
  readCampaignSave,
  rearmAllUnits,
  rearmUnit,
  recordMissionVictory,
  refillUnit,
  repairUnit,
  restorePreMissionSnapshot,
  storeCampaignSave,
  type StorageLike,
  vehicleRepairCost,
} from '../src/rts/campaign/campaignSave';
import { setupMission } from '../src/rts/campaign/mission';
import { CAMPAIGN_CATALOG, CAMPAIGN_POINTS, CAMPAIGN_ROLE_COST, MISSIONS } from '../src/rts/campaign/missions';
import { MISSION_XP } from '../src/rts/sim/experience';
import { describeCarriedForces } from '../src/rts/campaign/missionUi';
import type { CarriedUnit, MissionDef } from '../src/rts/campaign/types';
import { SPEC } from '../src/rts/config';
import { COVER, GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { specUsesFuel } from '../src/rts/sim/fuel';
import { orderFireMission, orderMove } from '../src/rts/sim/orders';
import { SAVE_KEY } from '../src/rts/sim/save';
import { Sim } from '../src/rts/sim/sim';

const m1 = MISSIONS[0]!;
const m2 = MISSIONS[1]!;
const m3 = MISSIONS[2]!;
const m4 = MISSIONS[3]!;
const m5 = MISSIONS[4]!;
const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);

function makeMemoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
}

/** Runs Mission 1 with the scripted attack from tests/rts-mission1-balance.test.ts until win/lose/timeout. */
function runScriptedMission1(def: MissionDef, faction: 'pl' | 'nato', seed: number): { sim: Sim } {
  const sim = new Sim(map, seed, [faction, def.enemy.faction], def);
  setupMission(sim, def, faction, 'normal', { campaign: true });
  const enemyAi = new AiCommander(1, 1, {
    posture: def.enemy.posture,
    buy: def.enemy.buy,
    defendSites: def.enemy.defendSites,
  });
  const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;
  const combat = () =>
    sim.unitList.filter(
      (u) => u.side === 0 && u.onMap && u.alive && u.carrierId < 0 && u.spec.cls !== 'mortar' && u.spec.cls !== 'supply',
    );
  orderMove(sim, combat(), lipnik.x - 700, lipnik.z, { aggressive: true });

  let nextOrderAt = 0;
  let mortarShiftDir = 1;
  const ticks = 1800 * 30;
  for (let i = 0; i < ticks && sim.winner < 0; i++) {
    sim.step();
    enemyAi.update(sim);
    sim.events.length = 0;
    if (i % 30 === 0) {
      for (const m of sim.unitList) {
        if (m.side !== 0 || !m.alive || !m.onMap || m.spec.cls !== 'mortar') continue;
        const w = m.weapons[0];
        if (!w || m.orders.length > 0 || m.path || w.burstLeft > 0) continue;
        if (sim.time < m.revealedUntil[1]) {
          orderMove(sim, [m], m.x, m.z + mortarShiftDir * 140);
          mortarShiftDir *= -1;
          continue;
        }
        if (w.ammo <= 0 || w.cooldown > 0) continue;
        const minR = w.spec.minRange ?? 400;
        const target = sim.unitList
          .filter((e) => {
            if (e.side !== 1 || !e.alive || !e.onMap || e.isAir || !e.visibleTo[0]) return false;
            const d = Math.hypot(e.x - m.x, e.z - m.z);
            if (d < minR || d > w.spec.range * 0.95) return false;
            return !sim.unitList.some(
              (f) => f.side === 0 && f.onMap && f.alive && Math.hypot(f.x - e.x, f.z - e.z) < 90,
            );
          })
          .sort((a, b) => {
            const val = (u: typeof a) =>
              u.isInfantry ? 10 : u.spec.cls === 'mortar' ? 9 : u.spec.cls === 'ifv' ? 6 : 2;
            return val(b) - val(a);
          })[0];
        if (target) orderFireMission(sim, [m], target.x, target.z, false, 1);
      }
    }
    if (sim.time >= 150 && sim.time >= nextOrderAt) {
      nextOrderAt = sim.time + 45;
      const cs = combat();
      const foes = sim.unitList.filter((u) => u.side === 1 && u.alive && u.onMap && !u.isAir);
      if (sim.time > 330 && cs.length > 0 && foes.length > 0) {
        const cx = cs.reduce((a, u) => a + u.x, 0) / cs.length;
        const cz = cs.reduce((a, u) => a + u.z, 0) / cs.length;
        foes.sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
        orderMove(sim, cs, foes[0]!.x, foes[0]!.z, { aggressive: true });
      } else {
        orderMove(sim, cs, lipnik.x, lipnik.z, { aggressive: true });
      }
    }
  }
  return { sim };
}

describe('campaign progression, save, refit, and mission 1 -> 2 link', () => {
  it('campaign save round-trips in its own key and migrates from v1 saves', () => {
    const storage = makeMemoryStorage();
    const camp = createNewCampaign('pl', 'hard');
    camp.missionIndex = 2;
    camp.phase = 'refit';
    camp.points = 100;
    camp.completedMissions = ['m1-lipnik'];
    camp.effects = { bonusFlag: true };
    const tank = makeFreshCarriedUnit('u1', 'k2');
    tank.hp = 0.65;
    tank.ammo[0] = 28;
    const inf = makeFreshCarriedUnit('u2', 'plInf');
    inf.men = 6;
    camp.survivors = [tank, inf];
    commitPreMissionSnapshot(camp);

    expect(storeCampaignSave(camp, storage)).toBe(true);
    expect(storage.data.has(CAMPAIGN_SAVE_KEY)).toBe(true);
    expect(storage.data.has(SAVE_KEY)).toBe(false);

    const loaded = readCampaignSave(storage);
    expect(loaded).not.toBeNull();
    expect(loaded!.version).toBe(CAMPAIGN_SAVE_VERSION);
    expect(loaded!.faction).toBe('pl');
    expect(loaded!.difficulty).toBe('hard');
    expect(loaded!.points).toBe(100);
    expect(loaded!.survivors).toEqual(camp.survivors);
    expect(loaded!.survivors[0]!.fuel).toBeNull();
    expect(loaded!.survivors[0]!.xp).toBeNull();
    expect(loaded!.preMissionSnapshot).toEqual(camp.preMissionSnapshot);

    // Migrate an older v1 save lacking fuel, xp, effects, preMissionSnapshot, phase, and using retired leo2pl key
    const legacyV1 = {
      version: 1,
      faction: 'pl',
      missionIndex: 2,
      points: 80,
      survivors: [
        { id: 'u1', key: 'leo2pl', hp: 0.7, men: 1, ammo: [30, 9999] },
        { id: 'u2', key: 'plInf', hp: 8, men: 5, ammo: [1, 4, 9999, 9999] },
      ],
    };
    const migrated = migrateCampaignSave(legacyV1);
    expect(migrated).not.toBeNull();
    expect(migrated!.version).toBe(CAMPAIGN_SAVE_VERSION);
    expect(migrated!.difficulty).toBe('normal');
    expect(migrated!.phase).toBe('refit');
    expect(migrated!.effects).toEqual({});
    expect(migrated!.completedMissions).toEqual([]);
    expect(migrated!.survivors[0]!.key).toBe('m1a2pl');
    expect(migrated!.survivors[0]!.fuel).toBeNull();
    expect(migrated!.survivors[0]!.xp).toBeNull();
    expect(migrated!.survivors[1]!.men).toBe(5);
    expect(migrated!.preMissionSnapshot.survivors).toHaveLength(2);
    expect(migrated!.nextUnitSeq).toBe(3);

    // Invalid or future versions are rejected cleanly
    expect(migrateCampaignSave({ version: 99, faction: 'pl' })).toBeNull();
    expect(migrateCampaignSave({ version: 1, faction: 'ru' })).toBeNull();
  });

  it('wins mission 1 headless, carries over survivors with hp/ammo/men, and starts mission 2 around Lipnik', () => {
    for (const [faction, seed] of [
      ['pl', 202],
      ['nato', 202],
    ] as const) {
      const { sim: sim1 } = runScriptedMission1(m1, faction, seed);
      expect(sim1.winner).toBe(0);
      expect(sim1.mission!.result).toBe(1);

      const camp = createNewCampaign(faction, 'normal');
      const { pointsEarned, survivors } = recordMissionVictory(
        camp,
        m1,
        sim1,
        sim1.mission!.objectives,
        sim1.mission!.startVehicleIds,
      );
      expect(camp.missionIndex).toBe(2);
      expect(camp.phase).toBe('refit');
      expect(camp.completedMissions).toEqual(['m1-lipnik']);
      expect(pointsEarned.win).toBe(CAMPAIGN_POINTS.win);
      expect(survivors.length).toBeGreaterThan(0);

      // Snapshot the live M1 surviving player units to verify exact preservation into M2
      const liveM1 = sim1.unitList.filter((u) => u.alive && u.side === 0);
      expect(survivors).toHaveLength(liveM1.length);
      for (const cu of survivors) {
        expect('fuel' in cu).toBe(true);
        expect('xp' in cu).toBe(true);
        if (specUsesFuel(SPEC[cu.key])) {
          expect(typeof cu.fuel).toBe('number');
          expect(cu.fuel).toBeGreaterThan(0);
          expect(cu.fuel).toBeLessThanOrEqual(1);
        } else {
          expect(cu.fuel).toBeNull();
        }
        // living through the mission is worth something by itself
        expect(cu.xp).toBeGreaterThanOrEqual(MISSION_XP);
      }

      // Also inject custom damaged state on a survivor copy if needed to guarantee damaged values carry over
      const tankCu = survivors.find((u) => SPEC[u.key].cls === 'tank');
      const infCu = survivors.find((u) => SPEC[u.key].cls === 'infantry');
      if (tankCu) {
        tankCu.hp = 0.55;
        tankCu.ammo[0] = 17;
      }
      if (infCu) {
        infCu.men = Math.max(2, infCu.men - 2);
      }

      const sim2 = new Sim(map, 501, [faction, m2.enemy.faction], m2);
      const m2State = setupMission(sim2, m2, faction, 'normal', { carriedUnits: survivors, campaign: true });
      expect(m2State.campaign).toBe(true);

      const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;
      const p2Units = sim2.unitList.filter((u) => u.side === 0 && u.alive);
      expect(p2Units.length).toBeGreaterThanOrEqual(survivors.length);

      // Verify every carried-over unit's hp, ammo, and men were preserved into Mission 2
      if (tankCu) {
        const spawnedTank = p2Units.find((u) => u.key === tankCu.key && Math.abs(u.hp - 0.55) < 1e-3);
        expect(spawnedTank).toBeDefined();
        expect(spawnedTank!.weapons[0]!.ammo).toBe(17);
      }
      if (infCu) {
        const spawnedInf = p2Units.find((u) => u.key === infCu.key && u.men === infCu.men);
        expect(spawnedInf).toBeDefined();
      }

      // Every on-map player unit in M2 starts near Lipnik on valid dry passable ground
      for (const u of p2Units) {
        if (!u.onMap || u.isAir) continue;
        expect(Math.hypot(u.x - lipnik.x, u.z - lipnik.z)).toBeLessThanOrEqual(450);
        expect(map.coverAt(u.x, u.z)).not.toBe(COVER.WATER);
        const navCls = map.navClass(u.spec.mobility, u.spec.amphibious);
        const cell = map.nav.cellOf(u.x, u.z);
        expect(Number.isFinite(map.navCost[navCls][cell]!)).toBe(true);
      }
    }
  }, 120000);

  it('awards campaign points accurately for victory, secondary objectives, and 0 vehicle losses', () => {
    // Win M1 with 0 vehicle losses -> 60 + 40 + 20 = 120
    const pPerfect = computeMissionPoints(
      m1,
      [
        { id: 'capture-lipnik', status: 'done' },
        { id: 'clear-lipnik', status: 'done' },
        { id: 'preserve-vehicles', status: 'done' },
      ],
      1,
      0,
    );
    expect(pPerfect).toEqual({ win: 60, secondary: 40, secondaryDone: 1, noVehicleLosses: 20, total: 120 });

    // Win M1 with 2 vehicle losses (preserve still done, but no 0-loss bonus) -> 60 + 40 + 0 = 100
    const pTwoLost = computeMissionPoints(
      m1,
      [
        { id: 'capture-lipnik', status: 'done' },
        { id: 'clear-lipnik', status: 'done' },
        { id: 'preserve-vehicles', status: 'done' },
      ],
      1,
      2,
    );
    expect(pTwoLost).toEqual({ win: 60, secondary: 40, secondaryDone: 1, noVehicleLosses: 0, total: 100 });

    // Win M1 with preserve failed -> 60
    const pFailedSec = computeMissionPoints(
      m1,
      [
        { id: 'capture-lipnik', status: 'done' },
        { id: 'clear-lipnik', status: 'done' },
        { id: 'preserve-vehicles', status: 'failed' },
      ],
      1,
      4,
    );
    expect(pFailedSec).toEqual({ win: 60, secondary: 0, secondaryDone: 0, noVehicleLosses: 0, total: 60 });

    // Defeat -> 0
    expect(computeMissionPoints(m1, [], 0, 0).total).toBe(0);

    // M2 win with buildings objective done -> 60 + 40 = 100
    const pM2 = computeMissionPoints(
      m2,
      [
        { id: 'hold-lipnik', status: 'done' },
        { id: 'buildings-east', status: 'done' },
      ],
      1,
      1,
    );
    expect(pM2).toEqual({ win: 60, secondary: 40, secondaryDone: 1, noVehicleLosses: 0, total: 100 });
  });

  it('repair, refill, rearm, and buy deduct exact points and modify units', () => {
    const camp = createNewCampaign('pl', 'normal');
    camp.missionIndex = 2;
    camp.phase = 'refit';
    camp.points = 150;

    const tank = makeFreshCarriedUnit('u1', 'k2');
    tank.hp = 0.5;
    tank.ammo[0] = 10;
    tank.smokeLeft = 0;
    tank.apsLeft = 1;

    const ifv = makeFreshCarriedUnit('u2', 'borsuk');
    ifv.immobilized = true;

    const inf = makeFreshCarriedUnit('u3', 'plInf');
    inf.men = 5; // missing 3 of 8
    inf.ammo[0] = 0;

    camp.survivors = [tank, ifv, inf];
    camp.nextUnitSeq = 4;

    // 0.5 missing hp -> 30 points
    expect(vehicleRepairCost(tank)).toBe(30);
    expect(repairUnit(camp, 'u1')).toEqual({ ok: true, cost: 30 });
    expect(camp.points).toBe(120);
    expect(tank.hp).toBe(1);

    // Immobilized at full hp -> minimum critical repair cost (10)
    expect(vehicleRepairCost(ifv)).toBe(CAMPAIGN_POINTS.repairCriticalMinCost);
    expect(repairUnit(camp, 'u2')).toEqual({ ok: true, cost: 10 });
    expect(camp.points).toBe(110);
    expect(ifv.immobilized).toBe(false);

    // 3 missing men * 5 = 15 points
    expect(infantryRefillCost(inf)).toBe(15);
    expect(refillUnit(camp, 'u3')).toEqual({ ok: true, cost: 15 });
    expect(camp.points).toBe(95);
    expect(inf.men).toBe(8);

    // Rearm is free (0 points) and restores ammo, smoke, APS
    expect(rearmUnit(camp, 'u1')).toEqual({ ok: true, cost: 0 });
    expect(tank.ammo[0]).toBe(SPEC.k2.weapons[0]!.ammo);
    expect(tank.smokeLeft).toBe(SPEC.k2.smoke);
    expect(tank.apsLeft).toBe(SPEC.k2.aps!.charges);
    expect(rearmAllUnits(camp)).toBe(1);
    expect(inf.ammo[0]).toBe(SPEC.plInf.weapons[0]!.ammo);
    expect(camp.points).toBe(95);

    // Buy IFV package for Mission 2 (cost 95 -> adds Borsuk + embarked plInf)
    const buyIfv = buyRefitPackage(camp, m2, 'ifv');
    expect(buyIfv.ok).toBe(true);
    expect(buyIfv.cost).toBe(CAMPAIGN_ROLE_COST.ifv);
    expect(buyIfv.added).toHaveLength(2);
    expect(buyIfv.added[0]!.key).toBe('borsuk');
    expect(buyIfv.added[1]!.key).toBe('plInf');
    expect(buyIfv.added[1]!.carrierIndex).toBe(3);
    expect(camp.points).toBe(0);

    // Insufficient points blocks further purchase without mutating roster or points
    const failedBuy = buyRefitPackage(camp, m2, 'aa');
    expect(failedBuy).toEqual({ ok: false, cost: CAMPAIGN_ROLE_COST.aa, added: [] });
    expect(camp.points).toBe(0);
    expect(camp.survivors).toHaveLength(5);
  });

  it('retry restores the pre-mission state exactly', () => {
    const camp = createNewCampaign('nato', 'hard');
    camp.missionIndex = 2;
    camp.phase = 'briefing';
    camp.points = 65;
    camp.completedMissions = ['m1-lipnik'];
    camp.effects = { m1Result: 'clean', suppliesIntact: true };
    const u1 = makeFreshCarriedUnit('u1', 'm1a2');
    u1.hp = 0.85;
    const u2 = makeFreshCarriedUnit('u2', 'm2a4');
    camp.survivors = [u1, u2];
    commitPreMissionSnapshot(camp);

    const expectedBefore = JSON.stringify({
      missionIndex: camp.missionIndex,
      points: camp.points,
      survivors: camp.survivors,
      effects: camp.effects,
      completedMissions: camp.completedMissions,
      phase: camp.phase,
    });

    // Mutate state as if something changed or was consumed after checkpoint
    camp.points = 0;
    camp.survivors = [];
    camp.effects = {};
    camp.completedMissions = [];
    camp.missionIndex = 3;
    camp.phase = 'complete';

    restorePreMissionSnapshot(camp);
    const restored = JSON.stringify({
      missionIndex: camp.missionIndex,
      points: camp.points,
      survivors: camp.survivors,
      effects: camp.effects,
      completedMissions: camp.completedMissions,
      phase: camp.phase,
    });
    expect(restored).toBe(expectedBefore);
  });

  it('minimum-force floor tops up a weak force for both factions and leaves a strong force untouched', () => {
    for (const faction of ['pl', 'nato'] as const) {
      const tankKey = faction === 'pl' ? 'k2' : 'm1a2';
      const infKey = faction === 'pl' ? 'plInf' : 'usInf';
      const weakTank = makeFreshCarriedUnit('u1', tankKey);
      weakTank.hp = 0.4;
      const weakInf = makeFreshCarriedUnit('u2', infKey);
      weakInf.men = 4;

      const weak: CarriedUnit[] = [weakTank, weakInf];
      const floorRes = applyMissionFloor(m2, weak, faction);
      expect(floorRes.toppedUp).toBe(true);
      // m2.minFloor = { tank: 3, ifv: 2, infantry: 2, mortar: 1, supply: 1 } -> weak had 1 tank, 1 inf => +2 tanks, +2 ifv, +1 inf, +1 mortar, +1 supply = 7 added, 9 total
      expect(floorRes.added).toHaveLength(7);
      expect(floorRes.units).toHaveLength(9);
      // Original survivors retain their exact damaged state
      expect(floorRes.units[0]!.hp).toBe(0.4);
      expect(floorRes.units[1]!.men).toBe(4);
      expect(describeCarriedForces(floorRes.units).length).toBeGreaterThanOrEqual(4);

      const sim2 = new Sim(map, 601, [faction, m2.enemy.faction], m2);
      const state = setupMission(sim2, m2, faction, 'normal', { carriedUnits: weak, campaign: true });
      expect(state.toppedUp).toBe(true);
      const pUnits = sim2.unitList.filter((u) => u.side === 0 && u.alive);
      expect(pUnits).toHaveLength(9);

      // Strong force above floor gets zero top-ups
      const strong: CarriedUnit[] = [
        makeFreshCarriedUnit('s1', tankKey),
        makeFreshCarriedUnit('s2', tankKey),
        makeFreshCarriedUnit('s3', faction === 'pl' ? 'borsuk' : 'm2a4'),
        makeFreshCarriedUnit('s4', faction === 'pl' ? 'borsuk' : 'm2a4'),
        makeFreshCarriedUnit('s5', infKey),
        makeFreshCarriedUnit('s6', infKey),
        makeFreshCarriedUnit('s7', faction === 'pl' ? 'rak' : 'm1129'),
        makeFreshCarriedUnit('s8', faction === 'pl' ? 'jelczS' : 'hemtt'),
        makeFreshCarriedUnit('s9', tankKey),
      ];
      const noTopUp = applyMissionFloor(m2, strong, faction);
      expect(noTopUp.toppedUp).toBe(false);
      expect(noTopUp.added).toHaveLength(0);
      expect(noTopUp.units).toHaveLength(9);
    }
  });

  it('wrecks and squads shot to pieces come along but do not take the place of fresh units', () => {
    const wreck = { ...makeFreshCarriedUnit('w1', 'k2'), hp: 0.2 };
    const stuck = { ...makeFreshCarriedUnit('w2', 'k2'), immobilized: true };
    const noGun = { ...makeFreshCarriedUnit('w3', 'k2'), gunDamaged: true };
    const few = { ...makeFreshCarriedUnit('w4', 'plInf'), men: 3 };
    const res = applyMissionFloor(m2, [wreck, stuck, noGun, few], 'pl');
    expect(res.units.slice(0, 4).map((u) => u.id)).toEqual(['w1', 'w2', 'w3', 'w4']);
    expect(res.added.filter((u) => u.key === 'k2')).toHaveLength(m2.player.minFloor!.tank!);
    expect(res.added.filter((u) => u.key === 'plInf')).toHaveLength(m2.player.minFloor!.infantry!);
  });

  it('winning mission 2 advances to refit for mission 3, carries escort + fresh convoy into m3, and winning m3 completes campaign', () => {
    const camp = createNewCampaign('pl', 'normal');
    camp.missionIndex = 2;
    camp.phase = 'briefing';
    camp.completedMissions = ['m1-lipnik'];
    camp.points = 25;

    const sim2 = new Sim(map, 701, ['pl', m2.enemy.faction], m2);
    const state2 = setupMission(sim2, m2, 'pl', 'normal', {
      carriedUnits: [makeFreshCarriedUnit('u1', 'k2'), makeFreshCarriedUnit('u2', 'borsuk')],
      campaign: true,
    });
    sim2.time = 1200;
    state2.objectives[0]!.status = 'done';
    state2.objectives[1]!.status = 'done';
    state2.result = 1;
    sim2.winner = 0;

    const { pointsEarned } = recordMissionVictory(camp, m2, sim2, state2.objectives, state2.startVehicleIds);
    expect(pointsEarned.total).toBe(100);
    expect(camp.points).toBe(125);
    expect(camp.missionIndex).toBe(3);
    expect(camp.phase).toBe('refit');
    expect(camp.completedMissions).toEqual(['m1-lipnik', 'm2-lipnik']);
    expect(camp.survivors.length).toBeGreaterThanOrEqual(6);

    const storage = makeMemoryStorage();
    storeCampaignSave(camp, storage);
    const reloaded = readCampaignSave(storage);
    expect(reloaded).not.toBeNull();
    expect(reloaded!.phase).toBe('refit');
    expect(reloaded!.missionIndex).toBe(3);
    expect(reloaded!.points).toBe(125);

    // Stage 3 save compatibility: missionIndex=3, phase='complete' unlocks to 'refit' now that M3 exists.
    const stage3Save = JSON.parse(JSON.stringify(reloaded));
    stage3Save.phase = 'complete';
    expect(migrateCampaignSave(stage3Save)!.phase).toBe('refit');

    // Mission 3 carries escort survivors (with minFloor) AND always spawns 8 fresh convoy trucks.
    for (const faction of ['pl', 'nato'] as const) {
      const sim3 = new Sim(map, 702, [faction, m3.enemy.faction], m3);
      const escortCarry = [makeFreshCarriedUnit('e1', faction === 'pl' ? 'rosomak' : 'm2a4')];
      const state3 = setupMission(sim3, m3, faction, 'normal', { carriedUnits: escortCarry, campaign: true });
      expect(state3.toppedUp).toBe(true);
      expect(state3.convoy).not.toBeNull();
      expect(state3.convoy!.truckIds).toHaveLength(8);
      const expectedTruck = faction === 'pl' ? 'jelcz' : 'fmtv';
      const trucks = state3.convoy!.truckIds.map((id) => sim3.units.get(id)!);
      expect(trucks.every((t) => t.key === expectedTruck)).toBe(true);
      expect(trucks.filter((t) => t.cargo === 'fuel')).toHaveLength(4);
      expect(trucks.filter((t) => t.cargo === 'ammo')).toHaveLength(4);
      // Floor ensures at least 2 IFVs, 2 infantry, 1 AA for the escort.
      const nonConvoy = sim3.unitList.filter((u) => u.side === 0 && !state3.convoy!.truckIds.includes(u.id));
      expect(nonConvoy.filter((u) => u.spec.cls === 'ifv').length).toBeGreaterThanOrEqual(2);
      expect(nonConvoy.filter((u) => u.spec.cls === 'infantry').length).toBeGreaterThanOrEqual(2);
      expect(nonConvoy.filter((u) => u.spec.cls === 'aa').length).toBeGreaterThanOrEqual(1);
    }

    // Winning Mission 3 with 7/8 trucks awards win (60) + 2 extra trucks (2*15 = 30) = 90 and opens refit for Mission 4.
    const sim3Win = new Sim(map, 703, ['pl', m3.enemy.faction], m3);
    const state3Win = setupMission(sim3Win, m3, 'pl', 'normal', { carriedUnits: camp.survivors, campaign: true });
    state3Win.convoy!.arrivedIds = state3Win.convoy!.truckIds.slice(0, 7);
    state3Win.objectives[0]!.status = 'done';
    state3Win.objectives[1]!.status = 'active';
    state3Win.result = 1;
    sim3Win.winner = 0;
    const m3Rec = recordMissionVictory(camp, m3, sim3Win, state3Win.objectives, state3Win.startVehicleIds);
    expect(m3Rec.pointsEarned).toEqual({
      win: 60,
      secondary: 0,
      secondaryDone: 0,
      noVehicleLosses: 0,
      escortBonus: 30,
      escortExtraCount: 2,
      total: 90,
    });
    expect(camp.missionIndex).toBe(4);
    expect(camp.phase).toBe('refit');
    expect(camp.completedMissions).toEqual(['m1-lipnik', 'm2-lipnik', 'm3-konwoj']);
    // Convoy trucks are not carried over into survivors.
    const truckSet = new Set(state3Win.convoy!.truckIds);
    expect(m3Rec.survivors.some((s) => s.key === 'jelcz')).toBe(false);
    expect(truckSet.size).toBe(8);

    // Stage 4 save compatibility: missionIndex=4, phase='complete' unlocks to 'refit' now that M4 exists.
    const stage4Save = JSON.parse(JSON.stringify(camp));
    stage4Save.phase = 'complete';
    expect(migrateCampaignSave(stage4Save)!.phase).toBe('refit');

    // Mission 4 carries over survivors with minFloor and spawns depots + Apache support.
    const sim4Win = new Sim(map, 704, ['pl', m4.enemy.faction], m4);
    const state4Win = setupMission(sim4Win, m4, 'pl', 'normal', { carriedUnits: camp.survivors, campaign: true });
    expect(state4Win.airSupport?.usesLeft).toBe(2);
    expect(sim4Win.depots).toHaveLength(3);
    sim4Win.depots.find((d) => d.id === 'rudnik-ammo')!.destroyed = true;
    sim4Win.depots.find((d) => d.id === 'borowa-fuel')!.destroyed = true;
    state4Win.objectives[0]!.status = 'done';
    state4Win.objectives[1]!.status = 'done';
    state4Win.objectives[2]!.status = 'active';
    state4Win.result = 1;
    sim4Win.winner = 0;
    const m4Rec = recordMissionVictory(camp, m4, sim4Win, state4Win.objectives, state4Win.startVehicleIds);
    expect(m4Rec.pointsEarned).toEqual({
      win: 60,
      secondary: 40,
      secondaryDone: 1,
      noVehicleLosses: 0,
      total: 100,
    });
    expect(m4Rec.supplyChanged).toEqual({ ammo: true, fuel: true });
    expect(camp.enemySupply).toEqual({ ammo: 0.6, fuel: 0.6 });
    expect(camp.missionIndex).toBe(5);
    expect(camp.phase).toBe('refit');
    expect(camp.completedMissions).toEqual(['m1-lipnik', 'm2-lipnik', 'm3-konwoj', 'm4-magazyny']);
    expect(CAMPAIGN_CATALOG.find((c) => c.id === 'm5-okrazenie')?.available).toBe(true);

    // Stage 5 save compatibility: missionIndex=5, phase='complete' unlocks to 'refit' now that M5 exists.
    const stage5Save = JSON.parse(JSON.stringify(camp));
    stage5Save.phase = 'complete';
    expect(migrateCampaignSave(stage5Save)!.phase).toBe('refit');

    // Mission 5 carries over survivors with minFloor split across north/south groupAnchors and wins into complete.
    const sim5Win = new Sim(map, 705, ['pl', m5.enemy.faction], m5);
    const state5Win = setupMission(sim5Win, m5, 'pl', 'normal', { carriedUnits: camp.survivors, campaign: true });
    expect(state5Win.groupStartIds.north?.length ?? 0).toBeGreaterThan(0);
    expect(state5Win.groupStartIds.south?.length ?? 0).toBeGreaterThan(0);
    for (const obj of state5Win.objectives) obj.status = 'done';
    state5Win.result = 1;
    sim5Win.winner = 0;
    const m5Rec = recordMissionVictory(camp, m5, sim5Win, state5Win.objectives, state5Win.startVehicleIds);
    expect(m5Rec.pointsEarned).toEqual({
      win: 60,
      secondary: 40,
      secondaryDone: 1,
      noVehicleLosses: 0,
      total: 100,
    });
    expect(camp.missionIndex).toBe(6);
    expect(camp.phase).toBe('refit');
    expect(camp.completedMissions).toEqual(['m1-lipnik', 'm2-lipnik', 'm3-konwoj', 'm4-magazyny', 'm5-okrazenie']);
    expect(CAMPAIGN_CATALOG.find((c) => c.id === 'm6-kociol')?.available).toBe(true);
  });
});
