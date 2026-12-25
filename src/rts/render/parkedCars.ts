// Parked cars along the town streets (Generic passenger car pack by Comrade1280, CC BY 4.0, the
// low-poly versions from the FPS project). Placed deterministically from the map, drawn as one
// instanced mesh per model, material and 700 m map cell. A military vehicle driving over a car or a
// blast next to it leaves it a flattened, burnt wreck.

import { hash2 } from '../../core/rng';
import { COVER, type GameMap } from '../map/gameMap';
import { type Prop, PropField } from './propField';
import { isRich, type QualityPreset } from './textureBudget';

export const CAR_MODELS = ['compact', 'hatchback', 'sedan', 'wagon', 'minivan', 'pickup', 'suv', 'offroad'] as const;
export type CarModel = (typeof CAR_MODELS)[number];

export type ParkedCar = Prop;

/** Share of the possible kerb-side spots that get a car, per quality preset. */
export function carDensity(preset: QualityPreset): number {
  return isRich(preset) ? 0.32 : preset === 'low' ? 0.22 : 0.1;
}

/** Draw distance (m) of the cars, per quality preset. */
export function carDistance(preset: QualityPreset): number {
  return preset === 'ultra' ? 2600 : preset === 'high' ? 1400 : preset === 'low' ? 700 : 350;
}

/** Distance (m) from a street's centre line to a parked car's centre. */
export const KERB_OFFSET_M = 3.3;
/** Spacing (m) between possible parking spots along a street. */
const SPOT_STEP_M = 7.5;
/** Cars a military vehicle within this distance (m) of their centre are crushed. */
export const CRUSH_RADIUS_M = 2.6;
const HASH_M = 16;

/**
 * Kerb-side spots on both sides of every town street, every 7.5 m, kept where the ground is open or
 * town, dry and clear of houses, other streets and other cars. Deterministic for a map and density.
 */
export function placeParkedCars(map: GameMap, density: number): ParkedCar[] {
  const out: ParkedCar[] = [];
  if (density <= 0) return out;
  // all road segments, so a car is not left on a crossing street
  const segs: [number, number, number, number, number][] = [];
  map.roads.forEach((road, ri) => {
    for (let k = 1; k < road.length; k++) segs.push([road[k - 1]![0], road[k - 1]![1], road[k]![0], road[k]![1], ri]);
  });
  // too near the centre of its own street (a bend), or on the carriageway or verge of another road
  const onAnotherRoad = (x: number, z: number, own: number): boolean => {
    for (const [ax, az, bx, bz, ri] of segs) {
      if (Math.abs(x - ax) > 60 && Math.abs(x - bx) > 60) continue;
      const vx = bx - ax;
      const vz = bz - az;
      const l2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / l2));
      const clear = ri === own ? KERB_OFFSET_M - 0.4 : 5.5;
      if (Math.hypot(x - ax - vx * t, z - az - vz * t) < clear) return true;
    }
    return false;
  };
  const taken = new Map<string, ParkedCar[]>();
  const tooClose = (x: number, z: number): boolean => {
    const cx = Math.floor(x / HASH_M);
    const cz = Math.floor(z / HASH_M);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const c of taken.get(`${cx + i},${cz + j}`) ?? []) if (Math.hypot(c.x - x, c.z - z) < 5.6) return true;
      }
    }
    return false;
  };
  for (let ri = map.streetStart; ri < map.roads.length; ri++) {
    const road = map.roads[ri]!;
    let along = 0;
    for (let k = 1; k < road.length; k++) {
      const [ax, az] = road[k - 1]!;
      const [bx, bz] = road[k]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      const fx = (bx - ax) / len;
      const fz = (bz - az) / len;
      const yaw = Math.atan2(fx, fz);
      let d = (SPOT_STEP_M - (along % SPOT_STEP_M)) % SPOT_STEP_M;
      for (; d < len; d += SPOT_STEP_M) {
        for (const side of [-1, 1]) {
          const h = hash2(Math.round((ax + fx * d) * 4) + side * 7919, Math.round((az + fz * d) * 4) + ri * 104729);
          if (h >= density) continue;
          const x = ax + fx * d + fz * side * KERB_OFFSET_M;
          const z = az + fz * d - fx * side * KERB_OFFSET_M;
          const cover = map.coverAt(x, z);
          if (cover !== COVER.OPEN && cover !== COVER.TOWN && cover !== COVER.ROAD) continue;
          if (map.heightAt(x, z) < 0.6 || map.slopeAt(x, z) > 0.18) continue;
          if (map.buildingAt(x, z, 1.6) >= 0 || onAnotherRoad(x, z, ri) || tooClose(x, z)) continue;
          const h2 = hash2(Math.round(x * 3), Math.round(z * 3) + 31);
          const car: ParkedCar = { x, z, yaw: yaw + (h2 < 0.5 ? 0 : Math.PI), model: Math.floor(hash2(Math.round(z * 3), Math.round(x * 3)) * CAR_MODELS.length) % CAR_MODELS.length };
          out.push(car);
          const tk = `${Math.floor(x / HASH_M)},${Math.floor(z / HASH_M)}`;
          let l = taken.get(tk);
          if (!l) taken.set(tk, (l = []));
          l.push(car);
        }
      }
      along += len;
    }
  }
  return out;
}

export class ParkedCars extends PropField {
  readonly cars: ParkedCar[];

  constructor(map: GameMap, density: number, shadows: boolean, distance = Infinity) {
    const cars = placeParkedCars(map, density);
    super(map, cars, CAR_MODELS.map((m) => ({ url: `cars/${m}.glb`, crushRadius: CRUSH_RADIUS_M, blob: [1.8, 4.4] as [number, number], wreck: 'burnt' as const })), shadows, distance);
    this.cars = cars;
  }
}
