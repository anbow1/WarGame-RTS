import { describe, expect, it } from 'vitest';
import { CAMPAIGN_LAYOUT } from '../src/rts/campaign/campaignMap';
import { callMissionJet, setupMission } from '../src/rts/campaign/mission';
import { MISSIONS } from '../src/rts/campaign/missions';
import type { MissionDef } from '../src/rts/campaign/types';
import { GameMap } from '../src/rts/map/gameMap';
import { AiCommander } from '../src/rts/sim/ai';
import { callReconMission } from '../src/rts/sim/drones';
import { buildingCapacity } from '../src/rts/sim/garrison';
import { orderFireMission, orderGarrison, orderMove, unloadNow } from '../src/rts/sim/orders';
import { Sim } from '../src/rts/sim/sim';
import type { Unit } from '../src/rts/sim/unit';

const m7 = MISSIONS.find((m) => m.id === 'm7-mostki')!;
const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
const SEEDS = [701, 702, 703, 704];
const SECONDS = 2830;

type Mode = 'sensible' | 'careless';

interface RunResult {
  mode: Mode;
  faction: 'pl' | 'nato';
  seed: number;
  result: 'win' | 'lose' | 'timeout';
  time: number;
  phase2At: number;
  failReason: string;
  bridgeHp: number;
  lostPlayer: number;
  playerTotal: number;
}

const env = (globalThis as any).process?.env ?? {};
const dbg = env.M7DBG === '1';

