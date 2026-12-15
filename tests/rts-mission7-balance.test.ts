import { describe, expect, it } from 'vitest';
import { MISSIONS } from '../src/rts/campaign/missions';
import { runMission, type RunResult } from './scripts/mission7';
import type { Mode } from './scripts/types';

const m7 = MISSIONS.find((m) => m.id === 'm7-mostki')!;
const SEEDS = [701, 702, 703, 704];

function summarise(label: string, runs: RunResult[]): string {
  const lines = [`== ${label} ==`];
  for (const r of runs) {
    lines.push(
      `${r.mode} ${r.faction} s${r.seed} ${r.result.padEnd(7)} t=${String(r.time).padStart(4)} ph2=${r.phase2At} bridge=${r.bridgeHp} lost=${r.lostPlayer}/${r.playerTotal}${r.failReason ? ` (${r.failReason})` : ''}`,
    );
  }
  return lines.join('\n');
}

const yieldTick = () => new Promise<void>((r) => setTimeout(r, 0));

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

if (env.M7ONLY) {
  const [fa, sd, md] = env.M7ONLY.split(':');
  it('dbg', () => {
    const r = runMission(m7, fa as 'pl', Number(sd), md as Mode);
    // eslint-disable-next-line no-console
    console.log(summarise('single', [r]));
  }, 600000);
} else {
  describe('mission 7 balance (headless, scripted clear and bridge defence)', () => {
    it('sensible assault then east-bank screen wins all 4 seeds per faction', async () => {
      const runs: RunResult[] = [];
      for (const faction of ['pl', 'nato'] as const) {
        for (const seed of SEEDS) {
          runs.push(runMission(m7, faction, seed, 'sensible'));
          await yieldTick();
        }
      }
      // eslint-disable-next-line no-console
      console.log(summarise('sensible (clear west bank first, screen east of the bridge, jets on waves)', runs));
      expect(runs.every((r) => r.result === 'win')).toBe(true);
    }, 900000);

    it('careless (everything parked on the bridge) fails at least once across the 8 runs', async () => {
      const runs: RunResult[] = [];
      for (const faction of ['pl', 'nato'] as const) {
        for (const seed of SEEDS) {
          runs.push(runMission(m7, faction, seed, 'careless'));
          await yieldTick();
        }
      }
      // eslint-disable-next-line no-console
      console.log(summarise('careless (column onto the bridge, no fire support)', runs));
      expect(runs.some((r) => r.result === 'lose')).toBe(true);
    }, 900000);
  });
}
