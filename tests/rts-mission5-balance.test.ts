import { describe, expect, it } from 'vitest';
import { MISSIONS } from '../src/rts/campaign/missions';
import { runMission, type RunResult } from './scripts/mission5';
import type { Mode } from './scripts/types';

const m5 = MISSIONS.find((m) => m.id === 'm5-okrazenie')!;
const SEEDS = [301, 302, 303, 304];

function summarise(label: string, runs: RunResult[]): string {
  const lines = [`== ${label} ==`];
  for (const r of runs) {
    lines.push(
      `${r.faction} s${r.seed} ${r.result.padEnd(7)} t=${String(r.time).padStart(4)} | N:${r.lostNorth}/${r.northTotal} S:${r.lostSouth}/${r.southTotal} E:${r.lostE} | enc=${r.encircleTimer}s${r.failReason ? ` (${r.failReason})` : ''}`,
    );
  }
  return lines.join('\n');
}

const yieldTick = () => new Promise<void>((r) => setTimeout(r, 0));

if ((globalThis as any).process.env.M5ONLY) {
  const [fa, sd, md] = (globalThis as any).process.env.M5ONLY.split(':');
  it('dbg', () => {
    const r = runMission(m5, fa as 'pl', Number(sd), md as Mode);
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ ...r, sim: undefined, state: undefined }));
  }, 400000);
}

describe('mission 5 balance (headless, scripted encirclement)', () => {
  it('sensible encirclement wins all 4 seeds per faction', async () => {
    const sensible: RunResult[] = [];
    for (const faction of ['pl', 'nato'] as const) {
      for (const seed of SEEDS) {
        sensible.push(runMission(m5, faction, seed, 'sensible'));
        await yieldTick();
      }
    }
    // eslint-disable-next-line no-console
    console.log(summarise('sensible encirclement (two-prong node capture + tight hold + mortar support)', sensible));

    expect(sensible.every((r) => r.result === 'win')).toBe(true);
  }, 400000);

  it('careless pocket rush fails at least once across the 8 runs', async () => {
    const careless: RunResult[] = [];
    for (const faction of ['pl', 'nato'] as const) {
      for (const seed of SEEDS) {
        careless.push(runMission(m5, faction, seed, 'careless'));
        await yieldTick();
      }
    }
    // eslint-disable-next-line no-console
    console.log(summarise('careless rush (piecemeal straight into pocket centre)', careless));

    expect(careless.some((r) => r.result === 'lose')).toBe(true);
  }, 400000);
});
