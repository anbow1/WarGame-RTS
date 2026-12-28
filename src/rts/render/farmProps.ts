// Farmyard scenery from downloaded models (authors in public/models/rts/CREDITS.md); where each thing
// stands is in map/farmPlacement.ts.

import { placeFarmProps } from '../map/farmPlacement';
import type { GameMap } from '../map/gameMap';
import { PropField, type PropModel } from './propField';
import type { QualityPreset } from './textureBudget';

const MODELS: PropModel[] = [
  { url: 'farm/tractor_red.glb', crushRadius: 2.6, blob: [2.1, 3.8], wreck: 'burnt' },
  { url: 'farm/tractor_blue.glb', crushRadius: 2.6, blob: [2.1, 3.8], wreck: 'burnt' },
  { url: 'farm/fence_picket.glb', crushRadius: 2.8, wreck: 'flat' },
  { url: 'farm/fence_rail.glb', crushRadius: 2.6, wreck: 'flat' },
  { url: 'farm/fence_concrete.glb', crushRadius: 2.6, wreck: 'flat' },
  { url: 'farm/bale.glb', crushRadius: 2.2, blob: [1.4, 1.3], wreck: 'flat' },
];

/** Share of the possible spots that get something, and the draw distance (m), per preset. */
export function farmQuality(preset: QualityPreset): { density: number; distance: number } {
  if (preset === 'ultra') return { density: 1, distance: 1500 };
  if (preset === 'high') return { density: 1, distance: 700 };
  if (preset === 'low') return { density: 0.7, distance: 450 };
  return { density: 0.35, distance: 260 };
}

export class FarmProps extends PropField {
  constructor(map: GameMap, preset: QualityPreset, shadows: boolean) {
    const q = farmQuality(preset);
    super(map, placeFarmProps(map, q.density), MODELS, shadows, q.distance);
  }
}
