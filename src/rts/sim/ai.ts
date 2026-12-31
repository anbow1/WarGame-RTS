// The opposing commander. Every few seconds it buys reinforcements, forms idle armour into battle
// groups, sends groups and motorised infantry at the objectives that matter most, halts groups to
// fight when they make contact, and uses its helicopters and air support on what it can see.

import { AIRSTRIKE, DRONE, isIndirectWeapon, MAP_HALF_M, type Package, type Side, SPEC } from '../config';
import { airstrikeReadyIn, callAirstrike } from './air';
import { BaseBuilder } from './aiBase';
import { BaseGuard, type GuardState } from './aiGuard';
import { Raids, type RaidsState } from './aiRaid';
import { type AssaultState, SiegeAssault } from './aiSiege';
import { canReach, Tactics, type TacticsState } from './aiTactics';
import { Specialists, type SpecialState } from './aiSpecial';
import { packagesOf } from './armies';
import { buyPackage } from './battle';
import { callReconMission, launchFpvDrone, launchReconDrone } from './drones';
import { buildingCapacity, canGarrison, garrisonWindow } from './garrison';
import { type BattleGroup, createGroup, groupMove, leaveGroup } from './groups';
import { orderAttack, orderFireMission, orderGarrison, orderMove, orderUnload, unloadNow } from './orders';
import { isAttacker, isDefender, wants } from './siege';
import type { Objective, Sim } from './sim';
import { isCounterBatteryReady, isRevealedArtillery } from './spotting';
import type { Unit } from './unit';

interface GroupTask {
  objective: number;
  resumeAt: number;
  retaskAt: number;
}

interface TruckTask {
  objective: number;
  phase: 'drive' | 'unloading' | 'home';
}

/** Wanted shares of each kind of package in the AI's purchases. */
const MIX: Record<string, number> = { tank: 0.28, ifv: 0.28, truck: 0.17, aa: 0.07, heli: 0.1, mortar: 0.06, supply: 0.04 };

/** An army this big (squads and vehicles) buys no more in an attack-and-defence battle (at normal difficulty). */
const SIEGE_MAX_UNITS = 62;
/** Supply trucks an attack keeps on the road. */
const SIEGE_SUPPLY = 3;

export interface WaveTask {
  groupId: number;
  unitIds: number[];
  waypoints: { x: number; z: number }[];
  waypointIdx: number;
  target: { x: number; z: number };
  dismounted: boolean;
}

export interface AmbushTask {
  unitId: number;
  triggerRange: number;
  holdSeconds: number;
  retreatStrength: number;
  retreatTo: { x: number; z: number };
  phase: 'waiting' | 'firing' | 'retreating';
  openedAt: number;
  firstShotAt: number;
}

export interface AiAmbushOptions {
  triggerRange?: number;
  holdSeconds?: number;
  retreatStrength?: number;
  retreatTo?: { x: number; z: number };
}

export interface AiOptions {
  posture?: 'attack' | 'defend' | 'waves' | 'ambush';
  buy?: boolean;
  defendSites?: string[];
  ambush?: AiAmbushOptions;
}

export class AiCommander {
  private nextThink = 3;
  private nextReconMissionAt = 40;
  private readonly groupTasks = new Map<number, GroupTask>();
  private readonly truckTasks = new Map<number, TruckTask>();
  private waveTasks: WaveTask[] = [];
  private ambushTasks = new Map<number, AmbushTask>();
  private posture: 'attack' | 'defend' | 'waves' | 'ambush';
  private allowBuy: boolean;
  private defendSites: string[];
  private ambushOpts?: AiAmbushOptions;
  /** withdrawal and massed assaults, used in a skirmish only */
  readonly tactics: Tactics;
  /** the attack on prepared positions, used in an attack-and-defence battle only */
  private readonly assault: SiegeAssault;
  /** engineers, jammers and illumination, used in a skirmish only */
  private readonly special: Specialists;
  /** the base, in a meeting battle that has them (its state is all in the simulation) */
  private readonly builder: BaseBuilder;
  /** raids on the enemy's base, in the same battles */
  readonly raids: Raids;
  /** sentries at its own base and help for it */
  readonly guard: BaseGuard;

  constructor(
    readonly side: Side,
    /** 0.7 easy … 1.4 hard: scales the AI's command-point income */
    readonly difficulty: number,
    opts?: AiOptions,
  ) {
    this.posture = opts?.posture ?? 'attack';
    this.allowBuy = opts?.buy ?? true;
    this.defendSites = opts?.defendSites ? [...opts.defendSites] : [];
    this.ambushOpts = opts?.ambush ? structuredClone(opts.ambush) : undefined;
    if (this.posture === 'ambush') this.nextThink = 0;
    this.tactics = new Tactics(side);
    this.special = new Specialists(side);
    this.builder = new BaseBuilder(side);
    this.raids = new Raids(side, difficulty);
    this.guard = new BaseGuard(side, difficulty);
    this.assault = new SiegeAssault(side);
  }

  /** Plain state for a saved game. */
  saveState(): {
    nextThink: number;
    nextReconMissionAt: number;
    groupTasks: [number, GroupTask][];
    truckTasks: [number, TruckTask][];
    waveTasks?: WaveTask[];
    ambushTasks?: [number, AmbushTask][];
    ambushOpts?: AiAmbushOptions;
    posture?: 'attack' | 'defend' | 'waves' | 'ambush';
    buy?: boolean;
    defendSites?: string[];
    tactics?: TacticsState;
    special?: SpecialState;
    assault?: AssaultState;
    raids?: RaidsState;
    guard?: GuardState;
  } {
    return {
      nextThink: this.nextThink,
      nextReconMissionAt: this.nextReconMissionAt,
      groupTasks: [...this.groupTasks],
      truckTasks: [...this.truckTasks],
      waveTasks: structuredClone(this.waveTasks),
      ambushTasks: structuredClone([...this.ambushTasks]),
      ...(this.ambushOpts ? { ambushOpts: structuredClone(this.ambushOpts) } : {}),
      posture: this.posture,
      buy: this.allowBuy,
      defendSites: [...this.defendSites],
      tactics: this.tactics.saveState(),
      special: this.special.saveState(),
      raids: this.raids.saveState(),
      guard: structuredClone(this.guard.st),
      ...(this.assault.st ? { assault: structuredClone(this.assault.st) } : {}),
    };
  }

