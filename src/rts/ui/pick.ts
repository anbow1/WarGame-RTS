// Unit picking in screen space. Only units take part: buildings, trees, drones and effect meshes
// are never candidates, so a click on them falls through to the ground (which clears the selection).

export interface PickCandidate<T> {
  item: T;
  /** body centre (screen px) and projected body radius */
  x: number;
  y: number;
  r: number;
  /** map symbol centre */
  ix: number;
  iy: number;
}

/** Click slack around a unit's centre or its map symbol (px). */
export const PICK_RADIUS = 18;

/**
 * The candidate under (x, y): the cursor must be within the body's projected radius (at least
 * PICK_RADIUS, so a hull seen from close by is hit anywhere on it) or PICK_RADIUS from the symbol.
 */
export function pickNearest<T>(cands: Iterable<PickCandidate<T>>, x: number, y: number): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const c of cands) {
    const body = Math.hypot(c.x - x, c.y - y);
    const symbol = Math.hypot(c.ix - x, c.iy - y);
    // a hit is within the body's radius (at least PICK_RADIUS) or PICK_RADIUS of the symbol;
    // among hits the closest centre wins, so a small unit in front of a big hull is still pickable
    if (body >= Math.max(PICK_RADIUS, c.r) && symbol >= PICK_RADIUS) continue;
    const d = Math.min(body, symbol);
    if (d < bestD) {
      bestD = d;
      best = c.item;
    }
  }
  return best;
}
