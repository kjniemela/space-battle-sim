// The simulation: one call to `step` advances a match by one tick.
//
// Nothing here touches the screen or the clock on the wall. Ships are flown
// through `Ship.controls`, by a bot or by whoever set `manual`, and what
// happened comes back in `World.events`.

import { HULLS, WEAPONS } from '../data/hulls.ts';
import { brief, think } from './bots.ts';
import { TICK, random } from './core.ts';
import { DOCTRINE_IDS, fleetCost, fleetProblem } from './fleet.ts';
import type { FaultId, HullDef, MatchSetup, MountDef, Ship, SideId, Torpedo, WeaponDef, World } from './types.ts';
import { DEG, clamp, forward, headingOf, interceptTime, normalizeAngle, rightOf, segmentCircle, type Vec } from './vec.ts';

export const SIDE_NAMES = ['Blue', 'Red', 'Green', 'Gold', 'Violet', 'Teal', 'Rose', 'Slate'];

/** A shield starts to recharge after this long without a hit. */
export const SHIELD_DELAY = 4;
/** A match nobody has won by now is called for whoever has more left. */
export const TIME_LIMIT = 360;

// ----------------------------------------------------------------- flight
//
// Ships obey Newton: thrust adds to a velocity that otherwise carries on. On
// top of that each ship can raise a field that gives it something to bite on,
// as a hull has in air. With the field up the ship's course is hauled round to
// where its nose points, it meets drag, and it answers the helm better the
// faster it goes. With the field down it drifts, free to point anywhere.

/** Astern thrust, as a share of ahead. */
const REVERSE = 0.5;
/** How much of the speed the field takes off a ship's sideways slide comes back as speed ahead: it turns more than it brakes. */
const LIFT = 0.6;
/** A ship drifting under power tops out at this share of its usual speed. */
const DRIFT_LIMIT = 1.15;
/** The field bears the load of a full turn at full speed and this much again. Beyond that, strain builds. */
const STRAIN_TOLERANCE = 1.3;
const STRAIN_RATE = 4;
/** Strain eased per second while the load is bearable. */
const STRAIN_EASE = 0.2;
/** A collapsed field comes back once strain is down to this. */
const STRAIN_CLEAR = 0.3;

/** What each fault leaves of the thing it breaks. */
const FAULT_ENGINES = 0.6;
const FAULT_HELM = 0.6;
const FAULT_FIELD = 0.4;
/** Hull damage worth a tenth of the hull has one chance in ten of leaving a fault. */
const FAULT_CHANCE = 1;

/** Collisions slower than this do no damage. */
const SAFE_BUMP = 30;
/** Damage for each unit of speed above that at which two ships meet, shared out by mass: the lighter ship takes more. */
const RAM_DAMAGE = 0.5;
/** The same for a ship meeting a rock, which gives nothing. */
const ROCK_DAMAGE = 0.6;
const TORPEDO_RADIUS = 8;

// ------------------------------------------------------------------ setup

export function createMatch(setup: MatchSetup): World {
  for (const fleet of setup.fleets) {
    const problem = fleetProblem(fleet, Infinity);
    if (problem) throw new Error(problem);
  }
  const world: World = {
    setup,
    tick: 0,
    time: 0,
    rng: setup.seed | 0,
    arena: { width: 0, height: 0 },
    asteroids: [],
    sides: [],
    ships: [],
    bolts: [],
    torpedoes: [],
    nextTorpedoId: 0,
    events: [],
    over: false,
    winner: null,
  };
  // The space grows with the fleets, as the mat does.
  const points = setup.fleets.reduce((sum, fleet) => sum + fleetCost(fleet.ships), 0);
  const scale = Math.sqrt(Math.max(1, points / 200));
  world.arena = { width: Math.round(2400 * scale), height: Math.round(1500 * scale) };
  world.sides = setup.fleets.map((fleet) => ({
    doctrine: fleet.doctrine === 'random' ? DOCTRINE_IDS[Math.floor(random(world) * DOCTRINE_IDS.length)] : fleet.doctrine,
    focus: null,
  }));
  deploy(world);
  scatterAsteroids(world, Math.round(6 * scale * scale));
  return world;
}

