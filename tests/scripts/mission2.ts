import { CAMPAIGN_LAYOUT } from '../../src/rts/campaign/campaignMap';
import { type MissionState, setupMission } from '../../src/rts/campaign/mission';
import { campaignAiDifficulty } from '../../src/rts/campaign/missionUi';
import { PLAYER_PKG } from '../../src/rts/campaign/roles';
import type { MissionDef } from '../../src/rts/campaign/types';
import { PACKAGES } from '../../src/rts/config';
import { COVER, GameMap } from '../../src/rts/map/gameMap';
import { AiCommander } from '../../src/rts/sim/ai';
import { buyPackage } from '../../src/rts/sim/battle';
import { buildingCapacity, canGarrison } from '../../src/rts/sim/garrison';
import { orderFireMission, orderGarrison, orderMove, unloadNow } from '../../src/rts/sim/orders';
import { Sim } from '../../src/rts/sim/sim';
import type { Unit } from '../../src/rts/sim/unit';
import type { Mode, RunMissionOptions } from './types';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const SECONDS = 1205;

export interface RunResult {
  mode: Mode;
  faction: 'pl' | 'nato';
  seed: number;
  result: 'win' | 'lose' | 'timeout';
  time: number;
  failReason: string;
  lostP: number;
  lostE: number;
  dugInPeak: number;
  buildingsOk: boolean;
  sim: Sim;
  state: MissionState;
}

function findEastTreeLineSpots(cx: number, cz: number, count: number): { x: number; z: number }[] {
  const spots: { x: number; z: number; score: number }[] = [];
  for (let dx = -120; dx <= 380; dx += 32) {
    for (let dz = -420; dz <= 420; dz += 32) {
      const x = cx + dx;
      const z = cz + dz;
      const c = map.coverAt(x, z);
      if (c === COVER.WATER || c === COVER.SHALLOW || map.buildingHeightAt(x, z) > 0) continue;
      const infCov = map.infantryCoverAt(x, z);
      if (c !== COVER.FOREST && infCov < 0.2) continue;
      // Prefer tree-line positions on the east side with good eastern view
      const eastScore = dx * 0.6 + (c === COVER.FOREST ? 120 : 60) - Math.abs(dz) * 0.25;
      spots.push({ x, z, score: eastScore });
    }
  }
  spots.sort((a, b) => b.score - a.score);
  const picked: { x: number; z: number }[] = [];
  for (const s of spots) {
    if (picked.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < 42)) continue;
    picked.push({ x: s.x, z: s.z });
    if (picked.length >= count) break;
  }
  return picked;
}

