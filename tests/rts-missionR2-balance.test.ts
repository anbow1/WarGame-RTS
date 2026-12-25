import { describe, expect, it } from 'vitest';
import { MISSIONS_EAST } from '../src/rts/campaign/missionsEast';
import type { WestFaction } from '../src/rts/campaign/types';
import { describeRun, type EastResult } from './scripts/east';
import { runMission } from './scripts/missionR2';

const def = MISSIONS_EAST[1]!;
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

describe.each(['pl', 'nato'] as const)('Russian mission 2 balance (headless, against %s)', (west) => {
  it('a hidden approach finds and destroys the guns', async () => {
    const rs = await runs(west, [301, 302, 303, 304], 'sensible');
    expect(rs.filter((r) => r.result === 'win')).toHaveLength(rs.length);
  }, 300_000);

  it('halting on the watched road fails', async () => {
    const rs = await runs(west, [301, 302], 'careless');
    expect(rs.some((r) => r.result !== 'win')).toBe(true);
  }, 300_000);
});
