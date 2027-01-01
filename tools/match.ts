// Fly bot matches without a screen and print how they went.
//
//   npm run match                 ten matches, random fleets of 100 points
//   npm run match -- 50 200       fifty matches at 200 points
//   npm run match -- 1 100 1234   one match from seed 1234, with its events
//   npm run match -- 20 100 0 frigate,frigate,scout  cruiser,corvette
//                                 twenty matches between two given fleets

import { HULLS } from '../src/data/hulls.ts';
import { TICK } from '../src/sim/core.ts';
import { randomFleet } from '../src/sim/fleet.ts';
import type { FleetSpec, World } from '../src/sim/types.ts';
import { SIDE_NAMES, createMatch, step, strength } from '../src/sim/world.ts';

const [countArg, budgetArg, seedArg, fleetA, fleetB] = process.argv.slice(2);
const count = Number(countArg ?? 10);
const budget = Number(budgetArg ?? 100);
const firstSeed = Number(seedArg ?? 0) || 1;
const verbose = count === 1;

/** A stream apart from the match's own, so picking fleets does not disturb it. */
function stream(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const wins: Record<string, number> = {};
const hullGames: Record<string, number> = {};
const hullWins: Record<string, number> = {};
const doctrineGames: Record<string, number> = {};
const doctrineWins: Record<string, number> = {};
let seconds = 0;
const started = Date.now();

for (let n = 0; n < count; n++) {
  const seed = firstSeed + n;
  const pick = stream(seed * 7919);
  const fleets: FleetSpec[] = [fleetA, fleetB].map((given) => ({ doctrine: 'random', ships: given ? given.split(',') : randomFleet(pick, budget) }));
  const world: World = createMatch({ seed, fleets });
  while (!world.over) {
    step(world);
    if (!verbose) continue;
    for (const event of world.events) {
      const at = world.time.toFixed(1).padStart(6);
      if (event.type === 'destroyed') console.log(`${at}  ${world.ships[event.shipId].name} destroyed${event.byId !== null ? ` by ${world.ships[event.byId].name}` : ''}`);
      if (event.type === 'fault') console.log(`${at}  ${world.ships[event.shipId].name}: ${event.fault} fault`);
      if (event.type === 'strained') console.log(`${at}  ${world.ships[event.shipId].name} strained its field`);
    }
  }
  seconds += world.time;
  const winner = world.winner === 'draw' || world.winner === null ? 'Draw' : SIDE_NAMES[world.winner];
  wins[winner] = (wins[winner] ?? 0) + 1;
  world.sides.forEach((side, id) => {
    doctrineGames[side.doctrine] = (doctrineGames[side.doctrine] ?? 0) + 1;
    if (world.winner === id) doctrineWins[side.doctrine] = (doctrineWins[side.doctrine] ?? 0) + 1;
    for (const hull of new Set(fleets[id].ships)) {
      hullGames[hull] = (hullGames[hull] ?? 0) + 1;
      if (world.winner === id) hullWins[hull] = (hullWins[hull] ?? 0) + 1;
    }
  });
  const line = world.sides.map((side, id) => `${SIDE_NAMES[id]} (${side.doctrine}) ${fleets[id].ships.join(',')} -> ${strength(world, id).toFixed(0)} pts left`);
  console.log(`seed ${seed}: ${winner} after ${world.time.toFixed(0)}s, ${Math.round(world.time / TICK)} ticks\n  ${line.join('\n  ')}`);
  if (verbose) for (const ship of world.ships) console.log(`  ${ship.name.padEnd(18)} ${ship.alive ? 'alive' : 'lost '}  dealt ${ship.dealt.toFixed(0).padStart(4)}  kills ${ship.kills}`);
}

if (count > 1) {
  const share = (won: number | undefined, of: number): string => `${Math.round((100 * (won ?? 0)) / of)}%`.padStart(4);
  console.log(`\n${count} matches, ${(seconds / count).toFixed(0)}s each on average, ${((Date.now() - started) / 1000).toFixed(1)}s to fly them all`);
  console.log(Object.entries(wins).map(([name, won]) => `${name} ${won}`).join('   '));
  console.log('Fleets with this hull won:');
  for (const hull of Object.keys(HULLS)) if (hullGames[hull]) console.log(`  ${hull.padEnd(11)} ${share(hullWins[hull], hullGames[hull])} of ${hullGames[hull]}`);
  console.log('Sides with this doctrine won:');
  for (const [doctrine, games] of Object.entries(doctrineGames)) console.log(`  ${doctrine.padEnd(11)} ${share(doctrineWins[doctrine], games)} of ${games}`);
}
