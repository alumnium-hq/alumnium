import type { BaseDriver } from "../drivers/BaseDriver.ts";
import { BaseTool } from "./BaseTool.ts";
import { field, type FieldMetadata } from "./Field.ts";

const DIRECTIONS = ["in", "out"] as const;

export class ZoomTool extends BaseTool {
  static description =
    "Zoom a map or other zoomable canvas in or out, like a pinch. Use it for any request to zoom by a gesture, a pinch, the mouse wheel or scrolling on the map: don't use ScrollInDirectionTool to zoom. It zooms around the center of the map, unless given a target: the map first moves the target to its center, then zooms there. For a request to zoom on, into, at or around a pin or marker, give the pin's ID as target_id. Don't click a pin to zoom on it: a click opens the pin. For a request to zoom on a place that is not an element, such as a city on a map, find the place in the screenshot and give its position as x and y. Point at the place itself, not at a label or pin near it. When the place is not in the screenshot, because the map shows another area or something covers it, don't guess a position and don't zoom in: zoom out without a target, so that the place comes into view. Without a screenshot, don't give a position. For a request that names no pin or place, if the map has its own zoom in/out buttons, click them instead, unless asked not to.";
  static fields: FieldMetadata[] = [
    field({
      name: "id",
      type: "integer",
      description:
        "Identifier (ID) of the map itself, not of a marker or control inside it",
    }),
    field({
      name: "direction",
      type: "string",
      description: "Zoom in to see more detail, or out to see a larger area.",
      enum: DIRECTIONS,
    }),
    field({
      name: "target_id",
      type: "integer",
      description:
        "Identifier (ID) of a pin or marker inside the map to zoom on. Leave out to zoom on the center or on a position in the screenshot.",
      required: false,
    }),
    field({
      name: "x",
      type: "number",
      description:
        "Horizontal position in the screenshot of a place to zoom on, from 0 at the left edge of the screenshot to 1 at its right edge. Needs y.",
      required: false,
    }),
    field({
      name: "y",
      type: "number",
      description:
        "Vertical position in the screenshot of a place to zoom on, from 0 at the top edge of the screenshot to 1 at its bottom edge. Needs x.",
      required: false,
    }),
  ];

  /**
   * A zoom is a burst of small wheel moves with Control held, like a trackpad
   * pinch. Map libraries count the moves, their distance, or both: this burst
   * is one zoom level on Google Maps and Leaflet, and less on others.
   */
  static readonly WHEEL_STEPS = 5;
  static readonly WHEEL_DELTA = 40;
  /** Maps keep animating and loading tiles after zooming. */
  static readonly SETTLE_DELAY = 500;
  /** A target this close to the center, in pixels, is zoomed on where it is. */
  static readonly CENTERED_DISTANCE = 5;

  /** Page script that records the distance of the next wheel move it gets. */
  static readonly WHEEL_PROBE =
    '(() => { window.__alumniumWheel = undefined; addEventListener("wheel", (event) => { window.__alumniumWheel = event.deltaY; }, { capture: true, once: true, passive: true }); })()';
  /** Page expression for the distance recorded by the probe. */
  static readonly WHEEL_RECEIVED = "window.__alumniumWheel";

  /** Distance of each wheel move. Wheeling up zooms in. */
  static wheelDelta(direction: ZoomTool.Direction): number {
    return direction === "in" ? -ZoomTool.WHEEL_DELTA : ZoomTool.WHEEL_DELTA;
  }

  /**
   * Wheel moves that follow the first one, given the distance the page
   * received for it. A headed Chromium driven by Playwright scales wheel
   * distances by the screen's pixel ratio, so the rest of the burst is
   * corrected to make a zoom the same everywhere.
   */
  static remainingWheelDeltas(
    direction: ZoomTool.Direction,
    received?: number,
  ): number[] {
    const delta = ZoomTool.wheelDelta(direction);
    const scale = received && received / delta > 0 ? received / delta : 1;
    const rest = ZoomTool.WHEEL_STEPS - 1;
    return Array<number>(rest).fill(
      (delta * ZoomTool.WHEEL_STEPS - delta * scale) / rest / scale,
    );
  }

  id: number;
  direction: ZoomTool.Direction;
  target: ZoomTool.Target | undefined;

  constructor(args: {
    id: number;
    direction: ZoomTool.Direction;
    target_id?: number | null;
    x?: number | null;
    y?: number | null;
  }) {
    super();
    this.id = args.id;
    this.direction = args.direction;
    const { x, y } = args;
    if (typeof args.target_id === "number") {
      // An element is exact, so a position sent along with it is left unused.
      this.target = { id: args.target_id };
    } else if ((typeof x === "number") !== (typeof y === "number")) {
      throw new Error("Zooming on a position needs both x and y");
    } else if (typeof x === "number" && typeof y === "number") {
      if (x < 0 || x > 1 || y < 0 || y > 1) {
        throw new Error(
          "x and y are parts of the screenshot's width and height, from 0 to 1",
        );
      }
      this.target = { x, y };
    }
  }

  async invoke(driver: BaseDriver): Promise<void> {
    await driver.zoom(this.id, this.direction, this.target);
  }
}

export namespace ZoomTool {
  export type Direction = (typeof DIRECTIONS)[number];
  /**
   * What to zoom on: an element, or a position in the screenshot as parts of
   * its width and height.
   */
  export type Target = { id: number } | { x: number; y: number };
}
