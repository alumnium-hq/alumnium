package ai.alumnium.tool;

import ai.alumnium.driver.BaseDriver;
import ai.alumnium.driver.MapState;
import ai.alumnium.driver.ZoomDirection;
import ai.alumnium.tool.annotation.ToolDescription;
import ai.alumnium.tool.annotation.ToolField;

@ToolDescription(
    "Zoom a map or other zoomable canvas in or out, like a pinch. Use it for any request to"
        + " zoom by a gesture, a pinch, the mouse wheel or scrolling on the map: don't use"
        + " ScrollInDirectionTool to zoom. It zooms around the center of the map, unless"
        + " given a target. For a request to zoom on, into, at or around a pin or marker,"
        + " give the pin's ID as target_id: the pin stays where it is on screen while the map"
        + " zooms. Don't click a pin to zoom on it: a click opens the pin. For a request to"
        + " zoom on a place that has no pin, give its latitude and longitude. For a request"
        + " that names no pin or place, if the map has its own zoom in/out buttons, click"
        + " them instead, unless asked not to.")
public record ZoomTool(
    @ToolField(
            description = "Identifier (ID) of the map itself, not of a marker or control inside it")
        int id,
    @ToolField(description = "Zoom in to see more detail, or out to see a larger area.")
        ZoomDirection direction,
    @ToolField(
            description =
                "Identifier (ID) of a pin or marker inside the map to zoom on. Leave out to"
                    + " zoom on the center or on a latitude and longitude.",
            required = false)
        Integer target_id,
    @ToolField(
            description =
                "Latitude of a place to zoom on, in degrees, north is positive. Needs longitude.",
            required = false)
        Double latitude,
    @ToolField(
            description =
                "Longitude of a place to zoom on, in degrees, east is positive. Needs latitude.",
            required = false)
        Double longitude)
    implements BaseTool {

  public ZoomTool(int id, ZoomDirection direction) {
    this(id, direction, null, null, null);
  }

  @Override
  public void invoke(BaseDriver driver) {
    if ((latitude == null) != (longitude == null)) {
      throw new IllegalArgumentException("Zooming on a place needs both latitude and longitude");
    }
    MapState.Target target = null;
    if (target_id != null) {
      target = new MapState.Target(target_id, null);
    } else if (latitude != null) {
      target = new MapState.Target(null, new MapState.Location(latitude, longitude));
    }
    driver.zoom(id, direction, target);
  }
}
