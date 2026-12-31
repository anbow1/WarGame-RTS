// Which animation clip a soldier plays, from the state the simulation exposes. Pure (no three.js),
// so it is easy to test. The clip names are those of the baked soldier models (infantryModels.ts).

export type ClipName =
  | 'idle' | 'aim' | 'walk' | 'run' | 'sprint' | 'crouch_run'
  | 'fire' | 'fire_move' | 'run_fire' | 'fire_kneel' | 'fire_prone' | 'fire_launcher'
  | 'reload' | 'throw'
  | 'stand_to_crouch' | 'stand_to_kneel' | 'kneel_to_stand' | 'kneel_to_prone' | 'prone_to_kneel' | 'prone_to_crouch'
  | 'crouch_idle' | 'prone_idle' | 'crawl' | 'turn' | 'die'
  | MoreClip;

/** Which way a man goes, seen from the way he faces: ahead, ahead and left, left and so on round. */
export const WAYS = ['f', 'fl', 'l', 'bl', 'b', 'br', 'r', 'fr'] as const;
type Way = (typeof WAYS)[number];

/** Movements added later; a soldier model may do without them (then clips.length() tells nothing and the old ones serve). */
export type MoreClip =
  | `walk_${Way}` | `creep_${Way}` | 'walk_2' | 'run_f'
  | 'idle_2' | 'aim_2' | 'crouch_idle_2' | 'crouch_idle_3'
  | 'turn_l' | 'turn_r' | 'crouch_turn_l' | 'crouch_turn_r' | 'reload_2' | 'hit'
  | 'die_front' | 'die_back' | 'die_right' | 'die_head' | 'die_behead' | 'die_crouch' | 'die_walk' | 'die_prone';

/** Seconds each clip of the soldier models lasts (the same in all files; a test compares them). */
export const CLIP_SECONDS: Record<Exclude<ClipName, MoreClip>, number> = {
  idle: 8.6, aim: 3.1333, walk: 1.3333, run: 0.7667, sprint: 0.5333, crouch_run: 0.8,
  fire: 1.2, fire_move: 1.0333, run_fire: 0.9667, fire_kneel: 0.8, fire_prone: 0.4667, fire_launcher: 2.6,
  reload: 3.7, throw: 3.5333,
  stand_to_crouch: 1.5333, stand_to_kneel: 0.9667, kneel_to_stand: 1.2667, kneel_to_prone: 2, prone_to_kneel: 2, prone_to_crouch: 1.8333,
  crouch_idle: 6.7333, prone_idle: 4.9667, crawl: 2.6333, turn: 1.3333, die: 4.4333,
};

/** The same for the movements added later. */
export const MORE_SECONDS: Record<MoreClip, number> = {
  walk_f: 1, walk_fl: 1, walk_l: 1, walk_bl: 0.9667, walk_b: 0.9667, walk_br: 1, walk_r: 1, walk_fr: 1,
  creep_f: 1, creep_fl: 1, creep_l: 1, creep_bl: 1, creep_b: 1, creep_br: 1, creep_r: 1, creep_fr: 1,
  walk_2: 1.3667, run_f: 0.5,
  idle_2: 2.1, aim_2: 2.1, crouch_idle_2: 2.1, crouch_idle_3: 2,
  turn_l: 1, turn_r: 1, crouch_turn_l: 1.2667, crouch_turn_r: 1.2333, reload_2: 3.3, hit: 0.4333,
  die_front: 3.4333, die_back: 2.9667, die_right: 3.3, die_head: 2.8333, die_behead: 3.7, die_crouch: 1.9, die_walk: 3.0667, die_prone: 0.8,
};

/** Ground speed (m/s) of those of them that travel, measured in the files. */
export const MORE_SPEED: Partial<Record<ClipName, number>> = {
  ...Object.fromEntries(WAYS.flatMap((w) => [[`walk_${w}`, 1.83], [`creep_${w}`, 1.93]])), walk_2: 0.94, run_f: 4.57,
};

