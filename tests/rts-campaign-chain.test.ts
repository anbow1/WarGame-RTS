import { forceStrength } from '../src/rts/campaign/mission';
import { describe, expect, it } from 'vitest';
import {
  buyRefitPackage,
  commitPreMissionSnapshot,
  createNewCampaign,
  restorePreMissionSnapshot,
  infantryRefillCost,
  rearmAllUnits,
  recordMissionVictory,
  refillUnit,
  refitPackagesForMission,
  repairUnit,
  unitFloorRole,
  vehicleRepairCost,
} from '../src/rts/campaign/campaignSave';
import type { MissionState } from '../src/rts/campaign/mission';
import { MISSIONS } from '../src/rts/campaign/missions';
import type { CampaignSave, FloorRole, MissionDef, PlayerRole } from '../src/rts/campaign/types';
import { rankOf } from '../src/rts/sim/experience';
import type { Sim } from '../src/rts/sim/sim';
import { runMission as runMission1 } from './scripts/mission1';
import { runMission as runMission2 } from './scripts/mission2';
import { runMission as runMission3 } from './scripts/mission3';
import { runMission as runMission4 } from './scripts/mission4';
import { runMission as runMission5 } from './scripts/mission5';
import { runMission as runMission6 } from './scripts/mission6';
import { runMission as runMission7 } from './scripts/mission7';
import type { RunMissionOptions } from './scripts/types';

interface MissionStepResult {
  result: 'win' | 'lose' | 'timeout';
  time: number;
  failReason?: string;
  sim: Sim;
  state: MissionState;
}

const MISSION_RUNNERS: Record<
  number,
  { seed: number; run: (def: MissionDef, faction: 'pl' | 'nato', seed: number, opts: RunMissionOptions) => MissionStepResult }
> = {
  1: { seed: 201, run: (def, faction, seed, opts) => runMission1(def, faction, seed, opts) },
  2: { seed: 201, run: (def, faction, seed, opts) => runMission2(def, faction, seed, 'sensible', opts) },
  3: { seed: 201, run: (def, faction, seed, opts) => runMission3(def, faction, seed, 'sensible', opts) },
  4: { seed: 201, run: (def, faction, seed, opts) => runMission4(def, faction, seed, 'sensible', opts) },
  5: { seed: 301, run: (def, faction, seed, opts) => runMission5(def, faction, seed, 'sensible', opts) },
  6: { seed: 401, run: (def, faction, seed, opts) => runMission6(def, faction, seed, 'sensible', opts) },
  7: { seed: 701, run: (def, faction, seed, opts) => runMission7(def, faction, seed, 'sensible', opts) },
};

const ROLE_CAPS: Partial<Record<PlayerRole, number>> = {
  supply: 1,
  truck: 0,
  aaTeam: 1,
  aa: 2,
  mortar: 2,
};

function countSurvivorsByRole(camp: CampaignSave): Map<FloorRole, number> {
  const counts = new Map<FloorRole, number>();
  for (const u of camp.survivors) {
    const role = unitFloorRole(u.key);
    if (role) counts.set(role, (counts.get(role) ?? 0) + 1);
  }
  return counts;
}

function isUsefulPackage(camp: CampaignSave, nextDef: MissionDef, role: PlayerRole): boolean {
  const counts = countSurvivorsByRole(camp);
  const current = counts.get(role) ?? 0;
  const cap = ROLE_CAPS[role];
  if (cap !== undefined && current >= cap) return false;
  // Do not spend points on a support role that the next mission's minimum floor already grants for free.
  const floorNeed = nextDef.player.minFloor?.[role] ?? 0;
  if (cap !== undefined && current < floorNeed) return false;
  return true;
}

function spendPointsSensibly(camp: CampaignSave, nextDef: MissionDef | undefined): void {
  const damagedVehicles = camp.survivors
    .filter((u) => vehicleRepairCost(u) > 0)
    .sort((a, b) => vehicleRepairCost(a) - vehicleRepairCost(b));
  for (const u of damagedVehicles) {
    repairUnit(camp, u.id);
  }

  const depletedInfantry = camp.survivors
    .filter((u) => infantryRefillCost(u) > 0)
    .sort((a, b) => infantryRefillCost(a) - infantryRefillCost(b));
  for (const u of depletedInfantry) {
    refillUnit(camp, u.id);
  }

  rearmAllUnits(camp);

  if (!nextDef) return;
  const catalog = refitPackagesForMission(nextDef, camp.faction).sort((a, b) => a.cost - b.cost);
  let bought = true;
  while (bought) {
    bought = false;
    for (const item of catalog) {
      if (camp.points < item.cost) continue;
      if (!isUsefulPackage(camp, nextDef, item.role)) continue;
      if (buyRefitPackage(camp, nextDef, item.role).ok) {
        bought = true;
        break;
      }
    }
  }
}

