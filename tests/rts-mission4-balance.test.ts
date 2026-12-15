import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { callMissionAirSupport, setupMission } from '../src/rts/campaign/mission';
import { MISSIONS } from '../src/rts/campaign/missions';
import type { MissionDef } from '../src/rts/campaign/types';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { callReconMission, launchFpvDrone, launchReconDrone } from '../src/rts/sim/drones';
import { orderAttack, orderAttackDepot, orderEmbark, orderMove, unloadNow } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';

const m4 = MISSIONS[3]!;
const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const SEEDS = [201, 202, 203, 204];
const SECONDS = 1505;

type Mode = 'sensible' | 'careless';

interface RunResult {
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
}

function runMission(def: MissionDef, faction: 'pl' | 'nato', seed: number, mode: Mode): RunResult {
  const sim = new Sim(map, seed, [faction, def.enemy.faction], def);
  const state = setupMission(sim, def, faction);
  const enemyAi = new AiCommander(1, 1, {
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
  const allStartAas = sim.unitList.filter((u) => u.side === 0 && u.spec.cls === 'aa');
  const trucks = sim.unitList.filter((u) => u.side === 0 && u.spec.cls === 'truck');

  const carrierOf = new Map<number, Unit>();
  for (const v of allStartIfvs) for (const id of v.passengers) carrierOf.set(id, v);
  const g1IfvIds = new Set<number>(allStartIfvs.slice(0, 2).map((u) => u.id));
  const g1InfIds = new Set<number>(allStartIfvs.slice(0, 2).flatMap((u) => u.passengers));

  let apacheUsed = 0;
  let apacheLost = 0;
  const seenHeliIds = new Set<number>();
  const countedDeadHeliIds = new Set<number>();

  let lastReconAt = -100;
  let apacheRudnikCalled = false;
  let apacheBorowaCalled = false;
  let phase: 'toRudnikRally' | 'rudnik' | 'regroup' | 'toBorowaDetour' | 'borowa' = 'toRudnikRally';

  const rudnikRally = { x: -1650, z: 450 };
  const rudnikStandoff = { x: -920, z: 600 }; // long-range ridge ~1700 m south of Rudnik with direct LOS to Pancyr/BMP-2M
  // Detour west of Mostki on the way south to Borowa
  const borowaDetour = [{ x: -1650, z: -200 }, { x: -1450, z: -1250 }];
  const borowaStandoff = { x: borowaDepot.x - 220, z: borowaDepot.z + 650 }; // (-699, -1600) north of Borowa
  let wp = 0;
  let regroupAt = 0;
  let rallyFirstAt = -1;
  let standoffQuietSince = -1;

  const isGuiding = (u: Unit) => u.weapons.some((w) => w.guiding >= 0);

  const maxEngageRange = (u: Unit, target: Unit): number => {
    if (u.spec.cls === 'aa') return 1400;
    if (u.isInfantry) return target.armoured ? (faction === 'pl' ? 3800 : 2450) : 750;
    return target.armoured ? 3700 : 2200;
  };

  // Keep AA and unarmed truck safely in the rear; IFVs advance together as a cohesive group
  const orderMarch = (tx: number, tz: number) => {
    const ifvs = allStartIfvs.filter((u) => u.alive && u.onMap && !isGuiding(u));
    if (ifvs.length > 0) orderMove(sim, ifvs, tx, tz, { fast: true, aggressive: true });
  };

  if (mode === 'sensible') {
    // Keep AA and truck sheltered at Lipnik; truck stays weapons-safe, IFVs weapons-free
    for (const u of [...allStartAas, ...trucks]) {
      if (u.onMap && u.spec.cls === 'truck') u.holdFire = true;
    }
    orderMarch(rudnikRally.x, rudnikRally.z);
  } else {
    // Careless raid: all units drive straight into Rudnik depot together; Apache called at once onto Pancyr-defended depot
    const allMove = sim.unitList.filter((u) => u.side === 0 && u.onMap);
    orderMove(sim, allMove, rudnikDepot.x, rudnikDepot.z, { fast: true, aggressive: true });
    if (callMissionAirSupport(sim, 0, rudnikDepot.x, rudnikDepot.z)) apacheUsed++;
  }

  const engageSpottedPatrol = (ignoreNear?: typeof rudnikDepot): boolean => {
    const mobile = sim.unitList.filter((u) => u.side === 0 && u.alive && u.onMap && !u.aiControlled && u.spec.cls === 'ifv');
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
        u.spec.cls !== 'aa',
    );
    if (mobile.length === 0) return;

    const ifvs = mobile.filter((u) => u.spec.cls === 'ifv');
    const distLead = ifvs.length > 0
      ? Math.min(...ifvs.map((u) => Math.hypot(u.x - depot.x, u.z - depot.z)))
      : Math.min(...mobile.map((u) => Math.hypot(u.x - depot.x, u.z - depot.z)));

    // Unload Group 1 infantry at Rudnik standoff; unload remaining embarked infantry at Borowa standoff
    for (const u of ifvs) {
      if (u.passengers.length === 0) continue;
      if (isRudnik) {
        if (g1IfvIds.has(u.id) && Math.hypot(u.x - standoff.x, u.z - standoff.z) < 480) {
          unloadNow(sim, u);
        }
      } else if (Math.hypot(u.x - standoff.x, u.z - standoff.z) < 420) {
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
        u.spec.cls !== 'aa',
    );

    const hasActiveReconNearDepot = sim.drones.some(
      (d) =>
        !d.done &&
        !d.shotDown &&
        d.side === 0 &&
        d.visionRadius > 0 &&
        Math.hypot(d.tx - depot.x, d.tz - depot.z) < 700,
    );

    if (distLead < (isRudnik ? 1950 : 1550) && !hasActiveReconNearDepot) {
      // Orbit recon near the depot so guards stay spotted while minimizing overflight of AA
      const rx = depot.x + (standoff.x - depot.x) * 0.25;
      const rz = depot.z + (standoff.z - depot.z) * 0.25;
      const sqWithRecon = active.find((u) => u.isInfantry && u.reconDrones > 0 && Math.hypot(u.x - rx, u.z - rz) <= 2900);
      if (sqWithRecon) {
        launchReconDrone(sim, sqWithRecon, rx, rz);
      } else if (sim.sides[0].reconMissions > 0 && sim.time - lastReconAt >= 35) {
        if (callReconMission(sim, 0, rx, rz)) lastReconAt = sim.time;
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

    for (const u of active) u.holdFire = false;

    const highValue = threats.find((t) => !t.isInfantry || t.key === 'ruAaInf');
    if (highValue) {
      const fpvInFlight = sim.drones.some((d) => !d.done && !d.shotDown && d.side === 0 && d.kind === 'fpv' && d.targetId === highValue.id);
      if (!fpvInFlight) {
        const fpvSq = active.find((u) => u.isInfantry && u.fpvDrones > 0 && Math.hypot(u.x - highValue.x, u.z - highValue.z) <= 4900);
        if (fpvSq) launchFpvDrone(sim, fpvSq, highValue.x, highValue.z, highValue.id);
      }
    }

    const moveToward = (u: Unit, tx: number, tz: number) => {
      if (isGuiding(u)) return;
      const o = u.orders[0];
      if (o?.kind === 'move' && Math.hypot(o.x - tx, o.z - tz) < 80) return;
      orderMove(sim, [u], tx, tz, { fast: true, aggressive: true });
    };

    const mobileIfvs = ifvs.filter((u) => !u.immobilized);
    const standoffDist = Math.hypot(standoff.x - depot.x, standoff.z - depot.z);
    const atStandoff =
      !isRudnik &&
      mobileIfvs.length > 0 &&
      mobileIfvs.some((u) => Math.hypot(u.x - depot.x, u.z - depot.z) <= standoffDist + 200);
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
          if (u.orders[0]?.kind !== 'attack' || u.orders[0]?.targetId !== directTarget.id) {
            orderAttack(sim, [u], directTarget);
          }
          continue;
        }

        const target =
          (u.isInfantry ? threats.find((t) => t.armoured) ?? threats.find((t) => u.canFireAt(t)) : threats.find((t) => u.canFireAt(t))) ??
          threats[0]!;
        const dTarget = Math.hypot(target.x - u.x, target.z - u.z);
        if (u.isInfantry) {
          // Keep nearby ATGM infantry near standoff instead of marching on foot into autocannons
          const dStand = Math.hypot(u.x - standoff.x, u.z - standoff.z);
          if (dStand > 150 && dStand < 1200 && u.orders.length === 0) {
            moveToward(u, standoff.x, standoff.z);
          }
        } else {
          // Move to standoff first; once near standoff, creep cautiously toward target for LOS without rushing point-blank
          if (Math.hypot(u.x - standoff.x, u.z - standoff.z) > 220 && dTarget > 900) {
            moveToward(u, standoff.x, standoff.z);
          } else if (dTarget > 420) {
            const stepDist = Math.min(180, dTarget - 380);
            const stepX = u.x + ((target.x - u.x) / Math.max(1, dTarget)) * stepDist;
            const stepZ = u.z + ((target.z - u.z) / Math.max(1, dTarget)) * stepDist;
            moveToward(u, stepX, stepZ);
          }
        }
      } else if (!depot.destroyed) {
        const dDepot = Math.hypot(depot.x - u.x, depot.z - u.z);
        const hasDepotLos =
          depot.knownTo[0] && sim.clearLine(u.x, u.y + u.eyeHeight, u.z, depot.x, depot.y + 1.8, depot.z, u.garrison);
        if (!guardsAlive && u.canFireAtDepot() && dDepot <= 1600 && hasDepotLos) {
          if (dDepot < 140) {
            if (u.orders.length > 0 || u.path) {
              u.orders = [];
              u.path = null;
            }
          } else if (u.orders[0]?.kind !== 'attack' || u.orders[0]?.targetDepotId !== depot.id) {
            orderAttackDepot(sim, [u], depot);
          }
        } else if (u.isInfantry) {
          const dStand = Math.hypot(u.x - standoff.x, u.z - standoff.z);
          if (dStand > 150 && dStand < 1200 && u.orders.length === 0) {
            moveToward(u, standoff.x, standoff.z);
          }
        } else {
          // Hold at standoff while waiting for recon; if quiet with guards still unspotted, probe closer to spot them
          const quietSec = standoffQuietSince >= 0 ? sim.time - standoffQuietSince : 0;
          const wantPt = !guardsAlive
            ? { x: depot.x + (isRudnik ? 60 : -60), z: depot.z + (isRudnik ? -280 : 280) }
            : quietSec > 35
              ? { x: depot.x + (isRudnik ? 40 : -40), z: depot.z + (isRudnik ? -320 : 320) }
              : quietSec > 12
                ? { x: (standoff.x + depot.x) * 0.5, z: (standoff.z + depot.z) * 0.5 }
                : standoff;
          if (Math.hypot(u.x - wantPt.x, u.z - wantPt.z) > 120 || (u.orders.length === 0 && !u.path)) {
            moveToward(u, wantPt.x, wantPt.z);
          }
        }
      }
    }
  };

  const m4dbg = Boolean((globalThis as any).process?.env?.M4DBG);
  if (m4dbg) console.log('SETT ' + map.settlements.map((q) => `${q.name}@${Math.round(q.x)},${Math.round(q.z)}`).join(' ') + ' DEP ' + sim.depots.map((d) => `${d.id}@${Math.round(d.x)},${Math.round(d.z)}`).join(' '));
  const ticks = SECONDS * 30;
  for (let i = 0; i < ticks && sim.winner < 0; i++) {
    sim.step();
    enemyAi.update(sim);
    if (m4dbg) for (const ev of sim.events) if (ev.t === 'death') { const du = sim.units.get(ev.unitId)!; console.log(`DEATH t=${Math.round(sim.time)} ${du.side}${du.key}@${Math.round(du.x)},${Math.round(du.z)} nearEnemy:${sim.unitList.filter((e) => e.alive && e.side !== du.side && Math.hypot(e.x - du.x, e.z - du.z) < 3500).map((e) => e.key + Math.round(Math.hypot(e.x - du.x, e.z - du.z))).join(',')}`); }
    sim.events.length = 0;

    for (const h of state.activeHeliSupports) seenHeliIds.add(h.unitId);
    for (const hid of seenHeliIds) {
      const hu = sim.units.get(hid);
      if (hu && !hu.alive && !countedDeadHeliIds.has(hid)) {
        countedDeadHeliIds.add(hid);
        apacheLost++;
      }
    }

    if (m4dbg && i % 900 === 0 && sim.time > 350 && sim.time < 700) for (const u of allStartIfvs) console.log(`IFV${u.id} alive=${u.alive} hp=${u.hp.toFixed(2)} imm=${u.immobilized} orders=${JSON.stringify(u.orders.map((o) => o.kind))} path=${Boolean(u.path)} pass=${u.passengers.length} pos=${Math.round(u.x)},${Math.round(u.z)} hold=${u.holdFire}`);
    if (m4dbg && i % 900 === 0) {
      const f = (u: Unit) => `${u.key}@${Math.round(u.x)},${Math.round(u.z)}h${Math.round(u.hp)}`;
      console.log(`t=${Math.round(sim.time)} ph=${phase} P:${sim.unitList.filter((u) => u.side === 0 && u.alive && u.onMap).map(f).join(' ')} || E:${sim.unitList.filter((u) => u.side === 1 && u.alive && u.onMap).map(f).join(' ')} depots:${sim.depots.map((d) => d.id + ':' + Math.round(d.hp)).join(',')}`);
    }
    if (i % 30 === 0) {
      if (mode === 'sensible') {
        const rudnikPhase = phase === 'toRudnikRally' || phase === 'rudnik';
        const reached = (pt: { x: number; z: number }, r: number, requireAll = false) => {
          const alive = allStartIfvs.filter((u) => u.alive && u.onMap && !u.immobilized);
          if (alive.length === 0) return false;
          const arrived = alive.filter((u) => Math.hypot(u.x - pt.x, u.z - pt.z) < r).length;
          if (!requireAll) return arrived >= Math.min(2, alive.length);
          if (arrived >= alive.length) {
            rallyFirstAt = -1;
            return true;
          }
          if (arrived >= Math.min(2, alive.length)) {
            if (rallyFirstAt < 0) rallyFirstAt = sim.time;
            else if (sim.time - rallyFirstAt > 40) {
              rallyFirstAt = -1;
              return true;
            }
          }
          return false;
        };
        if (rudnikPhase && rudnikDepot.destroyed) {
          phase = 'regroup';
          regroupAt = sim.time;
          standoffQuietSince = -1;
          for (const sq of sim.unitList) {
            if (!sq.alive || !sq.onMap || !sq.isInfantry || sq.side !== 0) continue;
            const car = carrierOf.get(sq.id);
            const fallback = allStartIfvs.find((v) => v.alive && v.onMap && !v.immobilized && v.passengers.length < v.spec.capacity);
            const dest = car && car.alive && car.onMap && !car.immobilized ? car : fallback;
            if (dest) orderEmbark(sim, [sq], dest);
          }
        } else if (phase === 'regroup') {
          const waiting = [...g1InfIds].some((id) => {
            const sq = sim.units.get(id);
            return Boolean(sq && sq.alive && sq.onMap);
          });
          if (!waiting || sim.time - regroupAt > 45) {
            for (const sq of sim.unitList) {
              if (sq.side === 0 && sq.alive && sq.onMap && sq.isInfantry && sq.orders[0]?.kind === 'embark') {
                sq.orders = [];
                sq.path = null;
              }
            }
            phase = 'toBorowaDetour';
            orderMarch(borowaDetour[0]!.x, borowaDetour[0]!.z);
          }
        } else if (phase === 'toRudnikRally') {
          if (!engageSpottedPatrol(rudnikDepot)) {
            const idleIfvs = allStartIfvs.filter((u) => u.alive && u.onMap && !isGuiding(u) && u.orders.length === 0 && !u.path);
            if (idleIfvs.length > 0) orderMarch(rudnikRally.x, rudnikRally.z);
          }
          if (reached(rudnikRally, 320, true)) {
            phase = 'rudnik';
            standoffQuietSince = -1;
            orderMarch(rudnikStandoff.x, rudnikStandoff.z);
          }
        } else if (phase === 'rudnik') {
          runSensiblePhase(rudnikDepot, rudnikStandoff, true);
        } else if (phase === 'toBorowaDetour') {
          const goal = borowaDetour[wp]!;
          if (!engageSpottedPatrol(borowaDepot)) {
            const idleIfvs = allStartIfvs.filter((u) => u.alive && u.onMap && !isGuiding(u) && u.orders.length === 0 && !u.path);
            if (idleIfvs.length > 0) orderMarch(goal.x, goal.z);
          }
          if (reached(goal, 300, wp === borowaDetour.length - 1)) {
            if (wp + 1 < borowaDetour.length) {
              wp++;
              orderMarch(borowaDetour[wp]!.x, borowaDetour[wp]!.z);
            } else {
              phase = 'borowa';
              standoffQuietSince = -1;
              if (sim.sides[0].reconMissions > 0 && sim.time - lastReconAt >= 35) {
                if (callReconMission(sim, 0, borowaDepot.x, borowaDepot.z + 150)) lastReconAt = sim.time;
              }
              orderMarch(borowaStandoff.x, borowaStandoff.z);
            }
          }
        } else if (!borowaDepot.destroyed) {
          runSensiblePhase(borowaDepot, borowaStandoff, false);
        }

        // Call Apache onto Rudnik ONLY after Pancyr & BMP-2M at Rudnik are dead
        if (!apacheRudnikCalled && (!pancyr || !pancyr.alive) && (!rudnikBmp || !rudnikBmp.alive) && !rudnikDepot.destroyed) {
          if (callMissionAirSupport(sim, 0, rudnikDepot.x, rudnikDepot.z)) {
            apacheRudnikCalled = true;
            apacheUsed++;
          }
        }
        // Call Apache onto Borowa ONLY after Wierba, Borowa BMP-2M, and long-range Pancyr SAM are dead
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
  };
}

function summarise(label: string, runs: RunResult[]): string {
  const lines = [`== ${label} ==`];
  for (const r of runs) {
    lines.push(
      `${r.faction} s${r.seed} ${r.result.padEnd(7)} t=${String(r.time).padStart(4)} | depots:${r.mainDestroyed}/2 cache:${r.cacheDestroyed ? 1 : 0} | lost P:${r.lostP} E:${r.lostE} | apache:${r.apacheUsed} lost:${r.apacheLost}${r.failReason ? ` (${r.failReason})` : ''}`,
    );
  }
  return lines.join('\n');
}

const yieldTick = () => new Promise<void>((r) => setTimeout(r, 0));

if ((globalThis as any).process.env.M4ONLY) { const [fa, sd, md] = (globalThis as any).process.env.M4ONLY.split(':'); it('dbg', () => { const r = runMission(m4, fa as 'pl', Number(sd), md as Mode); console.log(JSON.stringify(r)); }, 300000); }
describe('mission 4 balance (headless, scripted depot raids)', () => {
  it('sensible raid wins all 4 seeds per faction', async () => {
    const sensible: RunResult[] = [];
    for (const faction of ['pl', 'nato'] as const) {
      for (const seed of SEEDS) {
        sensible.push(runMission(m4, faction, seed, 'sensible'));
        await yieldTick();
      }
    }
    // eslint-disable-next-line no-console
    console.log(summarise('sensible raid (recon + standoff AA/guard kill + Apache after AA dead + both depots)', sensible));

    expect(sensible.every((r) => r.result === 'win')).toBe(true);
  }, 300000);

  it('careless raid fails at least once across the 8 runs', async () => {
    const careless: RunResult[] = [];
    for (const faction of ['pl', 'nato'] as const) {
      for (const seed of SEEDS) {
        careless.push(runMission(m4, faction, seed, 'careless'));
        await yieldTick();
      }
    }
    // eslint-disable-next-line no-console
    console.log(summarise('careless raid (all drive down road into Rudnik + immediate Apache onto Pancyr)', careless));

    expect(careless.some((r) => r.result === 'lose')).toBe(true);
  }, 300000);
});
