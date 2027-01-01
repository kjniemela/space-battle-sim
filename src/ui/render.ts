// Drawing a match on a canvas, and the effects that are only for show:
// sparks, blast rings, beams, shield flashes and the trails ships leave.
// None of it feeds back into the simulation, so it may use Math.random.

import { HULLS, WEAPONS } from '../data/hulls.ts';
import type { Ship, World } from '../sim/types.ts';
import { DEG, forward } from '../sim/vec.ts';
import { mountPoint } from '../sim/world.ts';
import type { Camera, View } from './camera.ts';

type Rgb = [number, number, number];

/** One colour per side: cool for the first, warm for the second, as in the turn-based game. */
const SIDE_RGB: Rgb[] = [
  [74, 168, 255],
  [255, 107, 74],
  [95, 211, 138],
  [242, 193, 78],
  [180, 140, 255],
  [78, 214, 208],
  [255, 143, 184],
  [159, 176, 200],
];

const rgbOf = (side: number): Rgb => SIDE_RGB[side % SIDE_RGB.length];
const rgba = ([r, g, b]: Rgb, alpha: number): string => `rgba(${r},${g},${b},${alpha})`;
/** A side's colour, lightened for its shots. */
const tint = ([r, g, b]: Rgb, by: number): Rgb => [Math.round(r + (255 - r) * by), Math.round(g + (255 - g) * by), Math.round(b + (255 - b) * by)];
export const sideColor = (side: number): string => rgba(rgbOf(side), 1);

const TAU = Math.PI * 2;

// ---------------------------------------------------------------- effects

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  span: number;
  size: number;
  color: Rgb;
}

interface Ring {
  x: number;
  y: number;
  from: number;
  to: number;
  life: number;
  span: number;
  color: Rgb;
}

interface Ray {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  life: number;
  color: Rgb;
}

const FIRE: Rgb = [255, 190, 110];
const HOT: Rgb = [255, 240, 210];
const SMOKE: Rgb = [150, 160, 175];
const MOST_SPARKS = 1600;
/** Seconds between points of a trail, and how many it keeps. */
const TRAIL_EVERY = 0.08;
const TRAIL_POINTS = 30;

export class Effects {
  sparks: Spark[] = [];
  rings: Ring[] = [];
  rays: Ray[] = [];
  /** How brightly each ship's shield is lit by a recent hit, 0 to 1. */
  flash = new Map<number, number>();
  /** Where each ship has lately been: x, y, x, y, newest last. */
  trails = new Map<number, number[]>();
  private sinceTrail = 0;

  private spark(x: number, y: number, speed: number, span: number, size: number, color: Rgb): void {
    if (this.sparks.length >= MOST_SPARKS) return;
    const way = Math.random() * TAU;
    const pace = speed * (0.3 + 0.7 * Math.random());
    this.sparks.push({ x, y, vx: Math.cos(way) * pace, vy: Math.sin(way) * pace, life: span, span, size, color });
  }

  /** Take in what the last tick did. */
  absorb(world: World): void {
    for (const event of world.events) {
      if (event.type === 'fire') {
        this.sparks.push({ x: event.x, y: event.y, vx: 0, vy: 0, life: 0.07, span: 0.07, size: event.weapon === 'torpedo' ? 7 : 3.5, color: tint(rgbOf(event.side), 0.6) });
      } else if (event.type === 'beam') {
        this.rays.push({ x1: event.x1, y1: event.y1, x2: event.x2, y2: event.y2, life: 0.28, color: tint(rgbOf(event.side), 0.5) });
        for (let i = 0; i < 4; i++) this.spark(event.x2, event.y2, 90, 0.3, 1.6, HOT);
      } else if (event.type === 'hit') {
        const side = world.ships[event.shipId].side;
        if (event.shield) {
          this.flash.set(event.shipId, 1);
          this.spark(event.x, event.y, 50, 0.25, 1.5, tint(rgbOf(side), 0.5));
        } else {
          const count = Math.min(6, 1 + Math.floor(event.amount / 4));
          for (let i = 0; i < count; i++) this.spark(event.x, event.y, 110, 0.45, 1.6, FIRE);
        }
      } else if (event.type === 'blast') {
        this.rings.push({ x: event.x, y: event.y, from: event.size * 0.15, to: event.size, life: 0.45, span: 0.45, color: FIRE });
        const count = Math.min(50, Math.round(event.size / 2));
        for (let i = 0; i < count; i++) this.spark(event.x, event.y, event.size * 2.6, 0.5 + Math.random() * 0.5, 1.5 + Math.random() * 1.5, Math.random() < 0.3 ? HOT : FIRE);
      } else if (event.type === 'destroyed') {
        const ship = world.ships[event.shipId];
        const radius = HULLS[ship.hullId].radius;
        this.rings.push({ x: ship.x, y: ship.y, from: radius, to: radius * 5, life: 0.8, span: 0.8, color: HOT });
        for (let i = 0; i < 24; i++) this.spark(ship.x, ship.y, radius * 4, 1.4, 2.2, SMOKE);
      }
    }
  }