/** Other ways to do the same: a man takes one of these, as chance has it. */
export const VARIANTS: Partial<Record<ClipName, readonly ClipName[]>> = {
  idle: ['idle', 'idle_2'], aim: ['aim', 'aim_2'], crouch_idle: ['crouch_idle', 'crouch_idle_2', 'crouch_idle_3'],
  walk: ['walk', 'walk_2', 'walk_f'], run: ['run', 'walk_f'], sprint: ['sprint', 'run_f'], reload: ['reload', 'reload_2'],
};

/** How a man falls: by what he was doing, and by chance. */
export function deathClips(was: { prone: boolean; crouching: boolean; moving: boolean }): readonly ClipName[] {
  if (was.prone) return ['die_prone'];
  if (was.crouching) return ['die_crouch'];
  if (was.moving) return ['die_walk', 'die_front', 'die_back', 'die_behead'];
  return ['die', 'die_front', 'die_back', 'die_right', 'die_head', 'die_behead'];
}

/** The movement for going one way while facing another: `angle` from where he faces to where he goes, to his left. */
export function wayClip(gait: 'walk' | 'creep', angle: number): ClipName {
  return `${gait}_${WAYS[((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8]!}`;
}

/** Clips that hold their last frame instead of repeating. */
export const ONE_SHOT: ReadonlySet<ClipName> = new Set<ClipName>([
  'reload', 'throw', 'stand_to_crouch', 'stand_to_kneel', 'kneel_to_stand', 'kneel_to_prone',
  'prone_to_kneel', 'prone_to_crouch', 'die', 'reload_2', 'hit',
  'die_front', 'die_back', 'die_right', 'die_head', 'die_behead', 'die_crouch', 'die_walk', 'die_prone',
]);

export interface InfantryInput {
  alive: boolean;
  /** ground speed, m/s */
  speed: number;
  /** moving at the slow march pace (otherwise a run) */
  marching: boolean;
  suppression: number;
  /** the man is lying down now (for the get-up hysteresis) */
  wasProne: boolean;
  /** standing in woods or a town */
  inCover: boolean;
  /** seconds since the squad last fired */
  sinceFired: number;
  /** this man carries the squad's launcher and it has a round left */
  launcher: boolean;
  /** stable per-man value in 0..1 */
  hash: number;
  /** his own choices (soldierMind.ts); without them the hash decides */
  pose?: 'stand' | 'kneel' | 'watch';
  kneels?: boolean;
  /** ground speed (m/s) each gait clip covers at rate 1, measured from the baked feet; defaults below */
  clipSpeeds?: Partial<Record<ClipName, number>>;
}

/** Fallback ground speed of the travelling clips at playback rate 1, m/s. */
export const DEFAULT_CLIP_SPEED: Partial<Record<ClipName, number>> = { walk: 1.3, run: 3.2, sprint: 5.5, crawl: 0.45 };

const RATE_MIN = 0.5;
const RATE_MAX = 1.6;

/** Playback rate that makes a travelling clip cover `speed` m/s on the ground (limits foot sliding). */
export function gaitRate(clip: ClipName, speed: number, speeds?: Partial<Record<ClipName, number>>): number {
  const natural = speeds?.[clip] ?? DEFAULT_CLIP_SPEED[clip] ?? 1;
  return clamp(speed / natural, RATE_MIN, RATE_MAX);
}

export interface InfantryAnim {
  clip: ClipName;
  /** the man should be lying down */
  prone: boolean;
  /** playback speed; walking and running scale with the ground speed */
  rate: number;
}

