// What each man of a squad on foot is doing: where he stands, which way he faces, which clip he plays and
// how far into it he is. Men are placed where the simulation puts them (squad position plus the man's offset);
// they step aside for vehicles (stepAside.ts), each with a mind of his own (soldierMind.ts); stationary men now
// and then reload after a burst or throw. Only what is drawn: the battle does not depend on it. Pure, no
// three.js: the browser version steps it every frame, the rules' program does it for the Godot version.

import { COVER } from '../map/gameMap';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import {
  type ClipName, deathClips, gaitRate, hasLauncherWeapon, isLauncherMan, isThrower, pickInfantryAction, pickInfantryAnim, reloadsAfterBurst,
  TO_PRONE, TO_STAND, VARIANTS, wayClip,
} from './infantryAnim';
import { type Mind, newMind, rnd, think } from './soldierMind';
import { type Aside, ASIDE_REACH, type Passing, stepAside } from './stepAside';

const TRANSITION_RATE = 1.5;
/** an enemy this close (m) in a squad's sights makes one man throw grenades now and then */
const CLOSE_COMBAT = 40;
/** a standing man turns on the spot with his feet when he has to turn this much (rad), at this pace (rad/s) */
const TURN_FROM = 0.6;
const TURN_PACE = 2;
/** under this much fire men on the move go bent low, if their soldiers know how */
const CREEP_FROM = 0.14;
/** a sudden jump of the fire he is under makes a man flinch */
const FLINCH = 0.1;

export interface Clips {
  /** seconds each clip lasts */
  length(clip: ClipName): number | undefined;
  /** ground speed (m/s) of the travelling clips */
  speeds: Partial<Record<ClipName, number>>;
}

export interface ManState {
  clip: ClipName;
  /** what he is doing; `clip` may be another way of doing it */
  base: ClipName;
  /** how many times he has begun something */
  takes: number;
  /** turning on the spot: 1 to his left, -1 to his right */
  turning: number;
  /** the fire he was under a moment ago */
  felt: number;
  t: number;
  yaw: number;
  prone: boolean;
  /** stand/lie transition or action clips left to play, and the posture they end in */
  queue: ClipName[];
  queueProne: boolean;
  /** the queue is a reload or throw (cut short when the man moves) */
  action: boolean;
  /** how far he stands from his place because a vehicle drives through the squad */
  aside: Aside;
  mind: Mind;
  /** size of the man, about 1 */
  size: number;
  diedAt: number;
  /** where he fell: a body does not travel on with the squad */
  fell: [number, number] | null;
  seed: number;
  yawInit: boolean;
  wasFiring: boolean;
  burst: number;
  reloadAt: number;
  nextThrow: number;
  seenSmoke: number;
}

