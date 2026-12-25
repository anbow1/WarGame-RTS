import { describe, expect, it } from 'vitest';
import { MISSIONS_EAST } from '../src/rts/campaign/missionsEast';
import type { WestFaction } from '../src/rts/campaign/types';
import { describeRun, type EastResult } from './scripts/east';
import { runMission } from './scripts/missionR6';

const def = MISSIONS_EAST[5]!;
const yieldTick = () => new Promise<void>((r) => setTimeout(r, 0));

async function runs(west: WestFaction, seeds: number[], mode: 'sensible' | 'careless'): Promise<EastResult[]> {
  const out: EastResult[] = [];
  for (const s of seeds) {
    out.push(runMission(def, west, s, mode));
    await yieldTick();
  }
  // eslint-disable-next-line no-console
  console.log(out.map(describeRun).join('\n'));
  return out;
}

describe.each(['pl', 'nato'] as const)('Russian mission 6 balance (headless, against %s)', (west) => {
  it('the hill first, then the town from above, wins', async () => {
    const rs = await runs(west, [301, 302, 303, 304], 'sensible');
    expect(rs.filter((r) => r.result === 'win')).toHaveLength(rs.length);
  }, 600_000);

  it('driving straight into the town across the fields loses', async () => {
    const rs = await runs(west, [301, 302], 'careless');
    expect(rs.every((r) => r.result !== 'win')).toBe(true);
  }, 300_000);
});
