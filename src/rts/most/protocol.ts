// Messages between the game's rules (a program without a window) and the Godot version, which draws
// them. To Godot: frames of [u32 body length][u8 kind][body], little endian. From Godot: one JSON
// object per line. The Godot side of this file is godot/rules.gd and godot/battle.gd; change them together.

import type { BattleEnd, Briefing, CampaignMenu, MissionStart, Refit, RefitAct } from '../campaign/screens';
import type { CampaignDifficulty, CampaignId, WestFaction } from '../campaign/types';
import type { Faction } from '../config';
import type { Part, State as PartState } from '../map/baseLayout';
import type { HouseHit } from '../map/houseHits';
import { CLIP_SECONDS, type ClipName, MORE_SECONDS } from '../render/infantryAnim';
import type { Weather } from '../render/weather';
import type { BaseKind, BuildKind } from '../sim/base';
import type { Formation } from '../sim/groups';
import type { Controls, HandsKind } from '../sim/hands';
import type { BattleKind } from '../sim/siege';
import type { WeatherId } from '../sim/weatherRules';
import type { BasePanel } from '../ui/basePanel';
import type { OrderId } from '../ui/orderAvailability';
import type { PointMode } from '../ui/playerOrders';
import type { Detail } from '../ui/unitDetail';

export const PROTOCOL = 8;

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
  /** JSON Chosen: what the panel shows of the chosen units, after `select` and as it changes */
  CHOSEN: 10,
  /** JSON Aim: the answer to `aim` */
  AIM: 11,
  /** JSON Works: mines and positions on the ground, when they change */
  WORKS: 12,
  /** JSON Screen: what a screen round the battle shows, in answer to the commands that ask for one */
  SCREEN: 13,
  /** JSON Begin: whose battle it is and where to look, before its map */
  BEGIN: 14,
  /** JSON LessonCard or null: the lesson of the training mission, when it changes */
  LESSON: 15,
  /** JSON Crew or null: the machine steered by hand, many times a second; null when it is given back or lost */
  CREW: 16,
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
export const CLIPS = Object.keys({ ...CLIP_SECONDS, ...MORE_SECONDS }) as ClipName[];
export const DRONE_KINDS = ['recon', 'fpv', 'mission', 'lancet'] as const;

export interface Hello {
  protocol: number;
  hz: number;
  clips: string[];
  /** the recordings (soundBank.ts): names of each kind, how loud they are and how far they carry, and those that go on and on */
  sounds: { shots: Record<string, readonly string[]>; groups: Record<string, { gain: number; carry: number; rank: number; vary: number }>; loops: readonly string[]; pad: number };
  /** what each faction can buy */
  shop: Record<Faction, { id: string; label: string; cost: number }[]>;
  /** the map symbols of the kinds of units: inside of an SVG picture 26 by 18 */
  symbols: Record<string, string>;
  /** what the buildings of a base are put together from, and the files of those models */
  bases: Record<BaseKind | 'nest', Part[]>;
  parts: Record<string, string>;
  /** models that burn down to a heap */
  burns: string[];
  /** the bags of one breastwork: place (3), turn, brightness */
  bags: [number, number, number, number, number][];
  tips: Record<BuildKind, string>;
  /** the kinds of battle in the menu, and what each is about */
  kinds: Record<BattleKind, string>;
  /** what it adds to that when there are bases */
  basesInfo: Record<BattleKind, string>;
  /** the look of each weather and what it does to the fighting */
  weathers: (Weather & { name: string; hint: string })[];
}

/** A place to look from, in Godot's own angles. */
export interface View {
  x: number;
  z: number;
  dist: number;
  yaw: number;
  tilt: number;
}

