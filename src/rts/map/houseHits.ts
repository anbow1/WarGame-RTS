// Where standing houses were struck, for drawing holes, soot and the way they fall. Only looks at the
// battle and changes nothing in it; shared by the browser and the Godot version.

import { distToBuildingFootprint } from '../sim/garrison';
import type { BuildingState } from '../sim/garrison';
import type { Building } from './mapgen';

/** Place in the world and size of the blast (as in the event `impact`; a bomb is 8). */
export type HouseHit = [x: number, y: number, z: number, size: number];

export interface HouseHurt {
  index: number;
  /** strength left, 1 to 0 */
  hp: number;
  /** what struck it since the last call, the heaviest last; may be empty */
  hits: HouseHit[];
}

export const BOMB_SIZE = 8;
/** At most so many places of one house at a time: a burst of cannon fire is one ragged patch anyway. */
const MOST_HITS = 4;

type Blast = { t: string; x?: number; y?: number; z?: number; size?: number; water?: boolean };

export class HouseHits {
  private readonly hp = new Map<number, number>();

  /** Houses that lost strength since the last call, with the blasts of the same moment that reached them. */
  take(buildings: readonly Building[], states: readonly (BuildingState | undefined)[], events: readonly Blast[]): HouseHurt[] {
    let blasts: HouseHit[] | null = null;
    const out: HouseHurt[] = [];
    for (let index = 0; index < states.length; index++) {
      const s = states[index];
      const b = buildings[index];
      if (!s || !b || s.hp >= (this.hp.get(index) ?? s.maxHp)) continue;
      this.hp.set(index, s.hp);
      if (!blasts) {
        blasts = [];
        for (const e of events) {
          if (e.t === 'impact' && !e.water) blasts.push([e.x!, e.y!, e.z!, e.size!]);
          else if (e.t === 'bomb') blasts.push([e.x!, e.y!, e.z!, BOMB_SIZE]);
        }
      }
      const hits = blasts
        // the burst of the house itself coming down lies at its very middle
        .filter((h) => !(s.wrecked && h[0] === b.x && h[2] === b.z))
        .filter((h) => distToBuildingFootprint(b, h[0], h[2]) <= Math.max(1.5, h[3] * 4))
        .sort((p, q) => p[3] - q[3])
        .slice(-MOST_HITS);
      out.push({ index, hp: Math.max(0, s.hp / s.maxHp), hits });
    }
    return out;
  }
}