/** Sides line up facing the middle: two across the long way, more than two in a ring. */
function deploy(world: World): void {
  const { width, height } = world.arena;
  const sides = world.setup.fleets.length;
  world.setup.fleets.forEach((fleet, side) => {
    const around = (2 * Math.PI * side) / sides;
    const inward = { x: Math.cos(around), y: Math.sin(around) };
    const line = { x: -inward.y, y: inward.x };
    const home = { x: width / 2 - inward.x * width * 0.4, y: height / 2 - inward.y * height * (sides > 2 ? 0.4 : 0) };
    const counts: Record<string, number> = {};
    const totals: Record<string, number> = {};
    for (const id of fleet.ships) totals[id] = (totals[id] ?? 0) + 1;
    const RANK = 8;
    for (let first = 0; first < fleet.ships.length; first += RANK) {
      const rank = fleet.ships.slice(first, first + RANK);
      const room = rank.map((id) => HULLS[id].radius * 2 + 50);
      let along = -room.reduce((a, b) => a + b, 0) / 2;
      const back = (first / RANK) * 130;
      rank.forEach((hullId, i) => {
        along += room[i] / 2;
        const hull = HULLS[hullId];
        counts[hullId] = (counts[hullId] ?? 0) + 1;
        const name = `${SIDE_NAMES[side % SIDE_NAMES.length]} ${hull.name}${totals[hullId] > 1 ? ` ${counts[hullId]}` : ''}`;
        const x = home.x + line.x * along - inward.x * back;
        const y = home.y + line.y * along - inward.y * back;
        world.ships.push(newShip(world.ships.length, side, hull, name, x, y, headingOf(inward.x, inward.y)));
        along += room[i] / 2;
      });
    }
  });
}

function newShip(id: number, side: SideId, hull: HullDef, name: string, x: number, y: number, heading: number): Ship {
  return {
    id,
    name,
    side,
    hullId: hull.id,
    x,
    y,
    vx: 0,
    vy: 0,
    heading,
    spin: 0,
    hull: hull.hull,
    shields: hull.shields,
    sinceHit: SHIELD_DELAY,
    strain: 0,
    strained: false,
    fieldUp: true,
    controls: { throttle: 0, turn: 0, field: true, target: null },
    mounts: hull.mounts.map((mount) => ({ cooldown: 0, ammo: mount.ammo ?? null, lock: 0, lockOn: null, offline: false })),
    faults: [],
    alive: true,
    manual: false,
    // Bots look for targets at different moments, so they do not all turn at once.
    bot: { targetId: null, retarget: (id % 7) * 0.1, mode: 'attack', timer: 0, orbit: id % 2 ? 1 : -1, course: heading, offArc: 0, driftCooldown: 2 + (id % 5), waypoint: null },
    dealt: 0,
    kills: 0,
  };
}

/** Rocks go in the middle band, clear of each other and of where the fleets start. */
function scatterAsteroids(world: World, count: number): void {
  const { width, height } = world.arena;
  for (let tries = 0; tries < count * 40 && world.asteroids.length < count; tries++) {
    const r = 28 + random(world) * 50;
    const x = width * (0.27 + 0.46 * random(world));
    const y = height * (0.08 + 0.84 * random(world));
    if (world.asteroids.some((a) => Math.hypot(a.x - x, a.y - y) < a.r + r + 110)) continue;
    if (world.ships.some((s) => Math.hypot(s.x - x, s.y - y) < r + 260)) continue;
    const shape: number[] = [];
    for (let i = 0; i < 11; i++) shape.push(0.78 + 0.22 * random(world));
    world.asteroids.push({ x, y, r, shape });
  }
}

// ------------------------------------------------------------------- step