export interface Begin {
  side: number;
  factions: [Faction, Faction];
  /** Optional second western army fighting on side 0. */
  ally?: Faction;
  weather: WeatherId;
  /** what the player can buy */
  shop: { id: string; label: string; cost: number; army?: Faction }[];
  view: View;
  /** what is said at the start */
  news: string[];
  /** the ground of a mission; nobody goes beyond it */
  area: { x0: number; z0: number; x1: number; z1: number } | null;
  /** null in a skirmish */
  mission: MissionStart | null;
  training: boolean;
  /** goes on from a saved game */
  loaded: boolean;
}

/** `back`: where the button back leads. */
export type Screen =
  | { s: 'home'; west: CampaignMenu; east: CampaignMenu; save: string; training: string; trained: boolean }
  | { s: 'brief'; brief: Briefing; back: 'home' | 'refit' }
  | { s: 'refit'; campaign: CampaignId; refit: Refit }
  | { s: 'saved'; ok: boolean; text: string }
  /** `mission`: what to send to try again; `campaign`: the one the mission belongs to */
  | { s: 'end'; end: BattleEnd; mission: MissionStart | null; campaign: CampaignId | null };

export interface LessonCard {
  step: number;
  total: number;
  title: string;
  text: string;
  praise: boolean;
  skippable: boolean;
  /** buttons to light up (ids of the browser's HUD) */
  hud: readonly string[];
  mark: { x: number; z: number; r: number } | null;
}

/** The tasks of a mission and how they stand. */
export interface MissionPanel {
  title: string;
  objectives: { text: string; status: string; secondary: boolean }[];
  notes: string[];
  convoy: { text: string; stopped: boolean; slow: boolean; detour: boolean } | null;
  /** columns with a way to go: the player's convoy, the enemy's */
  columns: { foe: boolean; detour: boolean; way: [number, number][]; x: number; z: number; r: number; label: string }[];
}

/** What does not change about a unit. */
export interface UnitCard {
  id: number;
  key: string;
  name: string;
  short: string;
  cls: string;
  side: number;
  /** Optional army of an infantry squad when its side has an ally. */
  army?: Faction;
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
  /** a house still stands but was struck: strength left (1 to 0) and where; `old` as in HouseDown */
  | { t: 'houseHurt'; index: number; hp: number; hits: HouseHit[]; x: number; y: number; z: number; old?: boolean }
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
  /** it lay in ruins already when the saved game was loaded */
  old?: boolean;
  cues: EventCue[];
  index: number;
  height: number;
  /** the blow that brought it down, if known */
  hit?: HouseHit;
  x: number;
  y: number;
  z: number;
  /** kind, place x y z, turn, lean, stretch (3), brightness */
  pieces: [string, number, number, number, number, number, number, number, number, number][];
}

/** An own unit in the unit bar and beside its sign. They come in the order of the bar. */
export interface OwnUnit {
  id: number;
  ammo: number;
  /** the group it belongs to (-1 none) */
  group: number;
  order: string;
  /** on the map; false for those carried */
  on: boolean;
  rank: number;
  /** the first of its kind in the bar */
  first: boolean;
  bar: string;
  sign: string;
}

export interface Panel {
  time: number;
  /** -1 while the battle goes on */
  winner: number;
  victory: [number, number];
  victoryGoal: number;
  points: number;
  /** points every 10 s */
  income: number;
  /** what the weather is called when it matters */
  weather: string;
  /** the attack or the defence; null in the meeting battle. `held`: places the attacker holds; `startsIn` and `left` in seconds */
  siege: { attacker: number; defended: number[]; held: number; startsIn: number; left: number } | null;
  /** air support: the text of its button and whether it can be called now */
  air: { text: string; off: boolean }[];
  /** reconnaissance flights left */
  recon: number;
  objectives: { name: string; x: number; z: number; r: number; owner: number; control: number; contested: boolean }[];
  own: OwnUnit[];
  /** where enemies out of sight were last seen */
  /** what the side's own supply trucks bring in, as told by their symbol */
  hauls: { id: number; sign: string }[];
  ghosts: { id: number; key: string; cls: string; x: number; z: number; age: number }[];
  /** buildings of the bases and depots the player knows of; `parts`: how each part of Hello.bases looks (r real, g ghost, b burnt, h hidden) */
  depots: { id: string; kind: string; side: number; x: number; y: number; z: number; rotation: number; hp: number; destroyed: boolean; label: string; progress: number; parts: string }[];
  base: BasePanel | null;
  queue: { label: string; eta: number }[];
  /** houses with men inside */
  garrisons: { x: number; y: number; z: number; side: number; count: number; cap: number }[];
  /** own drones and those jammed */
  drones: { id: number; sight: number; jammed: boolean }[];
  /** jammers that can be told of: reach, and whether it is transmitting */
  jammers: { id: number; r: number; on: boolean }[];
  rally: [number, number] | null;
  mission: MissionPanel | null;
  kills: number;
  losses: number;
}

