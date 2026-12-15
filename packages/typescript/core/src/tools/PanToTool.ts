import type { BaseDriver } from "../drivers/BaseDriver.ts";
import { BaseTool } from "./BaseTool.ts";
import { field, type FieldMetadata } from "./Field.ts";

export class PanToTool extends BaseTool {
  static description =
    "Move a map or other draggable canvas, by dragging it like a user, so that a pin or a place is at its center. Use it for any request to pan, move or go to a pin or a named place, to center the map on it or to bring it into view. For a pin or marker, give its ID as target_id, also when the pin is outside the visible part of the map: don't click it, a click opens it. For a place that is not an element, such as a city, give its position inside the map as x and y, read from the screenshot. If the place is not visible on the map, don't guess a position: zoom out first.";

  /** The fields that name a target, shared with ZoomTool. */
  static targetFields: FieldMetadata[] = [
    field({
      name: "target_id",
      type: "integer",
      description: "Identifier (ID) of a pin or marker inside the map.",
      required: false,
    }),
    field({
      name: "x",
      type: "number",
      description:
        "Horizontal position of the place inside the map, from 0 (the map's left edge) to 1 (its right edge), not inside the whole screenshot. Point at the place itself, not at its label. Needs y and a screenshot.",
      required: false,
    }),
    field({
      name: "y",
      type: "number",
      description:
        "Vertical position of the place inside the map, from 0 (the map's top edge) to 1 (its bottom edge), not inside the whole screenshot. Needs x.",
      required: false,
    }),
  ];
  static fields: FieldMetadata[] = [
    field({
      name: "id",
      type: "integer",
      description:
        "Identifier (ID) of the map itself, not of a marker or control inside it",
    }),
    ...PanToTool.targetFields,
  ];

  /** A target this close to the center, in pixels, is left where it is. */
  static readonly CENTERED_DISTANCE = 5;
  /** The longest drag, as a part of the map's visible width and height. */
  static readonly MAX_DRAG = 0.8;
  /** Drags to bring a pin from outside the visible part of the map to its center. */
  static readonly MAX_DRAGS = 10;

  /** The target named by tool arguments, if they name one. */
  static target(args: PanToTool.TargetArgs): PanToTool.Target | undefined {
    const { target_id, x, y } = args;
    // An element is exact, so a position sent along with it is left unused.
    if (typeof target_id === "number") return { id: target_id };
    if (typeof x !== "number" || typeof y !== "number") return undefined;
    if (x < 0 || x > 1 || y < 0 || y > 1) {
      throw new Error(
        "x and y are parts of the map's width and height, from 0 to 1",
      );
    }
    return { x, y };
  }

  id: number;
  target: PanToTool.Target;

  constructor(args: { id: number } & PanToTool.TargetArgs) {
    super();
    this.id = args.id;
    const target = PanToTool.target(args);
    if (!target) {
      throw new Error("Panning to a target needs target_id, or both x and y");
    }
    this.target = target;
  }

  async invoke(driver: BaseDriver): Promise<void> {
    await driver.panTo(this.id, this.target);
  }
}

export namespace PanToTool {
  /** An element, or a position as parts of the map's visible width and height. */
  export type Target = { id: number } | { x: number; y: number };

  export interface TargetArgs {
    target_id?: number | null;
    x?: number | null;
    y?: number | null;
  }
}
