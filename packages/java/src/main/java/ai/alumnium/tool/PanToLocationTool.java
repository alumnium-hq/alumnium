package ai.alumnium.tool;

import ai.alumnium.driver.BaseDriver;
import ai.alumnium.driver.MapState;
import ai.alumnium.tool.annotation.ToolDescription;
import ai.alumnium.tool.annotation.ToolField;

@ToolDescription(
    "Pan a map by dragging it until a place is at its center. Use it for any request to"
        + " pan, move or go to a named place, address or coordinates on a map: give the"
        + " place's latitude and longitude, from the request or from what you know of the"
        + " place. It keeps the zoom level. To move a map in a direction instead, use"
        + " PanInDirectionTool.")
public record PanToLocationTool(
    @ToolField(
            description = "Identifier (ID) of the map itself, not of a marker or control inside it")
        int id,
    @ToolField(description = "Latitude of the place in degrees, north is positive.")
        double latitude,
    @ToolField(description = "Longitude of the place in degrees, east is positive.")
        double longitude)
    implements BaseTool {
  @Override
  public void invoke(BaseDriver driver) {
    driver.panToLocation(id, new MapState.Location(latitude, longitude));
  }
}
