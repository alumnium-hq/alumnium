import type { ScrollInDirectionTool } from "../tools/ScrollInDirectionTool.ts";

export function scrollPoints(
  frame: { x: number; y: number; width: number; height: number },
  direction: ScrollInDirectionTool.Direction,
) {
  if (frame.width <= 0 || frame.height <= 0)
    throw new Error("Scroll container has no visible area");

  const center = {
    x: frame.x + frame.width / 2,
    y: frame.y + frame.height / 2,
  };
  const horizontal = direction === "left" || direction === "right";
  const axis = horizontal ? "x" : "y";
  const distance =
    (horizontal ? frame.width : frame.height) /
    // TEMPORARY, local experiment only. Remove before committing.
    Number(process.env.ALUMNIUM_DEV_SCROLL_DIVISOR ?? 4);
  const sign = direction === "down" || direction === "right" ? 1 : -1;
  return {
    start: { ...center, [axis]: center[axis] + distance * sign },
    end: { ...center, [axis]: center[axis] - distance * sign },
  };
}
