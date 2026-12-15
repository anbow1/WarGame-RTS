import { describe, expect, it } from 'vitest';
import { MISSIONS } from '../src/rts/campaign/missions';
import type { MissionDef } from '../src/rts/campaign/types';
import { runMission, type RunResult } from './scripts/mission1';

const m1 = MISSIONS[0]!;
const SEEDS = [201, 202, 203, 204];
/** set to true to also run the same attack without the starting AA unit (doubles the runtime) */
const COMPARE_WITHOUT_AA = false;

function summarise(label: string, runs: RunResult[]): string {
  const lines = [`== ${label} ==`];
  for (const r of runs) {
    const l0 = Object.entries(r.lost[0]).map(([k, v]) => `${k}${v}`).join(',');
    const l1 = Object.entries(r.lost[1]).map(([k, v]) => `${k}${v}`).join(',');
    const f = Object.entries(r.fire).map(([k, v]) => `${k}:${v.hits}/${v.shots}`).join(' ');
    lines.push(
      `${r.faction} s${r.seed} ${r.result.padEnd(7)} t=${r.time} | lost P[${l0}] E[${l1}] | drones L${r.drones.launched} fpv${r.drones.fpvLaunched} down${r.drones.intercepted} fpvHit${r.drones.fpvHits} | aps ${r.aps} (charges left ${r.apsLeft}) | fire ${f}`,
    );
  }
  return lines.join('\n');
}

describe('mission 1 balance (headless, scripted attack on Lipnik)', () => {
  it('a straightforward attack wins at least one seed per faction without exceptions', () => {
    const withAa = runsFor(m1);
    const text = summarise('with AA unit + shop', withAa);
    // eslint-disable-next-line no-console
    console.log(text);
    if (COMPARE_WITHOUT_AA) {
      const noAa: MissionDef = { ...m1, player: { ...m1.player, forces: m1.player.forces.filter((f) => f.role !== 'aa') } };
      // eslint-disable-next-line no-console
      console.log(summarise('baseline (no AA unit)', runsFor(noAa)));
    }
    for (const faction of ['pl', 'nato']) {
      const rs = withAa.filter((r) => r.faction === faction);
      expect(rs).toHaveLength(SEEDS.length);
      expect(rs.filter((r) => r.result === 'win').length).toBeGreaterThanOrEqual(1);
    }
  }, 240000);
});

function runsFor(def: MissionDef): RunResult[] {
  const out: RunResult[] = [];
  for (const faction of ['pl', 'nato'] as const) for (const seed of SEEDS) out.push(runMission(def, faction, seed));
  return out;
}
