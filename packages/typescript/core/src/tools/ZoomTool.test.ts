import { describe, expect, it } from "vitest";
import { ZoomTool } from "./ZoomTool.ts";

describe(ZoomTool, () => {
  it("wheels up to zoom in and down to zoom out", () => {
    expect(ZoomTool.wheelDelta("in")).toBe(-40);
    expect(ZoomTool.wheelDelta("out")).toBe(40);
  });

  it("corrects the burst when the page gets scaled wheel distances", () => {
    expect(ZoomTool.remainingWheelDeltas("in")).toEqual(Array(4).fill(-40));
    expect(ZoomTool.remainingWheelDeltas("in", -40)).toEqual(
      Array(4).fill(-40),
    );
    // The page got twice the distance: 80 + 4 * 15 * 2 is the 200 of a burst.
    expect(ZoomTool.remainingWheelDeltas("in", -80)).toEqual(
      Array(4).fill(-15),
    );
    expect(ZoomTool.remainingWheelDeltas("out", 20)).toEqual(Array(4).fill(90));
  });

  it("zooms on a pin, a position in the screenshot, or the center", () => {
    const args = { id: 1, direction: "in" as const };
    expect(new ZoomTool(args).target).toBeUndefined();
    expect(new ZoomTool({ ...args, x: 0.2, y: 0.8 }).target).toEqual({
      x: 0.2,
      y: 0.8,
    });
    // A pin wins over a position, even half of one.
    expect(new ZoomTool({ ...args, target_id: 7, x: 0.2 }).target).toEqual({
      id: 7,
    });
    expect(() => new ZoomTool({ ...args, x: 0.2 })).toThrow("both x and y");
    expect(() => new ZoomTool({ ...args, x: 0.2, y: 1.5 })).toThrow(
      "from 0 to 1",
    );
  });
});
