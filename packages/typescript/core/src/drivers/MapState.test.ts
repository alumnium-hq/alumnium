import { describe, expect, it } from "vitest";
import { type MapState, Maps } from "./MapState.ts";

const state = (overrides: Partial<MapState> = {}): MapState => ({
  box: { x: 100, y: 100, width: 400, height: 400 },
  pins: [],
  center: { latitude: 0, longitude: 0 },
  zoom: 2,
  ...overrides,
});

describe("Maps", () => {
  describe("pointOf", () => {
    it("puts the map center at the center of the box", () => {
      expect(Maps.pointOf(state(), { latitude: 0, longitude: 0 })).toEqual({
        x: 300,
        y: 300,
      });
    });

    it("places east to the right and north up", () => {
      // The world is 1024px wide at zoom level 2.
      const point = Maps.pointOf(state(), { latitude: 45, longitude: 90 })!;
      expect(point.x).toBeCloseTo(300 + 256);
      expect(point.y).toBeLessThan(300);
    });

    it("goes the shorter way around the world", () => {
      const point = Maps.pointOf(
        state({ center: { latitude: 0, longitude: 170 } }),
        { latitude: 0, longitude: -170 },
      )!;
      expect(point.x).toBeGreaterThan(300);
    });

    it("is unknown when the map doesn't publish its center", () => {
      expect(
        Maps.pointOf(state({ center: null, zoom: null }), {
          latitude: 0,
          longitude: 0,
        }),
      ).toBeNull();
    });
  });

  describe("view", () => {
    it("tells the pins in view from the pins out of view", () => {
      const view = Maps.view(
        state({
          pins: [
            { name: "In", x: 150, y: 450 },
            { name: "Out", x: 700, y: 0 },
          ],
        }),
      );
      expect(view).toEqual({
        center: { latitude: 0, longitude: 0 },
        zoom: 2,
        pins_in_view: ["In"],
        pins_out_of_view: [{ name: "Out", pan: "2.0 right, 1.5 up" }],
      });
    });
  });

  describe("panTo", () => {
    // A map that follows drags exactly, like a Web Mercator map near the equator.
    function map(follow = 1) {
      const current = state({ zoom: 4 });
      const drags: number[] = [];
      const degrees = 360 / (256 * 2 ** 4);
      return {
        current,
        drags,
        actions: {
          state: () => Promise.resolve(structuredClone(current)),
          drag: (
            from: { x: number; y: number },
            to: { x: number; y: number },
          ) => {
            drags.push(to.x - from.x);
            current.center!.longitude -= (to.x - from.x) * degrees * follow;
            return Promise.resolve();
          },
        },
      };
    }

    it("drags the content away from the location until it is centered", async () => {
      const { actions, current, drags } = map();
      await Maps.panTo(actions, { latitude: 0, longitude: 40 });
      expect(drags.length).toBeGreaterThan(1);
      expect(drags.every((drag) => drag < 0 && drag >= -160)).toBe(true);
      expect(current.center!.longitude).toBeCloseTo(40, 0);
    });

    it("makes up for drags that the map cuts short", async () => {
      const { actions, current } = map(0.8);
      await Maps.panTo(actions, { latitude: 0, longitude: -40 });
      expect(current.center!.longitude).toBeCloseTo(-40, 0);
    });

    it("stops when the map stops moving", async () => {
      const { actions, drags } = map(0);
      await Maps.panTo(actions, { latitude: 0, longitude: 40 });
      expect(drags).toHaveLength(1);
    });

    it("fails on a map that doesn't publish its center", async () => {
      await expect(
        Maps.panTo(
          {
            state: () => Promise.resolve(state({ center: null, zoom: null })),
            drag: () => Promise.resolve(),
          },
          { latitude: 0, longitude: 0 },
        ),
      ).rejects.toThrow("can't be panned to a location");
    });
  });
});
