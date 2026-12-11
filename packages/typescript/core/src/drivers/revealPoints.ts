import type { Frame } from "./Frame.ts";

/**
 * Points for a drag that moves `point` to the middle of `screen`, or null when it is there.
 *
 * `distance` is how far the content moves: positive when it has to move up. A drag longer than
 * half the screen would start or end off it, so it is capped and the caller repeats it.
 */
export function revealPoints(
  screen: Frame,
  point: Frame.Point,
): { start: Frame.Point; end: Frame.Point; distance: number } | null {
  if (screen.empty) return null;

  const middle = screen.center;
  const reach = screen.height / 2;
  const distance = Math.round(
    Math.max(-reach, Math.min(reach, point.y - middle.y)),
  );
  if (!distance) return null;

  const x = Math.round(middle.x);
  return {
    start: { x, y: Math.round(middle.y + distance / 2) },
    end: { x, y: Math.round(middle.y - distance / 2) },
    distance,
  };
}