  loadState(saved: ReturnType<AiCommander['saveState']>): void {
    const s = structuredClone(saved);
    this.nextThink = s.nextThink;
    this.nextReconMissionAt = s.nextReconMissionAt ?? 40;
    this.posture = s.posture ?? 'attack';
    this.allowBuy = s.buy ?? true;
    this.defendSites = s.defendSites ? [...s.defendSites] : [];
    this.ambushOpts = s.ambushOpts;
    if (s.tactics) this.tactics.loadState(s.tactics);
    if (s.special) this.special.loadState(s.special);
    if (s.raids) this.raids.loadState(s.raids);
    if (s.guard) this.guard.st = s.guard;
    // (an endless distance comes back from a save as null)
    this.assault.st = s.assault ? { ...s.assault, best: s.assault.best ?? Infinity } : null;
    this.groupTasks.clear();
    for (const [k, v] of s.groupTasks) this.groupTasks.set(k, v);
    this.truckTasks.clear();
    for (const [k, v] of s.truckTasks) this.truckTasks.set(k, v);
    this.waveTasks = s.waveTasks ?? [];
    this.ambushTasks.clear();
    for (const [k, v] of s.ambushTasks ?? []) this.ambushTasks.set(k, v);
  }

  update(sim: Sim): void {
    if (sim.time < this.nextThink || sim.winner >= 0) return;
    this.nextThink = sim.time + (this.posture === 'ambush' ? 0.5 : 2.5);
    if (this.allowBuy) {
      sim.sides[this.side].points += (this.difficulty - 1) * 3;
      if (!this.builder.update(sim)) this.buy(sim);
    }
    if (!sim.mission) this.special.update(sim, this.allowBuy);
    if (this.posture === 'defend') {
      this.runDefence(sim);
      // scripted waves (e.g. a phase-2 relief attack) march even while the garrison holds its site
      if (sim.mission && (sim.mission.pendingWaves.length > 0 || this.waveTasks.length > 0)) this.runWaves(sim);
    } else if (this.posture === 'waves') {
      this.runWaves(sim);
    } else if (this.posture === 'ambush') {
      this.runAmbush(sim);
    } else if (isAttacker(sim, this.side)) {
      const raiders = sim.groups.get(this.raids.raid?.groupId ?? -1);
      this.assault.raiders = raiders ? new Set(raiders.members) : new Set();
      this.assault.update(sim, this.guard);
      this.raids.updateSiege(sim, this.assault.free(sim), this.tactics);
      this.assault.feed(sim);
    } else {
      this.formGroups(sim);
      if (!sim.mission) {
        const groups = [...sim.groups.values()].filter((g) => g.side === this.side);
        const raiders = this.raids.raid?.groupId ?? -1;
        this.tactics.away = new Set([raiders, ...this.guard.st.groups]);
        this.tactics.update(sim, groups);
        this.guard.update(sim, groups, this.tactics, raiders);
        this.raids.update(sim, groups.filter((g) => !this.guard.commands(g.id)), this.tactics);
      }
      this.runGroups(sim);
      this.runTransports(sim);
    }
    this.runHelicopters(sim);
    this.runSupport(sim);
    if (this.posture !== 'ambush') this.runDrones(sim);
    this.callAir(sim);
  }

  /** Waves posture: group each arriving wave, march along its approach waypoints, dismount infantry near target, and attack together. */
  private enqueueWave(sim: Sim, w: { unitIds: number[]; route: { x: number; z: number }[]; target: { x: number; z: number } }): void {
    const allUnits = w.unitIds.map((id) => sim.units.get(id)).filter((u): u is Unit => Boolean(u && u.alive));
    const vehicles = allUnits.filter(
      (u) => u.onMap && !u.isAir && !u.isInfantry && u.spec.cls !== 'mortar' && u.spec.cls !== 'artillery' && u.spec.cls !== 'supply',
    );
    let groupId = -1;
    if (vehicles.length >= 2) {
      const g = createGroup(sim, vehicles);
      if (g) {
        g.formation = 'column';
        groupId = g.id;
      }
    }
    const task: WaveTask = {
      groupId,
      unitIds: allUnits.map((u) => u.id),
      waypoints: w.route.map((p) => ({ x: p.x, z: p.z })),
      waypointIdx: 0,
      target: { x: w.target.x, z: w.target.z },
      dismounted: false,
    };
    this.waveTasks.push(task);
    const goal = task.waypoints[0] ?? task.target;
    if (groupId >= 0) {
      const g = sim.groups.get(groupId);
      if (g) groupMove(sim, g, goal.x, goal.z, { aggressive: true });
    } else {
      const movable = allUnits.filter((u) => u.onMap && !u.isAir);
      if (movable.length > 0) orderMove(sim, movable, goal.x, goal.z, { aggressive: true });
    }
  }

