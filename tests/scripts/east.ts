// Shared parts of the scripted players of the Russian campaign (the player is on side 1).
import { CAMPAIGN_LAYOUT } from '../../src/rts/campaign/campaignMap';
import { missionPackages, type MissionState, setupMission } from '../../src/rts/campaign/mission';
import { campaignAiDifficulty } from '../../src/rts/campaign/missionUi';
import type { MissionDef, WestFaction } from '../../src/rts/campaign/types';
import { GameMap } from '../../src/rts/map/gameMap';
import { AiCommander } from '../../src/rts/sim/ai';
import { DRONE } from '../../src/rts/config';
import { buyPackage } from '../../src/rts/sim/battle';
import { orderEmbark, orderFireMission, orderMove } from '../../src/rts/sim/orders';
import { launchFpvDrone } from '../../src/rts/sim/drones';
import { Sim } from '../../src/rts/sim/sim';
import type { Unit } from '../../src/rts/sim/unit';
import type { Mode, RunMissionOptions } from './types';

export const map = new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT);
export const ME = 1;
export const FOE = 0;

export interface EastResult {
  faction: WestFaction;
  seed: number;
  mode: Mode;
  result: 'win' | 'lose' | 'timeout';
  time: number;
  /** vehicles and squads lost: ours, the enemy's */
  ownVehiclesLost: number;
  ownSquadsLost: number;
  enemyLost: string;
  secondary: number;
  failReason: string;
  sim: Sim;
  state: MissionState;
}

export interface Battle {
  sim: Sim;
  state: MissionState;
  ai: AiCommander;
}

export function startBattle(def: MissionDef, west: WestFaction, seed: number, opts?: RunMissionOptions): Battle {
  const difficulty = opts?.difficulty ?? 'normal';
  const sim = new Sim(map, seed, [west, 'ru'], def);
  const state = setupMission(sim, def, west, difficulty, opts?.setup);
  const ai = new AiCommander(FOE, campaignAiDifficulty(difficulty), {
    posture: def.enemy.posture,
    buy: def.enemy.buy,
    defendSites: def.enemy.defendSites,
  });
  const b = { sim, state, ai };
  if (opts?.setup?.carriedUnits) mountUp(b);
  return b;
}

/** Survivors of the earlier missions stand next to their vehicles: the squads get on first, as a player would have them do. */
function mountUp({ sim, ai }: Battle): void {
  const waiting = () => mine(sim, (u) => u.isInfantry);
  for (const sq of waiting()) {
    const carrier = mine(sim, (u) => u.spec.capacity > 0 && Math.hypot(u.x - sq.x, u.z - sq.z) < 250 && u.passengers.length + waiting().filter((o) => o.orders[0]?.kind === 'embark' && o.orders[0].targetId === u.id).length < u.spec.capacity)
      .sort((a, c) => Math.hypot(a.x - sq.x, a.z - sq.z) - Math.hypot(c.x - sq.x, c.z - sq.z))[0];
    if (carrier) orderEmbark(sim, [sq], carrier);
  }
  while (sim.time < 60 && waiting().some((u) => u.orders.length > 0)) {
    sim.step();
    ai.update(sim);
    sim.events.length = 0;
  }
}

export const site = (name: string) => map.settlements.find((s) => s.name === name)!;

export const mine = (sim: Sim, pred: (u: Unit) => boolean = () => true): Unit[] => sim.unitList.filter((u) => u.side === ME && u.alive && u.onMap && !u.isAir && pred(u));

export const foes = (sim: Sim, pred: (u: Unit) => boolean = () => true): Unit[] => sim.unitList.filter((u) => u.side === FOE && u.alive && u.onMap && !u.isAir && pred(u));

export const seen = (sim: Sim): Unit[] => foes(sim, (u) => u.visibleTo[ME]);

export const isFighter = (u: Unit): boolean => ['tank', 'ifv'].includes(u.spec.cls);

/** A squad that attacks on foot: not engineers, not an air-defence team. */
export const isRifle = (u: Unit): boolean => u.isInfantry && !u.spec.engineer && u.key !== 'ruAaInf';

/** Moves `units` one by one, without repeating an order that is already being carried out. */
export function march(sim: Sim, units: Unit[], x: number, z: number, opts: { fast?: boolean; aggressive?: boolean } = { aggressive: true }): void {
  const need = units.filter((u) => {
    if (u.immobilized || Math.hypot(u.x - x, u.z - z) < 60) return false;
    const o = u.orders[0];
    return !(o?.kind === 'move' && Math.hypot(o.x - x, o.z - z) < 90);
  });
  if (need.length > 0) orderMove(sim, need, x, z, opts);
}

const mortarHome = new WeakMap<Sim, Map<number, { x: number; z: number }>>();

/** Where squads were last seen: they stay put in their houses and holes, so mortars can go on working on them. */
export type Marks = Map<number, { x: number; z: number; at: number }>;

export function updateMarks(sim: Sim, marks: Marks): void {
  for (const e of seen(sim)) if (e.isInfantry || !e.moving) marks.set(e.id, { x: e.x, z: e.z, at: sim.time });
  for (const [id, p] of [...marks]) {
    const e = sim.units.get(id);
    // gone, or driven off in plain view
    if (!e?.alive || (e.visibleTo[ME] && e.moving && !e.isInfantry && Math.hypot(e.x - p.x, e.z - p.z) > 30)) marks.delete(id);
  }
}

