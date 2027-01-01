// The bots: what flies a ship when nobody is at its helm.
//
// A bot sees the whole world and answers with the same four levers a person
// has (`Controls`): throttle, turn, field and a target for the gunners. The
// guns themselves are fired by the simulation, for bots and people alike.
//
// Two ways of flying, set per hull. A striker makes fast passes: in at full
// throttle, break away close, and on the way out drop the field, swing the
// nose back and fire while drifting. A circler closes to its fighting range
// and holds the target at an angle off the nose: a little for a ship with
// guns ahead, ninety degrees for a broadside ship.

import { HULLS, WEAPONS } from '../data/hulls.ts';
import { TICK } from './core.ts';
import type { HullDef, Ship, World } from './types.ts';
import { DEG, clamp, forward, headingOf, interceptTime, normalizeAngle, rightOf, segmentCircle } from './vec.ts';

/** What a bot needs to know about a hull's guns, worked out once from its mounts. */
interface Guns {
  /** Bolt speed of the main gun, to lead with. 0 for a beam. */
  shotSpeed: number;
  /** The furthest any gun reaches, torpedoes aside. */
  reach: number;
  /** Half the width of the widest arc ahead, in radians. */
  foreHalf: number;
  arcs: Array<{ center: number; half: number }>;
}

const gunsByHull = new Map<string, Guns>();

function gunsOf(def: HullDef): Guns {
  let guns = gunsByHull.get(def.id);
  if (guns) return guns;
  const mounts = def.mounts.filter((mount) => !mount.pointDefense && WEAPONS[mount.weapon].kind !== 'torpedo');
  const main = mounts[0] ? WEAPONS[mounts[0].weapon] : undefined;
  guns = {
    shotSpeed: main?.kind === 'cannon' ? main.speed : 0,
    reach: Math.max(0, ...mounts.map((mount) => WEAPONS[mount.weapon].range)),
    foreHalf: Math.max(0, ...mounts.filter((mount) => mount.center === 0 && mount.width < 360).map((mount) => (mount.width * DEG) / 2)),
    arcs: mounts.map((mount) => ({ center: mount.center * DEG, half: (mount.width * DEG) / 2 })),
  };
  gunsByHull.set(def.id, guns);
  return guns;
}

/** Whether any gun can fire at something this far round from the nose. */
const bears = (guns: Guns, bearing: number): boolean => guns.arcs.some((arc) => Math.abs(normalizeAngle(bearing - arc.center)) <= arc.half);

// ------------------------------------------------------------------ sides

/** What a side decides together: who a wolfpack or a hunter goes for, and where a pincer's ships go first. */
export function brief(world: World): void {
  if (world.tick === 0) {
    // A pincer splits its line down the middle, and each half makes for a point out on its own flank,
    // three quarters of the way to the middle of the battle space. Nobody has to cross anybody.
    const { width, height } = world.arena;
    world.sides.forEach((side, id) => {
      if (side.doctrine !== 'pincer') return;
      const mine = world.ships.filter((ship) => ship.side === id);
      const cx = mine.reduce((sum, ship) => sum + ship.x, 0) / mine.length;
      const cy = mine.reduce((sum, ship) => sum + ship.y, 0) / mine.length;
      const far = Math.hypot(width / 2 - cx, height / 2 - cy) || 1;
      const inward = { x: (width / 2 - cx) / far, y: (height / 2 - cy) / far };
      const out = Math.min(width, height) * 0.4;
      mine.forEach((ship, n) => {
        const along = (ship.x - cx) * -inward.y + (ship.y - cy) * inward.x;
        const flank = Math.abs(along) > 1 ? Math.sign(along) : n % 2 ? 1 : -1;
        ship.bot.waypoint = {
          x: clamp(cx + inward.x * far * 0.75 - inward.y * flank * out, 80, width - 80),
          y: clamp(cy + inward.y * far * 0.75 + inward.x * flank * out, 80, height - 80),
        };
      });
    });
  }
  if (world.tick % 30 !== 0) return;
  world.sides.forEach((side, id) => {
    if (side.doctrine !== 'wolfpack' && side.doctrine !== 'hunter') return;
    const current = side.focus !== null && world.ships[side.focus].alive ? world.ships[side.focus] : null;
    // A hunter keeps its mark until it is dead.
    if (current && side.doctrine === 'hunter') return;
    const mine = world.ships.filter((ship) => ship.alive && ship.side === id);
    const enemies = world.ships.filter((ship) => ship.alive && ship.side !== id);
    side.focus = null;
    if (mine.length === 0 || enemies.length === 0) return;
    if (side.doctrine === 'hunter') {
      side.focus = enemies.reduce((best, ship) => (HULLS[ship.hullId].cost > HULLS[best.hullId].cost ? ship : best)).id;
      return;
    }
    // A wolfpack takes whoever is nearest the middle of the pack, and does not swap for a small gain.
    const cx = mine.reduce((sum, ship) => sum + ship.x, 0) / mine.length;
    const cy = mine.reduce((sum, ship) => sum + ship.y, 0) / mine.length;
    const gap = (ship: Ship): number => Math.hypot(ship.x - cx, ship.y - cy) * (ship === current ? 0.75 : 1);
    side.focus = enemies.reduce((best, ship) => (gap(ship) < gap(best) ? ship : best)).id;
  });
}

