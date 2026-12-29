// Parked cars along the town streets (Generic passenger car pack by Comrade1280, CC BY 4.0, the
// low-poly versions from the FPS project), placed by map/carPlacement.ts, drawn as one instanced mesh
// per model, material and 700 m map cell. A military vehicle driving over a car or a blast next to it
// leaves it a flattened, burnt wreck.

import { CAR_MODELS, type ParkedCar, placeParkedCars } from '../map/carPlacement';
import type { GameMap } from '../map/gameMap';
import { PropField } from './propField';
import { isRich, type QualityPreset } from './textureBudget';

/** Share of the possible kerb-side spots that get a car, per quality preset. */
export function carDensity(preset: QualityPreset): number {
  return isRich(preset) ? 0.32 : preset === 'low' ? 0.22 : 0.1;
}

/** Draw distance (m) of the cars, per quality preset. */
export function carDistance(preset: QualityPreset): number {
  return preset === 'ultra' ? 2600 : preset === 'high' ? 1400 : preset === 'low' ? 700 : 350;
}

/** Cars a military vehicle within this distance (m) of their centre are crushed. */
export const CRUSH_RADIUS_M = 2.6;

export class ParkedCars extends PropField {
  readonly cars: ParkedCar[];

  constructor(map: GameMap, density: number, shadows: boolean, distance = Infinity) {
    const cars = placeParkedCars(map, density);
    super(map, cars, CAR_MODELS.map((m) => ({ url: `cars/${m}.glb`, crushRadius: CRUSH_RADIUS_M, blob: [1.8, 4.4] as [number, number], wreck: 'burnt' as const })), shadows, distance);
    this.cars = cars;
  }
}