export function step(world: World): void {
  world.events = [];
  brief(world);
  for (const ship of world.ships) if (ship.alive && !ship.manual) think(world, ship);
  for (const ship of world.ships) if (ship.alive) fly(world, ship);
  collide(world);
  for (const ship of world.ships) if (ship.alive) shoot(world, ship);
  moveBolts(world);
  moveTorpedoes(world);
  world.tick++;
  world.time = world.tick * TICK;
  if (!world.over) judge(world);
}

function fly(world: World, ship: Ship): void {
  const def = HULLS[ship.hullId];
  const controls = ship.controls;
  const has = (fault: FaultId): boolean => ship.faults.includes(fault);

  if (ship.strained && ship.strain <= STRAIN_CLEAR) ship.strained = false;
  ship.fieldUp = controls.field && !ship.strained;

  // Helm. Thrusters turn the ship whatever it is doing; the field adds to them with speed.
  const speed = Math.hypot(ship.vx, ship.vy);
  const authority = ship.fieldUp ? 0.6 + 0.4 * Math.min(1, speed / (0.5 * def.maxSpeed)) : 0.8;
  const wantSpin = clamp(controls.turn, -1, 1) * def.turnRate * authority * (has('helm') ? FAULT_HELM : 1);
  const spinStep = def.turnRate * 5 * TICK;
  ship.spin += clamp(wantSpin - ship.spin, -spinStep, spinStep);
  ship.heading = normalizeAngle(ship.heading + ship.spin * TICK);

  // Thrust, along the nose.
  const nose = forward(ship.heading);
  const throttle = clamp(controls.throttle, -1, 1);
  const push = def.thrust * (has('engines') ? FAULT_ENGINES : 1) * (throttle >= 0 ? throttle : throttle * REVERSE);
  ship.vx += nose.x * push * TICK;
  ship.vy += nose.y * push * TICK;

  let load = 0;
  if (ship.fieldUp) {
    // The field kills the part of the velocity that is across the hull, and gives most of it back along it.
    const before = Math.hypot(ship.vx, ship.vy);
    const along = ship.vx * nose.x + ship.vy * nose.y;
    const slideX = ship.vx - nose.x * along;
    const slideY = ship.vy - nose.y * along;
    const keep = Math.exp(-def.grip * (has('field') ? FAULT_FIELD : 1) * TICK);
    load = (Math.hypot(slideX, slideY) * (1 - keep)) / TICK;
    ship.vx = nose.x * along + slideX * keep;
    ship.vy = nose.y * along + slideY * keep;
    const after = Math.hypot(ship.vx, ship.vy);
    // Drag: what sets a top speed, and what stops a ship that shuts its engines down.
    const drag = Math.exp(-(def.thrust / def.maxSpeed) * TICK);
    const rescale = after > 1e-6 ? ((after + (before - after) * LIFT) / after) * drag : drag;
    ship.vx *= rescale;
    ship.vy *= rescale;
  } else {
    const now = Math.hypot(ship.vx, ship.vy);
    const limit = def.maxSpeed * DRIFT_LIMIT;
    if (now > limit) {
      ship.vx *= limit / now;
      ship.vy *= limit / now;
    }
  }
  ship.x += ship.vx * TICK;
  ship.y += ship.vy * TICK;

  // Strain: hauling a heavy ship round faster than its field was built for.
  const over = load / (def.maxSpeed * def.turnRate * STRAIN_TOLERANCE) - 1;
  if (over > 0) ship.strain = Math.min(1.5, ship.strain + over * STRAIN_RATE * TICK);
  else ship.strain = Math.max(0, ship.strain - STRAIN_EASE * TICK);
  if (!ship.strained && ship.strain >= 1) {
    ship.strained = true;
    ship.fieldUp = false;
    world.events.push({ type: 'strained', shipId: ship.id });
  }

  ship.sinceHit += TICK;
  if (ship.sinceHit >= SHIELD_DELAY && ship.shields < def.shields) ship.shields = Math.min(def.shields, ship.shields + def.shieldRegen * TICK);
}

