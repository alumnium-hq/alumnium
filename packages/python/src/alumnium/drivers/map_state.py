from collections.abc import Callable, Mapping
from math import hypot, log, pi, sin
from typing import Any

from .map_gestures import Point
from .slider import SCRIPTS

# What a map shows, as measured by scripts/mapState.js in viewport coordinates:
# its box, its pins, and its center and zoom level when the map publishes them.
MapState = dict[str, Any]
Location = dict[str, float]

_STATE = (SCRIPTS / "mapState.js").read_text()
_CLIPPED_SIDE = (SCRIPTS / "clippedSide.js").read_text()
_CONTROL_AT = (SCRIPTS / "controlAt.js").read_text()
# Playwright calls an expression that evaluates to a function with the element.
STATE_EVALUATE_SCRIPT = f"({_STATE})"
STATE_EXECUTE_SCRIPT = f"return ({_STATE})(arguments[0]);"
CLIPPED_SIDE_EVALUATE_SCRIPT = f"({_CLIPPED_SIDE})"
CONTROL_AT_EVALUATE_SCRIPT = f"(target, [x, y]) => ({_CONTROL_AT})(target, x, y)"
CONTROL_AT_PAGE_SCRIPT = f"([x, y]) => ({_CONTROL_AT})(null, x, y)"
CONTROL_AT_EXECUTE_SCRIPT = f"return ({_CONTROL_AT})(arguments[0], arguments[1], arguments[2]);"

# Side of the world at zoom level 0, in pixels.
TILE = 256
# Distance from the center, in pixels, that counts as centered.
TOLERANCE = 4
# Part of the map's size that one drag covers at most.
DRAG = 0.4
MAX_DRAGS = 40


def _clamp(value: float, limit: float) -> float:
    return max(-limit, min(limit, value))


def center_of(state: MapState) -> Point:
    box = state["box"]
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def in_view(state: MapState, point: Point) -> bool:
    box = state["box"]
    return box["x"] <= point[0] <= box["x"] + box["width"] and box["y"] <= point[1] <= box["y"] + box["height"]


def point_of(state: MapState, location: Location) -> Point | None:
    """Where a location is on screen by Web Mercator, or None if the center is unknown."""
    if not state.get("center") or state.get("zoom") is None:
        return None
    world = TILE * 2 ** state["zoom"]

    def vertical(latitude: float) -> float:
        s = sin(_clamp(latitude, 85.05) * pi / 180)
        return (0.5 - log((1 + s) / (1 - s)) / (4 * pi)) * world

    # The shorter way around the world.
    turn = (location["longitude"] - state["center"]["longitude"] + 180) % 360 - 180
    x, y = center_of(state)
    return (
        x + turn / 360 * world,
        y + vertical(location["latitude"]) - vertical(state["center"]["latitude"]),
    )


def pans_to(state: MapState, point: Point) -> str:
    """The PanInDirectionTool pans, of half the view each, that center a point."""
    x, y = center_of(state)
    across = (point[0] - x) / (state["box"]["width"] / 2)
    down = (point[1] - y) / (state["box"]["height"] / 2)
    parts = [
        f"{abs(pans):.1f} {forth if pans > 0 else back}"
        for pans, forth, back in ((across, "right", "left"), (down, "down", "up"))
        if abs(pans) >= 0.05
    ]
    return ", ".join(parts) or "none"


def view(state: MapState) -> dict[str, Any]:
    """What a map shows, in the terms a caller can act on."""
    result: dict[str, Any] = {}
    if state.get("center"):
        result["center"] = state["center"]
    if state.get("zoom") is not None:
        result["zoom"] = state["zoom"]
    pins = [(pin["name"], (pin["x"], pin["y"])) for pin in state["pins"]]
    result["pins_in_view"] = [name for name, point in pins if in_view(state, point)]
    result["pins_out_of_view"] = [
        {"name": name, "pan": pans_to(state, point)} for name, point in pins if not in_view(state, point)
    ]
    return result


def pan_to(read: Callable[[], MapState | None], drag: Callable[[Point, Point], None], location: Location):
    """
    Drags the map until the location is centered, planning each drag anew.
    Fails if the map stops with the location still out of view.
    """
    last = None
    still = 0
    drags = 0
    while True:
        state = read()
        point = point_of(state, location) if state else None
        if not state or not point:
            raise RuntimeError(
                "This map doesn't tell where its center is, so it can't be panned to a location. "
                "Pan it in a direction instead."
            )
        cx, cy = center_of(state)
        x = point[0] - cx
        y = point[1] - cy
        if hypot(x, y) <= TOLERANCE:
            return
        # A map that didn't move for two drags has reached its edge.
        still = 0 if last != state["center"] else still + 1
        if still >= 2 or drags >= MAX_DRAGS:
            if in_view(state, point):
                return
            raise RuntimeError(
                f"The map stopped before the location came into view: it is still {pans_to(state, point)} away. "
                "Zoom out first, then pan to the location again."
            )
        last = state["center"]

        # Dragging the content one way moves the view the other way.
        move_x = _clamp(x, state["box"]["width"] * DRAG)
        move_y = _clamp(y, state["box"]["height"] * DRAG)
        drag((cx + move_x / 2, cy + move_y / 2), (cx - move_x / 2, cy - move_y / 2))
        drags += 1


def zoom_point(state: MapState, target: dict, pin_box: Mapping[str, Any] | None) -> Point:
    """Where to hold the pointer to zoom on the target, which must be in view."""
    if "id" in target:
        if not pin_box:
            raise RuntimeError("The zoom target is not visible")
        point = (pin_box["x"] + pin_box["width"] / 2, pin_box["y"] + pin_box["height"] / 2)
    else:
        located = point_of(state, target)
        if not located:
            raise RuntimeError(
                "This map doesn't tell where its center is, so it can't be zoomed on a location. "
                "Zoom on its center or on a pin instead."
            )
        point = located
    if not in_view(state, point):
        raise RuntimeError(f"The zoom target is out of view. Pan the map to it first: {pans_to(state, point)}.")
    return point


def zoom_state(state: MapState | None, box: dict) -> MapState:
    """The state of a map that may not describe itself, within its visible box."""
    return {"pins": [], "center": None, "zoom": None, **(state or {}), "box": box}


def control_error(control: str) -> RuntimeError:
    return RuntimeError(
        f'The zoom target is under the "{control}" control of the page, where the map doesn\'t zoom. '
        "Pan the map to move the target away from it first."
    )


def clipped_error(id: int, side: str) -> RuntimeError:
    return RuntimeError(
        f"Element {id} can't be clicked: it is out of view, {side} of the visible part of its container. "
        f"Pan or scroll the container {side} to bring the element into view first."
    )
