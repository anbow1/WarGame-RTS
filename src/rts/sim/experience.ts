// Experience of the player's units in the campaign. Points come from what a unit destroys and from
// every mission it lives through. The rank they add up to is fixed when a mission starts and never
// changes during a battle, so skirmishes and single missions (all ranks 0) play as before.

import type { UnitClass } from '../config';
import type { Sim } from './sim';
import type { Unit } from './unit';

export type Rank = 0 | 1 | 2;

/** points a unit needs for ranks 1 and 2 */
export const RANK_XP = [0, 4, 10] as const;
/** the crew or squad as shown to the player */
export const RANK_NAME = ['nowi', 'doświadczeni', 'weterani'] as const;
/** every unit that lives through a won mission */
export const MISSION_XP = 2;
export const DEPOT_XP = 3;
export const DRONE_XP = 1;
export const JET_XP = 4;

export interface Skill {
  /** multiplies the scatter of guns and of indirect fire */
  scatter: number;
  /** multiplies the time between shots */
  reload: number;
  /** relative error in judging a moving target's speed */
  leadError: number;
  /** multiplies the hit chance of small arms */
  smallArms: number;
  /** multiplies how fast the unit gets over suppression */
  calm: number;
  /** multiplies how fast a supply vehicle hands out its load */
  supply: number;
}

export const SKILL: Record<Rank, Skill> = {
  0: { scatter: 1, reload: 1, leadError: 0.15, smallArms: 1, calm: 1, supply: 1 },
  1: { scatter: 0.9, reload: 0.95, leadError: 0.12, smallArms: 1.07, calm: 1.2, supply: 1.15 },
  2: { scatter: 0.8, reload: 0.9, leadError: 0.09, smallArms: 1.15, calm: 1.4, supply: 1.3 },
};

export function rankOf(xp: number | null | undefined): Rank {
  const v = xp ?? 0;
  return v >= RANK_XP[2] ? 2 : v >= RANK_XP[1] ? 1 : 0;
}

const KILL_XP: Partial<Record<UnitClass, number>> = { heli: 4, tank: 3, ifv: 2, aa: 2, artillery: 2 };

export function killXp(cls: UnitClass): number {
  return KILL_XP[cls] ?? 1;
}

/** Runs `act` with `unitId` as the one whose fire does the damage (-1: nobody's). */
export function asAttacker(sim: Sim, unitId: number, act: () => void): void {
  const before = sim.attackerId;
  sim.attackerId = unitId;
  act();
  sim.attackerId = before;
}

/** Points for the unit whose fire is doing the damage right now, if it stands against `victimSide`. */
export function creditAttacker(sim: Sim, victimSide: number, points: number): void {
  const u = sim.units.get(sim.attackerId);
  if (u && u.side !== victimSide) u.xp += points;
}

/** A squad filled up with new men knows less: their share of the points is lost. */
export function dilutedXp(xp: number | null, menBefore: number, menAfter: number): number | null {
  if (xp === null || menAfter <= menBefore) return xp;
  return Number(((xp * menBefore) / menAfter).toFixed(2));
}

export function setExperience(u: Unit, xp: number | null): void {
  u.xp = xp ?? 0;
  u.rank = rankOf(xp);
}