const FIRE_WINDOW = 1.2;
const AIM_WINDOW = 4;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export function pickInfantryAnim(i: InfantryInput): InfantryAnim {
  if (!i.alive) return { clip: 'die', prone: false, rate: 1 };
  const moving = i.speed > 0.6;
  const firing = i.sinceFired < FIRE_WINDOW;
  const prone = i.suppression > 0.35 || (i.wasProne && i.suppression > 0.12);
  if (prone) {
    if (moving) return { clip: 'crawl', prone, rate: gaitRate('crawl', i.speed, i.clipSpeeds) };
    return { clip: firing ? 'fire_prone' : 'prone_idle', prone, rate: 1 };
  }
  if (moving) {
    if (i.speed > 3.4) return { clip: 'sprint', prone, rate: gaitRate('sprint', i.speed, i.clipSpeeds) };
    if (i.marching) return { clip: firing ? 'fire_move' : 'walk', prone, rate: gaitRate('walk', i.speed, i.clipSpeeds) };
    return { clip: firing ? 'run_fire' : 'run', prone, rate: gaitRate('run', i.speed, i.clipSpeeds) };
  }
  if (firing) {
    if (i.launcher) return { clip: 'fire_launcher', prone, rate: 1 };
    return { clip: (i.kneels ?? (i.inCover && i.hash > 0.5)) ? 'fire_kneel' : 'fire', prone, rate: 1 };
  }
  if (i.sinceFired < AIM_WINDOW) return { clip: i.kneels ? 'crouch_idle' : 'aim', prone, rate: 1 };
  if (i.pose) return { clip: i.pose === 'kneel' ? 'crouch_idle' : i.pose === 'watch' ? 'aim' : 'idle', prone, rate: 1 };
  if (i.inCover) return { clip: i.hash < 0.7 ? 'crouch_idle' : 'idle', prone, rate: 1 };
  return { clip: i.hash < 0.8 ? 'idle' : 'crouch_idle', prone, rate: 1 };
}

/** Clips that take a man from standing to lying and back (played in order, then the posture flips). */
export const TO_PRONE: readonly ClipName[] = ['stand_to_kneel', 'kneel_to_prone'];
export const TO_STAND: readonly ClipName[] = ['prone_to_kneel', 'kneel_to_stand'];

/** A stationary man's occasional extra action, played once between the usual clips. */
export interface ActionInput {
  stationary: boolean;
  prone: boolean;
  /** an action or transition is already playing */
  busy: boolean;
  reloadDue: boolean;
  throwDue: boolean;
}

export function pickInfantryAction(i: ActionInput): 'throw' | 'reload' | null {
  if (i.busy || i.prone || !i.stationary) return null;
  if (i.throwDue) return 'throw';
  if (i.reloadDue) return 'reload';
  return null;
}

const RELOAD_CHANCE = 0.4;

/** Does this man reload after this burst? Stable per man and burst, so a squad never reloads together. */
export function reloadsAfterBurst(seed: number, burst: number): boolean {
  let h = (Math.imul(Math.floor(seed * 65536) + 1, 374761393) + Math.imul(burst + 1, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296 < RELOAD_CHANCE;
}

/** One man per squad throws the grenades and smoke: the third, or the last of a smaller squad. */
export function isThrower(index: number, men: number): boolean {
  return index === Math.min(2, men - 1);
}

/** Whether a squad carries an anti-tank launcher (ATGM or rocket weapon). */
export function hasLauncherWeapon(weapons: readonly { spec: { kind: string } }[]): boolean {
  return weapons.some((w) => w.spec.kind === 'atgm' || w.spec.kind === 'rocket');
}

/** One man per AT-capable squad carries the launcher: the second man (index 1). */
export function isLauncherMan(index: number, hasLauncher: boolean): boolean {
  return hasLauncher && index === 1;
}

export type InfantryMeshKind = 'full' | 'full_at' | 'near' | 'at' | 'lod';

/** Which instanced mesh draws this soldier: far LOD if available, else full (ultra close range) or medium, with AT mesh for the launcher man. */
export function pickInfantryMesh(
  index: number,
  hasLauncher: boolean,
  far: boolean,
  hasAtMesh: boolean,
  hasLodMesh: boolean,
  close = false,
  hasFullMesh = false,
  hasFullAtMesh = false,
): InfantryMeshKind {
  if (hasLodMesh && far) return 'lod';
  const at = isLauncherMan(index, hasLauncher);
  if (close && hasFullMesh) {
    if (at && hasFullAtMesh) return 'full_at';
    if (at && hasAtMesh) return 'at';
    return 'full';
  }
  if (at && hasAtMesh) return 'at';
  return 'near';
}