function pickEastBuildings(cx: number, cz: number, count: number): number[] {
  const list: { bi: number; score: number }[] = [];
  map.buildings.forEach((b, bi) => {
    const d = Math.hypot(b.x - (cx + 120), b.z - cz);
    if (d > 240) return;
    const cap = buildingCapacity(b.kind);
    const score = (b.x - cx) * 0.4 + Math.min(b.h, 9) * 8 + cap * 15 - Math.abs(b.z - cz) * 0.1;
    list.push({ bi, score });
  });
  list.sort((a, b) => b.score - a.score);
  return list.slice(0, count).map((x) => x.bi);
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
  const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;
  const eastSpots = findEastTreeLineSpots(lipnik.x, lipnik.z, 10);
  const eastBldgs = pickEastBuildings(lipnik.x, lipnik.z, 6);

  let dugInPeak = 0;
  let handledReinforcements = false;
  let nextCarelessMove = 0;
  let mortarShiftDir = 1;

  if (mode === 'sensible') {
    const aaPkgId = PLAYER_PKG.aaTeam[faction];
    const aaPkg = PACKAGES.find((p) => p.id === aaPkgId);
    if (aaPkg) buyPackage(sim, 0, aaPkg, 1);

    // Unload IFV infantry at start and garrison east-edge buildings
    const ifvs = sim.unitList.filter((u) => u.side === 0 && u.spec.cls === 'ifv' && u.passengers.length > 0);
    for (const ifv of ifvs) unloadNow(sim, ifv);
    const squads = sim.unitList.filter((u) => u.side === 0 && u.isInfantry && canGarrison(u));
    squads.forEach((sq, idx) => {
      const bi = eastBldgs[idx % Math.max(1, eastBldgs.length)];
      if (bi !== undefined) orderGarrison(sim, [sq], bi);
    });

    // Position tanks and IFVs in east tree-line cover, then stand still to dig in
    const armour = sim.unitList.filter((u) => u.side === 0 && (u.spec.cls === 'tank' || u.spec.cls === 'ifv'));
    armour.forEach((u, idx) => {
      const sp = eastSpots[idx % Math.max(1, eastSpots.length)];
      if (sp) orderMove(sim, [u], sp.x, sp.z, { aggressive: true });
      else orderMove(sim, [u], lipnik.x + 180, lipnik.z + (idx - 2) * 55, { aggressive: true });
    });

    // Bring supply closer to the east line, then halt; move mortar back to a safe standoff position west of Lipnik
    const sup = sim.unitList.filter((u) => u.side === 0 && u.spec.cls === 'supply');
    if (sup.length > 0) orderMove(sim, sup, lipnik.x + 40, lipnik.z);
    const mortar = sim.unitList.filter((u) => u.side === 0 && u.spec.cls === 'mortar');
    if (mortar.length > 0) orderMove(sim, mortar, lipnik.x - 650, lipnik.z);
  } else {
    // Careless defence: push everyone into the open east field, no garrison, keep moving so never dug in
    const allCombat = sim.unitList.filter((u) => u.side === 0 && u.onMap && u.spec.cls !== 'supply');
    orderMove(sim, allCombat, lipnik.x + 560, lipnik.z, { aggressive: true, fast: true });
    nextCarelessMove = 25;
  }

  const ticks = SECONDS * 30;
  for (let i = 0; i < ticks && sim.winner < 0; i++) {
    sim.step();
    enemyAi.update(sim);
    sim.events.length = 0;

    if (i % 30 === 0) {
      const dugNow = sim.unitList.filter((u) => u.side === 0 && u.alive && u.dugIn).length;
      if (dugNow > dugInPeak) dugInPeak = dugNow;

      if (mode === 'sensible') {
        // Sensible mortar play: give fire missions against spotted enemies east of Lipnik and shoot-and-move
        for (const m of sim.unitList) {
          if (m.side !== 0 || !m.alive || !m.onMap || m.spec.cls !== 'mortar') continue;
          const w = m.weapons[0];
          if (!w || m.orders.length > 0 || m.path || w.burstLeft > 0) continue;
          if (sim.time < m.revealedUntil[1]) {
            orderMove(sim, [m], lipnik.x - 650, lipnik.z + mortarShiftDir * 180);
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
              return !sim.unitList.some((f) => f.side === 0 && f.onMap && f.alive && Math.hypot(f.x - e.x, f.z - e.z) < 120);
            })
            .sort((a, b) => (b.isInfantry ? 2 : 1) - (a.isInfantry ? 2 : 1))[0];
          if (target) orderFireMission(sim, [m], target.x, target.z, false, 1);
        }
        // Deploy minute-12 reinforcements to east Lipnik defence
        if (!handledReinforcements && sim.time >= 725) {
          const reinf = sim.unitList.filter((u) => u.side === 0 && u.alive && !state.startIds.includes(u.id));
          if (reinf.length > 0) {
            handledReinforcements = true;
            const vehs = reinf.filter((u) => !u.isInfantry && u.onMap);
            vehs.forEach((u, idx) => {
              const sp = eastSpots[(idx + 5) % Math.max(1, eastSpots.length)];
              orderMove(sim, [u], sp ? sp.x : lipnik.x + 140, sp ? sp.z : lipnik.z + (idx - 0.5) * 80, { aggressive: true });
            });
            const foot = reinf.filter((u) => u.isInfantry && u.onMap && u.garrison < 0);
            foot.forEach((sq, idx) => {
              const bi = eastBldgs[(idx + 2) % Math.max(1, eastBldgs.length)];
              if (bi !== undefined && sim.buildingOccupants(bi).length < buildingCapacity(map.buildings[bi]!.kind) && !sim.isBuildingWrecked(bi)) {
                orderGarrison(sim, [sq], bi);
              } else {
                orderMove(sim, [sq], lipnik.x + 100, lipnik.z + (idx - 0.5) * 60, { aggressive: true });
              }
            });
          }
        }
        // Unload reinforcement IFV passengers once they near Lipnik
        if (handledReinforcements) {
          for (const u of sim.unitList) {
            if (u.side === 0 && u.onMap && u.passengers.length > 0 && Math.hypot(u.x - lipnik.x, u.z - lipnik.z) < 350) {
              const pax = [...u.passengers];
              unloadNow(sim, u);
              pax.forEach((pid, idx) => {
                const sq = sim.units.get(pid);
                if (!sq || !sq.alive) return;
                const bi = eastBldgs.find(
                  (b) => !sim.isBuildingWrecked(b) && sim.buildingOccupants(b).length < buildingCapacity(map.buildings[b]!.kind),
                );
                if (bi !== undefined) orderGarrison(sim, [sq], bi);
                else orderMove(sim, [sq], lipnik.x + 120, lipnik.z + (idx - 0.5) * 50, { aggressive: true });
              });
            }
          }
        }
      } else if (sim.time >= nextCarelessMove) {
        nextCarelessMove = sim.time + 45;
        const moving: Unit[] = sim.unitList.filter((u) => u.side === 0 && u.onMap && u.alive);
        if (moving.length > 0) {
          const swing = (Math.floor(sim.time / 45) % 2 === 0 ? 1 : -1) * 240;
          orderMove(sim, moving, lipnik.x + 620, lipnik.z + swing, { fast: true });
        }
      }
    }
  }

  const lostP = sim.unitList.filter((u) => u.side === 0 && !u.alive).length;
  const lostE = sim.unitList.filter((u) => u.side === 1 && !u.alive).length;
  const bldgObj = state.objectives.find((o) => o.id === 'buildings-east');
  const buildingsOk = bldgObj?.status !== 'failed';
  const result = sim.winner === 0 ? 'win' : sim.winner === 1 ? 'lose' : 'timeout';
  return {
    mode,
    faction,
    seed,
    result,
    time: Math.round(sim.time),
    failReason: state.failReason,
    lostP,
    lostE,
    dugInPeak,
    buildingsOk,
    sim,
    state,
  };
}
