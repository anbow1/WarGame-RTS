import { CAMPAIGN_LAYOUT } from '../../src/rts/campaign/campaignMap';
import { setConvoyStopped } from '../../src/rts/campaign/convoy';
import { type MissionState, setupMission } from '../../src/rts/campaign/mission';
import { campaignAiDifficulty } from '../../src/rts/campaign/missionUi';
import type { MissionDef } from '../../src/rts/campaign/types';
import { GameMap } from '../../src/rts/map/gameMap';
import { AiCommander } from '../../src/rts/sim/ai';
import { callReconMission } from '../../src/rts/sim/drones';
import { orderMove, unloadNow } from '../../src/rts/sim/orders';
import { Sim } from '../../src/rts/sim/sim';
import type { Unit } from '../../src/rts/sim/unit';
import type { Mode, RunMissionOptions } from './types';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const SECONDS = 1505;

export interface RunResult {
  mode: Mode;
  faction: 'pl' | 'nato';
  seed: number;
  result: 'win' | 'lose' | 'timeout';
  time: number;
  failReason: string;
  arrived: number;
  trucksLost: number;
  escortLost: number;
  enemyLost: number;
  dronesDown: number;
  sim: Sim;
  state: MissionState;
}

export function runMission(
  def: MissionDef,
  faction: 'pl' | 'nato',
  seed: number,
  mode: Mode,
  opts?: RunMissionOptions,
): RunResult {
  const difficulty = opts?.difficulty ?? 'normal';
  const sim = new Sim(map, seed, [faction, def.enemy.faction], def);
  const state = setupMission(sim, def, faction, difficulty, opts?.setup);
  const enemyAi = new AiCommander(1, campaignAiDifficulty(difficulty), {
    posture: def.enemy.posture,
    buy: def.enemy.buy,
    defendSites: def.enemy.defendSites,
  });

  const convoy = state.convoy!;
  const truckSet = new Set(convoy.truckIds);
  const route = convoy.route;
  // Include carried-over tanks alongside IFVs in the forward escort
  const escorts = sim.unitList.filter(
    (u) => u.side === 0 && !truckSet.has(u.id) && (u.spec.cls === 'ifv' || u.spec.cls === 'tank'),
  );
  const aas = sim.unitList.filter((u) => u.side === 0 && !truckSet.has(u.id) && u.spec.cls === 'aa');

  let reconStage = 0;
  let escortWp = 2;
  let ambush1Done = false;
  let ambush2Done = false;

  const stara = map.settlements.find((s) => s.name === 'Stara Wieś')!;
  const borowa = map.settlements.find((s) => s.name === 'Borowa')!;
  const grabowo = map.settlements.find((s) => s.name === 'Grabowo')!;

  if (mode === 'sensible') {
    // Send support recon drone ahead toward Ambush 1 forest right away
    callReconMission(sim, 0, stara.x + 560, stara.z + 340);
    reconStage = 1;
  }

  const ticks = SECONDS * 30;
  for (let i = 0; i < ticks && sim.winner < 0; i++) {
    sim.step();
    enemyAi.update(sim);
    for (const e of sim.events) {
      if (e.t === 'death' && e.unitId) {
        // tracked via unitList below
      }
    }
    sim.events.length = 0;

    if (mode === 'sensible' && i % 30 === 0) {
      const aliveTrucks = convoy.truckIds
        .filter((id) => !convoy.arrivedIds.includes(id))
        .map((id) => sim.units.get(id))
        .filter((u): u is Unit => Boolean(u && u.alive && u.onMap));

      const lead = aliveTrucks[0];
      const leadWp = lead ? (convoy.wpIndex[lead.id] ?? 0) : route.length - 1;

      // Refresh support recon missions as the column progresses
      if (reconStage === 1 && (sim.time >= 100 || leadWp >= 9)) {
        callReconMission(sim, 0, stara.x + 650, stara.z + 360);
        reconStage = 2;
      } else if (reconStage === 2 && (sim.time >= 200 || leadWp >= 11)) {
        callReconMission(sim, 0, borowa.x - 80, borowa.z + 450);
        reconStage = 3;
      } else if (reconStage === 3 && (sim.time >= 310 || leadWp >= 14)) {
        callReconMission(sim, 0, borowa.x - 100, borowa.z + 750);
        reconStage = 4;
      }

      const seenEnemies = sim.unitList.filter(
        (e) => e.side === 1 && e.alive && e.onMap && !e.isAir && e.visibleTo[0],
      );

      // Threaten convoy only if a spotted enemy is within 850 m of lead (and not far past/behind) or bombardment is active ahead
      const threatNearConvoy =
        lead &&
        (seenEnemies.some((e) => Math.hypot(e.x - lead.x, e.z - lead.z) < 820) ||
          state.bombardments.some((b) => Math.hypot(b.x - lead.x, b.z - lead.z) < 420));

      // Pause briefly before Ambush 1 (around Stara Wieś east exit) and Ambush 2 (Borowa) until escort scouts ahead
      const holdingBeforeAmbush1 =
        !ambush1Done &&
        leadWp >= 9 &&
        leadWp <= 11 &&
        sim.time < 220 &&
        seenEnemies.length === 0 &&
        escorts.some((v) => v.alive && Math.hypot(v.x - (stara.x + 560), v.z - (stara.z + 340)) > 750);
      const holdingBeforeAmbush2 =
        !ambush2Done &&
        leadWp >= 13 &&
        leadWp <= 15 &&
        sim.time < 500 &&
        seenEnemies.length === 0 &&
        escorts.some((v) => v.alive && Math.hypot(v.x - (borowa.x - 80), v.z - (borowa.z + 450)) > 750);

      if (seenEnemies.some((e) => e.x < borowa.x - 250)) ambush1Done = false;
      if (leadWp >= 12 && seenEnemies.every((e) => e.x > borowa.x - 250)) ambush1Done = true;
      if (leadWp >= 16 && seenEnemies.length === 0) ambush2Done = true;

      if (threatNearConvoy || holdingBeforeAmbush1 || holdingBeforeAmbush2) {
        if (!convoy.stopped) setConvoyStopped(sim, true);
      } else if (convoy.stopped) {
        setConvoyStopped(sim, false);
      }

      // Escort IFVs/tanks lead ~2 waypoints ahead of the convoy; halt at standoff range to fire ATGMs/autocannons on spotted enemies
      const aliveEscorts = escorts.filter((u) => u.alive && u.onMap);
      if (aliveEscorts.length > 0) {
        const nearestEnemy = lead
          ? seenEnemies
              .filter((e) => Math.hypot(e.x - lead.x, e.z - lead.z) < 1400)
              .sort((a, b) => Math.hypot(a.x - lead.x, a.z - lead.z) - Math.hypot(b.x - lead.x, b.z - lead.z))[0]
          : seenEnemies[0];

        if (nearestEnemy) {
          const engageDist = nearestEnemy.isInfantry ? 420 : 850;
          for (const ifv of aliveEscorts) {
            const dEnemy = Math.hypot(nearestEnemy.x - ifv.x, nearestEnemy.z - ifv.z);
            if (ifv.passengers.length > 0 && dEnemy < 950) {
              unloadNow(sim, ifv);
            }
            if (dEnemy <= engageDist && ifv.los.has(nearestEnemy.id)) {
              // Hold at standoff so Spike/TOW-2B (movingFactor=0) and autocannons fire accurately
              if (ifv.orders.length > 0 || ifv.path) {
                ifv.orders = [];
                ifv.path = null;
              }
            } else {
              const cur = ifv.orders[0];
              if (!cur || Math.hypot(cur.x - nearestEnemy.x, cur.z - nearestEnemy.z) > 180) {
                orderMove(sim, [ifv], nearestEnemy.x, nearestEnemy.z, { aggressive: true });
              }
            }
          }
          const inf = sim.unitList.filter((u) => u.side === 0 && u.isInfantry && u.onMap && u.alive);
          for (const sq of inf) {
            const dEnemy = Math.hypot(nearestEnemy.x - sq.x, nearestEnemy.z - sq.z);
            if (dEnemy <= (nearestEnemy.isInfantry ? 320 : 900) && sq.los.has(nearestEnemy.id)) {
              if (sq.orders.length > 0 || sq.path) {
                sq.orders = [];
                sq.path = null;
              }
            } else if (sq.orders.length === 0) {
              orderMove(sim, [sq], nearestEnemy.x, nearestEnemy.z, { aggressive: true });
            }
          }
        } else {
          // Advance escort ahead of the convoy along the road
          escortWp = Math.min(route.length - 1, Math.max(escortWp, leadWp + 2));
          const goal = route[escortWp] ?? { x: grabowo.x, z: grabowo.z };
          for (const ifv of aliveEscorts) {
            const cur = ifv.orders[0];
            if (!cur || Math.hypot(cur.x - goal.x, cur.z - goal.z) > 120) {
              orderMove(sim, [ifv], goal.x, goal.z, { aggressive: true });
            }
          }
          // Keep dismounted infantry advancing with the IFVs so they aren't left 2 km behind
          const inf = sim.unitList.filter((u) => u.side === 0 && u.isInfantry && u.onMap && u.alive);
          for (const sq of inf) {
            if (sq.orders.length === 0 && Math.hypot(goal.x - sq.x, goal.z - sq.z) > 250) {
              orderMove(sim, [sq], goal.x, goal.z, { aggressive: true });
            }
          }
        }
      }

      // AA stays near the middle of the active convoy column to cover all trucks from FPV & Lancet
      const aliveAa = aas.filter((u) => u.alive && u.onMap);
      if (aliveAa.length > 0 && aliveTrucks.length > 0) {
        const midTruck = aliveTrucks[Math.floor(aliveTrucks.length / 2)]!;
        for (const aa of aliveAa) {
          const d = Math.hypot(aa.x - midTruck.x, aa.z - midTruck.z);
          if (d > 110) {
            const cur = aa.orders[0];
            if (!cur || Math.hypot(cur.x - midTruck.x, cur.z - midTruck.z) > 90) {
              orderMove(sim, [aa], midTruck.x, midTruck.z, { fast: true });
            }
          }
        }
      }
    }
  }

  const trucksLost = convoy.truckIds.filter((id) => !sim.units.get(id)?.alive).length;
  const escortLost = sim.unitList.filter((u) => u.side === 0 && !truckSet.has(u.id) && !u.alive).length;
  const enemyLost = sim.unitList.filter((u) => u.side === 1 && !u.alive).length;
  const dronesDown =
    (sim.droneFire.sam?.hits ?? 0) +
    (sim.droneFire.aagun?.hits ?? 0) +
    (sim.droneFire.autocannon?.hits ?? 0) +
    (sim.droneFire.smallarms?.hits ?? 0) +
    (sim.droneFire.hmg?.hits ?? 0);
  const result = sim.winner === 0 ? 'win' : sim.winner === 1 ? 'lose' : 'timeout';
  return {
    mode,
    faction,
    seed,
    result,
    time: Math.round(sim.time),
    failReason: state.failReason,
    arrived: convoy.arrivedIds.length,
    trucksLost,
    escortLost,
    enemyLost,
    dronesDown,
    sim,
    state,
  };
}