function chooseTarget(world: World, ship: Ship, current: Ship | null): Ship | null {
  const focus = world.sides[ship.side].focus;
  let best: Ship | null = null;
  let bestScore = Infinity;
  for (const other of world.ships) {
    if (!other.alive || other.side === ship.side) continue;
    const def = HULLS[other.hullId];
    const dx = other.x - ship.x;
    const dy = other.y - ship.y;
    const round = Math.abs(normalizeAngle(headingOf(dx, dy) - ship.heading));
    // Near, ahead and already hurt are all reasons to pick a ship. So is having picked it before.
    let score = Math.hypot(dx, dy) * (1 + (0.4 * round) / Math.PI) * (0.7 + (0.3 * other.hull) / def.hull);
    if (other.id === focus) score *= 0.3;
    if (other === current) score *= 0.8;
    if (score < bestScore) {
      best = other;
      bestScore = score;
    }
  }
  return best;
}

// ------------------------------------------------------------------ pilot

export function think(world: World, ship: Ship): void {
  const def = HULLS[ship.hullId];
  const guns = gunsOf(def);
  const bot = ship.bot;
  const controls = ship.controls;

  bot.retarget -= TICK;
  bot.driftCooldown = Math.max(0, bot.driftCooldown - TICK);
  let target = bot.targetId !== null ? world.ships[bot.targetId] : null;
  if (!target?.alive) target = null;
  if (!target || bot.retarget <= 0) {
    target = chooseTarget(world, ship, target);
    bot.targetId = target?.id ?? null;
    bot.retarget = 1;
  }
  controls.target = bot.targetId;

  if (!target) {
    // Nobody left to fight: ease off and turn for the middle.
    bot.mode = 'attack';
    controls.field = true;
    controls.throttle = 0.3;
    helm(ship, def, avoid(world, ship, def, headingOf(world.arena.width / 2 - ship.x, world.arena.height / 2 - ship.y)));
    return;
  }

  const dx = target.x - ship.x;
  const dy = target.y - ship.y;
  const gap = Math.hypot(dx, dy);
  const speed = Math.hypot(ship.vx, ship.vy);
  const lead = leadHeading(ship, target, guns.shotSpeed);
  /** How far round from the nose the target is. */
  const bearing = normalizeAngle(headingOf(dx, dy) - ship.heading);
  const range = def.fightRange * (world.sides[ship.side].doctrine === 'skirmish' ? 1.25 : 1);
  const danger = inDanger(world, ship, def);
  const mayDrift = bot.driftCooldown <= 0 && !ship.strained && ship.strain < 0.3 && speed > def.maxSpeed * 0.5 && !danger && gap < guns.reach;

  let want = lead;
  let throttle = 1;
  let field = true;

  if (bot.waypoint && (gap < range * 1.5 || Math.hypot(bot.waypoint.x - ship.x, bot.waypoint.y - ship.y) < 150)) bot.waypoint = null;

  if (bot.waypoint) {
    want = headingOf(bot.waypoint.x - ship.x, bot.waypoint.y - ship.y);
  } else if (bot.mode === 'drift') {
    // Field down: the ship carries on the way it was going while the nose comes round to fire.
    bot.timer -= TICK;
    field = false;
    throttle = 0;
    if (bot.timer <= 0 || danger || gap > guns.reach * 1.2) {
      bot.mode = 'recover';
      bot.timer = 2.5;
    }
  } else if (bot.mode === 'recover') {
    // Still drifting, now burning towards the target, until the ship is going nearly where it points
    // or has all but stopped. Raising the field before then is what strains it.
    bot.timer -= TICK;
    field = false;
    const slide = Math.abs(normalizeAngle(headingOf(ship.vx, ship.vy) - ship.heading));
    if (bot.timer <= 0 || danger || speed < def.maxSpeed * 0.35 || slide < 40 * DEG) {
      bot.mode = 'attack';
      bot.driftCooldown = 5;
      field = true;
    }
  } else if (bot.mode === 'extend') {
    // Out the far side of a pass.
    bot.timer -= TICK;
    want = bot.course;
    if (bot.timer <= 0 || gap > range) bot.mode = 'attack';
    else if (mayDrift && Math.abs(bearing) > 100 * DEG) {
      bot.mode = 'drift';
      bot.timer = 1.8;
    }
  } else if (def.style === 'striker') {
    // Straight at where the shot has to go, and break off before running into it.
    const closing = (ship.vx * dx + ship.vy * dy) / (gap || 1) - (target.vx * dx + target.vy * dy) / (gap || 1);
    if (gap < def.radius + HULLS[target.hullId].radius + 50 + Math.max(0, closing) * 0.5) {
      bot.mode = 'extend';
      bot.timer = 2.2;
      bot.course = normalizeAngle(ship.heading + (bearing >= 0 ? -1 : 1) * 50 * DEG);
      want = bot.course;
    }
  } else {
    // Circle: hold the target off the nose by the hull's fighting angle, going whichever way round is less of a turn.
    const off = fightAngleAt(def, guns, gap, range);
    if (off > 0.05) {
      const now = Math.abs(normalizeAngle(lead - bot.orbit * off - ship.heading));
      const other = Math.abs(normalizeAngle(lead + bot.orbit * off - ship.heading));
      if (other + 0.5 < now) bot.orbit = bot.orbit === 1 ? -1 : 1;
    }
    want = lead - bot.orbit * off;
    throttle = gap > range * 1.3 ? 1 : 0.7;
    // A ship whose guns are all ahead backs off rather than turn them away.
    if (def.fightAngle < 60 && gap < range * 0.5) throttle = -0.6;
    // In range with nothing bearing for a while: drop the field and swing the guns on.
    bot.offArc = !bears(guns, bearing) && gap < guns.reach ? bot.offArc + TICK : 0;
    if (bot.offArc > 1.2 && mayDrift) {
      bot.mode = 'drift';
      bot.timer = 2.2;
      bot.offArc = 0;
    }
  }

  // Only with the field up does pointing somewhere take the ship there.
  if (field) {
    want = avoid(world, ship, def, want);
    // Slower is tighter.
    if (Math.abs(normalizeAngle(want - ship.heading)) > 1.4) throttle = Math.min(throttle, 0.5);
  }
  controls.field = field;
  controls.throttle = throttle;
  helm(ship, def, want);
}