  private runWaves(sim: Sim): void {
    if (sim.mission && sim.mission.pendingWaves.length > 0) {
      while (sim.mission.pendingWaves.length > 0) {
        const w = sim.mission.pendingWaves.shift()!;
        this.enqueueWave(sim, w);
      }
    }
    const kept: WaveTask[] = [];
    for (const task of this.waveTasks) {
      task.unitIds = task.unitIds.filter((id) => sim.units.get(id)?.alive);
      if (task.unitIds.length === 0) continue;
      kept.push(task);

      const g = task.groupId >= 0 ? sim.groups.get(task.groupId) : undefined;
      if (g) {
        // Keep dismounted infantry independent so they do not slow down vehicles in the group.
        for (const u of g.units(sim)) {
          if (u.isInfantry) {
            leaveGroup(sim, u);
            if (!task.unitIds.includes(u.id)) task.unitIds.push(u.id);
          }
        }
      }

      const units = task.unitIds.map((id) => sim.units.get(id)!).filter((u) => u.onMap && !sim.mission?.retreatingUnitIds.has(u.id));
      const gx = g ? g.ax : units.length > 0 ? units.reduce((a, u) => a + u.x, 0) / units.length : task.target.x;
      const gz = g ? g.az : units.length > 0 ? units.reduce((a, u) => a + u.z, 0) / units.length : task.target.z;

      let goal = task.waypointIdx < task.waypoints.length ? task.waypoints[task.waypointIdx]! : task.target;
      if (task.waypointIdx < task.waypoints.length && Math.hypot(goal.x - gx, goal.z - gz) < 160) {
        task.waypointIdx++;
        goal = task.waypointIdx < task.waypoints.length ? task.waypoints[task.waypointIdx]! : task.target;
        if (g) groupMove(sim, g, goal.x, goal.z, { aggressive: true });
      }

      const dTarget = Math.hypot(task.target.x - gx, task.target.z - gz);
      const carriers = units.filter((u) => u.passengers.length > 0);
      if (carriers.length === 0) {
        task.dismounted = true;
      } else if (!task.dismounted && ((task.waypointIdx >= task.waypoints.length && dTarget < 520) || carriers.some((c) => sim.time - c.hitAt < 3 && dTarget < 750))) {
        if (g) g.path = null;
        for (const c of carriers) {
          if (Math.abs(c.speed) <= 1.5) {
            const paxIds = [...c.passengers];
            unloadNow(sim, c);
            for (const pid of paxIds) {
              const sq = sim.units.get(pid);
              if (!sq || !sq.alive || !sq.onMap) continue;
              if (sq.groupId >= 0) leaveGroup(sim, sq);
              if (!task.unitIds.includes(sq.id)) task.unitIds.push(sq.id);
              orderMove(sim, [sq], task.target.x + (sim.rng.next() - 0.5) * 140, task.target.z + (sim.rng.next() - 0.5) * 140, { aggressive: true });
            }
          } else if (c.orders[0]?.kind !== 'unload') {
            orderUnload(sim, [c]);
          }
        }
        if (units.every((u) => u.passengers.length === 0)) task.dismounted = true;
      }

      const waitingDismount = !task.dismounted && task.waypointIdx >= task.waypoints.length && dTarget < 520 && carriers.length > 0;
      if (g && !waitingDismount && !g.path && Math.hypot(goal.x - gx, goal.z - gz) > 100) {
        g.formation = dTarget > 1100 ? 'column' : 'wedge';
        groupMove(sim, g, goal.x + (sim.rng.next() - 0.5) * 80, goal.z + (sim.rng.next() - 0.5) * 80, { aggressive: true });
      }

      for (const u of units) {
        if (u.groupId >= 0 || u.isAir || u.garrison >= 0 || u.orders.length > 0 || u.path) continue;
        if (u.isInfantry) {
          if (Math.hypot(task.target.x - u.x, task.target.z - u.z) > 140) {
            orderMove(sim, [u], task.target.x + (sim.rng.next() - 0.5) * 140, task.target.z + (sim.rng.next() - 0.5) * 140, { aggressive: true });
          }
        } else if (Math.hypot(goal.x - u.x, goal.z - u.z) > 120) {
          orderMove(sim, [u], goal.x, goal.z, { aggressive: true });
        }
      }
    }
    this.waveTasks = kept;
  }

  /** Ambush posture: hold fire concealed until trigger range / spotted / hit, fire, then withdraw. */
  private runAmbush(sim: Sim): void {
    if (sim.mission && sim.mission.pendingAmbushes.length > 0) {
      while (sim.mission.pendingAmbushes.length > 0) {
        const a = sim.mission.pendingAmbushes.shift()!;
        const u = sim.units.get(a.unitId);
        if (u && u.alive) u.holdFire = true;
        this.ambushTasks.set(a.unitId, {
          unitId: a.unitId,
          triggerRange: a.triggerRange,
          holdSeconds: a.holdSeconds,
          retreatStrength: a.retreatStrength,
          retreatTo: { x: a.retreatTo.x, z: a.retreatTo.z },
          phase: 'waiting',
          openedAt: -1,
          firstShotAt: -1,
        });
      }
    }

    const own = this.own(sim).filter((u) => !sim.mission?.isManagedEnemyUnit(u.id));
    const enemySide = (1 - this.side) as Side;
    for (const u of own) {
      if (this.ambushTasks.has(u.id)) continue;
      const hasAtgm = u.weapons.some((w) => w.spec.kind === 'atgm');
      const fallbackRetreat = sim.map.entries.find((e) => e.side === this.side);
      u.holdFire = true;
      this.ambushTasks.set(u.id, {
        unitId: u.id,
        triggerRange: this.ambushOpts?.triggerRange ?? (hasAtgm ? 900 : 350),
        holdSeconds: this.ambushOpts?.holdSeconds ?? 25,
        retreatStrength: this.ambushOpts?.retreatStrength ?? 0.65,
        retreatTo: this.ambushOpts?.retreatTo
          ? { ...this.ambushOpts.retreatTo }
          : { x: fallbackRetreat ? fallbackRetreat.x : this.side === 1 ? 3500 : -3500, z: u.z },
        phase: 'waiting',
        openedAt: -1,
        firstShotAt: -1,
      });
    }

    const hostiles = sim.unitList.filter((e) => e.alive && e.onMap && !e.isAir && e.side !== this.side);

    for (const [id, task] of [...this.ambushTasks]) {
      const u = sim.units.get(id);
      if (!u || !u.alive) {
        this.ambushTasks.delete(id);
        continue;
      }
      if (!u.onMap || sim.mission?.retreatingUnitIds.has(u.id)) continue;

      if (task.phase === 'waiting') {
        u.holdFire = true;
        const spotted = u.visibleTo[enemySide];
        const firedOn = sim.time - u.hitAt < 3 || u.suppression > 0.15 || u.strength() < 0.99;
        let inRange = false;
        if (!spotted && !firedOn) {
          for (const e of hostiles) {
            const d = Math.hypot(e.x - u.x, e.z - u.z);
            if (d > task.triggerRange) continue;
            const ey = e.y + (e.isInfantry ? 1.2 : e.spec.size.h * 0.8);
            if (u.los.has(e.id) || sim.clearLine(u.x, u.y + u.eyeHeight, u.z, e.x, ey, e.z, u.garrison, e.garrison)) {
              inRange = true;
              break;
            }
          }
        }
        if (inRange || spotted || firedOn) {
          task.phase = 'firing';
          task.openedAt = sim.time;
          u.holdFire = false;
        }
      } else if (task.phase === 'firing') {
        u.holdFire = false;
        if (task.firstShotAt < 0 && u.firedAt >= task.openedAt) {
          task.firstShotAt = u.firedAt;
        }
        const timedOut =
          task.firstShotAt >= 0
            ? sim.time - task.firstShotAt >= task.holdSeconds
            : sim.time - task.openedAt >= task.holdSeconds * 2.5;
        const tookLosses = u.strength() <= task.retreatStrength;
        if (timedOut || tookLosses) {
          task.phase = 'retreating';
          u.holdFire = true;
          orderMove(sim, [u], task.retreatTo.x, task.retreatTo.z, { fast: true, aggressive: false });
        }
      } else {
        const dRetreat = Math.hypot(task.retreatTo.x - u.x, task.retreatTo.z - u.z);
        if (dRetreat <= 90) {
          u.holdFire = false;
        } else if (u.orders.length === 0 && !u.path) {
          u.holdFire = true;
          orderMove(sim, [u], task.retreatTo.x, task.retreatTo.z, { fast: true, aggressive: false });
        }
      }
    }
  }

