// Soldiers jump out of the way of vehicles. Only what is drawn: the rules of the battle do not know about it,
// so a squad fights and is hit exactly as before.

/** A vehicle that men have to give way to. */
export interface Passing {
  id: number;
  x: number;
  z: number;
  heading: number;
  speed: number;
  w: number;
  l: number;
}

/** Where a man stands beside his place in the squad, and which vehicle he gave way to on which side. */
export interface Aside {
  x: number;
  z: number;
  id: number;
  side: number;
}

/** Free space (m) between a man's middle and the side of the vehicle. */
export const ASIDE_GAP = 1.2;
/** How far from a man a vehicle can still matter (m). */
export const ASIDE_REACH = 45;

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Moves `a` towards the place where the man at (mx, mz) is clear of every vehicle; returns the speed of that step (m/s). */
export function stepAside(a: Aside, mx: number, mz: number, vehicles: readonly Passing[], dt: number): number {
  let ox = 0;
  let oz = 0;
  let strongest = 0;
  const id = a.id;
  const side = a.side;
  a.id = -1;
  a.side = 0;
  for (const v of vehicles) {
    const fx = Math.sin(v.heading);
    const fz = Math.cos(v.heading);
    const dx = mx + ox - v.x;
    const dz = mz + oz - v.z;
    const along = (dx * fx + dz * fz) * (v.speed < 0 ? -1 : 1);
    const lat = dx * fz - dz * fx;
    const clear = v.w / 2 + ASIDE_GAP;
    const half = v.l / 2 + 0.8;
    const pace = Math.abs(v.speed);
    // he moves off before it comes, and goes back once it has passed
    const lead = pace < 0.5 ? 1.5 : 5 + pace * 1.4;
    const near = along > half ? 1 - (along - half) / lead : along < -half ? 1 - (-half - along) / 3 : 1;
    if (near <= 0 || Math.abs(lat) >= clear) continue;
    // the side he chose first stays his side, or he would jump to and fro in front of a turning tank
    const dir = v.id === id && side !== 0 ? side : lat < 0 ? -1 : 1;
    const push = dir * Math.max(dir * lat, clear * smooth(near)) - lat;
    ox += fz * push;
    oz -= fx * push;
    if (near > strongest) {
      strongest = near;
      a.id = v.id;
      a.side = dir;
    }
  }
  const gx = ox - a.x;
  const gz = oz - a.z;
  const d = Math.hypot(gx, gz);
  if (d < 1e-4 || dt <= 0) return 0;
  const step = Math.min(d, (strongest >= 1 ? 9 : 5) * dt);
  a.x += (gx / d) * step;
  a.z += (gz / d) * step;
  return step / dt;
}
