// The battle's rules: capturing objectives, victory points, command-point income, the
// reinforcement queue and the end of the battle.

import { updateMission } from '../campaign/mission';
import { missionById } from '../campaign/missions';
import { ECONOMY, type Package, type Side } from '../config';
import { packagesOf } from './armies';
import { baseIncome, hauledIncome } from './base';
import { orderMove } from './orders';
import { SIEGE, updateSiege } from './siege';
import type { Objective, Sim } from './sim';

export function updateBattle(sim: Sim, dt: number): void {
  if (sim.winner >= 0) return;
  arriveReinforcements(sim);
  sim.secondAcc += dt;
  if (sim.secondAcc < 1) return;
  sim.secondAcc -= 1;
  updateObjectives(sim);
  if (sim.mission) {
    const def = sim.mission.def ?? missionById(sim.mission.defId);
    sim.incomeAcc += 1;
    if (sim.incomeAcc >= 10) {
      sim.incomeAcc = 0;
      if (def?.player.income) sim.sides[def.playerSide].points += ECONOMY.baseIncome * (def.player.incomeScale ?? 1);
    }
    updateMission(sim);
    return;
  }
  if (sim.siege) updateSiege(sim);
  else for (const s of [0, 1] as const) sim.sides[s].victory += sim.objectives.filter((o) => o.owner === s).length;
  sim.incomeAcc += 1;
  if (sim.incomeAcc >= 10) {
    sim.incomeAcc = 0;
    for (const s of [0, 1] as const) sim.sides[s].points += incomeOf(sim, s) - hauledIncome(sim, s);
  }
  checkVictory(sim);
}

/** Command points a side gets every 10 s in a skirmish. */
export function incomeOf(sim: Sim, side: Side): number {
  if (sim.siege) return (side === sim.siege.attacker ? SIEGE.attackerIncome : sim.bases ? SIEGE.defenderIncomeBases : SIEGE.defenderIncome) + baseIncome(sim, side);
  return ECONOMY.baseIncome + ECONOMY.perObjective * sim.objectives.filter((o) => o.owner === side).length + baseIncome(sim, side);
}

/** Units that can hold ground: everything on the ground except unarmed trucks. */
function holdsGround(cls: string): boolean {
  return cls !== 'truck' && cls !== 'heli' && cls !== 'supply' && cls !== 'mortar' && cls !== 'artillery' && cls !== 'ew';
}

function updateObjectives(sim: Sim): void {
  const r = ECONOMY.captureRadius;
  for (const o of sim.objectives) {
    const present = [0, 0];
    for (const u of sim.unitList) {
      if (!u.onMap || !holdsGround(u.spec.cls)) continue;
      if (Math.hypot(u.x - o.site.x, u.z - o.site.z) < r) present[u.side]! += u.isInfantry ? 1.5 : 1;
    }
    o.contested = present[0]! > 0 && present[1]! > 0;
    searchHouses(sim, o);
    if (present[0] === 0 && present[1] === 0) continue;
    // an attack does not have to clear every last house: a crushing majority takes the place, only slower
    const crushed = sim.siege !== null && Math.max(present[0]!, present[1]!) >= SIEGE.majority * Math.min(present[0]!, present[1]!);
    if (o.contested && !crushed) continue;
    const dir = present[0]! > present[1]! ? 1 : -1;
    const strength = Math.min(1, Math.abs(present[0]! - present[1]!) / 2) * (o.contested ? 0.5 : 1);
    const before = o.owner;
    o.control = Math.max(-1, Math.min(1, o.control + (dir * strength) / ECONOMY.captureSeconds));
    if (o.control >= 1) o.owner = 0;
    else if (o.control <= -1) o.owner = 1;
    else if ((o.owner === 0 && o.control < 0) || (o.owner === 1 && o.control > 0)) o.owner = -1;
    if (o.owner !== before && o.owner >= 0) {
      sim.message(o.owner, `Zdobyto: ${o.site.name}`);
      if (before >= 0) sim.message(before, `Utracono: ${o.site.name}`);
    }
  }
}