  /** Defend posture: hold sites, garrison nearby buildings, counter-attack into threatened sites with mobile reserves. */
  private runDefence(sim: Sim): void {
    if (this.defendSites.length === 0) return;
    const waveUnitIds = new Set<number>();
    for (const t of this.waveTasks) for (const id of t.unitIds) waveUnitIds.add(id);
    for (const name of this.defendSites) {
      const site = sim.map.settlements.find((s) => s.name === name);
      if (!site) continue;
      for (const sq of this.own(sim)) {
        if (sim.mission?.isManagedEnemyUnit(sq.id) || waveUnitIds.has(sq.id)) continue;
        if (!sq.onMap || sq.garrison >= 0 || !canGarrison(sq) || sq.groupId >= 0 || sq.orders.length > 0 || sq.path) continue;
        if (Math.hypot(sq.x - site.x, sq.z - site.z) > site.r + 120) continue;
        const bi = this.pickGarrisonBuilding(sim, sq, site.x, site.z, Math.max(120, site.r));
        if (bi >= 0) orderGarrison(sim, [sq], bi);
      }
      const ob = sim.objectives.find((o) => o.site.name === name);
      const contested = ob ? ob.contested : false;
      const notOwned = ob ? ob.owner !== this.side : false;
      const enemyNear = sim.unitList.some(
        (e) => e.onMap && e.side !== this.side && e.visibleTo[this.side] && Math.hypot(e.x - site.x, e.z - site.z) <= site.r + 300,
      );
      if (!contested && !notOwned && !enemyNear) continue;

      const candidates = this.own(sim)
        .filter((u) => {
          if (sim.mission?.isManagedEnemyUnit(u.id) || waveUnitIds.has(u.id)) return false;
          if (!u.onMap || u.isAir || u.isInfantry) return false;
          if (u.spec.cls === 'artillery' || u.spec.cls === 'mortar') return false;
          if (u.orders.length > 0 || u.path || u.moving) return false;
          const d = Math.hypot(u.x - site.x, u.z - site.z);
          return d <= 900 && d > site.r * 0.6;
        })
        .sort((a, b) => Math.hypot(a.x - site.x, a.z - site.z) - Math.hypot(b.x - site.x, b.z - site.z))
        .slice(0, 3);

      for (const u of candidates) {
        const ang = sim.rng.next() * Math.PI * 2;
        const rad = Math.sqrt(sim.rng.next()) * site.r * 0.5;
        orderMove(sim, [u], site.x + Math.cos(ang) * rad, site.z + Math.sin(ang) * rad, { aggressive: true });
      }
    }
  }

  private own(sim: Sim): Unit[] {
    return sim.unitList.filter((u) => u.alive && u.side === this.side && !u.haul);
  }

  private buy(sim: Sim): void {
    const pkgs = packagesOf(sim, this.side).filter((p) => !p.special);
    const units = this.own(sim);
    // an attack far from home lives on its supply trucks
    if (isAttacker(sim, this.side) && sim.time > sim.siege!.startsAt + 120) {
      const trucks = pkgs.filter((p) => kindOf(p) === 'supply');
      const have = units.filter((u) => u.spec.cls === 'supply').length + sim.sides[this.side].queue.filter((q) => kindOf(q.pkg) === 'supply').length;
      const truck = trucks[have % Math.max(1, trucks.length)];
      if (truck && have < SIEGE_SUPPLY) {
        buyPackage(sim, this.side, truck);
        return;
      }
    }
    // the waves of an attack come on top of what is bought: keep the field manageable
    if (sim.siege && units.length >= SIEGE_MAX_UNITS * this.difficulty) return;
    const queued = sim.sides[this.side].queue.map((q) => q.pkg);
    const count = (cls: string) => units.filter((u) => u.spec.cls === cls).length + queued.filter((p) => kindOf(p) === cls).length;
    // buy one artillery package when points allow (or save for it once basic support is out)
    if (count('artillery') === 0) {
      const artyPkgs = pkgs.filter((p) => kindOf(p) === 'artillery');
      const affordableArty = artyPkgs.filter((p) => sim.sides[this.side].points >= p.cost + 40);
      if (affordableArty.length > 0) {
        const pick = affordableArty[affordableArty.length === 1 ? 0 : sim.rng.int(0, affordableArty.length - 1)]!;
        buyPackage(sim, this.side, pick);
        return;
      }
      if (artyPkgs.length > 0 && count('mortar') > 0 && count('supply') > 0 && sim.time > 90 && units.length >= 12) return;
    }
    const total = Math.max(1, Object.keys(MIX).reduce((a, c) => a + count(c), 0));
    // the most under-represented kind is bought first; break ties randomly across variants
    let bestGap = -Infinity;
    const tied: Package[] = [];
    for (const p of pkgs) {
      const k = kindOf(p);
      if (k === 'artillery') continue;
      const gap = (MIX[k] ?? 0) - count(k) / total;
      if (gap > bestGap + 1e-6) {
        bestGap = gap;
        tied.length = 0;
        tied.push(p);
      } else if (Math.abs(gap - bestGap) <= 1e-6) {
        tied.push(p);
      }
    }
    if (tied.length === 0) return;
    const affordable = tied.filter((p) => sim.sides[this.side].points >= p.cost + 40);
    if (affordable.length === 0) return;
    const best = affordable[affordable.length === 1 ? 0 : sim.rng.int(0, affordable.length - 1)]!;
    buyPackage(sim, this.side, best);
  }

