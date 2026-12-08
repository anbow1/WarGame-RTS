// Game speed choices and the fixed-step budget per frame (pure logic, tested).

export const SPEEDS = [0.5, 1, 2, 3] as const;
export const DEFAULT_SPEED_IDX = 1;
/** most sim steps run in one frame; keeps a slow frame at x3 from spiralling */
export const MAX_STEPS_PER_FRAME = 12;

export function clampSpeedIdx(i: number): number {
  return Math.max(0, Math.min(SPEEDS.length - 1, Math.round(i)));
}

/** Next index when stepping by `d`; stays at the ends (keys). */
export function stepSpeedIdx(i: number, d: number): number {
  return clampSpeedIdx(i + d);
}

/** Next index for a tap on the clock: cycles x0.5, x1, x2, x3 and back. */
export function cycleSpeedIdx(i: number): number {
  return (clampSpeedIdx(i) + 1) % SPEEDS.length;
}

export function speedLabel(speed: number): string {
  return `×${speed}`;
}

/** How many fixed steps fit in the accumulator (capped); `rest` is what stays for the next frame. */
export function drainSteps(acc: number, dt: number, maxSteps = MAX_STEPS_PER_FRAME): { steps: number; rest: number } {
  let steps = 0;
  while (acc >= dt && steps < maxSteps) {
    acc -= dt;
    steps++;
  }
  // over budget: drop the backlog instead of chasing it
  return { steps, rest: steps >= maxSteps ? 0 : acc };
}