function collide(world: World): void {
  const { width, height } = world.arena;
  const ships = world.ships;
  for (const ship of ships) {
    if (!ship.alive) continue;
    // The edge of the battle space pushes back, harder the further out a ship strays.
    if (ship.x < 0) ship.vx += (60 - 2 * ship.x) * TICK;
    if (ship.x > width) ship.vx -= (60 + 2 * (ship.x - width)) * TICK;
    if (ship.y < 0) ship.vy += (60 - 2 * ship.y) * TICK;
    if (ship.y > height) ship.vy -= (60 + 2 * (ship.y - height)) * TICK;

    const radius = HULLS[ship.hullId].radius;
    for (const rock of world.asteroids) {
      const dx = ship.x - rock.x;
      const dy = ship.y - rock.y;
      const gap = Math.hypot(dx, dy);
      const least = rock.r + radius;
      if (gap >= least) continue;
      const nx = gap > 1e-6 ? dx / gap : 1;
      const ny = gap > 1e-6 ? dy / gap : 0;
      ship.x = rock.x + nx * least;
      ship.y = rock.y + ny * least;
      const closing = -(ship.vx * nx + ship.vy * ny);
      if (closing <= 0) continue;
      ship.vx += nx * closing * 1.3;
      ship.vy += ny * closing * 1.3;
      hurt(world, ship, (closing - SAFE_BUMP) * ROCK_DAMAGE, 1, 1, null, ship.x - nx * radius, ship.y - ny * radius);
    }
  }
  for (let i = 0; i < ships.length; i++) {
    const a = ships[i];
    if (!a.alive) continue;
    const defA = HULLS[a.hullId];
    for (let j = i + 1; j < ships.length; j++) {
      const b = ships[j];
      if (!b.alive) continue;
      const defB = HULLS[b.hullId];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const least = defA.radius + defB.radius;
      if (Math.abs(dx) >= least || Math.abs(dy) >= least) continue;
      const gap = Math.hypot(dx, dy);
      if (gap >= least) continue;
      const nx = gap > 1e-6 ? dx / gap : 1;
      const ny = gap > 1e-6 ? dy / gap : 0;
      const mass = defA.mass + defB.mass;
      // Push them apart, the lighter one further.
      const overlap = least - gap;
      a.x -= (nx * overlap * defB.mass) / mass;
      a.y -= (ny * overlap * defB.mass) / mass;
      b.x += (nx * overlap * defA.mass) / mass;
      b.y += (ny * overlap * defA.mass) / mass;
      const closing = -((b.vx - a.vx) * nx + (b.vy - a.vy) * ny);
      if (closing <= 0) continue;
      const impulse = (1.3 * closing) / (1 / defA.mass + 1 / defB.mass);
      a.vx -= (nx * impulse) / defA.mass;
      a.vy -= (ny * impulse) / defA.mass;
      b.vx += (nx * impulse) / defB.mass;
      b.vy += (ny * impulse) / defB.mass;
      // The lighter ship comes off worse.
      const bump = (closing - SAFE_BUMP) * RAM_DAMAGE;
      const px = a.x + nx * defA.radius;
      const py = a.y + ny * defA.radius;
      hurt(world, a, (bump * 2 * defB.mass) / mass, 1, 1, b, px, py);
      hurt(world, b, (bump * 2 * defA.mass) / mass, 1, 1, a, px, py);
    }
  }
}

// ----------------------------------------------------------------- damage

