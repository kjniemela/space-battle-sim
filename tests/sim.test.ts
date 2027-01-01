import { describe, expect, it } from 'vitest';
import { HULLS, HULL_LIST, WEAPONS } from '../src/data/hulls.ts';
import { TICK } from '../src/sim/core.ts';
import { BUDGET_DEFAULT, fleetCost, fleetProblem, randomFleet } from '../src/sim/fleet.ts';
import type { FleetSpec, Ship, World } from '../src/sim/types.ts';
import { DEG, forward, headingOf, interceptTime, normalizeAngle, segmentCircle } from '../src/sim/vec.ts';
import { SHIELD_DELAY, checksum, createMatch, step, strength } from '../src/sim/world.ts';

const fleets = (a: string[], b: string[]): FleetSpec[] => [
  { doctrine: 'line', ships: a },
  { doctrine: 'wolfpack', ships: b },
];

/** Two ships and no rocks, with nobody at either helm: they do only what a test tells them. */
function duel(a: string, b: string): { world: World; mine: Ship; theirs: Ship } {
  const world = createMatch({ seed: 1, fleets: fleets([a], [b]) });
  world.asteroids = [];
  for (const ship of world.ships) ship.manual = true;
  return { world, mine: world.ships[0], theirs: world.ships[1] };
}

function place(ship: Ship, x: number, y: number, degrees: number): void {
  Object.assign(ship, { x, y, vx: 0, vy: 0, heading: degrees * DEG, spin: 0 });
}

function run(world: World, seconds: number): void {
  for (let n = Math.round(seconds / TICK); n > 0; n--) step(world);
}

const speedOf = (ship: Ship): number => Math.hypot(ship.vx, ship.vy);
/** The angle between where a ship points and where it is going. */
const slide = (ship: Ship): number => Math.abs(normalizeAngle(headingOf(ship.vx, ship.vy) - ship.heading));

describe('geometry', () => {
  it('finds where a segment first meets a circle', () => {
    expect(segmentCircle(0, 0, 10, 0, 5, 0, 1)).toBeCloseTo(0.4);
    expect(segmentCircle(0, 0, 10, 0, 5, 3, 1)).toBeNull();
    expect(segmentCircle(0, 0, 10, 0, 20, 0, 1)).toBeNull();
    expect(segmentCircle(5, 0, 10, 0, 5, 0, 1)).toBe(0);
  });

  it('leads a crossing target', () => {
    // A target 100 ahead crossing at 30, a shot at 50: they meet after 2.5s (a 3-4-5 triangle).
    expect(interceptTime(0, -100, 30, 0, 50)).toBeCloseTo(2.5);
    // One running away faster than the shot is never caught.
    expect(interceptTime(0, -100, 0, -60, 50)).toBeNull();
  });
});

describe('fleets', () => {
  it('holds a fleet to its points', () => {
    expect(fleetProblem({ doctrine: 'line', ships: ['battleship', 'cruiser'] }, 100)).toMatch(/4 over/);
    expect(fleetProblem({ doctrine: 'line', ships: ['battleship', 'frigate', 'scout'] }, 100)).toBeNull();
    expect(fleetProblem({ doctrine: 'line', ships: [] }, 100)).toMatch(/at least one/);
    expect(fleetProblem({ doctrine: 'line', ships: ['dreadnought'] }, 100)).toMatch(/no hull/);
  });

  it('draws random fleets that spend most of the budget and no more', () => {
    let seed = 5;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const cheapest = Math.min(...HULL_LIST.map((hull) => hull.cost));
    for (const budget of [50, BUDGET_DEFAULT, 500]) {
      for (let n = 0; n < 20; n++) {
        const cost = fleetCost(randomFleet(random, budget));
        expect(cost).toBeLessThanOrEqual(budget);
        expect(cost).toBeGreaterThan(budget - cheapest);
      }
    }
  });
});

