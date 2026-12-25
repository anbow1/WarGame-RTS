import { describe, expect, it } from 'vitest';
import { MISSIONS } from '../src/rts/campaign/missions';
import { runMission, type RunResult } from './scripts/mission2';

const m2 = MISSIONS[1]!;
const SEEDS = [201, 202, 203, 204];

function summarise(label: string, runs: RunResult[]): string {
  const lines = [`== ${label} ==`];
  for (const r of runs) {
    lines.push(
      `${r.faction} s${r.seed} ${r.result.padEnd(7)} t=${String(r.time).padStart(4)} | lost P:${r.lostP} E:${r.lostE} | dugInPeak:${r.dugInPeak} bldgsOk:${r.buildingsOk}${r.failReason ? ` (${r.failReason})` : ''}`,
    );
  }
  return lines.join('\n');
}

const yieldTick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('mission 2 balance (headless, scripted defence of Lipnik)', () => {
  it('sensible defence wins all 4 seeds per faction', async () => {
    const sensible: RunResult[] = [];
    for (const faction of ['pl', 'nato'] as const) {
      for (const seed of SEEDS) {
        sensible.push(runMission(m2, faction, seed, 'sensible'));
        await yieldTick();
      }
    }
    // eslint-disable-next-line no-console
    console.log(summarise('sensible defence (east cover + garrison + dig-in + reinforcements)', sensible));

    for (const faction of ['pl', 'nato'] as const) {
      const sRuns = sensible.filter((r) => r.faction === faction);
      expect(sRuns).toHaveLength(SEEDS.length);
      expect(sRuns.every((r) => r.result === 'win')).toBe(true);
    }
  }, 300000);

  it('careless defence loses at least once across 4 seeds per faction', async () => {
    const careless: RunResult[] = [];
    for (const faction of ['pl', 'nato'] as const) {
      for (const seed of SEEDS) {
        careless.push(runMission(m2, faction, seed, 'careless'));
        await yieldTick();
      }
    }
    // eslint-disable-next-line no-console
    console.log(summarise('careless defence (open east field + moving + no garrison)', careless));

    expect(careless.some((r) => r.result === 'lose')).toBe(true);
  }, 300000);
});
