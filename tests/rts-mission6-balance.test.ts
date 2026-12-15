import { describe, expect, it } from 'vitest';
import { MISSIONS } from '../src/rts/campaign/missions';
import { runMission, type RunResult } from './scripts/mission6';
import type { Mode } from './scripts/types';

const m6 = MISSIONS.find((m) => m.id === 'm6-kociol')!;
const SEEDS = [401, 402, 403, 404];

function summarise(label: string, runs: RunResult[]): string {
  const lines = [`== ${label} ==`];
  for (const r of runs) {
    lines.push(
      `${r.mode} ${r.faction} s${r.seed} ${r.result.padEnd(7)} t=${String(r.time).padStart(4)} | escaped=${r.escaped} prisoners=${r.prisoners} lost=${r.lostPlayer}/${r.playerTotal} pocketLeft=${r.pocketLeft}${r.failReason ? ` (${r.failReason})` : ''}`,
    );
  }
  return lines.join('\n');
}

const yieldTick = () => new Promise<void>((r) => setTimeout(r, 0));

if ((globalThis as any).process.env.M6ONLY) {
  const [fa, sd, md] = (globalThis as any).process.env.M6ONLY.split(':');
  it('dbg', () => {
    const r = runMission(m6, fa as 'pl', Number(sd), md as Mode);
    // eslint-disable-next-line no-console
    console.log(summarise('single', [r]));
  }, 400000);
}

describe('mission 6 balance (headless, scripted pocket liquidation)', () => {
  it('sensible ring + artillery + careful advance wins all 4 seeds per faction', async () => {
    const sensible: RunResult[] = [];
    for (const faction of ['pl', 'nato'] as const) {
      for (const seed of SEEDS) {
        sensible.push(runMission(m6, faction, seed, 'sensible'));
        await yieldTick();
      }
    }
    // eslint-disable-next-line no-console
    console.log(summarise('sensible (hold ring, artillery fire missions, careful advance)', sensible));
    expect(sensible.every((r) => r.result === 'win')).toBe(true);
  }, 400000);

  it('careless (ring left open, exit abandoned) fails at least once across the 8 runs', async () => {
    const careless: RunResult[] = [];
    for (const faction of ['pl', 'nato'] as const) {
      for (const seed of SEEDS) {
        careless.push(runMission(m6, faction, seed, 'careless'));
        await yieldTick();
      }
    }
    // eslint-disable-next-line no-console
    console.log(summarise('careless (east group leaves, ring left open, no fire support)', careless));
    expect(careless.some((r) => r.result === 'lose')).toBe(true);
  }, 400000);
});