  /** Idle armour near each other becomes a battle group of up to five. */
  private formGroups(sim: Sim): void {
    const idle = this.own(sim).filter(
      (u) =>
        !sim.mission?.isManagedEnemyUnit(u.id) &&
        u.onMap &&
        u.groupId < 0 &&
        !u.isAir &&
        !u.isInfantry &&
        (sim.mission !== null || !u.immobilized) &&
        (u.spec.cls === 'tank' || u.spec.cls === 'ifv' || u.spec.cls === 'aa') &&
        u.orders.length === 0 &&
        !u.path,
    );
    while (idle.length >= 2) {
      const lead = idle.shift()!;
      const near = idle.filter((u) => Math.hypot(u.x - lead.x, u.z - lead.z) < 700).slice(0, 4);
      if (near.length === 0) continue;
      for (const u of near) idle.splice(idle.indexOf(u), 1);
      const g = createGroup(sim, [lead, ...near]);
      if (g) g.formation = 'column';
    }
  }

  private objectiveScore(o: Objective, fromX: number, fromZ: number, i: number): number {
    let v = o.owner === this.side ? 0.6 : o.owner === -1 ? 3 : 2.2;
    if (o.contested) v += 1.5;
    // do not send everyone to the same place
    let assigned = 0;
    for (const t of this.groupTasks.values()) if (t.objective === i) assigned++;
    v /= 1 + assigned * 0.8;
    return v / (1 + Math.hypot(o.site.x - fromX, o.site.z - fromZ) / 2500);
  }

  /** How pressing an objective is to a defender: lost, fought over or with the enemy in sight of it, and not yet covered by others. */
  private holdScore(sim: Sim, o: Objective, i: number, fromX: number, fromZ: number, groupId: number): number {
    if (!wants(sim, this.side, i)) return 0;
    let enemies = 0;
    for (const e of sim.unitList) if (e.onMap && !e.isAir && e.side !== this.side && e.visibleTo[this.side] && Math.hypot(e.x - o.site.x, e.z - o.site.z) < 1300) enemies++;
    let v = (o.owner === this.side ? 1 : 2) + (o.contested ? 1.5 : 0) + Math.min(2, enemies * 0.35);
    let others = 0;
    for (const [id, t] of this.groupTasks) if (id !== groupId && t.objective === i) others++;
    v /= 1 + others * 0.7;
    return v / (1 + Math.hypot(o.site.x - fromX, o.site.z - fromZ) / 2500);
  }

  private pickObjective(sim: Sim, x: number, z: number): number {
    if (this.assault.target >= 0) return this.assault.target;
    let best = 0;
    let bestScore = -Infinity;
    sim.objectives.forEach((o, i) => {
      let s = isDefender(sim, this.side) ? this.holdScore(sim, o, i, x, z, -1) : this.objectiveScore(o, x, z, i);
      if (!sim.mission && i === this.tactics.focus()) s *= 2.5;
      if (s > bestScore) {
        bestScore = s;
        best = i;
      }
    });
    return best;
  }

  /** Objective for a group on its own; in a skirmish one it has a way to and that needs no massed assault. */
  private pickForGroup(sim: Sim, g: BattleGroup): number {
    if (sim.mission) return this.pickObjective(sim, g.ax, g.az);
    const hold = isDefender(sim, this.side);
    const scored = sim.objectives
      .map((o, i) => ({ i, o, s: hold ? this.holdScore(sim, o, i, g.ax, g.az, g.id) : this.tactics.mayTakeAlone(sim, o) ? this.objectiveScore(o, g.ax, g.az, i) : 0 }))
      .sort((a, b) => b.s - a.s);
    return (scored.find((c) => c.s > 0 && canReach(sim, g, c.o.site.x, c.o.site.z)) ?? scored[0]!).i;
  }

  private runGroups(sim: Sim): void {
    for (const [id] of this.groupTasks) if (!sim.groups.has(id)) this.groupTasks.delete(id);
    for (const g of sim.groups.values()) {
      if (g.side !== this.side) continue;
      const units = g.units(sim);
      if (units.length === 0 || units.some((u) => sim.mission?.isManagedEnemyUnit(u.id))) continue;
      let task = this.groupTasks.get(g.id);
      if (this.raids.commands(g.id) || this.guard.commands(g.id)) {
        this.groupTasks.delete(g.id);
        continue;
      }
      if (!sim.mission && this.tactics.commands(g.id)) {
        this.groupTasks.delete(g.id); // a new task once the withdrawal or the assault is over
        this.fightOnTheWay(sim, g, units);
        continue;
      }
      if (!task || sim.time > task.retaskAt) {
        const objective = this.pickForGroup(sim, g);
        const site = sim.objectives[objective]!.site;
        // a defending group already in place stays dug in
        const stay = isDefender(sim, this.side) && !g.path && Math.hypot(site.x - g.ax, site.z - g.az) < 330;
        task = { objective, resumeAt: 0, retaskAt: sim.time + 60 };
        this.groupTasks.set(g.id, task);
        if (!stay) this.sendGroup(sim, g, objective);
      }
      const o = sim.objectives[task.objective]!;
      const dist = Math.hypot(o.site.x - g.ax, o.site.z - g.az);
      // contact: halt and fight for a while, then press on
      const contact = units.some((u) => [...u.los].some((id) => sim.units.get(id)?.visibleTo[this.side]));
      if (contact && g.path && task.resumeAt < sim.time) {
        g.path = null;
        g.formation = 'line';
        task.resumeAt = sim.time + 15;
      } else if (!g.path && task.resumeAt > 0 && sim.time > task.resumeAt && !contact) {
        task.resumeAt = 0;
        this.sendGroup(sim, g, task.objective);
      }
      // deploy squads from the IFVs short of the objective
      if (dist < 600) {
        if (g.formation === 'column') g.formation = 'wedge';
        const carriers = units.filter((u) => u.passengers.length > 0);
        if (carriers.length > 0) orderUnload(sim, carriers);
      }
      if (!g.path && dist < 200 && o.owner === this.side && !contact) task.retaskAt = Math.min(task.retaskAt, sim.time + 20);
    }
  }

  /** A group under the orders of an assault: squads get out short of the objective and vehicles spread out. */
  private fightOnTheWay(sim: Sim, g: BattleGroup, units: Unit[]): void {
    const plan = this.tactics.plan;
    if (!plan || this.tactics.isWithdrawing(g.id) || plan.phase !== 'assault') return;
    const o = sim.objectives[plan.objective]!;
    if (Math.hypot(o.site.x - g.ax, o.site.z - g.az) > 600) return;
    const carriers = units.filter((u) => u.passengers.length > 0);
    if (carriers.length > 0) orderUnload(sim, carriers);
  }

