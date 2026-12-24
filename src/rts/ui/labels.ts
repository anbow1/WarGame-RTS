// Place names and capture rings over the 3D view: which names fit without covering each other, and
// how strongly a line on the ground shows when it is seen almost edge-on.

export interface LabelBox {
  /** centre and top edge of the tag (px) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** higher goes first; ties go to the nearer place */
  priority: number;
  /** distance from the camera (m) */
  dist: number;
}

/** Indices of the labels to draw: the important and near ones first, dropping any that would overlap them. */
export function placeLabels(boxes: readonly LabelBox[], gap = 3): number[] {
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[b]!.priority - boxes[a]!.priority || boxes[a]!.dist - boxes[b]!.dist);
  const placed: LabelBox[] = [];
  const out: number[] = [];
  for (const i of order) {
    const b = boxes[i]!;
    const clash = placed.some((p) => Math.abs(p.x - b.x) < (p.w + b.w) / 2 + gap && b.y < p.y + p.h + gap && p.y < b.y + b.h + gap);
    if (clash) continue;
    placed.push(b);
    out.push(i);
  }
  return out;
}

/** Opacity 0..1 of a mark on the ground `dist` m away seen from `height` m above it: edge-on lines vanish. */
export function groundLineFade(height: number, dist: number): number {
  const slope = height / Math.max(1, dist);
  const t = Math.max(0, Math.min(1, (slope - 0.07) / 0.16));
  return t * t * (3 - 2 * t);
}

/** How far (m) names of ordinary villages are shown from a camera `height` m above the ground. */
export function nameRange(height: number): number {
  return Math.max(900, Math.min(20000, height * 14));
}
