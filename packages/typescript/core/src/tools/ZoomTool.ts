import type { BaseDriver } from "../drivers/BaseDriver.ts";
import { BaseTool } from "./BaseTool.ts";
import { field, type FieldMetadata } from "./Field.ts";

const DIRECTIONS = ["in", "out"] as const;

export class ZoomTool extends BaseTool {
  static description =
    "Zoom a map or other zoomable canvas in or out, like a pinch. Use it for any request to zoom by a gesture, a pinch, the mouse wheel or scrolling on the map: don't use ScrollInDirectionTool to zoom. Without a target it zooms on the center of the map. With a target, the map first moves the target to its center, then zooms there. To zoom on a pin or marker, give its ID as target_id: don't click it, a click opens it. To zoom on a place that is not an element, such as a city, give its position in the screenshot as x and y. If the place is not visible in the screenshot, don't guess a position: zoom out without a target. If the request names no pin or place and the map has its own zoom buttons, click them instead, unless asked not to.";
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
        "Identifier (ID) of a pin or marker inside the map to zoom on.",
      required: false,
    }),
    field({
      name: "x",
      type: "number",
      description:
        "Horizontal position of the place in the screenshot, from 0 (left edge) to 1 (right edge). Point at the place itself, not at its label. Needs y and a screenshot.",
      required: false,
    }),
    field({
      name: "y",
      type: "number",
      description:
        "Vertical position of the place in the screenshot, from 0 (top edge) to 1 (bottom edge). Needs x.",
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