  private sendGroup(sim: Sim, g: BattleGroup, objective: number): void {
    const o = sim.objectives[objective]!;
    const dist = Math.hypot(o.site.x - g.ax, o.site.z - g.az);
    if (!sim.mission && this.tactics.boarding(sim, g, dist)) {
      // runGroups sends it off once the squads are in
      g.path = null;
      const task = this.groupTasks.get(g.id);
      if (task) task.resumeAt = sim.time + 4;
      return;
    }
    g.formation = dist > 1500 ? 'column' : 'wedge';
    groupMove(sim, g, o.site.x + (sim.rng.next() - 0.5) * 120, o.site.z + (sim.rng.next() - 0.5) * 120, { aggressive: true });
  }

  /** Trucks (and loose IFVs) drive their squads to a dismount point short of an objective. */
  private runTransports(sim: Sim): void {
    for (const u of this.own(sim)) {
      if (sim.mission?.isManagedEnemyUnit(u.id)) continue;
      if (!u.onMap || u.isAir || u.groupId >= 0 || u.spec.capacity === 0 || this.guard.keeps(u)) continue;
      let task = this.truckTasks.get(u.id);
      if (!task && u.passengers.length > 0 && u.orders.length === 0) {
        const objective = this.pickObjective(sim, u.x, u.z);
        const o = sim.objectives[objective]!;
        const d = Math.hypot(o.site.x - u.x, o.site.z - u.z);
        const stop = Math.max(0, d - (u.spec.cls === 'truck' ? 650 : 400)) / d;
        orderUnload(sim, [u], { x: u.x + (o.site.x - u.x) * stop, z: u.z + (o.site.z - u.z) * stop });
        task = { objective, phase: 'drive' };
        this.truckTasks.set(u.id, task);
      }
      if (!task) continue;
      // under fire on the way: everyone out now
      if (task.phase === 'drive' && sim.time - u.hitAt < 3 && u.passengers.length > 0) orderUnload(sim, [u]);
      if (task.phase === 'drive' && u.passengers.length === 0) {
        task.phase = 'unloading';
        const o = sim.objectives[task.objective]!;
        const squads = this.own(sim).filter((s) => s.isInfantry && s.onMap && s.orders.length === 0 && Math.hypot(s.x - u.x, s.z - u.z) < 60);
        orderMove(sim, squads, o.site.x, o.site.z, { aggressive: true });
        if (u.spec.cls === 'truck') {
          const pad = sim.pads[this.side];
          orderMove(sim, [u], pad.x, pad.z + 200);
          task.phase = 'home';
        } else {
          orderMove(sim, [u], o.site.x, o.site.z, { aggressive: true });
        }
      }
    }
    // idle squads (dismounted from groups or survivors) garrison held objectives or advance to take new ones
    for (const sq of this.own(sim)) {
      if (sim.mission?.isManagedEnemyUnit(sq.id)) continue;
      if (!sq.isInfantry || sq.spec.engineer || this.guard.keeps(sq) || !sq.onMap || sq.garrison >= 0 || sq.groupId >= 0 || sq.orders.length > 0 || sq.path) continue;
      if (sim.tick % 4 !== 0) continue;
      if (canGarrison(sq)) {
        const held = sim.objectives.find((ob) => ob.owner === this.side && Math.hypot(ob.site.x - sq.x, ob.site.z - sq.z) <= ob.site.r + 120);
        if (held) {
          const bi = this.pickGarrisonBuilding(sim, sq, held.site.x, held.site.z, Math.max(120, held.site.r));
          if (bi >= 0) {
            orderGarrison(sim, [sq], bi);
            continue;
          }
        }
      }
      const i = this.pickObjective(sim, sq.x, sq.z);
      const o = sim.objectives[i]!;
      if (Math.hypot(o.site.x - sq.x, o.site.z - sq.z) > 150) orderMove(sim, [sq], o.site.x + (sim.rng.next() - 0.5) * 200, o.site.z + (sim.rng.next() - 0.5) * 200, { aggressive: true });
    }
  }

  /** Picks the best intact building with free capacity near `(sx, sz)`, preferring tall ones facing the enemy. */
  private pickGarrisonBuilding(sim: Sim, sq: Unit, sx: number, sz: number, radius: number): number {
    const reserved = new Map<number, number>();
    for (const u of this.own(sim)) {
      const o = u.orders[0];
      if (o?.kind === 'garrison' && o.targetId !== undefined) reserved.set(o.targetId, (reserved.get(o.targetId) ?? 0) + 1);
    }
    const enemyEntries = sim.map.entries.filter((e) => e.side !== this.side);
    const ex0 = enemyEntries.length > 0 ? enemyEntries.reduce((a, e) => a + e.x, 0) / enemyEntries.length - sx : this.side === 0 ? 1 : -1;
    const ez0 = enemyEntries.length > 0 ? enemyEntries.reduce((a, e) => a + e.z, 0) / enemyEntries.length - sz : 0;
    const elen = Math.hypot(ex0, ez0) || 1;
    const ex = ex0 / elen;
    const ez = ez0 / elen;
    const lookX = sx + ex * (radius + 250);
    const lookZ = sz + ez * (radius + 250);
    const lookY = sim.map.heightAt(lookX, lookZ) + 2;
    let best = -1;
    let bestScore = -Infinity;
    for (let bi = 0; bi < sim.map.buildings.length; bi++) {
      if (sim.isBuildingWrecked(bi)) continue;
      const b = sim.map.buildings[bi]!;
      const ds = Math.hypot(b.x - sx, b.z - sz);
      if (ds > radius) continue;
      const cap = buildingCapacity(b.kind);
      const taken = sim.buildingOccupants(bi).length + (reserved.get(bi) ?? 0);
      if (taken >= cap) continue;
      const face = ((b.x - sx) * ex + (b.z - sz) * ez) / Math.max(40, radius);
      const win = garrisonWindow(sim, bi, lookX, lookZ, 0.4);
      const clear = sim.clearLine(win.x, win.y, win.z, lookX, lookY, lookZ, bi) ? 3 : 0;
      const score = Math.min(b.h, 9) * 0.4 + face * 4 + clear - Math.hypot(b.x - sq.x, b.z - sq.z) * 0.1;
      if (score > bestScore) {
        bestScore = score;
        best = bi;
      }
    }
    return best;
  }

