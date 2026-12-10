import type { BaseDriver } from "../drivers/BaseDriver.ts";
import { BaseTool } from "./BaseTool.ts";
import { field, type FieldMetadata } from "./Field.ts";

const DIRECTIONS = ["up", "down", "left", "right"] as const;

export class PanInDirectionTool extends BaseTool {
  static description =
    "Pan a map or other draggable canvas by dragging it like a user. Use it for any request to pan, move or drag a map, also by a distance in pixels: each call moves the view by half of the map's visible height (or width), or by the amount given. To bring a place into view, pan towards it: when there is a screenshot, read from it how far the place is, and give that as the amount. Don't use ScrollInDirectionTool or ExecuteJavascriptTool on maps: the mouse wheel zooms them, and scripts can't drag them. To zoom, use ZoomTool.";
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
      description:
        "The direction named in the request, as it is: right for pan right, move right, drag right or pan right by dragging. Never reverse it, the tool works out the gesture.",
      enum: DIRECTIONS,
    }),
    field({
      name: "amount",
      type: "number",
      description:
        "How far to move the view, as a part of the map's visible height (for up and down) or width (for left and right), from 0.1 to 0.9. Leave out to move by half.",
      required: false,
    }),
  ];

  static readonly MIN_AMOUNT = 0.1;
  /** A drag has to start and end inside the map. */
  static readonly MAX_AMOUNT = 0.9;

  /** Pointer moves between press and release, so the drag is not taken for a click. */
  static readonly STEPS = 10;
  /** Rest before release, so the drag is not taken for a fling. */
  static readonly HOLD_DELAY = 200;
  /** Maps keep animating and loading tiles after release. */
  static readonly SETTLE_DELAY = 300;

  id: number;
  direction: PanInDirectionTool.Direction;
  amount: number | undefined;

  constructor(args: {
    id: number;
    direction: PanInDirectionTool.Direction;
    amount?: number | null;
  }) {
    super();
    this.id = args.id;
    this.direction = args.direction;
    if (typeof args.amount === "number") {
      this.amount = Math.min(
        PanInDirectionTool.MAX_AMOUNT,
        Math.max(PanInDirectionTool.MIN_AMOUNT, args.amount),
      );
    }
  }

  async invoke(driver: BaseDriver): Promise<void> {
    await driver.panInDirection(this.id, this.direction, this.amount);
  }
}

export namespace PanInDirectionTool {
  export type Direction = (typeof DIRECTIONS)[number];
}
