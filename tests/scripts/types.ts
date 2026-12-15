import type { SetupMissionOptions } from '../../src/rts/campaign/mission';
import type { CampaignDifficulty } from '../../src/rts/campaign/types';

export type Mode = 'sensible' | 'careless';

export interface RunMissionOptions {
  setup?: SetupMissionOptions;
  difficulty?: CampaignDifficulty;
}
