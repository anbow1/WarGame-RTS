import { describe, it } from 'vitest';
import { MISSIONS } from '../src/rts/campaign/missions';
import { runCampaignChain, type Runners } from './scripts/chain';
import { runMission as runMission1 } from './scripts/mission1';
import { runMission as runMission2 } from './scripts/mission2';
import { runMission as runMission3 } from './scripts/mission3';
import { runMission as runMission4 } from './scripts/mission4';
import { runMission as runMission5 } from './scripts/mission5';
import { runMission as runMission6 } from './scripts/mission6';
import { runMission as runMission7 } from './scripts/mission7';

const RUNNERS: Runners = {
  1: { seed: 201, run: (def, faction, seed, opts) => runMission1(def, faction, seed, opts) },
  2: { seed: 201, run: (def, faction, seed, opts) => runMission2(def, faction, seed, 'sensible', opts) },
  3: { seed: 201, run: (def, faction, seed, opts) => runMission3(def, faction, seed, 'sensible', opts) },
  4: { seed: 201, run: (def, faction, seed, opts) => runMission4(def, faction, seed, 'sensible', opts) },
  5: { seed: 301, run: (def, faction, seed, opts) => runMission5(def, faction, seed, 'sensible', opts) },
  6: { seed: 401, run: (def, faction, seed, opts) => runMission6(def, faction, seed, 'sensible', opts) },
  7: { seed: 701, run: (def, faction, seed, opts) => runMission7(def, faction, seed, 'sensible', opts) },
};

describe('full campaign chain (missions 1 to 7 with survivor & supply carryover)', () => {
  it('completes all 7 missions for pl on normal difficulty', async () => {
    await runCampaignChain('west', MISSIONS, RUNNERS, 'pl');
  }, 1_800_000);

  it('completes all 7 missions for nato on normal difficulty', async () => {
    await runCampaignChain('west', MISSIONS, RUNNERS, 'nato');
  }, 1_800_000);
});

// Hard campaign: slow, only with HARD=1. A lost mission may be retried twice (new seed), as a player would.
describe.runIf((globalThis as any).process.env.HARD)('full campaign chain on hard (up to 2 retries per mission)', () => {
  for (const faction of ['pl', 'nato'] as const) {
    it(`completes all 7 missions for ${faction} on hard`, async () => {
      await runCampaignChain('west', MISSIONS, RUNNERS, faction, 'hard', 2);
    }, 5_400_000);
  }
});