/** Turn towards a heading, easing off as it comes on. */
function helm(ship: Ship, def: HullDef, want: number): void {
  ship.controls.turn = clamp((2.5 * normalizeAngle(want - ship.heading)) / def.turnRate, -1, 1);
}

/** Where to point to hit a target with a shot of this speed. */
function leadHeading(ship: Ship, target: Ship, shotSpeed: number): number {
  const dx = target.x - ship.x;
  const dy = target.y - ship.y;
  if (shotSpeed <= 0) return headingOf(dx, dy);
  const rvx = target.vx - ship.vx;
  const rvy = target.vy - ship.vy;
  const flight = Math.min(2, interceptTime(dx, dy, rvx, rvy, shotSpeed) ?? 0);
  return headingOf(dx + rvx * flight, dy + rvy * flight);
}

/** How far off the nose to hold the target: nothing from far away, the hull's angle at fighting range, more if it gets closer than that. */
function fightAngleAt(def: HullDef, guns: Guns, gap: number, range: number): number {
  const angle = def.fightAngle * DEG;
  if (gap >= range) return angle * clamp((range * 1.6 - gap) / (range * 0.6), 0, 1);
  // A broadside ship can turn right away to open the range. One with guns ahead only as far as they still bear.
  const limit = def.fightAngle >= 60 ? 150 * DEG : Math.max(angle, guns.foreHalf - 10 * DEG);
  return Math.min(limit, angle + (1 - gap / range) * 70 * DEG);
}