describe('a match', () => {
  it('plays out the same from the same seed, and differently from another', () => {
    const setup = { seed: 42, fleets: fleets(['cruiser', 'frigate', 'corvette', 'scout'], ['battleship', 'frigate', 'scout']) };
    const a = createMatch(setup);
    const b = createMatch(structuredClone(setup));
    const c = createMatch({ ...structuredClone(setup), seed: 43 });
    let same = true;
    for (let n = 0; n < 1800; n++) {
      step(a);
      step(b);
      step(c);
      same &&= checksum(a) === checksum(b);
    }
    expect(same).toBe(true);
    expect(a.ships.map((ship) => [ship.x, ship.y, ship.hull])).toEqual(b.ships.map((ship) => [ship.x, ship.y, ship.hull]));
    expect(checksum(a)).not.toBe(checksum(c));
  });

  it('ends, with the winner the only side still flying', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const world = createMatch({ seed, fleets: fleets(['frigate', 'frigate', 'corvette', 'scout', 'scout'], ['cruiser', 'destroyer', 'corvette']) });
      for (let n = 0; n < 400 / TICK && !world.over; n++) step(world);
      expect(world.over).toBe(true);
      expect(world.time).toBeGreaterThan(10);
      const flying = new Set(world.ships.filter((ship) => ship.alive).map((ship) => ship.side));
      if (world.winner === 'draw') continue;
      expect(flying.has(world.winner!)).toBe(true);
      if (world.time < 360) expect(flying.size).toBe(1);
      expect(strength(world, world.winner!)).toBeGreaterThan(0);
    }
  });

  it('is called on time for whoever has more left', () => {
    const world = createMatch({ seed: 9, timeLimit: 2, fleets: fleets(['battleship'], ['scout']) });
    world.ships[1].hull = 10;
    run(world, 2.1);
    expect(world.over).toBe(true);
    expect(world.winner).toBe(0);
  });

  it('makes room for bigger fleets', () => {
    const small = createMatch({ seed: 1, fleets: fleets(['scout'], ['scout']) });
    const big = createMatch({ seed: 1, fleets: fleets(Array(8).fill('battleship'), Array(8).fill('battleship')) });
    expect(big.arena.width).toBeGreaterThan(small.arena.width * 1.5);
    expect(big.ships).toHaveLength(16);
    // Nobody starts on top of anybody else.
    for (const a of big.ships) for (const b of big.ships) if (a.id < b.id) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(HULLS[a.hullId].radius + HULLS[b.hullId].radius);
  });
});