  /** Age everything by some seconds of match time. */
  update(world: World, seconds: number): void {
    if (seconds <= 0) return;
    const slow = Math.exp(-2.2 * seconds);
    for (const spark of this.sparks) {
      spark.life -= seconds;
      spark.x += spark.vx * seconds;
      spark.y += spark.vy * seconds;
      spark.vx *= slow;
      spark.vy *= slow;
    }
    this.sparks = this.sparks.filter((spark) => spark.life > 0);
    for (const ring of this.rings) ring.life -= seconds;
    this.rings = this.rings.filter((ring) => ring.life > 0);
    for (const ray of this.rays) ray.life -= seconds;
    this.rays = this.rays.filter((ray) => ray.life > 0);
    for (const [id, level] of this.flash) {
      if (level <= 0.02) this.flash.delete(id);
      else this.flash.set(id, level - 3.5 * seconds);
    }
    for (const torpedo of world.torpedoes) this.sparks.push({ x: torpedo.x, y: torpedo.y, vx: 0, vy: 0, life: 0.5, span: 0.5, size: 1.6, color: SMOKE });

    this.sinceTrail += seconds;
    if (this.sinceTrail < TRAIL_EVERY) return;
    this.sinceTrail = 0;
    for (const ship of world.ships) {
      let trail = this.trails.get(ship.id);
      if (!ship.alive) {
        // A lost ship's trail runs out behind it.
        if (trail) {
          trail.splice(0, 2);
          if (trail.length === 0) this.trails.delete(ship.id);
        }
        continue;
      }
      if (!trail) this.trails.set(ship.id, (trail = []));
      trail.push(ship.x, ship.y);
      if (trail.length > TRAIL_POINTS * 2) trail.splice(0, 2);
    }
  }
}

// ---------------------------------------------------------------- drawing

const outlines = new Map<string, Path2D>();

function outlineOf(hullId: string): Path2D {
  let path = outlines.get(hullId);
  if (!path) {
    path = new Path2D(`M${HULLS[hullId].silhouette.split(/\s+/).join('L')}Z`);
    outlines.set(hullId, path);
  }
  return path;
}

/** A hull's outline as an SVG, for the shipyard. */
export function hullSvg(hullId: string, color: string): string {
  return `<svg viewBox="-1.15 -1.15 2.3 2.3" aria-hidden="true"><polygon points="${HULLS[hullId].silhouette}" fill="#121a26" stroke="${color}" stroke-width="0.07" stroke-linejoin="round"/></svg>`;
}

const starFields = new WeakMap<World, Float32Array>();

/** Stars behind a match: the same ones for the same seed. */
function starsOf(world: World): Float32Array {
  let stars = starFields.get(world);
  if (stars) return stars;
  const count = Math.round((world.arena.width * world.arena.height) / 9000);
  stars = new Float32Array(count * 3);
  let s = world.setup.seed | 0 || 1;
  const next = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return (s >>> 0) / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    stars[i * 3] = -500 + next() * (world.arena.width + 1000);
    stars[i * 3 + 1] = -500 + next() * (world.arena.height + 1000);
    stars[i * 3 + 2] = 0.25 + next() * 0.75;
  }
  starFields.set(world, stars);
  return stars;
}

export interface Shown {
  /** The ship picked out, if any. */
  selected: number | null;
  /** The ship a person is flying, if any. */
  helm: number | null;
  /** Seconds on the wall clock, for things that pulse. */
  clock: number;
}