/** True if the ship's present course takes it out of the battle space or into a rock within a second or so. */
function inDanger(world: World, ship: Ship, def: HullDef): boolean {
  const px = ship.x + ship.vx * 1.4;
  const py = ship.y + ship.vy * 1.4;
  if (px < 40 || py < 40 || px > world.arena.width - 40 || py > world.arena.height - 40) return true;
  for (const rock of world.asteroids) if (segmentCircle(ship.x, ship.y, px, py, rock.x, rock.y, rock.r + def.radius + 15) !== null) return true;
  return false;
}

/** Bend a wanted heading away from the edge, round the nearest rock in the way, and off a friend that is too close. */
function avoid(world: World, ship: Ship, def: HullDef, want: number): number {
  const { width, height } = world.arena;
  const speed = Math.hypot(ship.vx, ship.vy);
  let line = forward(want);

  // The edge: the closer the point ahead is to it, the more the heading leans inward.
  const reach = speed * 1.5 + 80;
  const px = ship.x + line.x * reach;
  const py = ship.y + line.y * reach;
  const margin = 100;
  const lean = (depth: number): number => clamp(depth / margin, 0, 2) * 1.5;
  const ix = lean(margin - px) - lean(px - (width - margin));
  const iy = lean(margin - py) - lean(py - (height - margin));
  if (ix !== 0 || iy !== 0) {
    want = headingOf(line.x + ix, line.y + iy);
    line = forward(want);
  }

  // Rocks and enemy ships: pass the nearest one in the way on the side it is already off to.
  // Rocks are seen from further off; an enemy only from close, so that a ship still comes at it.
  const side = rightOf(want);
  let nearest = Infinity;
  const passing = (x: number, y: number, r: number, look: number, berth: number): void => {
    const rx = x - ship.x;
    const ry = y - ship.y;
    const along = rx * line.x + ry * line.y;
    if (along <= 0 || along - r > Math.min(nearest, look)) return;
    const across = rx * side.x + ry * side.y;
    const clear = r + def.radius + berth;
    if (Math.abs(across) >= clear) return;
    nearest = along - r;
    const gap = Math.hypot(rx, ry);
    want = headingOf(rx, ry) + (across > 0 ? -1 : 1) * Math.asin(Math.min(1, clear / Math.max(gap, clear)));
  };
  for (const rock of world.asteroids) passing(rock.x, rock.y, rock.r, speed * 2 + 120, 30);
  for (const other of world.ships) if (other.alive && other.side !== ship.side) passing(other.x, other.y, HULLS[other.hullId].radius, speed + 60, 20);

  // Friends: lean away from the nearest one that is close and not behind.
  const berth = 60 + speed * 0.3;
  let closest = berth;
  let nudge = 0;
  for (const other of world.ships) {
    if (other === ship || !other.alive || other.side !== ship.side) continue;
    const rx = other.x - ship.x;
    const ry = other.y - ship.y;
    const room = Math.hypot(rx, ry) - def.radius - HULLS[other.hullId].radius;
    if (room >= closest || rx * line.x + ry * line.y < -def.radius) continue;
    closest = room;
    nudge = (rx * side.x + ry * side.y > 0 ? -1 : 1) * 0.8 * (1 - Math.max(0, room) / berth);
  }
  return want + nudge;
}
