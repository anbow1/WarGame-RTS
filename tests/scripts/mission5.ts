import { CAMPAIGN_LAYOUT } from '../../src/rts/campaign/campaignMap';
import { type MissionState, setupMission } from '../../src/rts/campaign/mission';
import { campaignAiDifficulty } from '../../src/rts/campaign/missionUi';
import { PLAYER_PKG } from '../../src/rts/campaign/roles';
import type { MissionDef } from '../../src/rts/campaign/types';
import { PACKAGES } from '../../src/rts/config';
import { GameMap } from '../../src/rts/map/gameMap';
import { AiCommander } from '../../src/rts/sim/ai';
import { buyPackage } from '../../src/rts/sim/battle';
import { callReconMission, launchReconDrone } from '../../src/rts/sim/drones';
import { buildingCapacity, canGarrison } from '../../src/rts/sim/garrison';
import { orderAttack, orderEmbark, orderFireMission, orderGarrison, orderMove, unloadNow } from '../../src/rts/sim/orders';
import { Sim } from '../../src/rts/sim/sim';
import type { Unit } from '../../src/rts/sim/unit';
import type { Mode, RunMissionOptions } from './types';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const SECONDS = 2405;

export interface RunResult {
  mode: Mode;
  faction: 'pl' | 'nato';
  seed: number;
  result: 'win' | 'lose' | 'timeout';
  time: number;
  failReason: string;
  lostNorth: number;
  northTotal: number;
  lostSouth: number;
  southTotal: number;
  lostE: number;
  encircleTimer: number;
  sim: Sim;
  state: MissionState;
}