/** What the panel and the map show of the chosen units. */
export interface Chosen {
  /** the living own ones among them */
  ids: number[];
  detail: Detail | null;
  orders: (OrderId | TakeOrder)[];
  /** beside the names of the orders: salvos left, whether a switch is on */
  smoke: number;
  autoSmoke: boolean;
  jam: boolean;
  mines: number;
  works: number;
  hold: boolean;
  shape: Formation | '';
  /** ways still to go; `foe` is the unit under attack (-1 none) */
  paths: { id: number; way: [number, number][]; attack: boolean; foe: number }[];
  /** one of each kind: how far it reaches with direct fire and which way it aims, and with indirect fire (farthest, nearest) */
  ranges: { id: number; direct: number; aim: number | null; far: number; near: number }[];
  /** ordered but not finished: mines and positions */
  jobs: { mine: boolean; x: number; z: number; corners: [number, number][] }[];
}

/** What would happen at the place under the cursor. */
export interface Aim {
  /** the same number as in the question */
  q: number;
  x: number;
  z: number;
  heading: number;
  ok: boolean;
  text: string;
  /** outline of a minefield, or the radius of what else would be placed there (0 nothing) */
  corners: [number, number][];
  r: number;
  /** the land where the building can stand, only when it changed: size of a cell, then i, j of each */
  land?: { cell: number; cells: number[] };
}

export interface Works {
  /** mines known to the player: where each lies, and the outline */
  fields: { id: number; own: boolean; corners: [number, number][]; mines: [number, number, number][] }[];
  /** positions seen: place and turn of each breastwork */
  posts: { id: number; nests: [number, number, number][] }[];
}

/** letters of Panel.depots[].parts */
export const PART_LETTER: Record<PartState, string> = { real: 'r', ghost: 'g', burnt: 'b', hidden: 'h' };

export interface StartCommand {
  k: 'start';
  player: Faction;
  enemy: Faction;
  /** Optional second western army fighting on side 0. */
  ally?: Faction;
  seed: number;
  difficulty: number;
  /** only in the meeting battle: the other two have prepared positions */
  bases: boolean;
  kind?: BattleKind;
  weather?: WeatherId;
}

/** Orders of the PC version only: to sit at the controls of a tank or helicopter, or of a drone. */
export type TakeOrder = 'take' | 'take-recon' | 'take-fpv';

/** The machine in the player's hands, as its crew sees it. */
export interface Crew {
  /** a unit, or a drone of the squad `squad` */
  id: number;
  squad: number;
  kind: HandsKind;
  name: string;
  /** what it can fire: name, rounds left and whether it is a guided missile; `weapon` is the place of the one chosen */
  weapons: [string, number, boolean][];
  weapon: number;
  /** seconds until it can fire, and what a full reload takes */
  reload: number;
  reloadOf: number;
  laid: boolean;
  /** metres to what the cross lies on, 0 for the sky */
  range: number;
  /** the unit there and the one the rangefinder follows, -1 none */
  under: number;
  lock: number;
  /** where a guided missile would go now: a unit, the place under the cross (-1), nowhere (-2) */
  aimed: number;
  /** metres over the ground and metres a second */
  alt: number;
  speed: number;
  /** drones: battery and radio link, 0..1 */
  battery: number;
  signal: number;
  jammed: boolean;
  fuel: number;
  smoke: number;
  note: string;
}