describe('flight', () => {
  it('reaches the hull\'s top speed at full throttle with the field up', () => {
    for (const hull of ['scout', 'battleship']) {
      const { world, mine } = duel(hull, 'scout');
      place(mine, 300, 700, 90);
      mine.controls.throttle = 1;
      // Drag closes on thrust with a time constant of top speed over thrust: four of those is 98% of the way.
      run(world, (4 * HULLS[hull].maxSpeed) / HULLS[hull].thrust);
      expect(speedOf(mine)).toBeGreaterThan(HULLS[hull].maxSpeed * 0.97);
      expect(speedOf(mine)).toBeLessThanOrEqual(HULLS[hull].maxSpeed * 1.001);
    }
  });

  it('carves with the field up: the course comes round to the heading', () => {
    const { world, mine } = duel('frigate', 'scout');
    place(mine, 800, 700, 90);
    mine.vx = 150;
    mine.heading = 180 * DEG;
    mine.controls.throttle = 1;
    run(world, 2.5);
    expect(slide(mine)).toBeLessThan(5 * DEG);
    // It turned rather than braked: most of the speed is still there.
    expect(speedOf(mine)).toBeGreaterThan(90);
  });

  it('drifts with the field down: the course stays while the nose goes where it likes', () => {
    const { world, mine } = duel('frigate', 'scout');
    place(mine, 800, 700, 90);
    mine.vx = 150;
    mine.controls.field = false;
    mine.controls.turn = 1;
    run(world, 1.5);
    expect(mine.fieldUp).toBe(false);
    expect(mine.vx).toBeCloseTo(150);
    expect(mine.vy).toBeCloseTo(0);
    expect(Math.abs(normalizeAngle(mine.heading - 90 * DEG))).toBeGreaterThan(60 * DEG);
  });

  it('coasts forever with the field down, and is slowed by it when it is up', () => {
    const drifting = duel('corvette', 'scout');
    place(drifting.mine, 300, 700, 90);
    drifting.mine.vx = 100;
    drifting.mine.controls.field = false;
    run(drifting.world, 3);
    expect(speedOf(drifting.mine)).toBeCloseTo(100);

    const flying = duel('corvette', 'scout');
    place(flying.mine, 300, 700, 90);
    flying.mine.vx = 100;
    run(flying.world, 3);
    expect(speedOf(flying.mine)).toBeLessThan(30);
  });

  it('strains a ship whose field is raised across its course: the heavier, the worse', () => {
    const sideways = (hull: string): { world: World; mine: Ship } => {
      const { world, mine } = duel(hull, 'scout');
      place(mine, 400, 700, 0);
      mine.vx = HULLS[hull].maxSpeed;
      mine.controls.field = false;
      return { world, mine };
    };
    const light = sideways('scout');
    light.mine.controls.field = true;
    run(light.world, 0.5);
    expect(light.mine.strain).toBeLessThan(0.15);

    const middling = sideways('cruiser');
    middling.mine.controls.field = true;
    run(middling.world, 0.5);
    expect(middling.mine.strain).toBeGreaterThan(0.2);
    expect(middling.mine.strained).toBe(false);

    // A battleship's field gives way the first time.
    const heavy = sideways('battleship');
    heavy.mine.controls.field = true;
    run(heavy.world, 0.5);
    expect(heavy.mine.strained).toBe(true);
    expect(heavy.mine.fieldUp).toBe(false);
    expect(heavy.world.ships[0].controls.field).toBe(true);
    // It comes back by itself once the strain has eased.
    heavy.mine.vx = 0;
    heavy.mine.vy = 0;
    run(heavy.world, 6);
    expect(heavy.mine.strained).toBe(false);
    expect(heavy.mine.fieldUp).toBe(true);
  });

  it('does not strain in the tightest turn a bot or a person can ask for', () => {
    for (const hull of HULL_LIST) {
      const { world, mine } = duel(hull.id, 'scout');
      place(mine, world.arena.width / 2, world.arena.height / 2, 0);
      mine.vy = -hull.maxSpeed;
      mine.controls.throttle = 1;
      mine.controls.turn = 1;
      let most = 0;
      for (let n = 0; n < 6 / TICK; n++) {
        step(world);
        most = Math.max(most, mine.strain);
      }
      expect(most).toBe(0);
    }
  });

  it('leaves a ship alone when someone is at its helm, and flies it when nobody is', () => {
    const { world, mine, theirs } = duel('scout', 'scout');
    run(world, 1);
    expect(mine.controls.throttle).toBe(0);
    expect(speedOf(mine)).toBe(0);
    theirs.manual = false;
    run(world, 1);
    expect(theirs.controls.throttle).toBeGreaterThan(0);
    expect(speedOf(theirs)).toBeGreaterThan(50);
  });
});

describe('collisions', () => {
  it('hurts the lighter ship more in a ram', () => {
    const { world, mine, theirs } = duel('scout', 'battleship');
    place(mine, 500, 700, 90);
    place(theirs, 600, 700, 270);
    mine.vx = 200;
    mine.controls.field = false;
    run(world, 0.5);
    const scoutLost = HULLS.scout.hull + HULLS.scout.shields - mine.hull - mine.shields;
    const battleshipLost = HULLS.battleship.hull + HULLS.battleship.shields - theirs.hull - theirs.shields;
    expect(scoutLost).toBeGreaterThan(battleshipLost * 5);
    expect(battleshipLost).toBeGreaterThan(0);
    // And it bounces off.
    expect(mine.vx).toBeLessThan(0);
  });

  it('stops a ship at a rock', () => {
    const { world, mine } = duel('frigate', 'scout');
    world.asteroids = [{ x: 700, y: 700, r: 50, shape: [1, 1, 1, 1, 1, 1] }];
    place(mine, 500, 700, 90);
    mine.vx = 150;
    mine.controls.field = false;
    run(world, 1.5);
    expect(Math.hypot(mine.x - 700, mine.y - 700)).toBeGreaterThanOrEqual(50 + HULLS.frigate.radius - 0.001);
    expect(mine.shields).toBeLessThan(HULLS.frigate.shields);
  });

  it('pushes a ship that strays back into the battle space', () => {
    const { world, mine } = duel('corvette', 'scout');
    place(mine, 20, 700, 270);
    mine.vx = -150;
    mine.controls.field = false;
    run(world, 8);
    expect(mine.x).toBeGreaterThan(0);
  });
});

