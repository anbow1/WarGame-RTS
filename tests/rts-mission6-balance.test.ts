import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { setupMission } from '../src/rts/campaign/mission';
import { MISSIONS } from '../src/rts/campaign/missions';
import type { MissionDef } from '../src/rts/campaign/types';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { callReconMission, launchReconDrone } from '../src/rts/sim/drones';
import { orderFireMission, orderMove, unloadNow } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';

const m6 = MISSIONS.find((m) => m.id === 'm6-kociol')!;
const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const SEEDS = [401, 402, 403, 404];
const SECONDS = 2405;

type Mode = 'sensible' | 'careless';
type Grp = 'north' | 'south' | 'east';

interface RunResult {
  mode: Mode;
  faction: 'pl' | 'nato';
  seed: number;
  result: 'win' | 'lose' | 'timeout';
  time: number;
  failReason: string;
  escaped: number;
  prisoners: number;
  lostPlayer: number;
  playerTotal: number;
  pocketLeft: number;
}

const dbg = (globalThis as any).process?.env?.M6DBG === '1';

function runMission(def: MissionDef, faction: 'pl' | 'nato', seed: number, mode: Mode): RunResult {
  const sim = new Sim(map, seed, [faction, def.enemy.faction], def);
  const state = setupMission(sim, def, faction);
  const enemyAi = new AiCommander(1, 1, {
    posture: def.enemy.posture,
    buy: def.enemy.buy,
    defendSites: def.enemy.defendSites,
  });

  const mostki = map.settlements.find((s) => s.name === 'Mostki')!;
  const centre = { x: mostki.x - 450, z: mostki.z };
  const R = def.breakout!.ringRadius;

  const isIdle = (u: Unit) => u.orders.length === 0 && !u.path;
  const mine = (g: Grp) => sim.unitList.filter((u) => u.side === 0 && u.alive && u.onMap && u.missionGroup === g);
  const pocketUnits = () =>
    sim.unitList.filter((u) => u.side === 1 && u.alive && u.onMap && !u.isAir && u.missionGroup === 'pocket');

  // Ring spots (angle: 0 = +z north, pi/2 = +x east), each group holds one sector of the ring.
  const ringSpot = (deg: number, r = R) => ({
    x: centre.x + Math.sin((deg * Math.PI) / 180) * r,
    z: centre.z + Math.cos((deg * Math.PI) / 180) * r,
  });
  const holdAngle: Record<Grp, number> = { north: 30, south: 150, east: 90 };
  const advAngle: Record<Grp, number> = { north: 20, south: 160, east: 90 };

  let reconLaunched = false;
  let advanceAt = -1;
  let shiftDir = 1;

  const stepGroup = (g: Grp, advance: boolean) => {
    const units = mine(g);
    if (units.length === 0) return;
    const tanks = units.filter((u) => u.spec.cls === 'tank');
    const ifvs = units.filter((u) => u.spec.cls === 'ifv');
    const infs = units.filter((u) => u.isInfantry);
    const others = units.filter((u) => u.spec.cls === 'aa' || u.spec.cls === 'mortar');

    const r = advance ? Math.max(350, R - (sim.time - advanceAt) * 1.2) : R;
    const ang = advance ? advAngle[g] : holdAngle[g];
    const spot = ringSpot(ang, r);
    const back = ringSpot(ang, r + 90);
    const idleT = tanks.filter((u) => isIdle(u) && Math.hypot(u.x - spot.x, u.z - spot.z) > 90);
    if (idleT.length > 0) orderMove(sim, idleT, spot.x, spot.z, { fast: true, aggressive: true });
    const idleI = ifvs.filter((u) => isIdle(u) && Math.hypot(u.x - back.x, u.z - back.z) > 90);
    if (idleI.length > 0) orderMove(sim, idleI, back.x, back.z, { fast: true, aggressive: true });
    for (const v of ifvs) {
      if (v.passengers.length > 0 && Math.hypot(v.x - centre.x, v.z - centre.z) <= (advance ? 1000 : 1200) && isIdle(v)) {
        unloadNow(sim, v);
      }
    }
    const idleInf = infs.filter((u) => isIdle(u) && Math.hypot(u.x - spot.x, u.z - spot.z) > 100);
    if (idleInf.length > 0) orderMove(sim, idleInf, spot.x, spot.z, { aggressive: true });
    const idleO = others.filter((u) => isIdle(u) && Math.hypot(u.x - back.x, u.z - back.z) > 150);
    if (idleO.length > 0) orderMove(sim, idleO, back.x, back.z, { fast: true, aggressive: false });
    for (const sq of infs) {
      if (sq.onMap && sq.reconDrones > 0 && sim.time > 20) launchReconDrone(sim, sq, centre.x, centre.z);
    }
  };

  const stepArtillery = () => {
    const guns = sim.unitList.filter((u) => u.side === 0 && u.alive && u.onMap && u.spec.cls === 'artillery');
    const seen = pocketUnits().filter((e) => e.visibleTo[0]);
    for (const a of guns) {
      a.holdFire = false;
      const w = a.weapons[0];
      if (!w || !isIdle(a) || w.burstLeft > 0) continue;
      if (sim.time < a.revealedUntil[1]) {
        orderMove(sim, [a], a.x, a.z + shiftDir * 120);
        shiftDir *= -1;
        continue;
      }
      if (w.ammo <= 0 || w.cooldown > 0) continue;
      const minR = w.spec.minRange ?? 400;
      const maxR = w.spec.range * 0.95;
      const foe = seen
        .filter((e) => {
          const d = Math.hypot(e.x - a.x, e.z - a.z);
          if (d < minR + 100 || d > maxR) return false;
          return !sim.unitList.some((f) => f.side === 0 && f.alive && f.onMap && Math.hypot(f.x - e.x, f.z - e.z) < 120);
        })
        .sort((p, q) => (q.armoured ? 1 : 0) - (p.armoured ? 1 : 0))[0];
      if (foe) orderFireMission(sim, [a], foe.x, foe.z, false, 1);
    }
  };

  if (dbg) console.log(`CENTRE ${Math.round(centre.x)},${Math.round(centre.z)}`);

  const ticks = SECONDS * 30;
  for (let i = 0; i < ticks && sim.winner < 0; i++) {
    sim.step();
    enemyAi.update(sim);
    sim.events.length = 0;

    if (dbg && i % (Number((globalThis as any).process.env.M6STEP ?? 900)) === 0) {
      const f = (u: Unit) => `${u.key}@${Math.round(u.x)},${Math.round(u.z)}h${Math.round(u.hp)}m${u.morale.toFixed(2)}`;
      const p = sim.unitList.filter((u) => u.side === 0 && u.alive && u.onMap).map((u) => `${u.missionGroup ?? '-'}:${u.key}@${Math.round(u.x)},${Math.round(u.z)}h${Math.round(u.hp)}`).join(' ');
      const e = pocketUnits().map(f).join(' ');
      console.log(`t=${Math.round(sim.time)} esc=${state.escaped} pris=${state.prisoners} P: ${p}\n   E: ${e}`);
    }

    if (dbg && i % 30 === 0) {
      for (const a of sim.unitList.filter((u) => u.side === 0 && u.spec.cls === 'artillery' && !u.alive && u.diedAt > sim.time - 1.1)) console.log(`ARTY DEAD ${a.key} t=${sim.time.toFixed(0)} @${a.x | 0},${a.z | 0}`);
    }
    if (i % 30 !== 0) continue;
    if (mode === 'sensible') {
      if (!reconLaunched && sim.time > 5 && callReconMission(sim, 0, centre.x, centre.z)) reconLaunched = true;
      const left = pocketUnits().length;
      if (advanceAt < 0 && (sim.time >= 540 || (sim.time > 120 && left <= 4))) advanceAt = sim.time;
      const mopUp = advanceAt >= 0 && sim.time - advanceAt > 150;
      if (!mopUp) for (const g of ['north', 'south', 'east'] as Grp[]) stepGroup(g, advanceAt >= 0);
      stepArtillery();
      // Mop-up: once the advance has run for a while, idle units sweep toward the nearest remaining pocket unit.
      if (mopUp) {
        const rest = pocketUnits();
        if (rest.length > 0) {
          for (const u of sim.unitList) {
            if (u.side !== 0 || !u.alive || !u.onMap || !isIdle(u) || u.carrierId >= 0) continue;
            if (!['tank', 'ifv', 'infantry'].includes(u.spec.cls)) continue;
            let best = rest[0]!;
            let bd = Infinity;
            for (const e of rest) {
              const d = Math.hypot(e.x - u.x, e.z - u.z);
              if (d < bd) {
                bd = d;
                best = e;
              }
            }
            if (bd > 150) orderMove(sim, [u], best.x, best.z, { fast: !u.isInfantry, aggressive: true });
          }
        }
      }
    } else {
      // Careless: the east blocking group wanders off to the south-east (exit left open) and the north and
      // south groups just sit at their villages, never closing the ring; no artillery, no recon.
      const east = mine('east');
      const idleEast = east.filter((u) => isIdle(u) && Math.hypot(u.x - 900, u.z + 1100) > 150);
      if (idleEast.length > 0) orderMove(sim, idleEast, 900, -1100, { fast: true, aggressive: false });
    }
  }

  const startIds = state.startIds ?? [];
  let lost = 0;
  for (const id of startIds) {
    const u = sim.units.get(id);
    if (!u || !u.alive || u.hp <= 0 || (u.isInfantry && u.men <= 0)) lost++;
  }
  const result = sim.winner === 0 ? 'win' : sim.winner === 1 ? 'lose' : 'timeout';
  return {
    mode,
    faction,
    seed,
    result,
    time: Math.round(sim.time),
    failReason: state.failReason,
    escaped: state.escaped,
    prisoners: state.prisoners,
    lostPlayer: lost,
    playerTotal: startIds.length,
    pocketLeft: pocketUnits().length,
  };
}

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
