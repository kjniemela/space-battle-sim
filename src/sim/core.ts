// The clock and the dice. The simulation moves in fixed ticks and draws every
// random number from the match's own stream, so a match replays exactly from
// its seed and the controls fed to it.

import type { World } from './types.ts';

/** Seconds per tick. */
export const TICK = 1 / 60;

/** Float in [0, 1) from the match's stream (mulberry32, as in the turn-based game). */
export function random(world: World): number {
  world.rng = (world.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(world.rng ^ (world.rng >>> 15), world.rng | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