export const hash01 = (a: number, b: number) => {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function angleDiff(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function newMan(sim: Sim, u: Unit, i: number, heading: number): ManState {
  const seed = hash01(u.id, i);
  return {
    clip: 'idle', base: 'idle', takes: 0, turning: 0, felt: 0, t: seed * 8, yaw: heading, prone: false, queue: [], queueProne: false, action: false,
    aside: { x: 0, z: 0, id: -1, side: 0 }, mind: newMind(seed, sim.time), size: 0.96 + hash01(i + 7, u.id) * 0.08, diedAt: -1, fell: null, seed, yawInit: false, wasFiring: false, burst: 0, reloadAt: -1, nextThrow: -1, seenSmoke: u.smokeAt,
  };
}

const LOW: ReadonlySet<ClipName> = new Set<ClipName>(['crouch_idle', 'fire_kneel']);
const isStep = (c: ClipName) => c.startsWith('walk_') || c.startsWith('creep_');

/** One of the ways to do `base` that his soldiers' model knows and, on the move, that suits his speed. */
function variant(base: ClipName, st: ManState, clips: Clips, speed: number, of: readonly ClipName[] | undefined = VARIANTS[base]): ClipName {
  const known = of?.filter((c) => clips.length(c) !== undefined) ?? [];
  const c = known[Math.floor(rnd(st.seed, st.takes, 21) * known.length)] ?? base;
  const natural = clips.speeds[c];
  const pace = natural === undefined ? 1 : speed / natural;
  return pace > 0.55 && pace < 1.6 ? c : base;
}

/** The squad as its men see it at one moment. `heading` and `turret` are the drawn ones, `alpha` blends the last two ticks. */
export class SquadNow {
  readonly x: number;
  readonly z: number;
  readonly firedAgo: number;
  /** the squad carries a launcher, and it has a round left */
  readonly hasAt: boolean;
  readonly tube: boolean;
  private readonly c: number;
  private readonly s: number;
  private readonly closeEnemy: boolean;
  private readonly vehicles: Passing[] = [];

  constructor(private readonly sim: Sim, private readonly u: Unit, alpha: number, private readonly heading: number, private readonly turret: number) {
    this.x = u.prevX + (u.x - u.prevX) * alpha;
    this.z = u.prevZ + (u.z - u.prevZ) * alpha;
    this.c = Math.cos(heading);
    this.s = Math.sin(heading);
    this.firedAgo = sim.time - u.firedAt;
    this.hasAt = hasLauncherWeapon(u.weapons);
    this.tube = u.weapons.some((w) => (w.spec.kind === 'atgm' || w.spec.kind === 'rocket') && w.ammo > 0);
    // an enemy in the squad's sights close by: close combat
    this.closeEnemy = u.weapons.some((w) => {
      const t = w.targetId < 0 ? undefined : sim.units.get(w.targetId);
      return !!t && Math.hypot(t.x - u.x, t.z - u.z) < CLOSE_COMBAT;
    });
    sim.hash.query(this.x, this.z, ASIDE_REACH, (o) => {
      if (o.isInfantry || o.isAir || !o.alive) return;
      const ox = o.prevX + (o.x - o.prevX) * alpha;
      const oz = o.prevZ + (o.z - o.prevZ) * alpha;
      this.vehicles.push({ id: o.id, x: ox, z: oz, heading: o.heading, speed: o.speed, w: o.spec.size.w, l: o.spec.size.l });
    });
  }

  /** Where man `i` is, and how fast he is stepping aside (m/s). */
  place(i: number, st: ManState | undefined, alive: boolean, dt: number): [x: number, z: number, step: number] {
    const man = this.u.soldiers[i]!;
    let mx = this.x + man.ox * this.c + man.oz * this.s;
    let mz = this.z - man.ox * this.s + man.oz * this.c;
    let step = 0;
    if (st) {
      if (alive) step = stepAside(st.aside, mx, mz, this.vehicles, dt);
      mx += st.aside.x + st.mind.lagX;
      mz += st.aside.z + st.mind.lagZ;
      if (!alive) [mx, mz] = st.fell ??= [mx, mz];
    }
    return [mx, mz, step];
  }

  /** Lets man `i`, standing at (mx, mz), live on for `dt`. `play` starts a clip at a time, fading out the one that ran. */
  live(i: number, st: ManState, mx: number, mz: number, stepSpeed: number, alive: boolean, dt: number, time: number, clips: Clips, play: (clip: ClipName, t: number) => void): void {
    const { sim, u, firedAgo } = this;
    if (!alive && st.diedAt < 0) {
      st.diedAt = time;
      const low = LOW.has(st.base) || st.clip.startsWith('creep') || st.clip.startsWith('crouch');
      play(variant('die', st, clips, 0, deathClips({ prone: st.prone, crouching: low, moving: u.speed > 0.6 && st.queue.length === 0 })), 0);
      st.queue.length = 0;
    }
    if (st.diedAt >= 0) {
      // the death clip plays out and holds its last frame; he does not turn any more
      st.t += dt;
      return;
    }
    const cover = sim.map.coverAt(mx, mz);
    const inCover = cover === COVER.FOREST || cover === COVER.TOWN;
    const deed = think(st.mind, {
      time: sim.time, dt, seed: st.seed, vx: Math.sin(u.heading) * u.speed, vz: Math.cos(u.heading) * u.speed,
      suppression: u.suppression, sinceFired: firedAgo, inCover,
    });
    const ownSpeed = Math.max(deed.speed, stepSpeed);
    const stationary = ownSpeed <= 0.6;
    const firing = deed.sinceFired < 1.2;
    const look = stationary ? deed.look : 0;
    const pick = pickInfantryAnim({
      alive: true,
      speed: ownSpeed,
      marching: u.marching,
      suppression: deed.suppression,
      wasProne: st.prone,
      inCover,
      sinceFired: deed.sinceFired,
      launcher: isLauncherMan(i, this.tube),
      hash: st.seed,
      pose: deed.pose,
      kneels: deed.kneels,
      clipSpeeds: clips.speeds,
    });
    // his soldiers may know more: shooting on the move they face the target and step whichever way the squad goes, under fire they go bent low
    const toTarget = this.heading + this.turret;
    const aimed = !stationary && !pick.prone && firedAgo < 4 && Math.abs(angleDiff(0, this.turret)) > 0.3 && clips.length('walk_l') !== undefined;
    if (!pick.prone && (aimed || (!stationary && deed.suppression > CREEP_FROM && ownSpeed < 3)) && clips.length('creep_f') !== undefined) {
      pick.clip = wayClip(deed.suppression > CREEP_FROM ? 'creep' : 'walk', aimed ? angleDiff(toTarget, this.heading) : 0);
      pick.rate = gaitRate(pick.clip, ownSpeed, clips.speeds);
    }
    // a burst ends: some men reload a little later, each at his own moment
    if (firing) st.wasFiring = true;
    else if (st.wasFiring && firedAgo > 2.5) {
      st.wasFiring = false;
      st.burst++;
      if (reloadsAfterBurst(st.seed, st.burst)) st.reloadAt = time + 0.4 + st.seed * 3;
    }
    // one man per squad throws smoke when it goes off, or grenades in close combat
    const thrower = isThrower(i, u.soldiers.length);
    let throwDue = false;
    if (thrower) {
      if (u.smokeAt > st.seenSmoke) {
        st.seenSmoke = u.smokeAt;
        throwDue = true;
      } else if (this.closeEnemy) {
        if (st.nextThrow < 0) st.nextThrow = time + 1 + st.seed * 4;
        else if (time >= st.nextThrow) throwDue = true;
      }
    }
    const reloadDue = st.reloadAt >= 0 && time >= st.reloadAt;
    // moving or lying down cuts an action short
    if (st.action && (!stationary || pick.prone || firing)) {
      st.queue.length = 0;
      st.action = false;
    }
    // rounds strike close by all of a sudden: some flinch
    const jump = u.suppression - st.felt;
    st.felt = u.suppression;
    if (jump > FLINCH && stationary && !pick.prone && !st.prone && st.queue.length === 0 && st.base !== 'crouch_idle' && clips.length('hit') !== undefined && rnd(st.seed, st.takes, 22) < 0.5) {
      st.queue = ['hit'];
      st.queueProne = false;
      st.action = true;
      play('hit', 0);
    }
    const act = pickInfantryAction({ stationary, prone: pick.prone || st.prone, busy: st.queue.length > 0, reloadDue, throwDue });
    if (act && !firing) {
      st.takes++;
      st.queue = [variant(act, st, clips, 0)];
      st.queueProne = st.prone;
      st.action = true;
      play(st.queue[0]!, 0);
      if (act === 'reload') st.reloadAt = -1;
      else st.nextThrow = time + 8 + st.seed * 8;
    } else if (reloadDue && (firing || !stationary)) st.reloadAt = -1;
    if (st.queue.length === 0 && pick.prone !== st.prone) {
      st.queue = [...(pick.prone ? TO_PRONE : TO_STAND)];
      st.queueProne = pick.prone;
      st.action = false;
      play(st.queue[0]!, 0);
    }
    if (st.queue.length > 0) {
      st.t += dt * TRANSITION_RATE;
      const length = clips.length(st.queue[0]!);
      if (length === undefined || st.t >= length) {
        st.queue.shift();
        if (st.queue.length === 0) {
          st.prone = st.queueProne;
          st.action = false;
          st.t = length ?? 0;
        } else play(st.queue[0]!, 0);
      }
    } else {
      if (st.base !== pick.clip) {
        st.base = pick.clip;
        st.takes++;
      }
      const own = pick.clip in VARIANTS ? variant(pick.clip, st, clips, ownSpeed) : pick.clip;
      const clip = st.turning === 0 ? own : (`${LOW.has(pick.clip) ? 'crouch_' : ''}turn_${st.turning > 0 ? 'l' : 'r'}` as ClipName);
      const length = clips.length(clip) ?? 1;
      // one step into another keeps the same foot forward
      if (st.clip !== clip) play(clip, st.turning === 0 && !(isStep(st.clip) && isStep(clip)) ? st.seed * length : isStep(clip) ? ((st.t % length) + length) % length : 0);
      const rate = st.turning !== 0 ? (TURN_PACE * length) / (Math.PI / 2) : own === pick.clip ? pick.rate : gaitRate(own, ownSpeed, clips.speeds);
      st.t += dt * rate * (st.turning !== 0 ? 1 : deed.tempo);
    }
    // face the way he moves, or his target while firing
    const want = aimed || (firedAgo < 4 && !u.moving) ? toTarget : this.heading + look;
    if (!st.yawInit) {
      st.yaw = want;
      st.yawInit = true;
    }
    const off = angleDiff(st.yaw, want);
    // standing, he turns with his feet
    if (!stationary || st.queue.length > 0 || pick.prone || st.prone || clips.length('turn_l') === undefined || Math.abs(off) < 0.05) st.turning = 0;
    else if (st.turning === 0 && Math.abs(off) > TURN_FROM) st.turning = Math.sign(off);
    else if (st.turning !== 0) st.turning = Math.sign(off);
    if (st.turning !== 0) st.yaw += st.turning * Math.min(Math.abs(off), TURN_PACE * dt);
    else st.yaw += off * Math.min(1, dt * (look !== 0 ? 2.5 : 8));
  }
}
