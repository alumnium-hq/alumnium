import type { BaseDriver } from "../drivers/BaseDriver.ts";
import type { MapState } from "../drivers/MapState.ts";
import { BaseTool } from "./BaseTool.ts";
import { field, type FieldMetadata } from "./Field.ts";

const DIRECTIONS = ["in", "out"] as const;

export class ZoomTool extends BaseTool {
  static description =
    "Zoom a map or other zoomable canvas in or out, like a pinch. Use it for any request to zoom by a gesture, a pinch, the mouse wheel or scrolling on the map: don't use ScrollInDirectionTool to zoom. It zooms around the center of the map, unless given a target. For a request to zoom on, into, at or around a pin or marker, give the pin's ID as target_id: the pin stays where it is on screen while the map zooms. Don't click a pin to zoom on it: a click opens the pin. For a request to zoom on a place that has no pin, give its latitude and longitude. For a request that names no pin or place, if the map has its own zoom in/out buttons, click them instead, unless asked not to.";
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
        "Identifier (ID) of a pin or marker inside the map to zoom on. Leave out to zoom on the center or on a latitude and longitude.",
      required: false,
    }),
    field({
      name: "latitude",
      type: "number",
      description:
        "Latitude of a place to zoom on, in degrees, north is positive. Needs longitude.",
      required: false,
    }),
    field({
      name: "longitude",
      type: "number",
      description:
        "Longitude of a place to zoom on, in degrees, east is positive. Needs latitude.",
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
    latitude?: number | null;
    longitude?: number | null;
  }) {
    super();
    this.id = args.id;
    this.direction = args.direction;
    const { latitude, longitude } = args;
    if ((typeof latitude === "number") !== (typeof longitude === "number")) {
      throw new Error("Zooming on a place needs both latitude and longitude");
    }
    if (typeof args.target_id === "number") {
      this.target = { id: args.target_id };
    } else if (
      typeof args.latitude === "number" &&
      typeof args.longitude === "number"
    ) {
      this.target = { latitude: args.latitude, longitude: args.longitude };
    }
  }

  async invoke(driver: BaseDriver): Promise<void> {
    await driver.zoom(this.id, this.direction, this.target);
  }
}

export namespace ZoomTool {
  export type Direction = (typeof DIRECTIONS)[number];
  /** What stays in place while zooming: an element, or a place on the map. */
  export type Target = { id: number } | MapState.Location;
}
