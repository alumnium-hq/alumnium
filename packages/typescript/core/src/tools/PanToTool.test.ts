import { describe, expect, it } from "vitest";
import { PanToTool } from "./PanToTool.ts";

describe(PanToTool, () => {
  it("pans to a pin or to a position in the screenshot", () => {
    expect(new PanToTool({ id: 1, x: 0.2, y: 0.8 }).target).toEqual({
      x: 0.2,
      y: 0.8,
    });
    // A pin wins over a position, even half of one.
    expect(new PanToTool({ id: 1, target_id: 7, x: 0.2 }).target).toEqual({
      id: 7,
    });
    expect(() => new PanToTool({ id: 1 })).toThrow("needs target_id");
    expect(() => new PanToTool({ id: 1, x: 0.2 })).toThrow("needs target_id");
    expect(() => new PanToTool({ id: 1, x: 0.2, y: 1.5 })).toThrow(
      "from 0 to 1",
    );
  });
});