/** Shields soak damage before the hull. Hull damage may leave a fault. `by` is who gets the credit. */
export function hurt(world: World, ship: Ship, amount: number, vsShields: number, vsHull: number, by: Ship | null, x: number, y: number): void {
  if (!ship.alive || amount <= 0) return;
  const def = HULLS[ship.hullId];
  ship.sinceHit = 0;
  let left = amount;
  if (ship.shields > 0) {
    const soaked = Math.min(ship.shields, left * vsShields);
    ship.shields -= soaked;
    left -= soaked / vsShields;
    world.events.push({ type: 'hit', x, y, shipId: ship.id, shield: true, amount: soaked });
  }
  if (left > 1e-6) {
    const damage = left * vsHull;
    ship.hull -= damage;
    world.events.push({ type: 'hit', x, y, shipId: ship.id, shield: false, amount: damage });
    if (ship.hull > 0 && random(world) < (damage / def.hull) * FAULT_CHANCE) breakSomething(world, ship);
  }
  const enemy = by !== null && by.side !== ship.side;
  if (enemy) by.dealt += amount;
  if (ship.hull <= 0) {
    ship.hull = 0;
    ship.alive = false;
    if (enemy) by.kills++;
    world.events.push({ type: 'destroyed', shipId: ship.id, byId: by?.id ?? null });
    world.events.push({ type: 'blast', x: ship.x, y: ship.y, size: def.radius * 3 });
  }
}

/** A lasting fault: engines, helm and field once each, and a weapon for as long as there are weapons. */
function breakSomething(world: World, ship: Ship): void {
  const choices: FaultId[] = (['engines', 'helm', 'field'] as FaultId[]).filter((fault) => !ship.faults.includes(fault));
  const working = ship.mounts.filter((mount) => !mount.offline);
  if (working.length > 0) choices.push('weapons');
  if (choices.length === 0) return;
  const fault = choices[Math.floor(random(world) * choices.length)];
  if (fault === 'weapons') working[Math.floor(random(world) * working.length)].offline = true;
  ship.faults.push(fault);
  world.events.push({ type: 'fault', shipId: ship.id, fault });
}

// ---------------------------------------------------------------- gunnery

/** Where a mount is in the world. */
export function mountPoint(ship: Ship, def: HullDef, mount: MountDef): Vec {
  const nose = forward(ship.heading);
  const side = rightOf(ship.heading);
  return {
    x: ship.x + (side.x * mount.at.x + nose.x * mount.at.y) * def.radius,
    y: ship.y + (side.y * mount.at.x + nose.y * mount.at.y) * def.radius,
  };
}

/** Whether a mount can fire along a heading. */
export function inArc(ship: Ship, mount: MountDef, heading: number): boolean {
  if (mount.width >= 360) return true;
  return Math.abs(normalizeAngle(heading - ship.heading - mount.center * DEG)) <= (mount.width * DEG) / 2;
}

function rockInTheWay(world: World, ax: number, ay: number, bx: number, by: number): boolean {
  for (const rock of world.asteroids) if (segmentCircle(ax, ay, bx, by, rock.x, rock.y, rock.r) !== null) return true;
  return false;
}

