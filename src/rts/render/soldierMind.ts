// Every soldier has a mind of his own: the rules know only the state of the squad, and men who all copied it
// did the same thing at the same moment. Here each man notices a change a little later or earlier, has his own
// nerve, shoots in his own bursts, and between fights stands, kneels and looks round as he likes.
// Only what is drawn: positions, hits and losses of the battle do not depend on it. Pure, no three.js.

import type { InfantryInput } from './infantryAnim';

export interface Mind {
  /** what he has noticed so far: the squad moves, and it is under fire */
  moving: boolean;
  noticeAt: number;
  /** the fire he feels: follows the squad's suppression at his own pace */
  fear: number;
  /** a shot of the squad: when his own burst begins and ends, and when he looks up again */
  burstFrom: number;
  burstTo: number;
  nextBurst: number;
  bursts: number;
  /** how far he is behind (or still ahead of) his place, m, in the world */
  lagX: number;
  lagZ: number;
  /** his pose while nothing happens: stands, kneels or watches over the rifle; and where he looks */
  pose: Pose;
  look: number;
  poseUntil: number;
  poses: number;
}

export type Pose = 'stand' | 'kneel' | 'watch';

export interface MindInput {
  time: number;
  dt: number;
  /** stable per-man value in 0..1 */
  seed: number;
  /** squad velocity on the ground, m/s */
  vx: number;
  vz: number;
  suppression: number;
  sinceFired: number;
  inCover: boolean;
}

/** Longest distance (m) a man may be away from his place because he set off late. */
export const MAX_LAG = 2.4;
/** On the move a man keeps up to this far behind his place, m. */
const SPREAD = 1.5;
const SQUAD_MOVES = 0.6;
/** The squad counts as shooting this long after its last round, s. */
const SHOOTING = 1.6;

export function newMind(seed: number, time: number): Mind {
  return {
    moving: false, noticeAt: -1, fear: 0, burstFrom: -9, burstTo: -9, nextBurst: 0, bursts: 0, lagX: 0, lagZ: 0,
    pose: pickPose(rnd(seed, 0, 1), false), look: (rnd(seed, 0, 2) - 0.5) * 1.6, poseUntil: time + 3 + rnd(seed, 0, 3) * 9, poses: 0,
  };
}

/** A stable number in 0..1 for this man, this occasion and this question. */
export function rnd(seed: number, n: number, question: number): number {
  let h = (Math.imul(Math.floor(seed * 65536) + 1, 374761393) + Math.imul(n + 1, 668265263) + Math.imul(question + 1, 2147483629)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 15), 1911520717);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function pickPose(r: number, inCover: boolean): Pose {
  if (inCover) return r < 0.55 ? 'kneel' : r < 0.8 ? 'watch' : 'stand';
  return r < 0.4 ? 'stand' : r < 0.7 ? 'watch' : 'kneel';
}

/** What this man does: the squad's state as he sees it. `look` turns him away from the squad's heading (rad). */
export interface Deed extends Pick<InfantryInput, 'speed' | 'suppression' | 'sinceFired'> {
  pose: Pose;
  kneels: boolean;
  look: number;
  /** his clips run a little faster or slower than his neighbour's */
  tempo: number;
}

export function think(m: Mind, i: MindInput): Deed {
  const squadSpeed = Math.hypot(i.vx, i.vz);
  const squadMoves = squadSpeed > SQUAD_MOVES;
  // setting off and halting: noticed after a moment of his own
  if (squadMoves === m.moving) m.noticeAt = -1;
  else if (m.noticeAt < 0) m.noticeAt = i.time + rnd(i.seed, Math.floor(i.time), 4) * 0.8;
  if (m.noticeAt >= 0 && i.time >= m.noticeAt) {
    m.moving = squadMoves;
    m.noticeAt = -1;
  }
  let speed = 0;
  if (!m.moving) {
    // the squad goes, he has not noticed yet: his place moves away from him
    m.lagX -= i.vx * i.dt;
    m.lagZ -= i.vz * i.dt;
    const lag = Math.hypot(m.lagX, m.lagZ);
    if (lag > MAX_LAG) {
      m.lagX *= MAX_LAG / lag;
      m.lagZ *= MAX_LAG / lag;
      m.moving = squadMoves;
    }
  }
  if (m.moving || !squadMoves) {
    // on the move each keeps his own distance behind his place, so after a halt some still run up while others stand
    const behind = squadMoves ? rnd(i.seed, 0, 11) * SPREAD : 0;
    const gx = (squadMoves ? (-i.vx / squadSpeed) * behind : 0) - m.lagX;
    const gz = (squadMoves ? (-i.vz / squadSpeed) * behind : 0) - m.lagZ;
    const d = Math.hypot(gx, gz);
    const step = Math.min(d, (squadMoves ? 0.5 + squadSpeed * 0.2 : 2) * i.dt);
    if (d > 1e-4) {
      m.lagX += (gx / d) * step;
      m.lagZ += (gz / d) * step;
    }
    const own = i.dt > 0 ? step / i.dt : 0;
    // running up to his place, or falling a little behind it
    speed = squadMoves ? Math.max(0.7, squadSpeed + (gx * i.vx + gz * i.vz > 0 ? own : -own)) : own;
  }

  const pace = i.suppression > m.fear ? 0.8 + rnd(i.seed, 0, 13) * 3 : 0.3 + rnd(i.seed, 0, 14) * 0.7;
  m.fear += Math.max(-pace * i.dt, Math.min(pace * i.dt, i.suppression - m.fear));

  // a loaded battle can start at an earlier time
  if (m.nextBurst > i.time + 10) m.nextBurst = i.time;
  if (m.poseUntil > i.time + 20) m.poseUntil = i.time;
  // his own bursts while the squad shoots
  if (i.sinceFired < SHOOTING && i.time >= m.nextBurst) {
    m.bursts++;
    m.burstFrom = i.time + rnd(i.seed, m.bursts, 5) * 0.7;
    m.burstTo = m.burstFrom + 0.5 + rnd(i.seed, m.bursts, 6) * 1.3;
    m.nextBurst = m.burstTo + 0.4 + rnd(i.seed, m.bursts, 7) * 1.8;
  }
  const shooting = i.time >= m.burstFrom && i.time < m.burstTo;
  // after a fight some stay on their sights longer than others
  const sinceFired = shooting ? 0 : Math.max(i.sinceFired * (0.5 + rnd(i.seed, m.bursts, 12) * 1.1), 1.3);

  if (i.time >= m.poseUntil) {
    m.poses++;
    m.pose = pickPose(rnd(i.seed, m.poses, 1), i.inCover);
    m.look = (rnd(i.seed, m.poses, 2) - 0.5) * 1.6;
    m.poseUntil = i.time + 4 + rnd(i.seed, m.poses, 3) * 10;
  }
  return {
    speed,
    // steady men stay up longer, nervous ones are down first
    suppression: Math.max(0, m.fear + (m.fear > 0.05 ? (rnd(i.seed, 0, 8) - 0.5) * 0.3 : 0)),
    sinceFired,
    pose: m.pose,
    kneels: rnd(i.seed, m.bursts >> 2, 9) < (i.inCover ? 0.65 : 0.4),
    look: speed > 0.6 || i.sinceFired < 6 ? 0 : m.look,
    tempo: 0.92 + rnd(i.seed, 0, 10) * 0.16,
  };
}