describe('gunnery', () => {
  it('fires bolts that take time to arrive, and hit what is in arc', () => {
    const { world, mine, theirs } = duel('frigate', 'battleship');
    place(mine, 500, 700, 90);
    place(theirs, 800, 700, 90);
    theirs.mounts.forEach((mount) => (mount.offline = true));
    step(world);
    // Both cannons have fired, and nothing has landed yet.
    expect(world.bolts).toHaveLength(2);
    expect(theirs.shields).toBe(HULLS.battleship.shields);
    run(world, 1);
    expect(theirs.shields).toBeLessThan(HULLS.battleship.shields);
    expect(mine.dealt).toBeGreaterThan(0);
  });

  it('cannot fire at what is outside every arc', () => {
    const { world, mine, theirs } = duel('frigate', 'battleship');
    place(mine, 500, 700, 270);
    place(theirs, 800, 700, 90);
    theirs.mounts.forEach((mount) => (mount.offline = true));
    run(world, 3);
    expect(world.bolts).toHaveLength(0);
    expect(theirs.shields).toBe(HULLS.battleship.shields);
  });

  it('fires a broadside only to the side it is on', () => {
    const { world, mine, theirs } = duel('battleship', 'cruiser');
    // The cruiser is off the battleship's starboard beam, beyond its turret's reach.
    place(mine, 500, 700, 0);
    place(theirs, 500 + 560, 700, 0);
    theirs.mounts.forEach((mount) => (mount.offline = true));
    step(world);
    expect(world.bolts).toHaveLength(2);
    expect(world.bolts.every((bolt) => bolt.weapon === 'heavy-cannon' && bolt.vx > 0)).toBe(true);
  });

  it('misses a target that changes course after the shot', () => {
    const { world, mine, theirs } = duel('battleship', 'scout');
    place(mine, 500, 700, 0);
    place(theirs, 1000, 700, 0);
    mine.mounts.forEach((mount, i) => (mount.offline = HULLS.battleship.mounts[i].weapon !== 'heavy-cannon'));
    theirs.mounts.forEach((mount) => (mount.offline = true));
    theirs.vy = -200;
    theirs.controls.field = false;
    step(world);
    expect(world.bolts.length).toBeGreaterThan(0);
    // The gunners led a scout going north. It goes south instead.
    theirs.vy = 200;
    mine.mounts.forEach((mount) => (mount.offline = true));
    run(world, 2.5);
    expect(world.bolts).toHaveLength(0);
    expect(theirs.shields).toBe(HULLS.scout.shields);
  });

  it('is blocked by a rock in the way', () => {
    const { world, mine, theirs } = duel('destroyer', 'battleship');
    world.asteroids = [{ x: 650, y: 700, r: 40, shape: [1, 1, 1, 1, 1, 1] }];
    place(mine, 500, 700, 90);
    place(theirs, 800, 700, 90);
    theirs.mounts.forEach((mount) => (mount.offline = true));
    run(world, 4);
    expect(theirs.shields).toBe(HULLS.battleship.shields);
  });

  it('lands a lance at once, harder on shields than on hull', () => {
    const shot = (shields: number): number => {
      const { world, mine, theirs } = duel('destroyer', 'battleship');
      place(mine, 500, 700, 90);
      place(theirs, 700, 700, 90);
      mine.mounts.forEach((mount, i) => (mount.offline = HULLS.destroyer.mounts[i].weapon !== 'lance'));
      theirs.mounts.forEach((mount) => (mount.offline = true));
      theirs.shields = shields;
      step(world);
      return shields > 0 ? shields - theirs.shields : HULLS.battleship.hull - theirs.hull;
    };
    expect(shot(400)).toBeGreaterThan(0);
    expect(shot(400)).toBeGreaterThan(shot(0) * 1.5);
  });

  it('needs a lock to launch a torpedo, and carries only so many', () => {
    const { world, mine, theirs } = duel('frigate', 'battleship');
    place(mine, 300, 700, 90);
    place(theirs, 900, 700, 90);
    theirs.mounts.forEach((mount) => (mount.offline = true));
    const tube = HULLS.frigate.mounts.findIndex((mount) => mount.weapon === 'torpedo');
    const lockTime = WEAPONS.torpedo.lockTime!;
    run(world, lockTime - 0.2);
    expect(world.torpedoes).toHaveLength(0);
    expect(mine.mounts[tube].lock).toBeGreaterThan(lockTime - 0.5);
    run(world, 0.4);
    expect(world.torpedoes).toHaveLength(1);
    expect(mine.mounts[tube].ammo).toBe(3);
    const before = theirs.hull + theirs.shields;
    run(world, 4);
    expect(world.torpedoes).toHaveLength(0);
    expect(before - theirs.hull - theirs.shields).toBeGreaterThanOrEqual(WEAPONS.torpedo.damage);
    // All four, and then the tube is empty.
    run(world, 40);
    expect(mine.mounts[tube].ammo).toBe(0);
  });

  it('shoots torpedoes down with flak', () => {
    const { world, mine, theirs } = duel('frigate', 'corvette');
    place(mine, 300, 700, 90);
    place(theirs, 900, 700, 270);
    // Only the tube on one ship, only the flak gun on the other.
    mine.mounts.forEach((mount, i) => (mount.offline = HULLS.frigate.mounts[i].weapon !== 'torpedo'));
    theirs.mounts.forEach((mount, i) => (mount.offline = !HULLS.corvette.mounts[i].pointDefense));
    let launched = 0;
    let down = 0;
    for (let n = 0; n < 12 / TICK; n++) {
      step(world);
      for (const event of world.events) {
        if (event.type === 'fire' && event.weapon === 'torpedo') launched++;
        if (event.type === 'blast' && event.size === 14) down++;
      }
    }
    expect(launched).toBeGreaterThan(0);
    expect(down).toBeGreaterThan(0);
  });
});

