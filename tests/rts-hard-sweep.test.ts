// Hard-difficulty sweep: the sensible scripted player on every mission at 'hard'.
// Slow (tens of minutes), so it only runs with HARD=1 (one mission: HARD=1 HARD_ONLY=4).
import { describe, expect, it } from 'vitest';
import { MISSIONS } from '../src/rts/campaign/missions';
import * as m1 from './scripts/mission1';
import * as m2 from './scripts/mission2';
import * as m3 from './scripts/mission3';
import * as m4 from './scripts/mission4';
import * as m5 from './scripts/mission5';
import * as m6 from './scripts/mission6';
import * as m7 from './scripts/mission7';

type Faction = 'pl' | 'nato';
interface AnyResult { result: string; time: number; failReason?: string; [k: string]: unknown }
const env = (globalThis as any).process.env;
const SEEDS = [201, 202, 203, 204];
const hard = { difficulty: 'hard' as const };

const RUNNERS: Array<(f: Faction, s: number) => AnyResult> = [
  (f, s) => m1.runMission(MISSIONS[0]!, f, s, hard) as unknown as AnyResult,
  (f, s) => m2.runMission(MISSIONS[1]!, f, s, 'sensible', hard) as unknown as AnyResult,
  (f, s) => m3.runMission(MISSIONS[2]!, f, s, 'sensible', hard) as unknown as AnyResult,
  (f, s) => m4.runMission(MISSIONS[3]!, f, s, 'sensible', hard) as unknown as AnyResult,
  (f, s) => m5.runMission(MISSIONS[4]!, f, s, 'sensible', hard) as unknown as AnyResult,
  (f, s) => m6.runMission(MISSIONS[5]!, f, s, 'sensible', hard) as unknown as AnyResult,
  (f, s) => m7.runMission(MISSIONS[6]!, f, s, 'sensible', hard) as unknown as AnyResult,
];

const brief = (r: AnyResult): string =>
  Object.entries(r)
    .filter(([k, v]) => !['result', 'time', 'failReason', 'faction', 'seed'].includes(k) && (typeof v === 'number' || typeof v === 'boolean'))
    .map(([k, v]) => `${k}=${typeof v === 'number' ? Math.round(v * 100) / 100 : v}`)
    .join(' ');

const yieldTick = () => new Promise<void>((r) => setTimeout(r, 0));

describe.runIf(env.HARD)('hard difficulty sweep (sensible player)', () => {
  const only = env.HARD_ONLY ? Number(env.HARD_ONLY) : 0;
  RUNNERS.forEach((run, i) => {
    const n = i + 1;
    it.runIf(!only || only === n)(`mission ${n} hard`, async () => {
      let wins = 0;
      const lines: string[] = [];
      for (const f of ['pl', 'nato'] as const) {
        for (const s of SEEDS) {
          const r = run(f, s);
          if (r.result === 'win') wins++;
          lines.push(`HARD m${n} ${f} s${s} ${r.result.padEnd(7)} t=${Math.round(r.time)} | ${brief(r)}${r.failReason ? ` (${r.failReason})` : ''}`);
          await yieldTick();
        }
      }
      // eslint-disable-next-line no-console
      console.log(lines.join('\n') + `\nHARD m${n} wins ${wins}/8`);
      expect(wins).toBeGreaterThanOrEqual(0);
    }, 3_600_000);
  });
});