function runMission(def: MissionDef, faction: 'pl' | 'nato', seed: number, mode: Mode): RunResult {
  const sim = new Sim(map, seed, [faction, def.enemy.faction], def);
  const state = setupMission(sim, def, faction);
  const enemyAi = new AiCommander(1, 1, {
    posture: def.enemy.posture,
    buy: def.enemy.buy,
    defendSites: def.enemy.defendSites,
  });

  const mostki = map.settlements.find((s) => s.name === 'Mostki')!;
  const bridge = { x: mostki.x - 14, z: mostki.z - 7 };
  // map bridge 0 is the Mostki road bridge (see M7_BRIDGE in missions.ts)
  const bridgeState = () => sim.bridges[0];

  const isIdle = (u: Unit) => u.orders.length === 0 && !u.path;
  const mine = () => sim.unitList.filter((u) => u.side === 0 && u.alive && u.onMap && !u.isAir);
  const foes = () => sim.unitList.filter((u) => u.side === 1 && u.alive && u.onMap && !u.isAir);
  const near = (u: Unit, p: { x: number; z: number }, r: number) => Math.hypot(u.x - p.x, u.z - p.z) <= r;
  const at = (dx: number, dz: number) => ({ x: mostki.x + dx, z: mostki.z + dz });
  const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

  // Houses the enemy holds that a player would know of: they fire from them at our units within earshot.
  const enemyHouses = () => {
    const own = mine();
    const out = new Map<number, number>();
    for (const e of foes()) {
      if (e.garrison < 0 || sim.isBuildingWrecked(e.garrison)) continue;
      if (!own.some((u) => dist(u, e) < 800)) continue;
      out.set(e.garrison, (out.get(e.garrison) ?? 0) + 1);
    }
    return [...out.entries()].map(([bi, n]) => ({ bi, n, x: map.buildings[bi]!.x, z: map.buildings[bi]!.z }));
  };
  // A house to shell: never next to the bridge (the protect objective) or to our own men.
  const safeToShell = (p: { x: number; z: number }) =>
    dist(p, bridge) > 110 && !mine().some((u) => dist(u, p) < 80);
  // A free, standing house for one of our squads, nearest to `p` within `r`.
  const freeHouseNear = (p: { x: number; z: number }, r: number, avoidBridge = false) => {
    let best = -1;
    let bd = r;
    for (let bi = 0; bi < map.buildings.length; bi++) {
      const b = map.buildings[bi]!;
      const d = dist(b, p);
      if (d >= bd || sim.isBuildingWrecked(bi)) continue;
      if (avoidBridge && dist(b, bridge) < 120) continue;
      const occ = sim.buildingOccupants(bi);
      if (occ.some((o) => o.side !== 0) || occ.length >= buildingCapacity(b.kind)) continue;
      bd = d;
      best = bi;
    }
    return best;
  };

  let phase2At = -1;
  let overwatchAt = -1;
  let crossing = false;
  let jetPhase1 = false;
  let lastFoeCount = -1;
  let lastKillAt = 0;
  let reconLaunched = 0;
  let truckTarget = -1;

  // Phase 1 sensible: tanks lead into the west bank, IFVs follow and drop infantry, then the group sweeps
  // to the nearest remaining defender (crossing the bridge to the east bank last).
  const stepPhase1 = () => {
    const units = mine();
    const rest = foes().filter((e) => near(e, mostki, mostki.r + 150));
    const t = sim.time;
    const westLeft = rest.filter((e) => e.x < bridge.x).length;
    if (westLeft === 0 && overwatchAt < 0) overwatchAt = t;
    if (overwatchAt >= 0 && !crossing) {
      // recon over the east bank, one F-16 pass on what it finds
      if (reconLaunched < 2 && callReconMission(sim, 0, mostki.x + 250, mostki.z)) reconLaunched = 2;
      // the east-bank houses by the bridge give themselves away by their fire: shell them and send one F-16 pass
      const eastHouses = enemyHouses().filter((h) => h.x > bridge.x).length;
      const inOpen = rest.filter((e) => e.garrison < 0 && e.x > bridge.x).length;
      if ((eastHouses === 0 && inOpen <= 1) || t - overwatchAt > 360 || rest.length <= 1) crossing = true;
    }
    // one F-16 pass on the house with the most defenders in it
    if (!jetPhase1 && t > 150) {
      const h = enemyHouses().filter(safeToShell).sort((a, b) => b.n - a.n)[0];
      if (h && callMissionJet(sim, 0, 'f16', h.x, h.z)) jetPhase1 = true;
    }
    if (rest.length !== lastFoeCount) {
      lastFoeCount = rest.length;
      lastKillAt = t;
    }
    const stalled = t - lastKillAt > 90;
    // fire preparation first: hold back out of the town's reach while the guns work on what the drone finds
    if (t < 90) return;
    for (const u of units) {
      if (u.carrierId >= 0 || !isIdle(u)) continue;
      const cls = u.spec.cls;
      if (cls === 'artillery' || cls === 'mortar' || cls === 'supply' || cls === 'aa') continue;
      if (cls === 'ifv' && u.passengers.length > 0) {
        if (near(u, at(-450, 0), 250) || t > 240) {
          unloadNow(sim, u);
          continue;
        }
        orderMove(sim, [u], mostki.x - 480, mostki.z + (u.z > mostki.z ? 60 : -60), { fast: true, aggressive: true });
        continue;
      }
      // west bank first, then overwatch the east bank from the river line, then cross
      const west = rest.filter((e) => e.x < bridge.x);
      if (west.length === 0 && !crossing && rest.length > 0) {
        const slot = cls === 'tank' ? [-330, -80] : cls === 'ifv' ? [-380, 60] : [-300, (u.id % 5) * 50 - 100];
        const spot = at(slot[0]!, slot[1]! + (cls === 'tank' ? (u.id % 3) * 60 : 0));
        if (!near(u, spot, 40)) orderMove(sim, [u], spot.x, spot.z, { fast: !u.isInfantry, aggressive: true });
        continue;
      }
      const pool = west.length > 0 ? west : rest;
      if (pool.length === 0) {
        // nobody left: drive into the town so it counts as taken (west-bank side, clear of the bridge)
        const spot = at(-170 - (u.id % 3) * 25, ((u.id * 37) % 200) - 100);
        if (!near(u, spot, 40)) orderMove(sim, [u], spot.x, spot.z, { fast: !u.isInfantry, aggressive: true });
        continue;
      }
      let best = pool[0]!;
      let bd = Infinity;
      for (const e of pool) {
        const d = Math.hypot(e.x - u.x, e.z - u.z);
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
      // east-bank targets: cross over the bridge to the landing first
      const landing = at(70, -2);
      if (best.x > mostki.x + 20 && u.x < mostki.x + 30) {
        if (!near(u, landing, 30)) orderMove(sim, [u], landing.x, landing.z, { fast: !u.isInfantry, aggressive: true });
        continue;
      }
      if (u.isInfantry && best.garrison >= 0 && !stalled) {
        // fight from a house of our own facing theirs, 60-160 m off
        if (u.garrison >= 0 && dist(u, best) < 180) continue;
        const toUs = Math.max(1, dist(u, best));
        const p = { x: best.x + ((u.x - best.x) / toUs) * 110, z: best.z + ((u.z - best.z) / toUs) * 110 };
        const bi = freeHouseNear(p, 70);
        if (bi >= 0) {
          orderGarrison(sim, [u], bi);
          continue;
        }
      }
      const stand = u.isInfantry ? 40 : stalled ? (cls === 'tank' ? 120 : 160) : cls === 'tank' ? 350 : 300;
      if (bd > stand + 40) {
        const k = (bd - stand) / bd;
        orderMove(sim, [u], u.x + (best.x - u.x) * k, u.z + (best.z - u.z) * k, { fast: !u.isInfantry, aggressive: true });
      }
    }
  };

  // Phase 2 sensible: a screen on the east bank away from the bridge (outside the bombardment), AA and support behind on the
  // west bank, infantry in the east-bank houses, jets on the approaching waves.
  const eastSpots = [at(260, -220), at(300, -80), at(300, 80), at(260, 220), at(200, -150), at(200, 150)];
  const stepPhase2 = () => {
    const units = mine();
    let tankIdx = 0;
    let ifvIdx = 0;
    for (const u of units) {
      if (u.carrierId >= 0) continue;
      const cls = u.spec.cls;
      let spot: { x: number; z: number };
      if (cls === 'tank') spot = eastSpots[tankIdx++ % 4]!;
      else if (cls === 'ifv') spot = eastSpots[2 + (ifvIdx++ % 4)]!;
      else if (u.isInfantry) spot = at(150 + ((u.id * 37) % 120), -160 + ((u.id * 53) % 320));
      else if (cls === 'aa') spot = at(-260, u.id % 2 === 0 ? -220 : 220);
      else if (cls === 'supply') spot = at(-1000, 0);
      else if (cls === 'artillery' || cls === 'mortar') {
        // guns spread wide and well back from everything else; once there they shift by themselves
        if (isIdle(u) && u.x < mostki.x - 800) continue;
        spot = at(-1100, (u.id % 3) * 250 - 250);
      } else spot = at(-600, (u.id % 3) * 80 - 80);
      if (cls === 'ifv' && u.passengers.length > 0 && near(u, spot, 200) && isIdle(u)) {
        unloadNow(sim, u);
        continue;
      }
      if (u.isInfantry && isIdle(u)) {
        if (u.garrison >= 0 && dist(map.buildings[u.garrison]!, bridge) >= 120 && u.x > bridge.x) continue;
        const bi = freeHouseNear(spot, 160, true);
        if (bi >= 0) {
          orderGarrison(sim, [u], bi);
          continue;
        }
      }
      if (isIdle(u) && !near(u, spot, u.isInfantry ? 60 : 50)) {
        orderMove(sim, [u], spot.x, spot.z, { fast: !u.isInfantry, aggressive: !u.isInfantry || !near(u, spot, 300) });
      }
    }
    // jets: F-16 on the nearest visible group east of the town, F-35 on a Pancyr or tank
    const seen = foes().filter((e) => e.visibleTo[0] && e.x > mostki.x + 380 && e.x < mostki.x + 1600);
    if (seen.length > 0) {
      const pancyr = seen.find((e) => e.key === 'pancyr') ?? seen.find((e) => e.spec.cls === 'tank');
      if (pancyr) callMissionJet(sim, 0, 'f35', pancyr.x, pancyr.z);
      if (seen.length >= 2) {
        const c = seen[0]!;
        callMissionJet(sim, 0, 'f16', c.x, c.z);
      }
    }
  };

  const stepMortars = () => {
    const guns = sim.unitList.filter((u) => u.side === 0 && u.alive && u.onMap && (u.spec.cls === 'mortar' || u.spec.cls === 'artillery'));
    // the ammo truck drives to whichever gun runs lowest
    const truck = sim.unitList.find((u) => u.side === 0 && u.alive && u.onMap && u.spec.cls === 'supply');
    if (truck) {
      const ratio = (g: Unit) => g.weapons[0]!.ammo / g.weapons[0]!.spec.ammo;
      let tgt = truckTarget >= 0 ? sim.units.get(truckTarget) : undefined;
      if (!tgt || !tgt.alive || ratio(tgt) > 0.9) {
        tgt = guns.filter((g) => g.weapons[0] && ratio(g) < 0.5).sort((p, q) => ratio(p) - ratio(q))[0];
        truckTarget = tgt ? tgt.id : -1;
      }
      if (truck.supplyLeft < (truck.spec.supply ?? 0) * 0.1) {
        const home = at(-3700, 0);
        if (isIdle(truck) && !near(truck, home, 150)) orderMove(sim, [truck], home.x, home.z, { fast: true });
      } else if (tgt && isIdle(truck) && !near(truck, tgt, 40)) orderMove(sim, [truck], tgt.x + 25, tgt.z, { fast: true });
    }
    const seen = foes().filter((e) => e.visibleTo[0]);
    for (const a of guns) {
      a.holdFire = false;
      const w = a.weapons[0];
      if (!w || !isIdle(a) || w.burstLeft > 0) continue;
      // in phase 2 the relief hunts revealed guns: every fire mission is shoot and scoot (phase 1 has no such threat)
      const scoot = (state.phase ?? 1) >= 2;
      if (w.ammo <= 0 || w.cooldown > 0) continue;
      const minR = w.spec.minRange ?? 300;
      const maxR = w.spec.range * 0.95;
      const foe = seen.find((e) => {
        const d = Math.hypot(e.x - a.x, e.z - a.z);
        if (d < minR + 100 || d > maxR) return false;
        if (Math.hypot(e.x - bridge.x, e.z - bridge.z) < 120) return false;
        return !sim.unitList.some((f) => f.side === 0 && f.alive && f.onMap && Math.hypot(f.x - e.x, f.z - e.z) < 120);
      });
      if (foe) {
        orderFireMission(sim, [a], foe.x, foe.z, false, 1, { scoot });
        continue;
      }
      const houses = enemyHouses().filter((h) => {
        const d = dist(h, a);
        return d >= minR + 100 && d <= maxR && safeToShell(h);
      });
      if (houses.length > 0) {
        // nearest to our front first (the west bank before the east)
        houses.sort((p, q) => p.x - q.x);
        const h = houses[a.id % Math.min(2, houses.length)]!;
        orderFireMission(sim, [a], h.x, h.z, false, 2, { scoot });
      }
    }
  };

  // Careless: everything drives straight to the bridge and parks on and around it, no support.
  const stepCareless = () => {
    for (const u of mine()) {
      if (u.carrierId >= 0 || !isIdle(u)) continue;
      const spot = { x: bridge.x + ((u.id * 13) % 60) - 30, z: bridge.z + ((u.id * 7) % 40) - 20 };
      if (!near(u, spot, 40)) orderMove(sim, [u], spot.x, spot.z, { fast: true, aggressive: false });
    }
  };

  const ticks = SECONDS * 30;
  for (let i = 0; i < ticks && sim.winner < 0; i++) {
    sim.step();
    enemyAi.update(sim);
    sim.events.length = 0;
    if ((state.phase ?? 1) >= 2 && phase2At < 0) phase2At = sim.time;

    if (dbg && i % Number(env.M7STEP ?? 1800) === 0) {
      const p = mine().map((u) => `${u.key}${u.spec.cls === 'artillery' || u.spec.cls === 'mortar' ? 'a' + u.weapons[0]!.ammo : ''}@${Math.round(u.x - mostki.x)},${Math.round(u.z - mostki.z)}${isIdle(u) ? 'i' : 'b' + u.orders.length + (u.path ? 'p' : '')}`).join(' ');
      const e = foes().map((u) => `${u.key}@${Math.round(u.x - mostki.x)},${Math.round(u.z - mostki.z)}${u.garrison >= 0 ? 'G' : ''}`).join(' ');
      const hs = enemyHouses().map((h) => `b${h.bi}x${h.n}@${Math.round(h.x - mostki.x)},${Math.round(h.z - mostki.z)}hp${Math.round(sim.buildings[h.bi]!.hp)}`).join(' ');
      console.log(`t=${Math.round(sim.time)} ph=${state.phase} obj=${JSON.stringify((state as any).objectives?.map?.((o: any) => o.status + (o.clearTimer !== undefined ? ':' + o.clearTimer : '')) ?? (state as any).progress)} own=${(sim as any).objectives?.map?.((o: any) => o.name + ':' + o.owner).join(',')} br=${Math.round(bridgeState()?.hp ?? -1)}\n  P: ${p}\n  E: ${e}\n  H: ${hs}`);
    }
    if (dbg && env.M7DEATH && i % 30 === 0) {
      for (const u of sim.unitList) {
        if (u.side !== 0 || u.alive || (u as any)._logged) continue;
        (u as any)._logged = true;
        const dr = sim.drones.filter((d) => d.side === 1).map((d) => `${d.kind}@${Math.round(d.x - mostki.x)},${Math.round(d.z - mostki.z)}`).join(' ');
        const air = (sim as any).airstrikes?.filter((a: any) => a.side === 1).length ?? '?';
        const nearFoe = foes().filter((e) => dist(e, u) < 3000).map((e) => `${e.key}:${Math.round(dist(e, u))}`).slice(0, 4).join(' ');
        console.log(`DEAD t=${Math.round(sim.time)} ${u.key}@${Math.round(u.x - mostki.x)},${Math.round(u.z - mostki.z)} drones[${dr}] air=${air} near[${nearFoe}] bomb=${JSON.stringify(state.bombardments?.map((b) => [Math.round(b.x - mostki.x), Math.round(b.z - mostki.z)]))}`);
      }
    }
    if (i % 30 !== 0) continue;
    if (mode === 'sensible') {
      if (reconLaunched < 1 && sim.time > 5 && callReconMission(sim, 0, mostki.x - 250, mostki.z)) reconLaunched = 1;
      if (reconLaunched === 2 && phase2At > 0 && sim.time - phase2At > 100 && callReconMission(sim, 0, mostki.x + 900, mostki.z)) reconLaunched = 3;
      if ((state.phase ?? 1) < 2) stepPhase1();
      else stepPhase2();
      stepMortars();
    } else {
      stepCareless();
    }
  }

  const startIds = state.startIds ?? [];
  let lost = 0;
  for (const id of startIds) {
    const u = sim.units.get(id);
    if (!u || !u.alive || u.hp <= 0 || (u.isInfantry && u.men <= 0)) lost++;
  }
  return {
    mode,
    faction,
    seed,
    result: sim.winner === 0 ? 'win' : sim.winner === 1 ? 'lose' : 'timeout',
    time: Math.round(sim.time),
    phase2At: Math.round(phase2At),
    failReason: state.failReason,
    bridgeHp: Math.round(bridgeState()?.hp ?? -1),
    lostPlayer: lost,
    playerTotal: startIds.length,
  };
}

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