/** The answer to an order, sent with its mark on the map. */
export interface Ack {
  speech: string;
  clips: readonly string[];
}

type Selected = { ids: number[] };
/** What is under the cursor: a unit (-1 none) and the ray through it, for houses, bases and the ground. */
type Under = { unit: number; o: [number, number, number]; d: [number, number, number] };

export type Command = { n?: number } & (
  | StartCommand
  | { k: 'speed'; v: number }
  | { k: 'pause'; on: boolean }
  /** right click */
  | ({ k: 'click'; queue?: boolean; fast?: boolean } & Under & Selected)
  /** an order that waits for a place, given where the ray meets the ground */
  | ({ k: 'point'; mode: PointMode; build?: BuildKind; queue?: boolean; fast?: boolean } & Under & Selected)
  /** what would happen there; `mode` '' with infantry chosen asks about the house under the cursor */
  | ({ k: 'aim'; q: number; mode: PointMode | ''; build?: BuildKind } & Under & Selected)
  /** a front from a to b: the units face to the left of it */
  | ({ k: 'front'; a: [number, number]; b: [number, number]; queue?: boolean; fast?: boolean } & Selected)
  /** whose panel to send (Chosen); one enemy may be looked at */
  | ({ k: 'select' } & Selected)
  | ({ k: 'shape'; shape: Formation } & Selected)
  | ({ k: 'group' | 'disband' | 'rearm' | 'autoSmoke' | 'jam' } & Selected)
  | ({ k: 'pace'; run: boolean } & Selected)
  /** the next stage of the base */
  | { k: 'stage' }
  | ({ k: 'stop' } & Selected)
  | ({ k: 'holdFire'; on: boolean } & Selected)
  | ({ k: 'unload' } & Selected)
  | ({ k: 'leave' } & Selected)
  | ({ k: 'smoke' } & Selected)
  | { k: 'buy'; pkg: string }
  /** where the player listens: over the ground the camera looks at, `h` metres up */
  | { k: 'ear'; x: number; z: number; h: number }
  /**
   * Takes the controls of the first tank or helicopter among these units, or of a drone of the first
   * squad that has one (sent up if none is in the air). The battle then goes at its usual speed. Answered with CREW.
   */
  | { k: 'take'; ids: number[]; drone?: 'recon' | 'fpv' }
  /** own artillery fires at what the player at the controls looks at */
  | { k: 'callFire' }
  /** steering it by hand (hands.ts), sent as often as the player's hands move; the latest one counts */
  | ({ k: 'steer'; id: number } & Controls)
  | { k: 'release' }
  /** the first screen: both campaigns, the saved game, the training */
  | { k: 'home' }
  /** goes on with a campaign where it stands; `new` begins it anew, `brief` goes from the refit to the briefing and `refit` back */
  | { k: 'campaign'; id: CampaignId; act: 'go' | 'new' | 'brief' | 'refit'; west?: WestFaction; difficulty?: CampaignDifficulty }
  /** buys something between missions; `what`: the unit or the role */
  | { k: 'refit'; id: CampaignId; act: RefitAct; what: string }
  /** the briefing of a single mission or of the training */
  | { k: 'brief'; id: string; west: WestFaction; difficulty: CampaignDifficulty }
  /** `retry`: the campaign goes back to how it stood before the mission */
  | ({ k: 'mission'; retry?: boolean } & MissionStart)
  | { k: 'save'; cam: View }
  | { k: 'load' }
  | { k: 'convoy'; act: 'stop' | 'go' | 'slow' | 'detour' }
  /** in the training: where the player looks and how many sets of units are remembered, several times a second */
  | { k: 'look'; cam: View; groups: number }
  | { k: 'skip' }
  | { k: 'quit' }
);