/** A place fought over for this long (s) with no enemy in sight gets its houses searched, out to so far (m) from each unit. */
const SEARCH_AFTER_S = 45;
const SEARCH_RANGE_M = 150;
/** Squads found that way stay on the map for this long (s). */
const SEARCH_SHOWS_S = 30;

/**
 * Squads hiding in houses behind other houses could hold a town for ever against troops standing
 * next door: after a while the troops in the place find the ones near them.
 */
function searchHouses(sim: Sim, o: Objective): void {
  if (!o.contested) {
    o.searchT = undefined;
    return;
  }
  const inPlace = sim.unitList.filter((u) => u.onMap && holdsGround(u.spec.cls) && Math.hypot(u.x - o.site.x, u.z - o.site.z) < ECONOMY.captureRadius);
  const t = (o.searchT ??= [0, 0]);
  for (const s of [0, 1] as const) {
    const foes = inPlace.filter((u) => u.side !== s);
    if (foes.some((e) => e.visibleTo[s])) {
      t[s] = 0;
      continue;
    }
    if (++t[s] < SEARCH_AFTER_S) continue;
    t[s] = 0;
    const own = inPlace.filter((u) => u.side === s);
    let found = false;
    for (const e of foes) {
      if (e.garrison < 0 || !own.some((u) => Math.hypot(u.x - e.x, u.z - e.z) < SEARCH_RANGE_M)) continue;
      e.revealedUntil[s] = Math.max(e.revealedUntil[s], sim.time + SEARCH_SHOWS_S);
      found = true;
    }
    if (found) sim.message(s, `Wróg w domach: ${o.site.name}`);
  }
}

function checkVictory(sim: Sim): void {
  if (sim.winner >= 0) return;
  for (const s of [0, 1] as const) {
    const enemy = (1 - s) as Side;
    // an attack goes on while there are waves to come
    if (sim.siege?.attacker === enemy && sim.siege.wave < SIEGE.wavesS.length) continue;
    if (sim.sides[s].victory >= ECONOMY.victoryPoints) sim.winner = s;
    // an enemy with nothing left on the map and nothing on the way has lost
    const alive = sim.unitList.some((u) => u.alive && u.side === enemy && !u.haul);
    const cheapest = Math.min(...packagesOf(sim, enemy).map((p) => p.cost));
    if (!alive && sim.sides[enemy].queue.length === 0 && sim.sides[enemy].points < cheapest && sim.time > 30) sim.winner = s;
  }
}

/** Pays for a package; it arrives at the side's entry after the reinforcement delay. */
export function buyPackage(sim: Sim, side: Side, pkg: Package, entry?: number): boolean {
  const st = sim.sides[side];
  if (st.points < pkg.cost || sim.winner >= 0) return false;
  st.points -= pkg.cost;
  const e = entry ?? sim.rng.int(0, 1);
  st.queue.push({ pkg, eta: sim.time + ECONOMY.reinforceDelay, entry: e });
  return true;
}

function arriveReinforcements(sim: Sim): void {
  for (const s of [0, 1] as const) {
    const st = sim.sides[s];
    const due = st.queue.filter((q) => q.eta <= sim.time);
    if (due.length === 0) continue;
    st.queue = st.queue.filter((q) => q.eta > sim.time);
    for (const q of due) {
      const units = sim.spawnPackage(q.pkg, s, q.entry);
      sim.message(s, `Przybyły posiłki: ${q.pkg.label}`);
      const ground = units.filter((u) => !u.isAir);
      const entry = sim.map.entries.filter((e) => e.side === s)[q.entry % 2]!;
      const rally = st.rally ?? { x: entry.x + (s === 0 ? 450 : -450), z: entry.z };
      if (ground.length > 0) orderMove(sim, ground, rally.x, rally.z);
    }
  }
}
