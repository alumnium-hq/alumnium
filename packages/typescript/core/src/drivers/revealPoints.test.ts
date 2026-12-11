import { describe, expect, it } from "vitest";
import { Frame } from "./Frame.ts";
import { revealPoints } from "./revealPoints.ts";

describe(revealPoints, () => {
  const screen = new Frame(0, 0, 400, 800);

  it("drags the content up for a point below the middle", () => {
    expect(revealPoints(screen, { x: 200, y: 700 })).toEqual({
      start: { x: 200, y: 550 },
      end: { x: 200, y: 250 },
      distance: 300,
    });
  });

  it("drags the content down for a point above the middle", () => {
    expect(revealPoints(screen, { x: 200, y: 100 })).toEqual({
      start: { x: 200, y: 250 },
      end: { x: 200, y: 550 },
      distance: -300,
    });
  });

  it("caps the drag at half the screen so it stays on it", () => {
    expect(revealPoints(screen, { x: 200, y: 2000 })).toEqual({
      start: { x: 200, y: 600 },
      end: { x: 200, y: 200 },
      distance: 400,
    });
  });

  it("is null for a point already in the middle", () => {
    expect(revealPoints(screen, { x: 10, y: 400 })).toBeNull();
  });

  it("is null for a screen without area", () => {
    expect(revealPoints(new Frame(0, 0, 0, 0), { x: 0, y: 50 })).toBeNull();
  });
});
