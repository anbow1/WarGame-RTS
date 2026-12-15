// Ground-vehicle fuel constants and helpers.
// Only ground vehicles consume fuel (12 km per full tank); infantry and aircraft/helicopters do not.

import type { UnitSpec } from '../config';

/** Fuel fraction consumed per metre driven (full tank = 12 km). */
export const FUEL_PER_M = 1 / 12000;

/** Fuel fraction restored per second by a halted supply vehicle. */
export const REFUEL_PER_S = 0.05;

/**
 * Supply points (`supplyLeft`) spent per full tank (1.0 fuel) restored.
 * At 10 pts/tank (0.5 pts/s at REFUEL_PER_S), refuelling costs a small fraction of a 600-pt truck
 * compared to 100 pts per full ammo reload.
 */
export const REFUEL_SUPPLY_PER_TANK = 10;

/** Minimum fuel fraction restored to carried-over player vehicles during campaign refit. */
export const CARRY_MIN_FUEL = 0.6;

/** Minimum starting fuel fraction for enemy vehicles after campaign fuel supply scaling. */
export const ENEMY_MIN_FUEL = 0.05;

export function specUsesFuel(spec: Pick<UnitSpec, 'cls' | 'mobility'>): boolean {
  return spec.cls !== 'infantry' && spec.mobility !== 'air';
}

export function usesFuel(u: { isInfantry: boolean; isAir: boolean }): boolean {
  return !u.isInfantry && !u.isAir;
}

export function clampFuel(fuel: number): number {
  return Math.max(0, Math.min(1, fuel));
}

export function isOutOfFuel(u: { isInfantry: boolean; isAir: boolean; fuel: number }): boolean {
  return usesFuel(u) && u.fuel <= 0;
}

export function cannotMove(u: { isInfantry: boolean; isAir: boolean; fuel: number; immobilized: boolean }): boolean {
  return u.immobilized || isOutOfFuel(u);
}
