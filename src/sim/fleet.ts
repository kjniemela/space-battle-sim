// Fleets before a match: what they cost, what is allowed, and drawing one at random.

import { HULLS, HULL_LIST } from '../data/hulls.ts';
import type { Doctrine, FleetSpec } from './types.ts';

/** Points are the only limit on a fleet, as in the turn-based game. */
export const BUDGET_DEFAULT = 100;
export const BUDGET_MIN = 50;
export const BUDGET_MAX = 500;

export const DOCTRINES: Record<Doctrine, { name: string; blurb: string }> = {
  line: { name: 'Line', blurb: 'Straight in. Every ship fights whatever is nearest.' },
  wolfpack: { name: 'Wolfpack', blurb: 'The whole fleet turns on one ship at a time, nearest first.' },
  hunter: { name: 'Hunter', blurb: 'Goes for the dearest enemy ship and works down.' },
  pincer: { name: 'Pincer', blurb: 'Splits and comes in round both flanks.' },
  skirmish: { name: 'Skirmish', blurb: 'Fights from further off and gives ground.' },
};

export const DOCTRINE_IDS = Object.keys(DOCTRINES) as Doctrine[];

export const fleetCost = (ships: readonly string[]): number => ships.reduce((sum, id) => sum + (HULLS[id]?.cost ?? 0), 0);

/** What is wrong with a fleet, or null if it can fly. */
export function fleetProblem(fleet: FleetSpec, budget: number): string | null {
  if (fleet.ships.length === 0) return 'A fleet needs at least one ship.';
  const unknown = fleet.ships.find((id) => !HULLS[id]);
  if (unknown) return `There is no hull called "${unknown}".`;
  if (fleet.doctrine !== 'random' && !DOCTRINES[fleet.doctrine]) return `There is no doctrine called "${fleet.doctrine}".`;
  const cost = fleetCost(fleet.ships);
  if (cost > budget) return `The fleet costs ${cost} points, ${cost - budget} over its ${budget}.`;
  return null;
}

/** A fleet that spends about the whole budget, heaviest ships first in the line. `random` gives floats in [0, 1). */
export function randomFleet(random: () => number, budget: number): string[] {
  const ships: string[] = [];
  let left = budget;
  for (;;) {
    const fits = HULL_LIST.filter((h) => h.cost <= left);
    if (fits.length === 0) break;
    const pick = fits[Math.floor(random() * fits.length)];
    ships.push(pick.id);
    left -= pick.cost;
  }
  return ships.sort((a, b) => HULLS[b].cost - HULLS[a].cost);
}