export function draw(ctx: CanvasRenderingContext2D, view: View, ratio: number, camera: Camera, world: World, fx: Effects, shown: Shown): void {
  const scale = camera.scale;
  /** A length in screen pixels, in world units. */
  const px = (n: number): number => n / scale;

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = '#060a12';
  ctx.fillRect(0, 0, view.width, view.height);
  ctx.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * (view.width / 2 - camera.x * scale), ratio * (view.height / 2 - camera.y * scale));
  ctx.lineJoin = 'round';

  // What is in view, to skip what is not.
  const left = camera.x - view.width / 2 / scale - 100;
  const right = camera.x + view.width / 2 / scale + 100;
  const top = camera.y - view.height / 2 / scale - 100;
  const bottom = camera.y + view.height / 2 / scale + 100;
  const seen = (x: number, y: number): boolean => x > left && x < right && y > top && y < bottom;

  const stars = starsOf(world);
  ctx.fillStyle = '#9fb4d6';
  for (let i = 0; i < stars.length; i += 3) {
    if (!seen(stars[i], stars[i + 1])) continue;
    ctx.globalAlpha = stars[i + 2] * 0.55;
    const size = px(1 + stars[i + 2]);
    ctx.fillRect(stars[i], stars[i + 1], size, size);
  }
  ctx.globalAlpha = 1;

  // The edge of the battle space.
  ctx.strokeStyle = 'rgba(150,175,215,0.22)';
  ctx.lineWidth = px(1);
  ctx.setLineDash([px(8), px(8)]);
  ctx.strokeRect(0, 0, world.arena.width, world.arena.height);
  ctx.setLineDash([]);

  for (const rock of world.asteroids) {
    ctx.beginPath();
    rock.shape.forEach((share, i) => {
      const angle = (i / rock.shape.length) * TAU;
      const x = rock.x + Math.cos(angle) * rock.r * share;
      const y = rock.y + Math.sin(angle) * rock.r * share;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fillStyle = '#232936';
    ctx.fill();
    ctx.strokeStyle = '#4b5568';
    ctx.lineWidth = px(1.5);
    ctx.stroke();
  }

  // Trails: where a ship has been. A ship carving a turn leaves a curve; one drifting leaves a straight line whatever its nose does.
  for (const [id, trail] of fx.trails) {
    const color = rgbOf(world.ships[id].side);
    ctx.lineWidth = px(1.5);
    for (let i = 2; i < trail.length; i += 2) {
      ctx.strokeStyle = rgba(color, (0.32 * i) / trail.length);
      ctx.beginPath();
      ctx.moveTo(trail[i - 2], trail[i - 1]);
      ctx.lineTo(trail[i], trail[i + 1]);
      ctx.stroke();
    }
  }

  const picked = shown.selected !== null ? world.ships[shown.selected] : null;
  if (picked?.alive) drawArcs(ctx, world, picked, px);

  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (const bolt of world.bolts) {
    if (!seen(bolt.x, bolt.y)) continue;
    const weapon = WEAPONS[bolt.weapon];
    ctx.strokeStyle = rgba(tint(rgbOf(bolt.side), 0.45), 0.95);
    ctx.lineWidth = Math.max(px(1.3), 0.9 + weapon.damage * 0.16);
    ctx.beginPath();
    ctx.moveTo(bolt.x, bolt.y);
    ctx.lineTo(bolt.x - bolt.vx * 0.028, bolt.y - bolt.vy * 0.028);
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
  ctx.globalCompositeOperation = 'source-over';

  for (const torpedo of world.torpedoes) {
    const line = forward(torpedo.heading);
    ctx.fillStyle = rgba(tint(rgbOf(torpedo.side), 0.7), 1);
    ctx.beginPath();
    ctx.moveTo(torpedo.x + line.x * 9, torpedo.y + line.y * 9);
    ctx.lineTo(torpedo.x - line.x * 6 - line.y * 3.5, torpedo.y - line.y * 6 + line.x * 3.5);
    ctx.lineTo(torpedo.x - line.x * 6 + line.y * 3.5, torpedo.y - line.y * 6 - line.x * 3.5);
    ctx.fill();
    ctx.fillStyle = rgba(FIRE, 0.9);
    ctx.beginPath();
    ctx.arc(torpedo.x - line.x * 8, torpedo.y - line.y * 8, 2.5 + Math.random() * 1.5, 0, TAU);
    ctx.fill();
  }

  for (const ship of world.ships) if (ship.alive && seen(ship.x, ship.y)) drawShip(ctx, ship, fx, shown, px);

  ctx.globalCompositeOperation = 'lighter';
  for (const ray of fx.rays) {
    const glow = ray.life / 0.28;
    ctx.lineCap = 'round';
    ctx.strokeStyle = rgba(ray.color, 0.35 * glow);
    ctx.lineWidth = Math.max(px(5), 6) * glow;
    ctx.beginPath();
    ctx.moveTo(ray.x1, ray.y1);
    ctx.lineTo(ray.x2, ray.y2);
    ctx.stroke();
    ctx.strokeStyle = rgba(HOT, 0.95 * glow);
    ctx.lineWidth = Math.max(px(1.5), 1.6);
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
  for (const ring of fx.rings) {
    const age = 1 - ring.life / ring.span;
    ctx.strokeStyle = rgba(ring.color, 0.8 * (1 - age));
    ctx.lineWidth = Math.max(px(1.5), (ring.to - ring.from) * 0.12 * (1 - age));
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, ring.from + (ring.to - ring.from) * Math.sqrt(age), 0, TAU);
    ctx.stroke();
  }
  for (const spark of fx.sparks) {
    if (!seen(spark.x, spark.y)) continue;
    const glow = spark.life / spark.span;
    ctx.fillStyle = rgba(spark.color, 0.85 * glow);
    const size = Math.max(px(1.2), spark.size * (0.5 + 0.5 * glow));
    ctx.fillRect(spark.x - size / 2, spark.y - size / 2, size, size);
  }
  ctx.globalCompositeOperation = 'source-over';

  // Bars and names, in screen pixels so they stay readable at any zoom.
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const ship of world.ships) {
    if (!ship.alive || !seen(ship.x, ship.y)) continue;
    const def = HULLS[ship.hullId];
    const sx = (ship.x - camera.x) * scale + view.width / 2;
    const sy = (ship.y - camera.y) * scale + view.height / 2 - def.radius * 1.4 * scale - 9;
    const width = Math.min(64, Math.max(20, def.radius * scale * 1.8));
    const hull = ship.hull / def.hull;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(sx - width / 2 - 1, sy - 4, width + 2, 8);
    ctx.fillStyle = rgba(tint(rgbOf(ship.side), 0.35), 0.95);
    ctx.fillRect(sx - width / 2, sy - 3, (width * ship.shields) / def.shields, 2);
    ctx.fillStyle = hull > 0.5 ? '#6fd08c' : hull > 0.25 ? '#e8b84a' : '#ee5b4a';
    ctx.fillRect(sx - width / 2, sy, width * hull, 3);
    if (scale >= 1.1 || ship.id === shown.selected || ship.id === shown.helm) {
      ctx.fillStyle = 'rgba(225,235,250,0.85)';
      ctx.fillText(ship.name + (ship.strained ? ' - strained' : !ship.fieldUp ? ' - drifting' : ''), sx, sy - 8);
    }
  }
}

function drawShip(ctx: CanvasRenderingContext2D, ship: Ship, fx: Effects, shown: Shown, px: (n: number) => number): void {
  const def = HULLS[ship.hullId];
  const color = rgbOf(ship.side);
  ctx.save();
  ctx.translate(ship.x, ship.y);

  if (ship.id === shown.selected || ship.id === shown.helm) {
    ctx.strokeStyle = ship.id === shown.helm ? 'rgba(255,225,120,0.9)' : 'rgba(235,242,255,0.7)';
    ctx.lineWidth = px(1.2);
    ctx.setLineDash([px(5), px(5)]);
    ctx.beginPath();
    ctx.arc(0, 0, def.radius * 1.75, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    // Where it is going, as against where it points.
    ctx.strokeStyle = 'rgba(235,242,255,0.5)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(ship.vx * 0.6, ship.vy * 0.6);
    ctx.stroke();
  }

  if (ship.shields > 0.5) {
    const lit = Math.max(0, fx.flash.get(ship.id) ?? 0);
    ctx.beginPath();
    ctx.arc(0, 0, def.radius * 1.35, 0, TAU);
    if (lit > 0) {
      ctx.fillStyle = rgba(tint(color, 0.4), 0.16 * lit);
      ctx.fill();
    }
    ctx.strokeStyle = rgba(tint(color, 0.3), 0.1 + (0.22 * ship.shields) / def.shields + 0.6 * lit);
    ctx.lineWidth = px(1 + 2 * lit);
    ctx.stroke();
  }
  if (ship.strained) {
    ctx.strokeStyle = `rgba(255,90,70,${0.4 + 0.4 * Math.sin(shown.clock * 18)})`;
    ctx.lineWidth = px(1.5);
    ctx.setLineDash([px(3), px(4)]);
    ctx.beginPath();
    ctx.arc(0, 0, def.radius * 1.5, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.rotate(ship.heading);
  ctx.scale(def.radius, def.radius);
  const line = (n: number): number => px(n) / def.radius;

  // The field, when it is up: swept lines off the shoulders, brighter with speed.
  if (ship.fieldUp) {
    const pace = Math.min(1, Math.hypot(ship.vx, ship.vy) / def.maxSpeed);
    ctx.strokeStyle = `rgba(140,225,255,${0.08 + 0.3 * pace})`;
    ctx.lineWidth = line(1.2);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 0.55, -0.9);
      ctx.quadraticCurveTo(side * 1.35, -0.3, side * 1.3, 0.9 + 0.9 * pace);
      ctx.stroke();
    }
  }

  const throttle = ship.controls.throttle * (ship.faults.includes('engines') ? 0.6 : 1);
  if (throttle > 0.05) {
    ctx.fillStyle = 'rgba(255,200,120,0.9)';
    ctx.beginPath();
    ctx.moveTo(-0.24, 0.8);
    ctx.lineTo(0.24, 0.8);
    ctx.lineTo(0, 0.8 + throttle * (0.7 + Math.random() * 0.5));
    ctx.fill();
  } else if (throttle < -0.05) {
    ctx.fillStyle = 'rgba(255,200,120,0.8)';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 0.3, -0.55);
      ctx.lineTo(side * 0.5, -0.55);
      ctx.lineTo(side * 0.4, -0.55 + throttle * (0.5 + Math.random() * 0.3));
      ctx.fill();
    }
  }

  const outline = outlineOf(ship.hullId);
  ctx.fillStyle = rgba([Math.round(color[0] * 0.16 + 12), Math.round(color[1] * 0.16 + 14), Math.round(color[2] * 0.16 + 18)], 1);
  ctx.fill(outline);
  ctx.strokeStyle = rgba(color, 1);
  ctx.lineWidth = Math.min(0.14, line(1.6));
  ctx.stroke(outline);
  ctx.restore();
}