describe('damage', () => {
  it('recharges shields only after a while without a hit', () => {
    const { world, mine } = duel('frigate', 'scout');
    mine.shields = 10;
    mine.sinceHit = 0;
    run(world, SHIELD_DELAY - 0.5);
    expect(mine.shields).toBe(10);
    run(world, 2);
    expect(mine.shields).toBeGreaterThan(10);
  });

  it('leaves lasting faults on a hull that is being shot to pieces, and credits the kill', () => {
    const { world, mine, theirs } = duel('battleship', 'frigate');
    place(mine, 500, 700, 0);
    place(theirs, 800, 700, 0);
    theirs.shields = 0;
    theirs.mounts.forEach((mount) => (mount.offline = true));
    const faults = new Set<string>();
    let destroyedBy: number | null | undefined;
    for (let n = 0; n < 120 / TICK && theirs.alive; n++) {
      theirs.shields = 0;
      step(world);
      for (const event of world.events) {
        if (event.type === 'fault') faults.add(event.fault);
        if (event.type === 'destroyed') destroyedBy = event.byId;
      }
    }
    expect(theirs.alive).toBe(false);
    expect(faults.size).toBeGreaterThan(0);
    expect(destroyedBy).toBe(mine.id);
    expect(mine.kills).toBe(1);
    expect(world.over).toBe(true);
    expect(world.winner).toBe(0);
    expect(forward(0)).toEqual({ x: 0, y: -1 });
  });
});