function shoot(world: World, ship: Ship): void {
  const def = HULLS[ship.hullId];
  for (let i = 0; i < def.mounts.length; i++) {
    const mount = def.mounts[i];
    const state = ship.mounts[i];
    const weapon = WEAPONS[mount.weapon];
    if (state.cooldown > 0) state.cooldown -= TICK;
    if (state.offline || state.ammo === 0) continue;
    const ready = state.cooldown <= 0;
    if (!ready && weapon.kind !== 'torpedo') continue;
    const at = mountPoint(ship, def, mount);

    if (mount.pointDefense && ready) {
      const incoming = nearestTorpedo(world, ship, mount, weapon, at);
      if (incoming) {
        const speed = forward(incoming.heading);
        if (fireBolt(world, ship, mount, weapon, at, incoming.x, incoming.y, speed.x * incoming.speed, speed.y * incoming.speed)) {
          state.cooldown = weapon.cooldown;
          continue;
        }
      }
    }

    const target = mountTarget(world, ship, mount, weapon, at);
    if (weapon.kind === 'torpedo') {
      // A lock builds while the target stays in the tube's arc, and leaks away when it does not.
      if (!target) {
        state.lock = Math.max(0, state.lock - 2 * TICK);
        if (state.lock === 0) state.lockOn = null;
        continue;
      }
      if (state.lockOn !== target.id) {
        state.lockOn = target.id;
        state.lock = 0;
      }
      state.lock += TICK;
      if (state.lock < (weapon.lockTime ?? 0) || !ready) continue;
      const along = ship.vx * Math.sin(ship.heading) - ship.vy * Math.cos(ship.heading);
      world.torpedoes.push({
        id: world.nextTorpedoId++,
        x: at.x,
        y: at.y,
        heading: normalizeAngle(ship.heading + mount.center * DEG),
        speed: Math.max(80, along),
        life: weapon.fuel ?? 8,
        weapon: weapon.id,
        side: ship.side,
        owner: ship.id,
        targetId: target.id,
      });
      state.lock = 0;
      state.cooldown = weapon.cooldown;
      if (state.ammo !== null) state.ammo--;
      world.events.push({ type: 'fire', x: at.x, y: at.y, side: ship.side, weapon: weapon.id });
      continue;
    }
    if (!target) continue;

    if (weapon.kind === 'beam') {
      const gap = Math.hypot(target.x - at.x, target.y - at.y) || 1;
      const reach = HULLS[target.hullId].radius * 0.6;
      const x = target.x - ((target.x - at.x) / gap) * reach;
      const y = target.y - ((target.y - at.y) / gap) * reach;
      // A beam spreads: at the end of its reach it does 60% of what it does up close.
      hurt(world, target, weapon.damage * (1 - 0.4 * Math.min(1, gap / weapon.range)), weapon.vsShields, weapon.vsHull, ship, x, y);
      world.events.push({ type: 'beam', x1: at.x, y1: at.y, x2: x, y2: y, side: ship.side });
      state.cooldown = weapon.cooldown;
    } else if (fireBolt(world, ship, mount, weapon, at, target.x, target.y, target.vx, target.vy)) {
      // Guns do not keep perfect time, so a battery does not fire as one.
      state.cooldown = weapon.cooldown * (0.9 + 0.2 * random(world));
    }
  }
}

/** The ship a mount should fire on: the one the pilot named if it bears, or else the nearest that does. */
function mountTarget(world: World, ship: Ship, mount: MountDef, weapon: WeaponDef, at: Vec): Ship | null {
  const bears = (other: Ship): boolean => {
    const dx = other.x - at.x;
    const dy = other.y - at.y;
    if (Math.hypot(dx, dy) - HULLS[other.hullId].radius > weapon.range) return false;
    return inArc(ship, mount, headingOf(dx, dy)) && !rockInTheWay(world, at.x, at.y, other.x, other.y);
  };
  const named = ship.controls.target !== null ? world.ships[ship.controls.target] : undefined;
  if (named && named.alive && named.side !== ship.side && bears(named)) return named;
  let best: Ship | null = null;
  let bestGap = Infinity;
  for (const other of world.ships) {
    if (!other.alive || other.side === ship.side || other === named) continue;
    const gap = Math.hypot(other.x - at.x, other.y - at.y);
    if (gap < bestGap && bears(other)) {
      best = other;
      bestGap = gap;
    }
  }
  return best;
}

