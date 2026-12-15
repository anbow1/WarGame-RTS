import { CAMPAIGN_LAYOUT } from '../../src/rts/campaign/campaignMap';
import { type MissionState, setupMission } from '../../src/rts/campaign/mission';
import { campaignAiDifficulty } from '../../src/rts/campaign/missionUi';
import type { MissionDef } from '../../src/rts/campaign/types';
import { GameMap } from '../../src/rts/map/gameMap';
import { AiCommander } from '../../src/rts/sim/ai';
import { orderFireMission, orderMove } from '../../src/rts/sim/orders';
import { Sim } from '../../src/rts/sim/sim';
import type { RunMissionOptions } from './types';

const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const SECONDS = 1800;
const ATTACK_AT = 150;
const MOP_UP_AT = 330;

export interface RunResult {
  faction: string;
  seed: number;
  result: 'win' | 'lose' | 'timeout';
  time: number;
  lost: [Record<string, number>, Record<string, number>];
  drones: { launched: number; fpvLaunched: number; intercepted: number; fpvHits: number };
  fire: Record<string, { shots: number; hits: number }>;
  /** ASOP interceptions: [on the player's tanks, total] */
  aps: number;
  apsLeft: number;
  sim: Sim;
  state: MissionState;
}

export function runMission(
  def: MissionDef,
  faction: 'pl' | 'nato',
  seed: number,
  opts?: RunMissionOptions,
): RunResult {
  const difficulty = opts?.difficulty ?? 'normal';
  const sim = new Sim(map, seed, [faction, def.enemy.faction], def);
  const state = setupMission(sim, def, faction, difficulty, opts?.setup);
  const enemyAi = new AiCommander(1, campaignAiDifficulty(difficulty), {
    posture: def.enemy.posture,
    buy: def.enemy.buy,
    defendSites: def.enemy.defendSites,
  });
  const lipnik = map.settlements.find((s) => s.name === 'Lipnik')!;
  const all = sim.unitList.map((u) => ({ u, side: u.side, cls: u.spec.cls }));

  // NO_APS=1 reruns the level as it was before active protection (no charges)
  if ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.NO_APS) {
    for (const u of sim.unitList) u.apsLeft = 0;
  }
  let aps = 0;
  const seen = new Map<number, { kind: string; side: number; shotDown: boolean }>();
  // Scripted competent attack: gather the column 700 m short of Lipnik, then advance together.
  const combat = () =>
    sim.unitList.filter(
      (u) => u.side === 0 && u.onMap && u.alive && u.carrierId < 0 && u.spec.cls !== 'mortar' && u.spec.cls !== 'supply',
    );
  orderMove(sim, combat(), lipnik.x - 700, lipnik.z, { aggressive: true });
  let nextOrderAt = 0;
  let mortarShiftDir = 1;
  const ticks = SECONDS * 30;
  for (let i = 0; i < ticks && sim.winner < 0; i++) {
    sim.step();
    enemyAi.update(sim);
    for (const e of sim.events) if (e.t === 'aps') aps++;
    sim.events.length = 0;
    if (i % 30 === 0) {
      // Sensible mortar play: order fire missions onto spotted enemies (clear of friendlies), then shoot-and-move
      for (const m of sim.unitList) {
        if (m.side !== 0 || !m.alive || !m.onMap || m.spec.cls !== 'mortar') continue;
        const w = m.weapons[0];
        if (!w || m.orders.length > 0 || m.path || w.burstLeft > 0) continue;
        if (sim.time < m.revealedUntil[1]) {
          orderMove(sim, [m], m.x, m.z + mortarShiftDir * 140);
          mortarShiftDir *= -1;
          continue;
        }
        if (w.ammo <= 0 || w.cooldown > 0) continue;
        const minR = w.spec.minRange ?? 400;
        const target = sim.unitList
          .filter((e) => {
            if (e.side !== 1 || !e.alive || !e.onMap || e.isAir || !e.visibleTo[0]) return false;
            const d = Math.hypot(e.x - m.x, e.z - m.z);
            if (d < minR || d > w.spec.range * 0.95) return false;
            return !sim.unitList.some(
              (f) => f.side === 0 && f.onMap && f.alive && Math.hypot(f.x - e.x, f.z - e.z) < 90,
            );
          })
          .sort((a, b) => {
            const val = (u: typeof a) =>
              u.isInfantry ? 10 : u.spec.cls === 'mortar' ? 9 : u.spec.cls === 'ifv' ? 6 : 2;
            return val(b) - val(a);
          })[0];
        if (target) orderFireMission(sim, [m], target.x, target.z, false, 1);
      }
    }
    if (sim.time >= ATTACK_AT && sim.time >= nextOrderAt) {
      // the player keeps pushing survivors into the town centre
      nextOrderAt = sim.time + 45;
      const cs = combat();
      const foes = sim.unitList.filter((u) => u.side === 1 && u.alive && u.onMap && !u.isAir);
      if (sim.time > MOP_UP_AT && cs.length > 0 && foes.length > 0) {
        // mop up: every survivor goes for the enemy unit nearest to the column
        const cx = cs.reduce((a, u) => a + u.x, 0) / cs.length;
        const cz = cs.reduce((a, u) => a + u.z, 0) / cs.length;
        foes.sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
        orderMove(sim, cs, foes[0]!.x, foes[0]!.z, { aggressive: true });
      } else {
        orderMove(sim, cs, lipnik.x, lipnik.z, { aggressive: true });
      }
    }
    for (const d of sim.drones) seen.set(d.id, { kind: d.kind, side: d.side, shotDown: d.shotDown });
    // no fighting units left on the player's side: the attack is over
    if (
      i % 150 === 0 &&
      !sim.unitList.some((u) => u.side === 0 && u.alive && ['tank', 'ifv', 'infantry', 'aa'].includes(u.spec.cls))
    ) {
      break;
    }
  }

  const lost: RunResult['lost'] = [{}, {}];
  for (const a of all) {
    if (a.u.alive) continue;
    lost[a.side]![a.cls] = (lost[a.side]![a.cls] ?? 0) + 1;
  }
  let fpvLaunched = 0;
  let intercepted = 0;
  let fpvHits = 0;
  for (const d of seen.values()) {
    if (d.kind === 'fpv') fpvLaunched++;
    if (d.shotDown) intercepted++;
    else if (d.kind === 'fpv') fpvHits++;
  }
  const result = sim.winner === 0 ? 'win' : sim.winner === 1 || sim.time < SECONDS - 1 ? 'lose' : 'timeout';
  return {
    faction,
    seed,
    result,
    time: Math.round(sim.time),
    lost,
    drones: { launched: seen.size, fpvLaunched, intercepted, fpvHits },
    fire: JSON.parse(JSON.stringify(sim.droneFire)),
    aps,
    apsLeft: sim.unitList.filter((u) => u.alive).reduce((a, u) => a + u.apsLeft, 0),
    sim,
    state,
  };
}
