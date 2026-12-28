// Messages between the game's rules (a program without a window) and the Godot version, which draws
// them. To Godot: frames of [u32 body length][u8 kind][body], little endian. From Godot: one JSON
// object per line. The Godot side of this file is godot/rules.gd and godot/battle.gd; change them together.

import type { Faction } from '../config';
import { CLIP_SECONDS, type ClipName } from '../render/infantryAnim';
import type { WeatherId } from '../sim/weatherRules';

export const PROTOCOL = 3;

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
  /** JSON OrderMark: where an order went, and `ack`, the unit's answer (Ack) */
  MARK: 7,
  /** JSON { text }: the rules stopped on an error */
  ERROR: 8,
  /** JSON LoopMix (soundBank.ts): engines, rotors, fires and weather round the ear, several times a second */
  MIX: 9,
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
  /** id, x, y, z, vx, vy, vz, a rocket or missile that leaves a trail of smoke (0 or 1), colour of its tracer (3) */
  SHELL: 11,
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
  /** the recordings (soundBank.ts): names of each kind, how loud they are and how far they carry, and those that go on and on */
  sounds: { shots: Record<string, readonly string[]>; groups: Record<string, { gain: number; carry: number; rank: number; vary: number }>; loops: readonly string[]; pad: number };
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

/** What is heard of an event: kind of recording, loudness, playing speed. Every event may carry some as `cues`. */
export type EventCue = [group: string, gain: number, rate: number];

/** Among the events: what the browser version reads straight from the battle. */
export type ToldEvent =
  | HouseDown
  /** a smoke screen opens: it grows to `r` metres in `bloom` seconds and is gone after `life` */
  | { t: 'cloud'; x: number; y: number; z: number; r: number; life: number; bloom: number }
  /** an illumination round opens `height` metres up and sinks */
  | { t: 'flare'; x: number; y: number; z: number; life: number; height: number; sink: number }
  /** a jet is about to pass the listener (command `ear`); heard at once */
  | { t: 'jet'; x: number; z: number; cues: EventCue[] }
  /** a report of the player's own units; `text` is empty when it is already in the messages; one of `clips` is the voice, if there is any */
  | { t: 'radio'; text: string; speech: string; clips: readonly string[]; x: number; z: number };

/** Sent among the events when a house collapses: which one, how tall it stood and what is left lying there. */
export interface HouseDown {
  t: 'houseDown';
  cues: EventCue[];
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

/** The answer to an order, sent with its mark on the map. */
export interface Ack {
  speech: string;
  clips: readonly string[];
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
  /** where the player listens: over the ground the camera looks at, `h` metres up */
  | { k: 'ear'; x: number; z: number; h: number }
  /**
   * Steering one unit by hand (stage J8 of docs/PLAN-GODOT.md), sent as often as the player's hands
   * move. The latest one counts. The rules keep it but do not act on it yet.
   */
  | { k: 'steer'; id: number; drive: number; turn: number; climb: number; aim: [number, number, number]; fire: boolean }
  | { k: 'release' }
  | { k: 'quit' }
);
