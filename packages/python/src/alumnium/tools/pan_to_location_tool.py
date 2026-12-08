from pydantic import Field

from alumnium.drivers.base_driver import BaseDriver

from .base_tool import BaseTool


class PanToLocationTool(BaseTool):
    """Pan a map by dragging it until a place is at its center. Use it for any request to pan, move or go to a named place, address or coordinates on a map: give the place's latitude and longitude, from the request or from what you know of the place. It keeps the zoom level. To move a map in a direction instead, use PanInDirectionTool."""  # noqa: E501

    id: int = Field(description="Identifier (ID) of the map itself, not of a marker or control inside it")
    latitude: float = Field(description="Latitude of the place in degrees, north is positive.")
    longitude: float = Field(description="Longitude of the place in degrees, east is positive.")

    def invoke(self, driver: BaseDriver):
        driver.pan_to_location(self.id, {"latitude": self.latitude, "longitude": self.longitude})