  private runHelicopters(sim: Sim): void {
    for (const h of this.own(sim)) {
      if (!h.isAir || !h.onMap || h.rearmLeft > 0 || h.orders.length > 0 || sim.mission?.isManagedEnemyUnit(h.id)) continue;
      // the nearest armour the side can see, preferring tanks
      let best: Unit | null = null;
      let bestScore = 0;
      for (const t of sim.unitList) {
        if (!t.onMap || t.side === this.side || !t.visibleTo[this.side] || !t.armoured) continue;
        const d = Math.hypot(t.x - h.x, t.z - h.z);
        const score = ((t.spec.cls === 'tank' ? 2 : t.spec.cls === 'aa' ? 0.2 : 1) * this.guard.urgency(sim, t.x, t.z)) / (1 + d / 2000);
        if (score > bestScore) {
          bestScore = score;
          best = t;
        }
      }
      if (best) {
        orderAttack(sim, [h], best);
        continue;
      }
      // nothing seen: loiter behind the most contested objective
      if (sim.objectives.length === 0) continue;
      const o = sim.objectives.find((ob) => ob.contested) ?? sim.objectives[this.pickObjective(sim, h.x, h.z)]!;
      const back = this.side === 0 ? -900 : 900;
      if (Math.hypot(o.site.x + back - h.x, o.site.z - h.z) > 300) orderMove(sim, [h], o.site.x + back, o.site.z);
    }
  }

  /** Mortars and artillery stay behind the front; artillery targets enemy concentrations; supply rearms. */
  private runSupport(sim: Sim): void {
    const back = this.side === 0 ? -1 : 1;
    const groups = [...sim.groups.values()].filter((g) => g.side === this.side && g.members.length > 0);
    const seen = sim.unitList.filter((t) => t.onMap && t.side !== this.side && t.visibleTo[this.side] && !t.isAir);
    for (const u of this.own(sim)) {
      if (sim.mission?.isManagedEnemyUnit(u.id)) continue;
      if (!u.onMap || u.orders.length > 0 || u.path) continue;
      if (u.spec.cls === 'mortar') {
        if (this.posture === 'defend' || sim.objectives.length === 0) continue;
        const o = sim.objectives.find((ob) => ob.contested) ?? sim.objectives[this.pickObjective(sim, u.x, u.z)]!;
        const x = o.site.x + back * 1800;
        if (Math.hypot(x - u.x, o.site.z - u.z) > 500) orderMove(sim, [u], x + (sim.rng.next() - 0.5) * 300, o.site.z + (sim.rng.next() - 0.5) * 300);
      } else if (u.spec.cls === 'artillery') {
        if (u.weapons.some((w) => w.burstLeft > 0)) continue;
        const w = u.weapons.find((ws) => isIndirectWeapon(ws.spec.kind));
        const minAmmo = w?.spec.kind === 'mlrs' ? w.spec.burst : 1;
        if (w && w.ammo >= minAmmo && w.cooldown <= 0 && !u.moving) {
          const best = this.pickArtilleryTarget(sim, u, w.spec.minRange ?? 2000, w.spec.range * 0.95, seen);
          if (best && best.score >= (w.spec.kind === 'mlrs' ? 2.5 : 1.5)) {
            orderFireMission(sim, [u], best.x, best.z, false, w.spec.kind === 'mlrs' ? 1 : 2);
            continue;
          }
        }
        if (this.posture === 'defend' || sim.objectives.length === 0) continue;
        const o = sim.objectives.find((ob) => ob.contested) ?? sim.objectives[this.pickObjective(sim, u.x, u.z)]!;
        const standoff = (w?.spec.minRange ?? 2000) + 1400;
        const lim = MAP_HALF_M - 350;
        const x = Math.max(-lim, Math.min(lim, o.site.x + back * standoff));
        const z = Math.max(-lim, Math.min(lim, o.site.z));
        if (Math.hypot(x - u.x, z - u.z) > 650) {
          const tx = Math.max(-lim, Math.min(lim, x + (sim.rng.next() - 0.5) * 300));
          const tz = Math.max(-lim, Math.min(lim, z + (sim.rng.next() - 0.5) * 400));
          orderMove(sim, [u], tx, tz);
        }
      } else if (u.spec.cls === 'supply') {
        if (isAttacker(sim, this.side)) continue; // (aiSiege.ts)
        // back home to refill, else to the nearest group or artillery unit short of ammunition
        if (u.supplyLeft < (u.spec.supply ?? 0) * 0.15) {
          const e = sim.map.entries.find((en) => en.side === this.side)!;
          if (Math.hypot(e.x - u.x, e.z - u.z) > 400) orderMove(sim, [u], e.x, e.z);
          continue;
        }
        let best: { x: number; z: number } | null = null;
        let bestScore = 0;
        for (const g of groups) {
          const us = g.units(sim);
          let need = 0;
          for (const m of us) for (const w of m.weapons) if (w.spec.ammo < 9999) need += 1 - w.ammo / w.spec.ammo;
          const score = need / (1 + Math.hypot(g.ax - u.x, g.az - u.z) / 2000);
          if (score > bestScore && g.path === null) {
            bestScore = score;
            best = { x: g.ax + back * 60, z: g.az };
          }
        }
        for (const a of this.own(sim)) {
          if (!a.onMap || (a.spec.cls !== 'artillery' && a.spec.cls !== 'mortar') || a.moving) continue;
          let need = 0;
          for (const w of a.weapons) if (w.spec.ammo < 9999) need += 1 - w.ammo / w.spec.ammo;
          if (need < 0.4) continue;
          const score = (need * (a.spec.cls === 'artillery' ? 2.5 : 1.2)) / (1 + Math.hypot(a.x - u.x, a.z - u.z) / 3000);
          if (score > bestScore) {
            bestScore = score;
            best = { x: a.x + back * 30, z: a.z };
          }
        }
        if (best && bestScore > 0.3 && Math.hypot(best.x - u.x, best.z - u.z) > 50) orderMove(sim, [u], best.x, best.z);
      }
    }
  }

