// Which part of the battle space is on screen. Pure arithmetic: main.ts turns
// pointers, wheels and keys into calls.

export interface Camera {
  /** The world point in the middle of the view. */
  x: number;
  y: number;
  /** Screen pixels per world unit. */
  scale: number;
}

export interface View {
  width: number;
  height: number;
}

export interface Box {
  width: number;
  height: number;
}

/** One press of a button, or one notch of a wheel. */
export const ZOOM_STEP = 1.2;
/** Closest: a scout fills a fair part of the screen. */
const CLOSEST = 6;

/** The whole battle space, with a little room round it. */
export function wholeArena(arena: Box, view: View): Camera {
  return { x: arena.width / 2, y: arena.height / 2, scale: Math.min(view.width / (arena.width + 120), view.height / (arena.height + 120)) };
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** Keep the view within the zoom limits and its middle inside the battle space. */
export function settle(camera: Camera, arena: Box, view: View): Camera {
  const scale = clamp(camera.scale, wholeArena(arena, view).scale * 0.8, CLOSEST);
  return { x: clamp(camera.x, 0, arena.width), y: clamp(camera.y, 0, arena.height), scale };
}

export const toWorld = (camera: Camera, view: View, sx: number, sy: number): { x: number; y: number } => ({
  x: camera.x + (sx - view.width / 2) / camera.scale,
  y: camera.y + (sy - view.height / 2) / camera.scale,
});

/** Zoom by a factor, keeping the world point under a screen point where it is. */
export function zoomAt(camera: Camera, arena: Box, view: View, factor: number, sx = view.width / 2, sy = view.height / 2): Camera {
  const before = toWorld(camera, view, sx, sy);
  const zoomed = settle({ ...camera, scale: camera.scale * factor }, arena, view);
  const after = toWorld(zoomed, view, sx, sy);
  return settle({ x: zoomed.x + before.x - after.x, y: zoomed.y + before.y - after.y, scale: zoomed.scale }, arena, view);
}

/** A view that holds all these points, with room round them, no closer than `closest`. */
export function frame(points: ReadonlyArray<{ x: number; y: number }>, arena: Box, view: View, closest: number, margin = 160): Camera {
  if (points.length === 0) return wholeArena(arena, view);
  let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const p of points) {
    left = Math.min(left, p.x);
    right = Math.max(right, p.x);
    top = Math.min(top, p.y);
    bottom = Math.max(bottom, p.y);
  }
  const scale = Math.min(closest, view.width / (right - left + 2 * margin), view.height / (bottom - top + 2 * margin));
  return settle({ x: (left + right) / 2, y: (top + bottom) / 2, scale }, arena, view);
}

/** Move part of the way to a view: most of it in about half a second, however long the frame took. */
export function ease(camera: Camera, goal: Camera, seconds: number): Camera {
  const share = 1 - Math.exp(-5 * seconds);
  return {
    x: camera.x + (goal.x - camera.x) * share,
    y: camera.y + (goal.y - camera.y) * share,
    scale: Math.exp(Math.log(camera.scale) + (Math.log(goal.scale) - Math.log(camera.scale)) * share),
  };
}