const yieldTick = () => new Promise<void>((r) => setTimeout(r, 0));

async function runCampaignChain(faction: 'pl' | 'nato', difficulty: 'normal' | 'hard' = 'normal', retries = 0): Promise<void> {
  const camp = createNewCampaign(faction, difficulty);
  const orderedMissions = [...MISSIONS].sort((a, b) => a.index - b.index);
  let missionsWon = 0;

  for (let idx = 0; idx < orderedMissions.length; idx++) {
    const def = orderedMissions[idx]!;
    const runner = MISSION_RUNNERS[def.index];
    if (!runner) {
      expect.fail(`Missing runner for mission ${def.index} (${def.id})`);
    }

    camp.phase = 'briefing';
    commitPreMissionSnapshot(camp);

    const carriedStr = def.index > 1 ? forceStrength(camp.survivors.map((u) => u.key)) : 0;
    let r!: MissionStepResult;
    for (let attempt = 0; attempt <= retries; attempt++) {
      // a retry restarts the mission from the pre-mission checkpoint, like the game's "Powtórz misję"
      if (attempt > 0) restorePreMissionSnapshot(camp);
      r = runner.run(def, faction, runner.seed + attempt * 1000, {
        difficulty,
        setup: {
          campaign: true,
          carriedUnits: def.index > 1 ? camp.survivors : undefined,
          enemySupply: camp.enemySupply,
        },
      });
      await yieldTick();
      if (r.result === 'win') break;
      // eslint-disable-next-line no-console
      console.log(`[${faction}/${difficulty}] ${def.id} attempt ${attempt + 1} ${r.result}: ${r.state.failReason || r.failReason || 'unknown'}`);
    }

    const startUnits = r.state.startIds.length + (r.state.convoy ? r.state.convoy.truckIds.length : 0);
    const ownLost = r.sim.sides[0].losses;

    if (r.result !== 'win') {
      const failReason = r.state.failReason || r.failReason || 'unknown';
      // eslint-disable-next-line no-console
      console.log(
        `[${faction}] ${def.id} result=${r.result} time=${r.time}s lost=${ownLost}/${startUnits} survivors=${camp.survivors.length} points=${camp.points} enemySupply=${JSON.stringify(camp.enemySupply)} failReason=${failReason}`,
      );
      expect.fail(`Campaign lost for ${faction} on ${def.id} (${r.result}): ${failReason}`);
    }

    recordMissionVictory(camp, def, r.sim, r.state.objectives, r.state.startVehicleIds);
    missionsWon++;

    const promoted = camp.survivors.filter((u) => u.promoted).length;
    const ranks = [0, 0, 0];
    for (const u of camp.survivors) ranks[rankOf(u.xp)]!++;
    const nextDef = orderedMissions[idx + 1];
    spendPointsSensibly(camp, nextDef);

    // eslint-disable-next-line no-console
    console.log(
      `[${faction}${difficulty === 'hard' ? '/hard' : ''}] ${def.id} result=${r.result} time=${r.time}s lost=${ownLost}/${startUnits} survivors=${camp.survivors.length} points=${camp.points} enemySupply=${JSON.stringify(camp.enemySupply)} enemyHard=${r.state.enemyHard} carried=${carriedStr} ranks=${ranks.join('/')} promoted=${promoted}`,
    );
  }

  expect(missionsWon).toBe(7);
  expect(camp.completedMissions).toHaveLength(7);
  expect(camp.phase).toBe('complete');
}

describe('full campaign chain (missions 1 to 7 with survivor & supply carryover)', () => {
  it('completes all 7 missions for pl on normal difficulty', async () => {
    await runCampaignChain('pl');
  }, 1_800_000);

  it('completes all 7 missions for nato on normal difficulty', async () => {
    await runCampaignChain('nato');
  }, 1_800_000);
});

// Hard campaign: slow, only with HARD=1. A lost mission may be retried twice (new seed), as a player would.
describe.runIf((globalThis as any).process.env.HARD)('full campaign chain on hard (up to 2 retries per mission)', () => {
  for (const faction of ['pl', 'nato'] as const) {
    it(`completes all 7 missions for ${faction} on hard`, async () => {
      await runCampaignChain(faction, 'hard', 2);
    }, 5_400_000);
  }
});
