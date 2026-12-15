import { describe, expect, it } from 'vitest';
import { MISSIONS } from '../src/rts/campaign/missions';
import { runMission, type RunResult } from './scripts/mission3';

const m3 = MISSIONS[2]!;
const SEEDS = [201, 202, 203, 204];

function summarise(label: string, runs: RunResult[]): string {
  const lines = [`== ${label} ==`];
  for (const r of runs) {
    lines.push(
      `${r.faction} s${r.seed} ${r.result.padEnd(7)} t=${String(r.time).padStart(4)} | arrived:${r.arrived}/8 trucksLost:${r.trucksLost} escortLost:${r.escortLost} enemyLost:${r.enemyLost} dronesDown:${r.dronesDown}${r.failReason ? ` (${r.failReason})` : ''}`,
    );
  }
  return lines.join('\n');
}

const yieldTick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('mission 3 balance (headless, scripted convoy escort)', () => {
  it('sensible play wins all 4 seeds per faction', async () => {
    const sensible: RunResult[] = [];
    for (const faction of ['pl', 'nato'] as const) {
      for (const seed of SEEDS) {
        sensible.push(runMission(m3, faction, seed, 'sensible'));
        await yieldTick();
      }
    }
    // eslint-disable-next-line no-console
    console.log(summarise('sensible play (recon + escort lead + stop on ambush + AA with convoy)', sensible));

    for (const faction of ['pl', 'nato'] as const) {
      const sRuns = sensible.filter((r) => r.faction === faction);
      expect(sRuns).toHaveLength(SEEDS.length);
      expect(sRuns.every((r) => r.result === 'win')).toBe(true);
    }
  }, 120000);

  it('careless play (no escort, no recon, straight through) loses >3 trucks on most seeds and fails at least once', async () => {
    const careless: RunResult[] = [];
    for (const faction of ['pl', 'nato'] as const) {
      for (const seed of SEEDS) {
        careless.push(runMission(m3, faction, seed, 'careless'));
        await yieldTick();
      }
    }
    // eslint-disable-next-line no-console
    console.log(summarise('careless play (escort held back + no recon + straight through)', careless));

    const heavyLossRuns = careless.filter((r) => r.trucksLost > 3).length;
    expect(heavyLossRuns).toBeGreaterThan(careless.length / 2);
    expect(careless.some((r) => r.result === 'lose')).toBe(true);
  }, 120000);
});