function groupLossesCount(sim: Sim, ids: readonly number[]): number {
  let lost = 0;
  for (const id of ids) {
    const u = sim.units.get(id);
    if (!u || !u.alive || u.hp <= 0 || (u.isInfantry && u.men <= 0)) lost++;
  }
  return lost;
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

  const kamionka = map.settlements.find((s) => s.name === 'Kamionka')!;
  const grabowo = map.settlements.find((s) => s.name === 'Grabowo')!;
  const mostki = map.settlements.find((s) => s.name === 'Mostki')!;
  const pocketCenter = { x: mostki.x - 450, z: mostki.z };

  const obNorth = sim.objectives.find((o) => o.site.name === 'Kamionka')!;
  const obSouth = sim.objectives.find((o) => o.site.name === 'Grabowo')!;

  /** The group a unit fights with: reinforcements join the one at whose entry they arrive. */
  const joined = new Map<number, 'north' | 'south'>();
  const groupOf = (u: Unit): 'north' | 'south' => {
    const own = u.missionGroup ?? joined.get(u.id);
    if (own === 'north' || own === 'south') return own;
    const grp = u.z > 0 ? 'north' : 'south';
    joined.set(u.id, grp);
    return grp;
  };
  const groupUnits = (grp: 'north' | 'south') =>
    sim.unitList.filter((u) => u.side === 0 && u.alive && u.onMap && groupOf(u) === grp);

  /** Points go on IFVs with a squad for the group that has fewer fighting vehicles. */
  const ifvPkg = PACKAGES.find((q) => q.id === PLAYER_PKG.ifv[faction])!;
  const reinforce = () => {
    if (sim.sides[0].points < ifvPkg.cost) return;
    const armour = (grp: 'north' | 'south') => groupUnits(grp).filter((u) => (u.spec.cls === 'tank' || u.spec.cls === 'ifv') && !u.immobilized).length;
    buyPackage(sim, 0, ifvPkg, armour('north') <= armour('south') ? 1 : 0);
  };

  const isIdle = (u: Unit) => u.orders.length === 0 && !u.path;

  /** Empty IFVs wait at the start for a squad of their group that comes on foot (survivors of a campaign start beside empty vehicles). */
  const waitsFor = new Map<number, Unit>();
  const BOARDING_LIMIT_S = 60;
  if (mode === 'sensible') {
    for (const grp of ['north', 'south'] as const) {
      const squads = groupUnits(grp).filter((q) => q.isInfantry && q.key !== 'plAaInf' && q.key !== 'usAaInf');
      for (const v of groupUnits(grp)) {
        if (v.spec.cls !== 'ifv' || v.passengers.length > 0) continue;
        squads.sort((a, b) => Math.hypot(b.x - v.x, b.z - v.z) - Math.hypot(a.x - v.x, a.z - v.z));
        const sq = squads.pop();
        if (!sq) break;
        waitsFor.set(v.id, sq);
        orderEmbark(sim, [sq], v);
      }
    }
  }

  const groupPhase: Record<'north' | 'south', 'approach' | 'overwatch' | 'assault' | 'defend'> = {
    north: 'approach',
    south: 'approach',
  };
  const overwatchAt: Record<'north' | 'south', number> = { north: -1, south: -1 };
  const assaultAt: Record<'north' | 'south', number> = { north: -1, south: -1 };
  let reconNorthLaunched = false;
  let reconSouthLaunched = false;
  let mortarShiftDir = 1;

  const dirToPocket = (site: { x: number; z: number }) => {
    const dx = pocketCenter.x - site.x;
    const dz = pocketCenter.z - site.z;
    const len = Math.hypot(dx, dz) || 1;
    return { ux: dx / len, uz: dz / len };
  };

  const holdSpots = {
    north: (() => {
      const { ux, uz } = dirToPocket(kamionka);
      return {
        tank: { x: kamionka.x + ux * 120, z: kamionka.z + uz * 120 },
        ifv: { x: kamionka.x + ux * 70, z: kamionka.z + uz * 70 },
        inf: { x: kamionka.x + ux * 20, z: kamionka.z + uz * 20 },
        aa: { x: kamionka.x - ux * 100, z: kamionka.z - uz * 100 },
      };
    })(),
    south: (() => {
      const { ux, uz } = dirToPocket(grabowo);
      return {
        tank: { x: grabowo.x + ux * 120, z: grabowo.z + uz * 120 },
        ifv: { x: grabowo.x + ux * 70, z: grabowo.z + uz * 70 },
        inf: { x: grabowo.x + ux * 20, z: grabowo.z + uz * 20 },
        aa: { x: grabowo.x - ux * 100, z: grabowo.z - uz * 100 },
      };
    })(),
  };

  const stepGroupSensible = (grp: 'north' | 'south') => {
    const site = grp === 'north' ? kamionka : grabowo;
    const ob = grp === 'north' ? obNorth : obSouth;
    const units = groupUnits(grp);
    if (units.length === 0) return;

    const tanks = units.filter((u) => u.spec.cls === 'tank');
    for (const [id, sq] of waitsFor) if (sq.carrierId === id || !sq.alive || sim.time > BOARDING_LIMIT_S) waitsFor.delete(id);
    const ifvs = units.filter((u) => u.spec.cls === 'ifv' && !waitsFor.has(u.id));
    const infs = units.filter((u) => u.isInfantry);
    const aas = units.filter((u) => u.spec.cls === 'aa');
    const mortars = units.filter((u) => u.spec.cls === 'mortar');

    const standoff = { x: site.x - 600, z: site.z };
    const combatVehicles = [...tanks, ...ifvs];
    const minDistToNode =
      combatVehicles.length > 0
        ? Math.min(...combatVehicles.map((u) => Math.hypot(u.x - site.x, u.z - site.z)))
        : Math.min(...units.map((u) => Math.hypot(u.x - site.x, u.z - site.z)));
    const tankDistToNode =
      tanks.length > 0 ? Math.min(...tanks.map((u) => Math.hypot(u.x - site.x, u.z - site.z))) : minDistToNode;

    // Launch fixed-wing recon early (~2600 m) so the drone arrives over the node before the tanks reach standoff
    if (minDistToNode < 2600) {
      if (grp === 'north' && !reconNorthLaunched) {
        if (callReconMission(sim, 0, site.x, site.z)) reconNorthLaunched = true;
      } else if (grp === 'south' && !reconSouthLaunched) {
        if (callReconMission(sim, 0, site.x, site.z)) reconSouthLaunched = true;
      }
    }

    const spottedAtNode = sim.unitList.filter(
      (e) => e.side === 1 && e.alive && e.onMap && !e.isAir && e.visibleTo[0] && Math.hypot(e.x - site.x, e.z - site.z) <= 350,
    ).length;

    if (ob.owner === 0) {
      groupPhase[grp] = 'defend';
    } else if (groupPhase[grp] === 'approach' && tankDistToNode <= 750) {
      groupPhase[grp] = 'overwatch';
      overwatchAt[grp] = sim.time;
    } else if (
      groupPhase[grp] === 'overwatch' &&
      ((sim.time - overwatchAt[grp] >= 45 && spottedAtNode === 0) || sim.time - overwatchAt[grp] >= 90)
    ) {
      groupPhase[grp] = 'assault';
      assaultAt[grp] = sim.time;
    }

    const phase = groupPhase[grp];

    if (phase === 'approach' || phase === 'overwatch') {
      // Tanks lead on overwatch at standoff (~600 m); IFVs follow ~80 m behind; AA & mortars stay in rear
      const idleTanks = tanks.filter((u) => isIdle(u) && Math.hypot(u.x - standoff.x, u.z - standoff.z) > 130);
      if (idleTanks.length > 0) orderMove(sim, idleTanks, standoff.x, standoff.z, { fast: true, aggressive: true });
      const idleIfvs = ifvs.filter((u) => isIdle(u) && Math.hypot(u.x - (standoff.x - 80), u.z - standoff.z) > 130);
      if (idleIfvs.length > 0) orderMove(sim, idleIfvs, standoff.x - 80, standoff.z, { fast: true, aggressive: true });
      const idleAas = aas.filter((u) => isIdle(u) && Math.hypot(u.x - standoff.x, u.z - standoff.z) > 180);
      if (idleAas.length > 0) orderMove(sim, idleAas, standoff.x, standoff.z, { fast: true, aggressive: false });
      const idleMortars = mortars.filter((m) => isIdle(m) && Math.hypot(m.x - (site.x - 1600), m.z - site.z) > 300);
      if (idleMortars.length > 0) orderMove(sim, idleMortars, site.x - 1600, site.z, { fast: true, aggressive: false });
    } else if (phase === 'assault') {
      // the assault is over but a squad still hides in a house of the node: go for it once it is found
      const hiding = sim.time - assaultAt[grp] < 300 ? undefined : sim.unitList.find((e) => e.side === 1 && e.alive && e.onMap && e.garrison >= 0 && e.visibleTo[0] && Math.hypot(e.x - site.x, e.z - site.z) <= 300);
      if (hiding) {
        const free = [...tanks, ...ifvs, ...infs].filter((u) => u.onMap && isIdle(u) && !u.immobilized && u.canFireAt(hiding));
        if (free.length > 0) orderAttack(sim, free, hiding);
      }
      // IFVs unload infantry ~400 m short; tanks hold west edge (inside 260 m capture zone) while infantry clears
      for (const v of ifvs) {
        if (v.passengers.length > 0 && Math.hypot(v.x - site.x, v.z - site.z) <= 450) {
          unloadNow(sim, v);
        }
      }
      for (const sq of infs) {
        if (sq.onMap && sq.reconDrones > 0) launchReconDrone(sim, sq, site.x, site.z);
      }
      const infClose = infs.some((sq) => sq.onMap && Math.hypot(sq.x - site.x, sq.z - site.z) <= 180);
      const sweepFar = sim.time - assaultAt[grp] > 110;
      const tankGoalX = sweepFar || infs.length === 0 ? site.x + 20 : infClose ? site.x - 180 : site.x - 240;
      const idleTanks = tanks.filter((u) => isIdle(u) && Math.hypot(u.x - tankGoalX, u.z - site.z) > 100);
      if (idleTanks.length > 0) orderMove(sim, idleTanks, tankGoalX, site.z, { fast: true, aggressive: true });
      const ifvGoalX = sweepFar || infs.length === 0 ? site.x + 10 : infClose ? site.x - 210 : site.x - 280;
      const idleIfvs = ifvs.filter((v) => v.passengers.length === 0 && isIdle(v) && Math.hypot(v.x - ifvGoalX, v.z - site.z) > 100);
      if (idleIfvs.length > 0) orderMove(sim, idleIfvs, ifvGoalX, site.z, { fast: true, aggressive: true });
      const waitingIfvs = ifvs.filter((v) => v.passengers.length > 0 && isIdle(v));
      if (waitingIfvs.length > 0) orderMove(sim, waitingIfvs, site.x - 380, site.z, { fast: true, aggressive: true });
      const infGoalX = sweepFar ? site.x + 40 : site.x;
      const idleInfs = infs.filter((u) => isIdle(u) && Math.hypot(u.x - infGoalX, u.z - site.z) > 70);
      if (idleInfs.length > 0) orderMove(sim, idleInfs, infGoalX, site.z, { aggressive: true });
      const idleAas = aas.filter(isIdle);
      if (idleAas.length > 0 && aas.some((a) => Math.hypot(a.x - site.x, a.z - site.z) > 450)) {
        orderMove(sim, idleAas, site.x - 250, site.z, { fast: true, aggressive: false });
      }
    } else {
      // Defend: hold tight within ~250 m of the node facing the pocket
      const spots = holdSpots[grp];
      for (const v of ifvs) {
        if (v.passengers.length > 0 && Math.hypot(v.x - site.x, v.z - site.z) <= 250) unloadNow(sim, v);
      }
      const idleTanks = tanks.filter((u) => isIdle(u) && Math.hypot(u.x - spots.tank.x, u.z - spots.tank.z) > 110);
      if (idleTanks.length > 0) orderMove(sim, idleTanks, spots.tank.x, spots.tank.z, { aggressive: true });
      const idleIfvs = ifvs.filter((u) => isIdle(u) && Math.hypot(u.x - spots.ifv.x, u.z - spots.ifv.z) > 110);
      if (idleIfvs.length > 0) orderMove(sim, idleIfvs, spots.ifv.x, spots.ifv.z, { aggressive: true });
      // squads wait for the counter-attack in the houses, on the side of the pocket when there is room
      for (const sq of infs) {
        if (!sq.onMap || !isIdle(sq) || sq.garrison >= 0 || !canGarrison(sq) || Math.hypot(sq.x - site.x, sq.z - site.z) > 200) continue;
        const house = map.buildings
          .map((b, bi) => ({ bi, room: buildingCapacity(b.kind), d: Math.hypot(b.x - spots.ifv.x, b.z - spots.ifv.z) }))
          .filter((b) => b.d < 150 && b.room > sim.buildingOccupants(b.bi).length && !sim.isBuildingWrecked(b.bi))
          .sort((a, b) => a.d - b.d)[0];
        if (house) orderGarrison(sim, [sq], house.bi);
      }
      const idleInfs = infs.filter((u) => isIdle(u) && u.garrison < 0 && Math.hypot(u.x - spots.inf.x, u.z - spots.inf.z) > 120);
      if (idleInfs.length > 0) orderMove(sim, idleInfs, spots.inf.x, spots.inf.z, { aggressive: true });
      const idleAas = aas.filter((u) => isIdle(u) && Math.hypot(u.x - spots.aa.x, u.z - spots.aa.z) > 110);
      if (idleAas.length > 0) orderMove(sim, idleAas, spots.aa.x, spots.aa.z, { aggressive: false });
    }

    // Mortars: switch holdFire off and fire on spotted enemies near the nodes (preferring held nodes), shifting if revealed
    const heldSites = [obNorth.owner === 0 ? kamionka : null, obSouth.owner === 0 ? grabowo : null].filter(
      (s): s is typeof kamionka => s !== null,
    );
    const searchSites = heldSites.length > 0 ? heldSites : [kamionka, grabowo];
    for (const m of mortars) {
      m.holdFire = false;
      const w = m.weapons[0];
      if (!w || !isIdle(m) || w.burstLeft > 0) continue;
      if (sim.time < m.revealedUntil[1]) {
        orderMove(sim, [m], m.x, m.z + mortarShiftDir * 140);
        mortarShiftDir *= -1;
        continue;
      }
      if (w.ammo <= 0 || w.cooldown > 0) continue;
      const minR = w.spec.minRange ?? 400;
      const maxR = w.spec.range * 0.95;
      const foe = sim.unitList
        .filter((e) => {
          if (e.side !== 1 || !e.alive || !e.onMap || e.isAir || !e.visibleTo[0]) return false;
          const dm = Math.hypot(e.x - m.x, e.z - m.z);
          if (dm < minR || dm > maxR) return false;
          if (!searchSites.some((s) => Math.hypot(e.x - s.x, e.z - s.z) <= 900)) return false;
          return !sim.unitList.some((f) => f.side === 0 && f.alive && f.onMap && Math.hypot(f.x - e.x, f.z - e.z) < 85);
        })
        .sort((a, b) => (b.armoured ? 1 : 0) - (a.armoured ? 1 : 0))[0];
      if (foe) orderFireMission(sim, [m], foe.x, foe.z, false, 1);
    }
  };

  const m5dbg = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.M5DBG === '1';
  if (m5dbg) {
    console.log(
      'SETT ' +
        map.settlements
          .filter((q) => ['Lipnik', 'Kamionka', 'Grabowo', 'Mostki'].includes(q.name))
          .map((q) => `${q.name}@${Math.round(q.x)},${Math.round(q.z)}`)
          .join(' '),
    );
  }

  let carelessWave = 0;
  const ticks = SECONDS * 30;
  for (let i = 0; i < ticks && sim.winner < 0; i++) {
    sim.step();
    enemyAi.update(sim);
    sim.events.length = 0;

    if (m5dbg && i % 1800 === 0) {
      const f = (u: Unit) => `${u.key}@${Math.round(u.x)},${Math.round(u.z)}h${Math.round(u.hp)}`;
      const pN = sim.unitList.filter((u) => u.side === 0 && u.alive && u.onMap && u.missionGroup === 'north').map(f).join(' ');
      const pS = sim.unitList.filter((u) => u.side === 0 && u.alive && u.onMap && u.missionGroup === 'south').map(f).join(' ');
      const eL = sim.unitList.filter((u) => u.side === 1 && u.alive && u.onMap).map(f).join(' ');
      const enc = state.objectives.find((o) => o.id === 'encircle-pocket')?.clearTimer ?? 0;
      console.log(`t=${Math.round(sim.time)} N(${obNorth.owner}):${pN} | S(${obSouth.owner}):${pS} | enc=${enc} || E:${eL}`);
    }

    if (i % 30 === 0) {
      if (mode === 'sensible') {
        reinforce();
        stepGroupSensible('north');
        stepGroupSensible('south');
      } else {
        // Careless: send units piecemeal straight into the pocket centre without stopping at nodes
        const allP = sim.unitList.filter(
          (u) => u.side === 0 && u.alive && u.onMap && u.spec.cls !== 'mortar',
        );
        if (carelessWave === 0) {
          // First piecemeal wave: send north tanks & south IFVs straight into pocket centre
          const wave1 = allP.filter((_, idx) => idx % 2 === 0);
          orderMove(sim, wave1, pocketCenter.x, pocketCenter.z, { fast: true, aggressive: true });
          carelessWave = 1;
        } else if (carelessWave === 1 && sim.time >= 45) {
          // Second piecemeal wave: send the rest straight into pocket centre
          const idle = allP.filter(isIdle);
          if (idle.length > 0) orderMove(sim, idle, pocketCenter.x, pocketCenter.z, { fast: true, aggressive: true });
          carelessWave = 2;
        } else {
          const idle = allP.filter((u) => isIdle(u) && Math.hypot(u.x - pocketCenter.x, u.z - pocketCenter.z) > 200);
          if (idle.length > 0) orderMove(sim, idle, pocketCenter.x, pocketCenter.z, { fast: true, aggressive: true });
        }
      }
    }
  }

  const northIds = state.groupStartIds.north ?? [];
  const southIds = state.groupStartIds.south ?? [];
  const lostNorth = groupLossesCount(sim, northIds);
  const lostSouth = groupLossesCount(sim, southIds);
  const lostE = sim.sides[1].losses;
  const encObj = state.objectives.find((o) => o.id === 'encircle-pocket');
  const result = sim.winner === 0 ? 'win' : sim.winner === 1 ? 'lose' : 'timeout';
  return {
    mode,
    faction,
    seed,
    result,
    time: Math.round(sim.time),
    failReason: state.failReason,
    lostNorth,
    northTotal: northIds.length,
    lostSouth,
    southTotal: southIds.length,
    lostE,
    encircleTimer: encObj?.clearTimer ?? 0,
    sim,
    state,
  };
}
