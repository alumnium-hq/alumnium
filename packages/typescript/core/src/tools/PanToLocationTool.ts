import type { BaseDriver } from "../drivers/BaseDriver.ts";
import { BaseTool } from "./BaseTool.ts";
import { field, type FieldMetadata } from "./Field.ts";

export class PanToLocationTool extends BaseTool {
  static description =
    "Pan a map by dragging it until a place is at its center. Use it for any request to pan, move or go to a named place, address or coordinates on a map: give the place's latitude and longitude, from the request or from what you know of the place. It keeps the zoom level. To move a map in a direction instead, use PanInDirectionTool.";
  static fields: FieldMetadata[] = [
    field({
      name: "id",
      type: "integer",
      description:
        "Identifier (ID) of the map itself, not of a marker or control inside it",
    }),
    field({
      name: "latitude",
      type: "number",
      description: "Latitude of the place in degrees, north is positive.",
    }),
    field({
      name: "longitude",
      type: "number",
      description: "Longitude of the place in degrees, east is positive.",
    }),
  ];

  id: number;
  latitude: number;
  longitude: number;

  constructor(args: { id: number; latitude: number; longitude: number }) {
    super();
    this.id = args.id;
    this.latitude = args.latitude;
    this.longitude = args.longitude;
  }

  async invoke(driver: BaseDriver): Promise<void> {
    await driver.panToLocation(this.id, {
      latitude: this.latitude,
      longitude: this.longitude,
    });
  }
}
