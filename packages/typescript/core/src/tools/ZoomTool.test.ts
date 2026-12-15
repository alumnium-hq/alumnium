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

  it("zooms on a pin, a position or the center", () => {
    expect(new ZoomTool({ id: 1, direction: "in" }).target).toBeUndefined();
    expect(
      new ZoomTool({ id: 1, direction: "in", target_id: 2, x: 0.1, y: 0.2 })
        .target,
    ).toEqual({ id: 2 });
    expect(
      new ZoomTool({ id: 1, direction: "in", x: 0.1, y: 0.2 }).target,
    ).toEqual({ x: 0.1, y: 0.2 });
    // Half a position is no target.
    expect(
      new ZoomTool({ id: 1, direction: "in", x: 0.1 }).target,
    ).toBeUndefined();
    expect(
      () => new ZoomTool({ id: 1, direction: "in", x: 1.5, y: 0.2 }),
    ).toThrow("from 0 to 1");
  });
});
