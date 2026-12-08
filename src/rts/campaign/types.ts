// Data definitions for scripted campaign missions and fixed map layouts.

import type { Faction, Side, UnitKey } from '../config';

export interface SiteDef {
  name: string;
  z: number;
  dxRiver: number;
  r: number;
  kind: 'village' | 'smallTown' | 'town';
}

export interface MapLayout {
  seed: number;
  settlements: SiteDef[];
  /** Entry x = ±(MAP_HALF_M - 40), side 0 west (-x), side 1 east. */
  entries: { side: Side; z: number }[];
}

export type CampaignDifficulty = 'normal' | 'hard';

export interface Area {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export type Place =
  | { entry: number; offset?: number }
  | { site: string; dx: number; dz: number }
  | { x: number; z: number };

export type PlayerRole = 'tank' | 'ifv' | 'truck' | 'mortar' | 'supply' | 'aa' | 'aaTeam';

export interface ForceDef {
  pkg?: string;
  role?: PlayerRole;
  units?: UnitKey[];
  at: Place;
  heading?: number;
  spacing?: number;
}

export type ObjectiveDef =
  | { id: string; kind: 'capture'; site: string; label: string; primary: boolean }
  | { id: string; kind: 'clear'; site: string; radius?: number; holdSeconds?: number; label: string; primary: boolean }
  | { id: string; kind: 'preserve'; maxVehicleLosses: number; label: string; primary: boolean };

export interface MissionDef {
  id: string;
  index: number;
  title: string;
  briefing: string[];
  /** replaces briefing[i] on the 'hard' difficulty (index -> text) */
  briefingHard?: Record<number, string>;
  debriefWin: string;
  debriefLose: string;
  playerSide: Side;
  area: Area;
  /** roles = buyable package roles for the player */
  player: { forces: ForceDef[]; points: number; income: boolean; roles: PlayerRole[] };
  enemy: {
    faction: Faction;
    forces: ForceDef[];
    /** extra enemy forces spawned only on the 'hard' campaign difficulty */
    hardForces?: ForceDef[];
    posture: 'defend' | 'attack';
    buy: boolean;
    points: number;
    defendSites: string[];
  };
  objectives: ObjectiveDef[];
  fail: { timeLimit?: number; maxLossFraction?: number };
}
