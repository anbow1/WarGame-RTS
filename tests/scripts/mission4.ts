import { CAMPAIGN_LAYOUT } from '../../src/rts/campaign/campaignMap';
import { callMissionAirSupport, type MissionState, setupMission } from '../../src/rts/campaign/mission';
import { campaignAiDifficulty } from '../../src/rts/campaign/missionUi';
import type { MissionDef } from '../../src/rts/campaign/types';
import { GameMap } from '../../src/rts/map/gameMap';
import { AiCommander } from '../../src/rts/sim/ai';
import { callReconMission, launchFpvDrone, launchReconDrone } from '../../src/rts/sim/drones';
import { orderAttack, orderAttackDepot, orderEmbark, orderMove, unloadNow } from '../../src/rts/sim/orders';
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
  mainDestroyed: number;
  cacheDestroyed: boolean;
  lostP: number;
  lostE: number;
  apacheUsed: number;
  apacheLost: number;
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

  const rudnikDepot = sim.depots.find((d) => d.id === 'rudnik-ammo')!;
  const borowaDepot = sim.depots.find((d) => d.id === 'borowa-fuel')!;

  const pancyr = sim.unitList.find((u) => u.side === 1 && u.key === 'pancyr');
  const rudnikBmp = sim.unitList.find((u) => u.side === 1 && u.key === 'bmp2m' && Math.hypot(u.x - rudnikDepot.x, u.z - rudnikDepot.z) < 400);
  const wierba = sim.unitList.find((u) => u.side === 1 && u.key === 'ruAaInf');
  const borowaBmp = sim.unitList.find((u) => u.side === 1 && u.key === 'bmp2m' && Math.hypot(u.x - borowaDepot.x, u.z - borowaDepot.z) < 400);

  const allStartIfvs = sim.unitList.filter((u) => u.side === 0 && u.spec.cls === 'ifv');
  const allCombatVehs = sim.unitList.filter((u) => u.side === 0 && (u.spec.cls === 'ifv' || u.spec.cls === 'tank'));
  const allStartAas = sim.unitList.filter((u) => u.side === 0 && u.spec.cls === 'aa');
  const trucks = sim.unitList.filter((u) => u.side === 0 && u.spec.cls === 'truck');

  const carrierOf = new Map<number, Unit>();
  for (const v of allStartIfvs) for (const id of v.passengers) carrierOf.set(id, v);
  const g1IfvIds = new Set<number>(allStartIfvs.slice(0, 2).map((u) => u.id));

  let apacheUsed = 0;
  let apacheLost = 0;
  const seenHeliIds = new Set<number>();
  const countedDeadHeliIds = new Set<number>();

  let lastReconAt = -100;
  let apacheRudnikCalled = false;
  let apacheBorowaCalled = false;
  let phase: 'toRudnikRally' | 'rudnik' | 'regroup' | 'toBorowaDetour' | 'borowa' = 'toRudnikRally';

  const rudnikRally = { x: -1650, z: 450 };
  const rudnikStandoff = { x: -800, z: 600 }; // ridge south of Rudnik (~1760 m from Pancyr, ~1643 m from BMP-2M), hidden from Mostki T-72
  // Detour west of Mostki on the way south to Borowa (uses gentle slopes <= 0.27, completely out of T-72 LOS)
  const borowaDetour = [
    { x: -850, z: 1050 },
    { x: -1700, z: 1250 },
    { x: -2350, z: 800 },
    { x: -2350, z: -500 },
    { x: -1800, z: -1200 },
  ];
  const directBorowa = [
    { x: -700, z: -200 },
    { x: -700, z: -1200 },
  ];
  let activeDetour = borowaDetour;
  const borowaStandoff = { x: -490, z: -1420 }; // open ridge with clear LOS to Borowa BMP-2M (~795 m), Wierba (~872 m, >850 m PKM) and depot (~830 m)
  const t72b3m = sim.unitList.find((u) => u.side === 1 && u.key === 't72b3m');
  const mostkiInf = sim.unitList.find((u) => u.side === 1 && u.key === 'ruInf');
  let wp = 0;
  let regroupAt = 0;
  let rallyFirstAt = -1;
  let standoffQuietSince = -1;

  const isGuiding = (u: Unit) => u.weapons.some((w) => w.guiding >= 0);

  const maxEngageRange = (u: Unit, target: Unit): number => {
    if (u.spec.cls === 'aa') return 1400;
    if (u.isInfantry) return target.armoured ? (faction === 'pl' ? 3800 : 2450) : 850;
    if (target.armoured) return 3700;
    const hasAcAmmo = u.weapons.some((w) => w.spec.kind === 'autocannon' && w.ammo > 0);
    return hasAcAmmo ? 2350 : 900;
  };

  /** Vehicles waiting at the start for a squad that comes on foot (survivors of a campaign start beside empty vehicles). */
  const waitsFor = new Map<number, Unit>();
  const BOARDING_LIMIT_S = 60;

  // Keep AA and unarmed truck safely in the rear; mobile IFVs/tanks advance individually so one stalled unit never freezes others
  const orderMarch = (tx: number, tz: number, fast = true) => {
    const vehs = allCombatVehs.filter((u) => u.alive && u.onMap && !u.immobilized && !isGuiding(u));
    for (const u of vehs) {
      if (waitsFor.has(u.id)) continue;
      const o = u.orders[0];
      if (o?.kind === 'move' && Math.hypot(o.x - tx, o.z - tz) < 80 && u.path) continue;
      orderMove(sim, [u], tx, tz, { fast, aggressive: true });
    }
  };

  if (mode === 'sensible') {
    // Keep AA and truck sheltered at Lipnik; unload truck ATGM squad locally so its 5 km FPV drone can support
    for (const u of [...allStartAas, ...trucks]) {
      if (!u.onMap) continue;
      if (u.spec.cls === 'truck') {
        u.holdFire = true;
        if (u.passengers.length > 0) unloadNow(sim, u);
      }
    }
    for (const v of allStartIfvs) {
      if (v.passengers.length > 0) continue;
      const taken = new Set([...waitsFor.values()].map((q) => q.id));
      const sq = sim.unitList
        .filter((q) => q.side === 0 && q.onMap && q.isInfantry && q.key !== 'plAaInf' && q.key !== 'usAaInf' && !taken.has(q.id))
        .sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z))[0];
      if (!sq) break;
      waitsFor.set(v.id, sq);
      carrierOf.set(sq.id, v);
      orderEmbark(sim, [sq], v);
    }
    orderMarch(rudnikRally.x, rudnikRally.z);
  } else {
    // Careless raid: all units drive straight into Rudnik depot together; Apache called at once onto Pancyr-defended depot
    const allMove = sim.unitList.filter((u) => u.side === 0 && u.onMap);
    orderMove(sim, allMove, rudnikDepot.x, rudnikDepot.z, { fast: true, aggressive: true });
    if (callMissionAirSupport(sim, 0, rudnikDepot.x, rudnikDepot.z)) apacheUsed++;
  }

  const engageSpottedPatrol = (ignoreNear?: typeof rudnikDepot): boolean => {
    const mobile = sim.unitList.filter(
      (u) => u.side === 0 && u.alive && u.onMap && !u.aiControlled && (u.spec.cls === 'ifv' || u.spec.cls === 'tank'),
    );
    const combatFoes = sim.unitList
      .filter(
        (e) =>
          e.side === 1 &&
          e.alive &&
          e.onMap &&
          !e.isAir &&
          !e.isInfantry &&
          e.visibleTo[0] &&
          (!ignoreNear || Math.hypot(e.x - ignoreNear.x, e.z - ignoreNear.z) > 650) &&
          mobile.some((f) => Math.hypot(e.x - f.x, e.z - f.z) < 2200),
      )
      .sort((a, b) => (b.armoured ? 1 : 0) - (a.armoured ? 1 : 0));
    if (combatFoes.length === 0) return false;

    let engagedAny = false;
    for (const u of mobile) {
      u.holdFire = false;
      if (isGuiding(u)) {
        engagedAny = true;
        continue;
      }
      const foe = combatFoes
        .filter((e) => u.canFireAt(e) && u.los.has(e.id) && Math.hypot(e.x - u.x, e.z - u.z) <= maxEngageRange(u, e))
        .sort((a, b) => Math.hypot(a.x - u.x, a.z - u.z) - Math.hypot(b.x - u.x, b.z - u.z))[0];
      if (foe) {
        engagedAny = true;
        if (u.orders[0]?.kind !== 'attack' || u.orders[0]?.targetId !== foe.id) {
          orderAttack(sim, [u], foe);
        }
      }
    }
    return engagedAny;
  };

  const runSensiblePhase = (
    depot: typeof rudnikDepot,
    standoff: { x: number; z: number },
    isRudnik: boolean,
  ) => {
    const mobile = sim.unitList.filter(
      (u) =>
        u.side === 0 &&
        u.alive &&
        u.onMap &&
        !u.aiControlled &&
        u.spec.cls !== 'truck' &&
        u.spec.cls !== 'aa' &&
        u.spec.cls !== 'supply' &&
        u.spec.cls !== 'mortar',
    );
    if (mobile.length === 0) return;

    const ifvs = mobile.filter((u) => u.spec.cls === 'ifv');
    const combatVehs = mobile.filter((u) => u.spec.cls === 'ifv' || u.spec.cls === 'tank');
    const distLead = combatVehs.length > 0
      ? Math.min(...combatVehs.map((u) => Math.hypot(u.x - depot.x, u.z - depot.z)))
      : Math.min(...mobile.map((u) => Math.hypot(u.x - depot.x, u.z - depot.z)));

    // Unload Group 1 infantry near Rudnik standoff; unload remaining embarked infantry near Borowa standoff
    for (const u of ifvs) {
      if (u.passengers.length === 0) continue;
      if (isRudnik) {
        if (g1IfvIds.has(u.id) && Math.hypot(u.x - standoff.x, u.z - standoff.z) < 240) {
          unloadNow(sim, u);
        }
      } else if (Math.hypot(u.x - standoff.x, u.z - standoff.z) < 260) {
        unloadNow(sim, u);
      }
    }

    const active = sim.unitList.filter(
      (u) =>
        u.side === 0 &&
        u.alive &&
        u.onMap &&
        !u.aiControlled &&
        u.spec.cls !== 'truck' &&
        u.spec.cls !== 'aa' &&
        u.spec.cls !== 'supply' &&
        u.spec.cls !== 'mortar',
    );

    const hasActiveReconNearDepot = sim.drones.some(
      (d) =>
        !d.done &&
        !d.shotDown &&
        (isRudnik || d.phase !== 'return') &&
        d.side === 0 &&
        d.visionRadius > 0 &&
        Math.hypot(d.tx - depot.x, d.tz - depot.z) < 700,
    );

    const hasActiveMissionRecon = sim.drones.some(
      (d) =>
        !d.done &&
        !d.shotDown &&
        d.phase !== 'return' &&
        d.side === 0 &&
        d.kind === 'mission' &&
        Math.hypot(d.tx - depot.x, d.tz - depot.z) < 700,
    );

    const borowaGuardsNeedSpot =
      !isRudnik &&
      ((borowaBmp?.alive && !borowaBmp.visibleTo[0]) || (wierba?.alive && !wierba.visibleTo[0]));

    if (
      !isRudnik &&
      (!pancyr || !pancyr.alive) &&
      borowaGuardsNeedSpot &&
      distLead < 1650 &&
      !hasActiveMissionRecon &&
      sim.sides[0].reconMissions > 0 &&
      sim.time - lastReconAt >= 8
    ) {
      if (callReconMission(sim, 0, depot.x + 30, depot.z - 20)) lastReconAt = sim.time;
    }

    if (distLead < (isRudnik ? 1950 : 1400) && !hasActiveReconNearDepot && (isRudnik || borowaGuardsNeedSpot)) {
      // Orbit squad recon near the depot so guards stay spotted while minimizing overflight of AA
      const rx = isRudnik ? depot.x + (standoff.x - depot.x) * 0.35 : depot.x + 30;
      const rz = isRudnik ? depot.z + (standoff.z - depot.z) * 0.35 : depot.z - 20;
      const allInf = sim.unitList.filter((u) => u.side === 0 && u.alive && u.onMap && u.isInfantry);
      const sqWithRecon = allInf.find((u) => u.reconDrones > 0 && Math.hypot(u.x - rx, u.z - rz) <= 2900);
      if (sqWithRecon) {
        launchReconDrone(sim, sqWithRecon, rx, rz);
      }
    }

    const threatPrio = (u: Unit) =>
      u.spec.cls === 'aa' || u.key === 'ruAaInf' ? 0 : u.spec.cls === 'tank' ? 1 : u.spec.cls === 'ifv' ? 2 : 3;

    const threats = sim.unitList
      .filter(
        (e) =>
          e.side === 1 &&
          e.alive &&
          e.onMap &&
          !e.isAir &&
          e.visibleTo[0] &&
          (Math.hypot(e.x - depot.x, e.z - depot.z) < 1200 ||
            active.some((f) => Math.hypot(e.x - f.x, e.z - f.z) < 1800)) &&
          (e.armoured || e.spec.cls === 'aa' || e.key === 'ruAaInf' || distLead < 900),
      )
      .sort((a, b) => threatPrio(a) - threatPrio(b));

    const guardsAlive = sim.unitList.some(
      (e) => e.side === 1 && e.alive && e.onMap && !e.isAir && Math.hypot(e.x - depot.x, e.z - depot.z) < 650,
    );

    // At Borowa, hold fire when no guard threat is engaged so ATGMs/autocannon ammo aren't wasted on the depot before guards die
    const mobileCombatVehs = combatVehs.filter((u) => !u.immobilized);
    const conserveForGuards = !isRudnik && guardsAlive;
    const borowaInfOnly = !isRudnik && (!borowaBmp || !borowaBmp.alive) && Boolean(wierba && wierba.alive);
    const hasAcVeh = mobileCombatVehs.some((v) => v.weapons.some((w) => w.spec.kind === 'autocannon' && w.ammo > 0));
    for (const u of active) u.holdFire = conserveForGuards && threats.length === 0;

    const fpvTarget =
      threats.find((t) => t.spec.cls === 'tank' || t.spec.cls === 'ifv') ??
      threats.find((t) => t.key === 'ruAaInf') ??
      threats.find((t) => !t.isInfantry);
    if (fpvTarget) {
      const fpvInFlight = sim.drones.some((d) => !d.done && !d.shotDown && d.side === 0 && d.kind === 'fpv' && d.targetId === fpvTarget.id);
      if (!fpvInFlight) {
        const fpvSq = sim.unitList.find(
          (u) => u.side === 0 && u.alive && u.onMap && u.isInfantry && u.fpvDrones > 0 && Math.hypot(u.x - fpvTarget.x, u.z - fpvTarget.z) <= 4900,
        );
        if (fpvSq) launchFpvDrone(sim, fpvSq, fpvTarget.x, fpvTarget.z, fpvTarget.id);
      }
    }

    const moveToward = (u: Unit, tx: number, tz: number, aggressive = true, fast = true) => {
      if (isGuiding(u)) return;
      const o = u.orders[0];
      if (o?.kind === 'move' && Math.hypot(o.x - tx, o.z - tz) < 80) return;
      orderMove(sim, [u], tx, tz, { fast, aggressive });
    };

    const standoffDist = Math.hypot(standoff.x - depot.x, standoff.z - depot.z);
    const atStandoff =
      !isRudnik &&
      active.some((u) => Math.hypot(u.x - depot.x, u.z - depot.z) <= standoffDist + 200);
    if (threats.length === 0 && guardsAlive && atStandoff) {
      if (standoffQuietSince < 0) standoffQuietSince = sim.time;
    } else {
      standoffQuietSince = -1;
    }

    // Focus fire all vehicles/infantry onto priority targets in LOS first; only advance cautiously if LOS is blocked
    for (const u of active) {
      if (isGuiding(u)) continue;

      if (threats.length > 0) {
        // Prefer any threat currently in LOS and range (highest priority, then closest)
        const inLos = threats
          .filter((t) => u.canFireAt(t) && u.los.has(t.id) && Math.hypot(t.x - u.x, t.z - u.z) <= maxEngageRange(u, t))
          .sort((a, b) => {
            const p = threatPrio(a) - threatPrio(b);
            if (p !== 0) return p;
            return Math.hypot(a.x - u.x, a.z - u.z) - Math.hypot(b.x - u.x, b.z - u.z);
          });
        const directTarget = inLos[0];
        if (directTarget) {
          const dDirect = Math.hypot(directTarget.x - u.x, directTarget.z - u.z);
          const coaxOnlyVsInf =
            !u.isInfantry &&
            directTarget.isInfantry &&
            !u.weapons.some((w) => w.spec.kind === 'autocannon' && w.ammo > 0);
          const infTooFarVsAa = u.isInfantry && borowaInfOnly && (!hasAcVeh || mobileCombatVehs.length === 0) && directTarget.key === 'ruAaInf' && dDirect > 450;
          if (((coaxOnlyVsInf && dDirect > 350) || infTooFarVsAa) && borowaInfOnly) {
            u.holdFire = false;
            moveToward(u, directTarget.x - 20, directTarget.z + 250, true);
            continue;
          }
          u.holdFire = false;
          if (u.orders[0]?.kind !== 'attack' || u.orders[0]?.targetId !== directTarget.id) {
            orderAttack(sim, [u], directTarget);
          }
          continue;
        }
        if (conserveForGuards) u.holdFire = true;

        const target =
          (u.isInfantry ? threats.find((t) => t.armoured) ?? threats.find((t) => u.canFireAt(t)) : threats.find((t) => u.canFireAt(t))) ??
          threats[0]!;
        const dTarget = Math.hypot(target.x - u.x, target.z - u.z);
        if (u.isInfantry) {
          if (borowaInfOnly && (!hasAcVeh || mobileCombatVehs.length === 0) && target.key === 'ruAaInf' && Math.hypot(u.x - depot.x, u.z - depot.z) < 1500) {
            u.holdFire = false;
            if (u.orders[0]?.kind !== 'attack' || u.orders[0]?.targetId !== target.id) {
              orderAttack(sim, [u], target);
            }
          } else {
            // Keep nearby ATGM infantry near standoff instead of marching on foot into autocannons
            const dStand = Math.hypot(u.x - standoff.x, u.z - standoff.z);
            if (dStand > 150 && dStand < 1200 && u.orders.length === 0) {
              moveToward(u, standoff.x, standoff.z);
            }
          }
        } else {
          // If BMP-2M is dead and only Wierba remains, close in to finish Wierba; otherwise hold standoff ridge
          if (borowaInfOnly && target.key === 'ruAaInf') {
            u.holdFire = false;
            if (u.orders[0]?.kind !== 'attack' || u.orders[0]?.targetId !== target.id) {
              orderAttack(sim, [u], target);
            }
          } else if (Math.hypot(u.x - standoff.x, u.z - standoff.z) > 90) {
            moveToward(u, standoff.x, standoff.z, !conserveForGuards);
          } else if (isRudnik && dTarget > 720) {
            const stepDist = Math.min(180, dTarget - 680);
            const stepX = u.x + ((target.x - u.x) / Math.max(1, dTarget)) * stepDist;
            const stepZ = u.z + ((target.z - u.z) / Math.max(1, dTarget)) * stepDist;
            moveToward(u, stepX, stepZ);
          }
        }
      } else if (!depot.destroyed) {
        const dDepot = Math.hypot(depot.x - u.x, depot.z - u.z);
        const maxDepotRange = u.isInfantry ? 850 : faction === 'pl' ? 2300 : 2100;
        const hasDepotLos =
          depot.knownTo[0] && sim.clearLine(u.x, u.y + u.eyeHeight, u.z, depot.x, depot.y + 1.8, depot.z, u.garrison);
        if (!guardsAlive && u.canFireAtDepot() && ((dDepot <= maxDepotRange && hasDepotLos) || (u.isInfantry && mobileCombatVehs.length === 0))) {
          if (dDepot < 140) {
            if (u.orders.length > 0 || u.path) {
              u.orders = [];
              u.path = null;
            }
          } else if (u.orders[0]?.kind !== 'attack' || u.orders[0]?.targetDepotId !== depot.id) {
            orderAttackDepot(sim, [u], depot);
          }
        } else if (u.isInfantry) {
          if (borowaInfOnly && (!hasAcVeh || mobileCombatVehs.length === 0) && Math.hypot(u.x - depot.x, u.z - depot.z) < 1500) {
            u.holdFire = false;
            moveToward(u, wierba!.x - 20, wierba!.z + 250, true);
          } else {
            const dStand = Math.hypot(u.x - standoff.x, u.z - standoff.z);
            if (dStand > 150 && dStand < 1200 && u.orders.length === 0) {
              moveToward(u, standoff.x, standoff.z);
            }
          }
        } else {
          // Hold at standoff ridge while waiting for recon (moving into z < -1450 loses LOS to Borowa guards/depot)
          const quietSec = standoffQuietSince >= 0 ? sim.time - standoffQuietSince : 0;
          const noReconLeft = !hasActiveMissionRecon && !hasActiveReconNearDepot && sim.sides[0].reconMissions === 0;
          const wantPt = !guardsAlive
            ? { x: depot.x + (isRudnik ? 60 : -60), z: depot.z + (isRudnik ? -280 : 280) }
            : borowaInfOnly && (noReconLeft || quietSec > 20 || !hasAcVeh)
              ? { x: wierba!.x - 20, z: wierba!.z + 250 }
              : !isRudnik && noReconLeft && quietSec > 45 && (!borowaBmp || !borowaBmp.alive)
                ? { x: depot.x - 40, z: depot.z + 550 }
                : standoff;
          if (Math.hypot(u.x - wantPt.x, u.z - wantPt.z) > 65 || (u.orders.length === 0 && !u.path)) {
            moveToward(
              u,
              wantPt.x,
              wantPt.z,
              !guardsAlive || (borowaInfOnly && (noReconLeft || quietSec > 20 || !hasAcVeh)),
              !isRudnik,
            );
          }
        }
      } else if (isRudnik && ((pancyr && pancyr.alive) || (rudnikBmp && rudnikBmp.alive)) && !u.isInfantry) {
        // Rudnik depot fell early while Pancyr/BMP-2M is still alive: hold standoff to finish them before moving south
        if (Math.hypot(u.x - standoff.x, u.z - standoff.z) > 140) moveToward(u, standoff.x, standoff.z, true);
      }
    }
  };

  const m4dbg = Boolean((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.M4DBG);
  if (m4dbg) {
    for (let gx = -1600; gx <= -400; gx += 200) {
      for (let gz = 300; gz <= 1300; gz += 200) {
        const gy = map.heightAt(gx, gz) + 2.0;
        const cPan = pancyr ? sim.clearLine(gx, gy, gz, pancyr.x, pancyr.y + 2, pancyr.z) : false;
        const cBmp = rudnikBmp ? sim.clearLine(gx, gy, gz, rudnikBmp.x, rudnikBmp.y + 2, rudnikBmp.z) : false;
        const cT72 = t72b3m ? sim.clearLine(gx, gy, gz, t72b3m.x, t72b3m.y + 2, t72b3m.z) : false;
        const cDep = sim.clearLine(gx, gy, gz, rudnikDepot.x, rudnikDepot.y + 1.8, rudnikDepot.z);
        if (cPan || cBmp || cDep) {
          console.log(
            `RGRID@${gx},${gz}: pan=${cPan}(${pancyr ? Math.round(Math.hypot(gx - pancyr.x, gz - pancyr.z)) : 0}) bmp=${cBmp}(${rudnikBmp ? Math.round(Math.hypot(gx - rudnikBmp.x, gz - rudnikBmp.z)) : 0}) dep=${cDep} t72=${cT72}`,
          );
        }
      }
    }
    console.log(
      'SETT ' +
        map.settlements.map((q) => `${q.name}@${Math.round(q.x)},${Math.round(q.z)}`).join(' ') +
        ' DEP ' +
        sim.depots.map((d) => `${d.id}@${Math.round(d.x)},${Math.round(d.z)}`).join(' '),
    );
  }
  const ticks = SECONDS * 30;
  for (let i = 0; i < ticks && sim.winner < 0; i++) {
    sim.step();
    enemyAi.update(sim);
    if (m4dbg) {
      for (const ev of sim.events) {
        if (ev.t === 'death') {
          const du = sim.units.get(ev.unitId)!;
          console.log(
            `DEATH t=${Math.round(sim.time)} ${du.side}${du.key}@${Math.round(du.x)},${Math.round(du.z)} nearEnemy:${sim.unitList
              .filter((e) => e.alive && e.side !== du.side && Math.hypot(e.x - du.x, e.z - du.z) < 3500)
              .map((e) => e.key + Math.round(Math.hypot(e.x - du.x, e.z - du.z)))
              .join(',')}`,
          );
        }
      }
    }
    sim.events.length = 0;

    for (const h of state.activeHeliSupports) seenHeliIds.add(h.unitId);
    for (const hid of seenHeliIds) {
      const hu = sim.units.get(hid);
      if (hu && !hu.alive && !countedDeadHeliIds.has(hid)) {
        countedDeadHeliIds.add(hid);
        apacheLost++;
      }
    }

    if (m4dbg && i % 900 === 0 && sim.time > 350 && sim.time < 700) {
      for (const u of allStartIfvs) {
        console.log(
          `IFV${u.id} alive=${u.alive} hp=${u.hp.toFixed(2)} imm=${u.immobilized} orders=${JSON.stringify(u.orders.map((o) => o.kind))} path=${Boolean(u.path)} pass=${u.passengers.length} pos=${Math.round(u.x)},${Math.round(u.z)} hold=${u.holdFire}`,
        );
      }
    }
    if (m4dbg && i % 900 === 0) {
      const f = (u: Unit) => `${u.key}@${Math.round(u.x)},${Math.round(u.z)}h${Math.round(u.hp)}`;
      console.log(
        `t=${Math.round(sim.time)} ph=${phase} P:${sim.unitList.filter((u) => u.side === 0 && u.alive && u.onMap).map(f).join(' ')} || E:${sim.unitList.filter((u) => u.side === 1 && u.alive && u.onMap).map(f).join(' ')} depots:${sim.depots.map((d) => d.id + ':' + Math.round(d.hp)).join(',')}`,
      );
    }
    if (i % 30 === 0) {
      if (mode === 'sensible') {
        for (const v of allStartIfvs) {
          if (v.alive && v.onMap && v.immobilized && v.passengers.length > 0) unloadNow(sim, v);
        }
        for (const [id, sq] of waitsFor) if (sq.carrierId === id || !sq.alive || sim.time > BOARDING_LIMIT_S) waitsFor.delete(id);
        const rudnikPhase = phase === 'toRudnikRally' || phase === 'rudnik';
        const reached = (pt: { x: number; z: number }, r: number, requireAll = false, timeout = 35) => {
          const alive = allCombatVehs.filter((u) => u.alive && u.onMap && !u.immobilized);
          if (alive.length === 0) return false;
          const arrived = alive.filter((u) => Math.hypot(u.x - pt.x, u.z - pt.z) < r).length;
          if (!requireAll) {
            if (arrived >= 1) {
              rallyFirstAt = -1;
              return true;
            }
            return false;
          }
          if (arrived >= alive.length) {
            rallyFirstAt = -1;
            return true;
          }
          if (arrived >= 1) {
            if (rallyFirstAt < 0) rallyFirstAt = sim.time;
            else if (sim.time - rallyFirstAt > timeout) {
              rallyFirstAt = -1;
              return true;
            }
          }
          return false;
        };
        if (rudnikPhase && rudnikDepot.destroyed && (!pancyr || !pancyr.alive) && (!rudnikBmp || !rudnikBmp.alive)) {
          phase = 'regroup';
          regroupAt = sim.time;
          standoffQuietSince = -1;
        }
        if (phase === 'regroup') {
          const mobileVehs = allCombatVehs.filter((u) => u.alive && u.onMap && !u.immobilized);
          const groupPt = mobileVehs.length > 0
            ? {
                x: mobileVehs.reduce((s, u) => s + u.x, 0) / mobileVehs.length,
                z: mobileVehs.reduce((s, u) => s + u.z, 0) / mobileVehs.length,
              }
            : rudnikStandoff;
          const dismountedNear = sim.unitList.filter(
            (sq) =>
              sq.side === 0 &&
              sq.alive &&
              sq.onMap &&
              sq.isInfantry &&
              sq.carrierId < 0 &&
              Math.hypot(sq.x - groupPt.x, sq.z - groupPt.z) < 1200,
          );
          const reserved = new Map<number, number>();
          const pickupCarriers = new Set<number>();
          const embarkPairs: { sq: Unit; dest: Unit }[] = [];
          const freeIfvs = mobileVehs.filter((v) => v.spec.cls === 'ifv');
          for (const sq of dismountedNear) {
            const car = carrierOf.get(sq.id);
            const hasRoom = (v: Unit) => v.passengers.length + (reserved.get(v.id) ?? 0) < v.spec.capacity;
            const dest =
              car && car.alive && car.onMap && !car.immobilized && hasRoom(car)
                ? car
                : freeIfvs
                    .filter(hasRoom)
                    .sort((a, b) => Math.hypot(a.x - sq.x, a.z - sq.z) - Math.hypot(b.x - sq.x, b.z - sq.z))[0];
            if (dest) {
              reserved.set(dest.id, (reserved.get(dest.id) ?? 0) + 1);
              pickupCarriers.add(dest.id);
              embarkPairs.push({ sq, dest });
              if (sq.orders[0]?.kind !== 'embark' || sq.orders[0]?.targetId !== dest.id) {
                orderEmbark(sim, [sq], dest);
              }
              if (Math.hypot(dest.x - sq.x, dest.z - sq.z) > 18) {
                const o = dest.orders[0];
                if (o?.kind !== 'move' || Math.hypot(o.x - sq.x, o.z - sq.z) > 15 || !dest.path) {
                  orderMove(sim, [dest], sq.x, sq.z, { fast: true, aggressive: true });
                }
              } else {
                dest.orders = [];
                dest.path = null;
              }
            } else {
              const o = sq.orders[0];
              if (o?.kind !== 'move' || Math.hypot(o.x - groupPt.x, o.z - groupPt.z) > 100) {
                orderMove(sim, [sq], groupPt.x, groupPt.z, { fast: true, aggressive: true });
              }
            }
          }
          let stragglers = 0;
          for (const v of mobileVehs) {
            if (pickupCarriers.has(v.id)) continue;
            if (Math.hypot(v.x - groupPt.x, v.z - groupPt.z) > 200) {
              stragglers++;
              const o = v.orders[0];
              if (o?.kind !== 'move' || Math.hypot(o.x - groupPt.x, o.z - groupPt.z) > 80 || !v.path) {
                orderMove(sim, [v], groupPt.x, groupPt.z, { fast: true, aggressive: true });
              }
            }
          }
          if (mobileVehs.length === 0 || (embarkPairs.length === 0 && stragglers === 0) || sim.time - regroupAt > 40) {
            for (const sq of sim.unitList) {
              if (sq.side === 0 && sq.alive && sq.onMap && sq.isInfantry) {
                if (sq.orders[0]?.kind === 'embark') {
                  sq.orders = [];
                  sq.path = null;
                }
                if (sq.carrierId < 0 && Math.hypot(sq.x - groupPt.x, sq.z - groupPt.z) < 1500) {
                  orderMove(sim, [sq], borowaStandoff.x, borowaStandoff.z, { fast: true, aggressive: true });
                }
              }
            }
            const routeClear = (!t72b3m || !t72b3m.alive) && (!mostkiInf || !mostkiInf.alive);
            activeDetour = routeClear ? directBorowa : borowaDetour;
            wp = 0;
            phase = 'toBorowaDetour';
            orderMarch(activeDetour[0]!.x, activeDetour[0]!.z);
          }
        } else if (phase === 'toRudnikRally') {
          if (!engageSpottedPatrol(rudnikDepot)) {
            const idleVehs = allCombatVehs.filter(
              (u) => u.alive && u.onMap && !u.immobilized && !isGuiding(u) && (u.orders.length === 0 || (u.orders[0]?.kind === 'move' && !u.path)),
            );
            if (idleVehs.length > 0) orderMarch(rudnikRally.x, rudnikRally.z);
          }
          if (reached(rudnikRally, 320, true, 40)) {
            phase = 'rudnik';
            standoffQuietSince = -1;
            orderMarch(rudnikStandoff.x, rudnikStandoff.z, false);
          }
        } else if (phase === 'rudnik') {
          runSensiblePhase(rudnikDepot, rudnikStandoff, true);
        } else if (phase === 'toBorowaDetour') {
          const goal = activeDetour[wp]!;
          if (!engageSpottedPatrol(borowaDepot)) {
            const idleVehs = allCombatVehs.filter(
              (u) => u.alive && u.onMap && !u.immobilized && !isGuiding(u) && (u.orders.length === 0 || (u.orders[0]?.kind === 'move' && !u.path)),
            );
            if (idleVehs.length > 0) orderMarch(goal.x, goal.z);
          }
          if (reached(goal, 300, wp === activeDetour.length - 1, 45)) {
            if (wp + 1 < activeDetour.length) {
              wp++;
              orderMarch(activeDetour[wp]!.x, activeDetour[wp]!.z);
            } else {
              phase = 'borowa';
              standoffQuietSince = -1;
              const vehs = allCombatVehs.filter((u) => u.alive && u.onMap && !u.immobilized && !isGuiding(u));
              for (const u of vehs) orderMove(sim, [u], borowaStandoff.x, borowaStandoff.z, { fast: true, aggressive: false });
            }
          }
        } else if (!borowaDepot.destroyed) {
          runSensiblePhase(borowaDepot, borowaStandoff, false);
        }

        // Save Apache from Wierba's 6 km MANPADS while attacking Rudnik; use Apache on Rudnik only if Wierba is also dead
        if (!apacheRudnikCalled && (!pancyr || !pancyr.alive) && (!wierba || !wierba.alive) && !rudnikDepot.destroyed) {
          if (callMissionAirSupport(sim, 0, rudnikDepot.x, rudnikDepot.z)) {
            apacheRudnikCalled = true;
            apacheUsed++;
          }
        }
        // Call Apache onto Borowa only after Wierba, Borowa BMP-2M (30mm AA), and Pancyr SAM are dead
        if (!rudnikPhase && !apacheBorowaCalled && (!wierba || !wierba.alive) && (!borowaBmp || !borowaBmp.alive) && (!pancyr || !pancyr.alive) && !borowaDepot.destroyed) {
          if (callMissionAirSupport(sim, 0, borowaDepot.x, borowaDepot.z)) {
            apacheBorowaCalled = true;
            apacheUsed++;
          }
        }
      } else {
        // Careless: keep pushing straight to Rudnik (then Borowa), call 2nd Apache as soon as off cooldown even with AA alive
        if (!rudnikDepot.destroyed) {
          for (const u of sim.unitList) {
            if (u.side === 0 && u.alive && u.onMap && !u.aiControlled && u.orders.length === 0 && !u.path) {
              if (rudnikDepot.knownTo[0] && u.canFireAtDepot()) orderAttackDepot(sim, [u], rudnikDepot);
              else orderMove(sim, [u], rudnikDepot.x, rudnikDepot.z, { fast: true, aggressive: true });
            }
          }
        } else if (!borowaDepot.destroyed) {
          for (const u of sim.unitList) {
            if (u.side === 0 && u.alive && u.onMap && !u.aiControlled && u.orders.length === 0 && !u.path) {
              if (borowaDepot.knownTo[0] && u.canFireAtDepot()) orderAttackDepot(sim, [u], borowaDepot);
              else orderMove(sim, [u], borowaDepot.x, borowaDepot.z, { fast: true, aggressive: true });
            }
          }
        }
        if ((state.airSupport?.usesLeft ?? 0) > 0 && sim.time >= (state.airSupport?.readyAt ?? 0)) {
          const target = !rudnikDepot.destroyed ? rudnikDepot : borowaDepot;
          if (callMissionAirSupport(sim, 0, target.x, target.z)) apacheUsed++;
        }
      }
    }
  }

  const mostkiCache = sim.depots.find((d) => d.id === 'mostki-cache');
  const mainDestroyed = (rudnikDepot.destroyed ? 1 : 0) + (borowaDepot.destroyed ? 1 : 0);
  const lostP = sim.sides[0].losses;
  const lostE = sim.sides[1].losses;
  const result = sim.winner === 0 ? 'win' : sim.winner === 1 ? 'lose' : 'timeout';
  return {
    mode,
    faction,
    seed,
    result,
    time: Math.round(sim.time),
    failReason: state.failReason,
    mainDestroyed,
    cacheDestroyed: Boolean(mostkiCache?.destroyed),
    lostP,
    lostE,
    apacheUsed,
    apacheLost,
    sim,
    state,
  };
}
