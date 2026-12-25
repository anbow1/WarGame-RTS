import { describe, expect, it } from 'vitest';
import { MISSIONS_EAST } from '../src/rts/campaign/missionsEast';
import type { WestFaction } from '../src/rts/campaign/types';
import { describeRun, type EastResult } from './scripts/east';
import { runMission } from './scripts/missionR4';

const def = MISSIONS_EAST[3]!;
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

describe.each(['pl', 'nato'] as const)('Russian mission 4 balance (headless, against %s)', (west) => {
  it('squads in houses, tanks dug in and air defence at the back hold the town', async () => {
    const rs = await runs(west, [301, 302, 303, 304], 'sensible');
    expect(rs.filter((r) => r.result === 'win')).toHaveLength(rs.length);
  }, 300_000);

  it('driving out to meet every wave fails', async () => {
    const rs = await runs(west, [301, 302], 'careless');
    expect(rs.some((r) => r.result !== 'win')).toBe(true);
  }, 300_000);
});