/** Dismounted squads send their FPV drones at spotted vehicles, one drone at a time per target. */
export function playFpv(sim: Sim, marks: Marks): void {
  for (const sq of mine(sim, (u) => u.isInfantry && u.fpvDrones > 0)) {
    const target = [...marks]
      .map(([id, p]) => ({ e: sim.units.get(id)!, p }))
      // trucks that got through are off the map
      .filter(({ e, p }) => e && !e.isInfantry && sim.time - p.at < 60 && Math.hypot(p.x - sq.x, p.z - sq.z) < DRONE.fpvRange * 0.9)
      .filter(({ e }) => !sim.drones.some((d) => d.kind === 'fpv' && d.side === ME && d.targetId === e.id))
      .sort((a, b) => (a.e.spec.cls === 'tank' ? 1 : 0) - (b.e.spec.cls === 'tank' ? 1 : 0))[0];
    if (target) launchFpvDrone(sim, sq, target.p.x, target.p.z, target.e.id);
  }
}

/** Buys the package `id` as soon as the points allow, up to `max` of them. */
export function buy(sim: Sim, bought: Map<string, number>, id: string, max = 1): void {
  if ((bought.get(id) ?? 0) >= max) return;
  const pkg = missionPackages(sim, ME).find((p) => p.id === id);
  if (!pkg || sim.sides[ME].points < pkg.cost) return;
  if (buyPackage(sim, ME, pkg)) bought.set(id, (bought.get(id) ?? 0) + 1);
}

/** Mortars fire on spotted enemies (or where they were last seen) away from our own men, and move after every fire mission. */
export function playMortars(sim: Sim, marks: Marks = new Map(), first?: (e: Unit) => boolean, scoot = true): void {
  updateMarks(sim, marks);
  const home = mortarHome.get(sim) ?? new Map<number, { x: number; z: number }>();
  mortarHome.set(sim, home);
  for (const m of mine(sim, (u) => u.spec.cls === 'mortar')) {
    const w = m.weapons[0];
    if (!w || m.orders.length > 0 || m.path || w.burstLeft > 0) continue;
    // moving off after every fire mission must not lead away from the others
    const h = home.get(m.id) ?? { x: m.x, z: m.z };
    home.set(m.id, h);
    if (Math.hypot(m.x - h.x, m.z - h.z) > 420) {
      orderMove(sim, [m], h.x, h.z);
      continue;
    }
    if (w.ammo <= 0 || w.cooldown > 0) continue;
    const rank = (e: Unit) => value(e) + (first?.(e) ? 100 : 0);
    const target = [...marks]
      .map(([id, p]) => ({ e: sim.units.get(id)!, p }))
      .filter(({ e, p }) => {
        const d = Math.hypot(p.x - m.x, p.z - m.z);
        if (!e.isInfantry && sim.time - p.at > 240) return false;
        return d >= (w.spec.minRange ?? 400) && d <= w.spec.range * 0.95 && !mine(sim).some((f) => Math.hypot(f.x - p.x, f.z - p.z) < 110);
      })
      .sort((a, b) => rank(b.e) - rank(a.e))[0];
    if (target) orderFireMission(sim, [m], target.p.x, target.p.z, false, scoot ? 2 : 3, { scoot });
  }
}

const value = (u: Unit): number => (u.isInfantry ? (u.garrison >= 0 ? 7 : 10) : u.spec.cls === 'ifv' ? 6 : u.spec.cls === 'mortar' ? 9 : 2);

export function runBattle(
  b: Battle,
  def: MissionDef,
  west: WestFaction,
  seed: number,
  mode: Mode,
  everySecond: (sim: Sim, state: MissionState) => void,
): EastResult {
  const { sim, state, ai } = b;
  // waves and reinforcements come later
  const all = new Set(sim.unitList);
  const limit = (def.fail.timeLimit ?? 2400) + 5;
  for (let i = 0; i < limit * 30 && sim.winner < 0; i++) {
    sim.step();
    ai.update(sim);
    sim.events.length = 0;
    for (const u of sim.unitList) all.add(u);
    if (i % 30 === 0) everySecond(sim, state);
    if (i % 150 === 0 && mine(sim, (u) => isFighter(u) || isRifle(u)).length === 0) break;
  }
  const dead = (side: number, inf: boolean) => [...all].filter((u) => u.side === side && !u.alive && u.isInfantry === inf && !u.isAir);
  const byKey = new Map<string, number>();
  for (const u of [...dead(FOE, false), ...dead(FOE, true)]) byKey.set(u.key, (byKey.get(u.key) ?? 0) + 1);
  return {
    faction: west,
    seed,
    mode,
    result: sim.winner === ME ? 'win' : sim.winner === FOE || sim.time < limit - 6 ? 'lose' : 'timeout',
    time: Math.round(sim.time),
    ownVehiclesLost: dead(ME, false).length,
    ownSquadsLost: dead(ME, true).length,
    enemyLost: [...byKey].map(([k, n]) => `${k}${n}`).join(','),
    secondary: def.objectives.filter((o) => !o.primary && state.objectives.find((p) => p.id === o.id)?.status === 'done').length,
    failReason: state.failReason ?? '',
    sim,
    state,
  };
}

export const describeRun = (r: EastResult): string =>
  `${r.faction} s${r.seed} ${r.mode} ${r.result.padEnd(7)} t=${r.time} | stracone pojazdy ${r.ownVehiclesLost}, drużyny ${r.ownSquadsLost} | wróg [${r.enemyLost}] | dodatkowe ${r.secondary}${r.failReason ? ` | ${r.failReason}` : ''}`;
