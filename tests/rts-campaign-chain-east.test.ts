import { describe, it } from 'vitest';
import { MISSIONS_EAST } from '../src/rts/campaign/missionsEast';
import { runCampaignChain, type Runners } from './scripts/chain';
import { runMission as runMission1 } from './scripts/missionR1';
import { runMission as runMission2 } from './scripts/missionR2';
import { runMission as runMission3 } from './scripts/missionR3';
import { runMission as runMission4 } from './scripts/missionR4';
import { runMission as runMission5 } from './scripts/missionR5';
import { runMission as runMission6 } from './scripts/missionR6';

const RUNNERS: Runners = {
  1: { seed: 301, run: (def, west, seed, opts) => runMission1(def, west, seed, 'sensible', opts) },
  2: { seed: 301, run: (def, west, seed, opts) => runMission2(def, west, seed, 'sensible', opts) },
  3: { seed: 301, run: (def, west, seed, opts) => runMission3(def, west, seed, 'sensible', opts) },
  4: { seed: 301, run: (def, west, seed, opts) => runMission4(def, west, seed, 'sensible', opts) },
  5: { seed: 301, run: (def, west, seed, opts) => runMission5(def, west, seed, 'sensible', opts) },
  6: { seed: 301, run: (def, west, seed, opts) => runMission6(def, west, seed, 'sensible', opts) },
};

describe('full Russian campaign (missions 1 to 6 with survivors and the enemy supplies)', () => {
  for (const west of ['pl', 'nato'] as const) {
    it(`completes all 6 missions against ${west} on normal difficulty`, async () => {
      await runCampaignChain('east', MISSIONS_EAST, RUNNERS, west);
    }, 1_800_000);
  }
});

// Slow, only with HARD=1. A lost mission may be retried twice (new seed), as a player would.
describe.runIf((globalThis as any).process.env.HARD)('full Russian campaign on hard (up to 2 retries per mission)', () => {
  for (const west of ['pl', 'nato'] as const) {
    it(`completes all 6 missions against ${west} on hard`, async () => {
      await runCampaignChain('east', MISSIONS_EAST, RUNNERS, west, 'hard', 2);
    }, 5_400_000);
  }
});
