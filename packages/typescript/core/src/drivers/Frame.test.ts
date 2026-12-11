import { describe, expect, it } from "vitest";
import { Frame } from "./Frame.ts";

describe(Frame, () => {
  const row = new Frame(0, 600, 400, 60);

  describe("center", () => {
    it("is the middle of the frame", () => {
      expect(row.center).toEqual({ x: 200, y: 630 });
    });
  });

  describe("contains", () => {
    it("includes points inside and on the edge", () => {
      expect(row.contains({ x: 200, y: 630 })).toBe(true);
      expect(row.contains({ x: 400, y: 660 })).toBe(true);
    });

    it("excludes points outside", () => {
      expect(row.contains({ x: 200, y: 661 })).toBe(false);
      expect(row.contains({ x: -1, y: 630 })).toBe(false);
    });
  });

  describe("intersection", () => {
    it("is the part both frames share", () => {
      const screen = new Frame(0, 0, 400, 640);

      expect(row.intersection(screen)).toEqual(new Frame(0, 600, 400, 40));
    });

    it("is empty when the frames are apart", () => {
      const header = new Frame(0, 0, 400, 100);

      expect(row.intersection(header).empty).toBe(true);
      expect(row.intersection(header).area).toBe(0);
      expect(row.overlaps(header)).toBe(false);
    });
  });

  describe("closestCenter", () => {
    it("is the centre when nothing overlaps it", () => {
      const elsewhere = new Frame(0, 700, 400, 100);

      expect(row.closestCenter([])).toEqual(row.center);
      expect(row.closestCenter([elsewhere])).toEqual(row.center);
    });

    it("moves to the nearest free point when the centre is covered", () => {
      const button = new Frame(120, 620, 160, 60);

      expect(row.closestCenter([button])).toEqual({ x: 200, y: 610 });
    });

    it("moves sideways when a frame covers the full height in the middle", () => {
      const column = new Frame(150, 500, 100, 300);

      const point = row.closestCenter([column]);

      expect(point?.y).toBe(630);
      expect(column.contains(point!)).toBe(false);
    });

    it("stays clear of every overlapping frame", () => {
      const button = new Frame(120, 620, 160, 60);
      const bar = new Frame(0, 640, 400, 100);

      expect(row.closestCenter([button, bar])).toEqual({ x: 200, y: 610 });
    });

    it("finds a free strip however narrow it is", () => {
      const sheet = new Frame(0, 604, 400, 300);

      expect(row.closestCenter([sheet])).toEqual({ x: 200, y: 602 });
    });

    it("ignores the parts of overlapping frames outside the frame", () => {
      const corner = new Frame(-50, 550, 300, 100);

      expect(row.closestCenter([corner])).toEqual({ x: 125, y: 655 });
    });

    it("is null when the frame is covered entirely", () => {
      const sheet = new Frame(0, 500, 400, 300);

      expect(row.closestCenter([sheet])).toBeNull();
    });

    it("is null for a frame without visible area", () => {
      expect(new Frame(0, 900, 400, -40).closestCenter([])).toBeNull();
    });
  });
});
