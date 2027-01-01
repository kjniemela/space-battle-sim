// 2D geometry for the battle space.
//
// Screen-style axes, as in the turn-based game: +x is right, +y is down.
// Heading is in radians, 0 = facing "up" (-y), increasing clockwise.

export interface Vec {
  x: number;
  y: number;
}

export const DEG = Math.PI / 180;

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

export const forward = (heading: number): Vec => ({ x: Math.sin(heading), y: -Math.cos(heading) });
export const rightOf = (heading: number): Vec => ({ x: Math.cos(heading), y: Math.sin(heading) });
/** The heading that points along (dx, dy): the inverse of `forward`. */
export const headingOf = (dx: number, dy: number): number => Math.atan2(dx, -dy);

/** Wrap an angle into (-PI, PI]. */
export function normalizeAngle(a: number): number {
  a %= 2 * Math.PI;
  if (a > Math.PI) a -= 2 * Math.PI;
  else if (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}

/**
 * How far along the segment a -> b it first touches a circle, as a share of
 * its length: 0 if it starts inside, null if it never touches.
 */
export function segmentCircle(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, r: number): number | null {
  const dx = bx - ax;
  const dy = by - ay;
  const fx = ax - cx;
  const fy = ay - cy;
  const c = fx * fx + fy * fy - r * r;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return null;
  const b = 2 * (fx * dx + fy * dy);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}

/**
 * When a shot fired now at `speed` meets a target that is at (rx, ry) from
 * the gun and moving at (vx, vy) relative to it. Null if it never catches up.
 */
export function interceptTime(rx: number, ry: number, vx: number, vy: number, speed: number): number | null {
  const a = vx * vx + vy * vy - speed * speed;
  const b = 2 * (rx * vx + ry * vy);
  const c = rx * rx + ry * ry;
  if (Math.abs(a) < 1e-6) return b < 0 ? -c / b : null;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  const t1 = (-b - root) / (2 * a);
  const t2 = (-b + root) / (2 * a);
  const t = Math.min(t1 > 0 ? t1 : Infinity, t2 > 0 ? t2 : Infinity);
  return Number.isFinite(t) ? t : null;
}
