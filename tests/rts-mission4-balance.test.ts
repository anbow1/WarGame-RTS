import { describe, expect, it } from 'vitest';
import { MISSIONS } from '../src/rts/campaign/missions';
import { runMission, type RunResult } from './scripts/mission4';
import type { Mode } from './scripts/types';

const m4 = MISSIONS[3]!;
const SEEDS = [201, 202, 203, 204];

function summarise(label: string, runs: RunResult[]): string {
  const lines = [`== ${label} ==`];
  for (const r of runs) {
    lines.push(
      `${r.faction} s${r.seed} ${r.result.padEnd(7)} t=${String(r.time).padStart(4)} | depots:${r.mainDestroyed}/2 cache:${r.cacheDestroyed ? 1 : 0} | lost P:${r.lostP} E:${r.lostE} | apache:${r.apacheUsed} lost:${r.apacheLost}${r.failReason ? ` (${r.failReason})` : ''}`,
    );
  }
  return lines.join('\n');
}

const yieldTick = () => new Promise<void>((r) => setTimeout(r, 0));

if ((globalThis as any).process.env.M4ONLY) {
  const [fa, sd, md] = (globalThis as any).process.env.M4ONLY.split(':');
  it('dbg', () => {
    const r = runMission(m4, fa as 'pl', Number(sd), md as Mode);
    console.log(JSON.stringify({ ...r, sim: undefined, state: undefined }));
  }, 300000);
}
describe('mission 4 balance (headless, scripted depot raids)', () => {
  it('sensible raid wins all 4 seeds per faction', async () => {
    const sensible: RunResult[] = [];
    for (const faction of ['pl', 'nato'] as const) {
      for (const seed of SEEDS) {
        sensible.push(runMission(m4, faction, seed, 'sensible'));
        await yieldTick();
      }
    }
    // eslint-disable-next-line no-console
    console.log(summarise('sensible raid (recon + standoff AA/guard kill + Apache after AA dead + both depots)', sensible));

    expect(sensible.every((r) => r.result === 'win')).toBe(true);
    // one depot wins; both is the bonus objective, a careful raid should get it in most runs
    expect(sensible.filter((r) => r.mainDestroyed === 2).length).toBeGreaterThanOrEqual(4);
    expect(sensible.every((r) => r.lostP <= 5)).toBe(true);
  }, 300000);

  it('careless raid fails at least once across the 8 runs', async () => {
    const careless: RunResult[] = [];
    for (const faction of ['pl', 'nato'] as const) {
      for (const seed of SEEDS) {
        careless.push(runMission(m4, faction, seed, 'careless'));
        await yieldTick();
      }
    }
    // eslint-disable-next-line no-console
    console.log(summarise('careless raid (all drive down road into Rudnik + immediate Apache onto Pancyr)', careless));

    expect(careless.some((r) => r.result === 'lose')).toBe(true);
  }, 300000);
});
