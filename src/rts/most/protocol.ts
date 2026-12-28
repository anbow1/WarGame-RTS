// Messages between the game's rules (a program without a window) and the Godot version, which draws
// them. To Godot: frames of [u32 body length][u8 kind][body], little endian. From Godot: one JSON
// object per line. The Godot side of this file is godot/rules.gd and godot/battle.gd; change them together.

import type { Faction } from '../config';
import { CLIP_SECONDS, type ClipName } from '../render/infantryAnim';
import type { WeatherId } from '../sim/weatherRules';

export const PROTOCOL = 2;

export const MSG = {
  /** JSON Hello, once at the start */
  HELLO: 1,
  /** the battlefield: [u32 header length][header JSON][data], see map.ts */
  MAP: 2,
  /** what moves, SIM_HZ times a second: Float32 values, see STATE */
  STATE: 3,
  /** JSON SimEvent[], only those the player sees or hears of */
  EVENTS: 4,
  /** JSON UnitCard[], before a unit first appears in a state */
  CARDS: 5,
  /** JSON Panel, a few times a second */
  PANEL: 6,
  /** JSON OrderMark: where an order went */
  MARK: 7,
  /** JSON { text }: the rules stopped on an error */
  ERROR: 8,
} as const;

/** Layout of a STATE message. After the head come the units, squads' men, shells, drones and jets. */
export const STATE = {
  /** time, last command number, winner, speed (0 = paused), then the counts: units, squads, shells, drones, jets */
  HEAD: 9,
  /**
   * id, x, y, z, heading, turret yaw, speed, strength 0..1, flags, gun elevation (rad), and how far the
   * loading ramp is open or the jammer's antenna is up (0..1)
   */
  UNIT: 11,
  /** a squad: id, number of men; then per man: x and z from the squad's place, the way he faces, clip (CLIPS, -1 not there), seconds into it */
  SQUAD: 2,
  MAN: 5,
  /** id, x, y, z, vx, vy, vz */
  SHELL: 7,
  /** id, x, y, z, heading, kind (DRONE_KINDS), side, shot down */
  DRONE: 8,
  /** id, x, y, z, dir x, dir z, side, aircraft (0 the side's usual one, 1 F-35), shot down */
  JET: 9,
} as const;

export const UNIT_FLAG = { ALIVE: 1, INSIDE: 2, HOLD_FIRE: 4, SUPPRESSED: 8, FIRING: 16, BURNING: 32, DUG_IN: 64,
  /** a helicopter in the air: its rotor is at full speed */
  AIRBORNE: 128,
  /** a wreck whose ammunition went off: the turret is off its ring */
  BLOWN: 256,
  /** given up: stands there whole, without burning */
  SURRENDERED: 512,
} as const;
/** What a soldier can be playing, in the order STATE counts them. */
export const CLIPS = Object.keys(CLIP_SECONDS) as ClipName[];
export const DRONE_KINDS = ['recon', 'fpv', 'mission', 'lancet'] as const;

export interface Hello {
  protocol: number;
  hz: number;
  clips: string[];
  /** what each faction can buy */
  shop: Record<Faction, { id: string; label: string; cost: number }[]>;
}

/** What does not change about a unit. */
export interface UnitCard {
  id: number;
  key: string;
  name: string;
  short: string;
  cls: string;
  side: number;
  /** length, width, height (m) */
  size: [number, number, number];
  tracked: boolean;
  amphibious: boolean;
  /** the squad's second man carries a launcher */
  launcher: boolean;
}

/** Sent among the events when a house collapses: which one, how tall it stood and what is left lying there. */
export interface HouseDown {
  t: 'houseDown';
  index: number;
  height: number;
  x: number;
  y: number;
  z: number;
  /** kind, place x y z, turn, lean, stretch (3), brightness */
  pieces: [string, number, number, number, number, number, number, number, number, number][];
}

export interface Panel {
  time: number;
  /** -1 while the battle goes on */
  winner: number;
  victory: [number, number];
  victoryGoal: number;
  points: number;
  objectives: { name: string; x: number; z: number; r: number; owner: number; control: number; contested: boolean }[];
  /** own units: ammunition left 0..1 and the group they belong to (-1 none) */
  own: { id: number; ammo: number; group: number; order: string }[];
  /** where enemies out of sight were last seen */
  ghosts: { id: number; key: string; x: number; z: number; age: number }[];
  /** buildings of the bases and depots the player knows of */
  depots: { id: string; kind: string; side: number; x: number; y: number; z: number; rotation: number; hp: number; destroyed: boolean; label: string }[];
  queue: { label: string; eta: number }[];
}

export interface StartCommand {
  k: 'start';
  player: Faction;
  enemy: Faction;
  seed: number;
  difficulty: number;
  bases: boolean;
  weather?: WeatherId;
}

type Selected = { ids: number[] };

export type Command = { n?: number } & (
  | StartCommand
  | { k: 'speed'; v: number }
  | { k: 'pause'; on: boolean }
  /** right click: the unit under the cursor (-1 none) and the ray through it, for houses, bases and the ground */
  | ({ k: 'click'; unit: number; o: [number, number, number]; d: [number, number, number]; queue?: boolean; fast?: boolean } & Selected)
  | ({ k: 'assault'; x: number; z: number; fast?: boolean } & Selected)
  | ({ k: 'stop' } & Selected)
  | ({ k: 'holdFire'; on: boolean } & Selected)
  | ({ k: 'unload' } & Selected)
  | ({ k: 'leave' } & Selected)
  | ({ k: 'smoke' } & Selected)
  | { k: 'buy'; pkg: string }
  /**
   * Steering one unit by hand (stage J8 of docs/PLAN-GODOT.md), sent as often as the player's hands
   * move. The latest one counts. The rules keep it but do not act on it yet.
   */
  | { k: 'steer'; id: number; drive: number; turn: number; climb: number; aim: [number, number, number]; fire: boolean }
  | { k: 'release' }
  | { k: 'quit' }
);