  private pickArtilleryTarget(sim: Sim, u: Unit, minR: number, maxR: number, seen: Unit[]): { x: number; z: number; score: number } | null {
    let best: Unit | null = null;
    let bestScore = 0;
    for (const t of seen) {
      if (!isCounterBatteryReady(sim, t, this.side)) continue;
      const d = Math.hypot(t.x - u.x, t.z - u.z);
      if (d < minR || d > maxR) continue;
      let score = 0;
      for (const o of seen) if (Math.hypot(o.x - t.x, o.z - t.z) < 120) score += o.isInfantry ? 2 : o.spec.cls === 'tank' ? 0.8 : 1.2;
      if (isRevealedArtillery(sim, t, this.side)) score *= 4;
      for (const f of sim.unitList) if (f.onMap && f.side === this.side && Math.hypot(f.x - t.x, f.z - t.z) < 160) score = 0;
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    return best ? { x: best.x, z: best.z, score: bestScore } : null;
  }

  private runDrones(sim: Sim): void {
    const revealedArty = sim.unitList.filter(
      (t) => t.onMap && t.side !== this.side && isRevealedArtillery(sim, t, this.side) && isCounterBatteryReady(sim, t, this.side),
    );
    const coveredByRecon = (x: number, z: number, r: number) =>
      sim.drones.some((d) => !d.done && !d.shotDown && d.side === this.side && d.visionRadius > 0 && Math.hypot(d.tx - x, d.tz - z) < r);

    // 1) Support recon drone missions: prefer revealed enemy artillery, else contested / unheld objectives
    if (sim.time >= this.nextReconMissionAt && sim.sides[this.side].reconMissions > 0 && !this.raids.keepsDrone(sim)) {
      const artyPick = revealedArty.find((t) => !coveredByRecon(t.x, t.z, 600));
      const objPick =
        sim.objectives.find((o) => o.contested && !coveredByRecon(o.site.x, o.site.z, 600)) ??
        sim.objectives.find((o) => o.owner !== this.side && !coveredByRecon(o.site.x, o.site.z, 600)) ??
        sim.objectives.find((o) => o.contested);
      const goal = artyPick ? { x: artyPick.x, z: artyPick.z } : objPick ? objPick.site : null;
      if (goal && callReconMission(sim, this.side, goal.x, goal.z)) {
        this.nextReconMissionAt = sim.time + 105 + sim.rng.next() * 35;
      }
    }

    // 2) Squad recon & FPV drones
    const fpvTargetsInFlight = new Set(
      sim.drones.filter((d) => !d.done && !d.shotDown && d.side === this.side && d.kind === 'fpv' && d.targetId >= 0).map((d) => d.targetId),
    );
    const seenVehicles = sim.unitList.filter((t) => t.onMap && t.side !== this.side && t.visibleTo[this.side] && !t.isAir && !t.isInfantry);

    for (const sq of this.own(sim)) {
      if (!sq.onMap || !sq.isInfantry) continue;
      // Squad recon drone: prefer revealed enemy artillery within 3 km, else nearest unheld objective
      if (sq.reconDrones > 0) {
        const artyGoal = revealedArty
          .filter((t) => Math.hypot(t.x - sq.x, t.z - sq.z) <= DRONE.reconRange && !coveredByRecon(t.x, t.z, 550))
          .sort((a, b) => Math.hypot(a.x - sq.x, a.z - sq.z) - Math.hypot(b.x - sq.x, b.z - sq.z))[0];
        if (artyGoal) {
          launchReconDrone(sim, sq, artyGoal.x, artyGoal.z);
        } else if (sim.time > 25 && sim.rng.next() < 0.12) {
          let nearest: Objective | null = null;
          let bestD = DRONE.reconRange;
          for (const o of sim.objectives) {
            if (o.owner === this.side) continue;
            const d = Math.hypot(o.site.x - sq.x, o.site.z - sq.z);
            if (d >= bestD) continue;
            if (coveredByRecon(o.site.x, o.site.z, 550)) continue;
            bestD = d;
            nearest = o;
          }
          if (nearest) {
            launchReconDrone(sim, sq, nearest.site.x + (sim.rng.next() - 0.5) * 100, nearest.site.z + (sim.rng.next() - 0.5) * 100);
          }
        }
      }

      // Squad FPV drone at spotted enemy vehicle within 5 km (strongly prefer revealed artillery)
      if (sq.fpvDrones > 0 && seenVehicles.length > 0) {
        let best: Unit | null = null;
        let bestScore = 0;
        let bestIsRevealedArty = false;
        for (const t of seenVehicles) {
          if (fpvTargetsInFlight.has(t.id)) continue;
          if (!isCounterBatteryReady(sim, t, this.side)) continue;
          const d = Math.hypot(t.x - sq.x, t.z - sq.z);
          if (d > DRONE.fpvRange) continue;
          const c = t.spec.cls;
          const revealed = isRevealedArtillery(sim, t, this.side);
          const w = revealed ? 40 : c === 'artillery' ? 12 : c === 'aa' ? 10 : c === 'mortar' ? 9 : c === 'ifv' ? 8 : c === 'tank' ? 5 : c === 'supply' ? 5 : 4;
          const score = w / (1 + d / 2500);
          if (score > bestScore) {
            bestScore = score;
            best = t;
            bestIsRevealedArty = revealed;
          }
        }
        if (best && (bestIsRevealedArty || (sim.time > 20 && sim.rng.next() < 0.22))) {
          if (launchFpvDrone(sim, sq, best.x, best.z, best.id)) {
            fpvTargetsInFlight.add(best.id);
          }
        }
      }
    }
  }

  private callAir(sim: Sim): void {
    if (airstrikeReadyIn(sim, this.side) > 0 || sim.sides[this.side].points < AIRSTRIKE[sim.factions[this.side]].cost + 60) return;
    const seen = sim.unitList.filter((t) => t.onMap && t.side !== this.side && t.visibleTo[this.side] && !t.isAir);
    let best: Unit | null = null;
    let bestScore = 0;
    for (const t of seen) {
      let score = 0;
      for (const o of seen) if (Math.hypot(o.x - t.x, o.z - t.z) < 90) score += o.spec.cls === 'tank' ? 3 : o.spec.cls === 'ifv' ? 2 : 1;
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    if (best && bestScore >= 5) callAirstrike(sim, this.side, best.x, best.z);
  }
}

function kindOf(p: Package): string {
  return SPEC[p.units[0]!].cls;
}