/** The picked ship's firing arcs, out to each weapon's reach, and a line to the ship it is after. */
function drawArcs(ctx: CanvasRenderingContext2D, world: World, ship: Ship, px: (n: number) => number): void {
  const def = HULLS[ship.hullId];
  const color = rgbOf(ship.side);
  def.mounts.forEach((mount, i) => {
    if (ship.mounts[i].offline || ship.mounts[i].ammo === 0) return;
    const weapon = WEAPONS[mount.weapon];
    const at = mountPoint(ship, def, mount);
    ctx.lineWidth = px(1);
    ctx.strokeStyle = rgba(color, 0.22);
    ctx.setLineDash(weapon.kind === 'torpedo' ? [px(4), px(6)] : []);
    ctx.beginPath();
    if (mount.width >= 360) {
      ctx.arc(at.x, at.y, weapon.range, 0, TAU);
    } else {
      // Canvas angles run clockwise from +x; headings run clockwise from "up".
      const middle = ship.heading + mount.center * DEG - Math.PI / 2;
      const half = (mount.width * DEG) / 2;
      ctx.moveTo(at.x, at.y);
      ctx.arc(at.x, at.y, weapon.range, middle - half, middle + half);
      ctx.closePath();
      ctx.fillStyle = rgba(color, 0.035);
      ctx.fill();
    }
    ctx.stroke();
  });
  ctx.setLineDash([]);
  const target = ship.controls.target !== null ? world.ships[ship.controls.target] : null;
  if (target?.alive) {
    ctx.strokeStyle = 'rgba(235,242,255,0.35)';
    ctx.lineWidth = px(1);
    ctx.setLineDash([px(2), px(6)]);
    ctx.beginPath();
    ctx.moveTo(ship.x, ship.y);
    ctx.lineTo(target.x, target.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}