function nearestTorpedo(world: World, ship: Ship, mount: MountDef, weapon: WeaponDef, at: Vec): Torpedo | null {
  let best: Torpedo | null = null;
  let bestGap = weapon.range;
  for (const torpedo of world.torpedoes) {
    if (torpedo.side === ship.side || torpedo.life <= 0) continue;
    const gap = Math.hypot(torpedo.x - at.x, torpedo.y - at.y);
    if (gap < bestGap && inArc(ship, mount, headingOf(torpedo.x - at.x, torpedo.y - at.y))) {
      best = torpedo;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * Fire a bolt to meet something at (tx, ty) moving at (tvx, tvy), if the gun
 * can be brought to bear on where it will be. The bolt starts with the ship's
 * own velocity, so a gunner leads by how the target moves relative to the ship.
 */
function fireBolt(world: World, ship: Ship, mount: MountDef, weapon: WeaponDef, at: Vec, tx: number, ty: number, tvx: number, tvy: number): boolean {
  const rx = tx - at.x;
  const ry = ty - at.y;
  const rvx = tvx - ship.vx;
  const rvy = tvy - ship.vy;
  const flight = interceptTime(rx, ry, rvx, rvy, weapon.speed);
  const life = weapon.range / weapon.speed;
  if (flight === null || flight > life) return false;
  const aim = headingOf(rx + rvx * flight, ry + rvy * flight);
  if (!inArc(ship, mount, aim)) return false;
  const line = forward(aim + (random(world) * 2 - 1) * weapon.spread);
  world.bolts.push({ x: at.x, y: at.y, vx: ship.vx + line.x * weapon.speed, vy: ship.vy + line.y * weapon.speed, life, weapon: weapon.id, side: ship.side, owner: ship.id });
  world.events.push({ type: 'fire', x: at.x, y: at.y, side: ship.side, weapon: weapon.id });
  return true;
}

function moveBolts(world: World): void {
  const { width, height } = world.arena;
  const flying = [];
  for (const bolt of world.bolts) {
    const nx = bolt.x + bolt.vx * TICK;
    const ny = bolt.y + bolt.vy * TICK;
    // Whatever is met first along this tick's path stops the bolt: a rock, a ship or a torpedo.
    let first = Infinity;
    let ship: Ship | null = null;
    let torpedo: Torpedo | null = null;
    for (const rock of world.asteroids) {
      const t = segmentCircle(bolt.x, bolt.y, nx, ny, rock.x, rock.y, rock.r);
      if (t !== null && t < first) first = t;
    }
    for (const other of world.ships) {
      if (!other.alive || other.side === bolt.side) continue;
      const t = segmentCircle(bolt.x, bolt.y, nx, ny, other.x, other.y, HULLS[other.hullId].radius);
      if (t !== null && t < first) {
        first = t;
        ship = other;
      }
    }
    for (const other of world.torpedoes) {
      if (other.side === bolt.side || other.life <= 0) continue;
      const t = segmentCircle(bolt.x, bolt.y, nx, ny, other.x, other.y, TORPEDO_RADIUS);
      if (t !== null && t < first) {
        first = t;
        ship = null;
        torpedo = other;
      }
    }
    if (first === Infinity) {
      bolt.x = nx;
      bolt.y = ny;
      bolt.life -= TICK;
      if (bolt.life > 0 && nx > -300 && ny > -300 && nx < width + 300 && ny < height + 300) flying.push(bolt);
      continue;
    }
    const x = bolt.x + (nx - bolt.x) * first;
    const y = bolt.y + (ny - bolt.y) * first;
    const weapon = WEAPONS[bolt.weapon];
    if (torpedo) {
      torpedo.life = -1;
      world.events.push({ type: 'blast', x: torpedo.x, y: torpedo.y, size: 14 });
    } else if (ship) {
      hurt(world, ship, weapon.damage, weapon.vsShields, weapon.vsHull, world.ships[bolt.owner], x, y);
    } else {
      world.events.push({ type: 'blast', x, y, size: 4 });
    }
  }
  world.bolts = flying;
}

function moveTorpedoes(world: World): void {
  const flying = [];
  for (const torpedo of world.torpedoes) {
    // Shot down by a bolt this tick.
    if (torpedo.life < 0) continue;
    const weapon = WEAPONS[torpedo.weapon];
    let target = torpedo.targetId !== null ? world.ships[torpedo.targetId] : null;
    if (!target?.alive) {
      // Its target is gone: it goes for whatever enemy is nearest, if any is near.
      target = null;
      let bestGap = 500;
      for (const other of world.ships) {
        if (!other.alive || other.side === torpedo.side) continue;
        const gap = Math.hypot(other.x - torpedo.x, other.y - torpedo.y);
        if (gap < bestGap) {
          target = other;
          bestGap = gap;
        }
      }
      torpedo.targetId = target?.id ?? null;
    }
    if (target) {
      const flight = Math.hypot(target.x - torpedo.x, target.y - torpedo.y) / Math.max(torpedo.speed, 120);
      const want = headingOf(target.x + target.vx * flight * 0.9 - torpedo.x, target.y + target.vy * flight * 0.9 - torpedo.y);
      const turn = (weapon.turnRate ?? 1) * TICK;
      torpedo.heading = normalizeAngle(torpedo.heading + clamp(normalizeAngle(want - torpedo.heading), -turn, turn));
    }
    torpedo.speed = Math.min(weapon.speed, torpedo.speed + 240 * TICK);
    const line = forward(torpedo.heading);
    const nx = torpedo.x + line.x * torpedo.speed * TICK;
    const ny = torpedo.y + line.y * torpedo.speed * TICK;

    let first = Infinity;
    let struck: Ship | null = null;
    for (const rock of world.asteroids) {
      const t = segmentCircle(torpedo.x, torpedo.y, nx, ny, rock.x, rock.y, rock.r);
      if (t !== null && t < first) first = t;
    }
    for (const other of world.ships) {
      if (!other.alive || other.side === torpedo.side) continue;
      const t = segmentCircle(torpedo.x, torpedo.y, nx, ny, other.x, other.y, HULLS[other.hullId].radius + 4);
      if (t !== null && t < first) {
        first = t;
        struck = other;
      }
    }
    if (first !== Infinity) {
      const x = torpedo.x + (nx - torpedo.x) * first;
      const y = torpedo.y + (ny - torpedo.y) * first;
      const blast = weapon.blast ?? 0;
      world.events.push({ type: 'blast', x, y, size: blast });
      if (struck) {
        const owner = world.ships[torpedo.owner];
        hurt(world, struck, weapon.damage, weapon.vsShields, weapon.vsHull, owner, x, y);
        // The blast catches everything near, friend or foe.
        for (const other of world.ships) {
          if (other === struck || !other.alive) continue;
          if (Math.hypot(other.x - x, other.y - y) <= blast + HULLS[other.hullId].radius) hurt(world, other, weapon.damage * 0.4, weapon.vsShields, weapon.vsHull, owner, other.x, other.y);
        }
      }
      continue;
    }
    torpedo.x = nx;
    torpedo.y = ny;
    torpedo.life -= TICK;
    if (torpedo.life > 0) flying.push(torpedo);
    else world.events.push({ type: 'blast', x: nx, y: ny, size: 10 });
  }
  world.torpedoes = flying;
}

// ------------------------------------------------------------------ result

/** What a side has left, in points: each ship's cost by how much of its hull and shields remain. */
export function strength(world: World, side: SideId): number {
  let total = 0;
  for (const ship of world.ships) {
    if (!ship.alive || ship.side !== side) continue;
    const def = HULLS[ship.hullId];
    total += (def.cost * (ship.hull + ship.shields)) / (def.hull + def.shields);
  }
  return total;
}

function judge(world: World): void {
  const flying = new Set<SideId>();
  for (const ship of world.ships) if (ship.alive) flying.add(ship.side);
  if (flying.size <= 1) {
    world.over = true;
    world.winner = flying.size === 1 ? [...flying][0] : 'draw';
    return;
  }
  if (world.time < (world.setup.timeLimit ?? TIME_LIMIT)) return;
  // Out of time: it goes to whoever has clearly more left.
  const ranked = [...flying].map((side) => ({ side, left: strength(world, side) })).sort((a, b) => b.left - a.left);
  world.over = true;
  world.winner = ranked[0].left > ranked[1].left * 1.05 ? ranked[0].side : 'draw';
}

/** A number that two runs of the same match share only if they agree on where everything is. */
export function checksum(world: World): number {
  let sum = world.tick + world.rng;
  for (const ship of world.ships) sum = (Math.imul(sum, 31) + Math.round(ship.x * 1000) + Math.round(ship.y * 1000) * 7 + Math.round(ship.hull * 1000) * 13) | 0;
  for (const bolt of world.bolts) sum = (Math.imul(sum, 31) + Math.round(bolt.x * 1000) + Math.round(bolt.y * 1000) * 7) | 0;
  return sum;
}
