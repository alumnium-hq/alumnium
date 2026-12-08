from pydantic import Field, model_validator

from alumnium.drivers.base_driver import BaseDriver
from alumnium.drivers.map_gestures import ZoomDirection

from .base_tool import BaseTool


class ZoomTool(BaseTool):
    """Zoom a map or other zoomable canvas in or out, like a pinch. Use it for any request to zoom by a gesture, a pinch, the mouse wheel or scrolling on the map: don't use ScrollInDirectionTool to zoom. It zooms around the center of the map, unless given a target. For a request to zoom on, into, at or around a pin or marker, give the pin's ID as target_id: the pin stays where it is on screen while the map zooms. Don't click a pin to zoom on it: a click opens the pin. For a request to zoom on a place that has no pin, give its latitude and longitude. For a request that names no pin or place, if the map has its own zoom in/out buttons, click them instead, unless asked not to."""  # noqa: E501

    id: int = Field(description="Identifier (ID) of the map itself, not of a marker or control inside it")
    direction: ZoomDirection = Field(description="Zoom in to see more detail, or out to see a larger area.")
    target_id: int | None = Field(
        default=None,
        description=(
            "Identifier (ID) of a pin or marker inside the map to zoom on. "
            "Leave out to zoom on the center or on a latitude and longitude."
        ),
    )
    latitude: float | None = Field(
        default=None,
        description="Latitude of a place to zoom on, in degrees, north is positive. Needs longitude.",
    )
    longitude: float | None = Field(
        default=None,
        description="Longitude of a place to zoom on, in degrees, east is positive. Needs latitude.",
    )

    @model_validator(mode="after")
    def _needs_both_coordinates(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Zooming on a place needs both latitude and longitude")
        return self

    def invoke(self, driver: BaseDriver):
        target = None
        if self.target_id is not None:
            target = {"id": self.target_id}
        elif self.latitude is not None and self.longitude is not None:
            target = {"latitude": self.latitude, "longitude": self.longitude}
        driver.zoom(self.id, self.direction, target)
