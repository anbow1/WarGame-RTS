import { vi } from 'vitest';
import { wholeCampaign } from './officeDesk';

// writing down the same map thirty times would take most of the test
vi.mock('../src/rts/most/map', async (real) => ({ ...(await real<object>()), encodeMap: () => new Uint8Array(4) }));

wholeCampaign('west');
