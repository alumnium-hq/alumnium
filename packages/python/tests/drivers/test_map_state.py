from copy import deepcopy

from pytest import approx, raises

from alumnium.drivers.map_state import pan_to, point_of, view


def state(**overrides) -> dict:
    return {
        "box": {"x": 100, "y": 100, "width": 400, "height": 400},
        "pins": [],
        "center": {"latitude": 0, "longitude": 0},
        "zoom": 2,
        **overrides,
    }


def test_places_east_to_the_right_and_north_up():
    # The world is 1024px wide at zoom level 2.
    point = point_of(state(), {"latitude": 45, "longitude": 90})
    assert point and point[0] == approx(300 + 256)
    assert point[1] < 300


def test_goes_the_shorter_way_around_the_world():
    point = point_of(state(center={"latitude": 0, "longitude": 170}), {"latitude": 0, "longitude": -170})
    assert point and point[0] > 300


def test_tells_the_pins_in_view_from_the_pins_out_of_view():
    pins = [{"name": "In", "x": 150, "y": 450}, {"name": "Out", "x": 700, "y": 0}]
    assert view(state(pins=pins)) == {
        "center": {"latitude": 0, "longitude": 0},
        "zoom": 2,
        "pins_in_view": ["In"],
        "pins_out_of_view": [{"name": "Out", "pan": "2.0 right, 1.5 up"}],
    }


class Map:
    """A map at the equator that follows the given part of each drag."""

    def __init__(self, follow: float):
        self.current = state(zoom=4)
        self.drags = []
        self.follow = follow

    def read(self) -> dict:
        return deepcopy(self.current)

    def drag(self, start, end):
        self.drags.append(end[0] - start[0])
        self.current["center"]["longitude"] -= (end[0] - start[0]) * 360 / (256 * 2**4) * self.follow


def test_drags_until_the_location_is_centered_making_up_for_drags_cut_short():
    map = Map(0.8)
    pan_to(map.read, map.drag, {"latitude": 0, "longitude": 40})
    assert all(-160 <= drag < 0 for drag in map.drags)
    assert map.current["center"]["longitude"] == approx(40, abs=0.5)


def test_stops_when_the_map_stops_moving():
    map = Map(0)
    with raises(RuntimeError, match="stopped before the location came into view"):
        pan_to(map.read, map.drag, {"latitude": 0, "longitude": 40})
    assert len(map.drags) == 2


def test_fails_on_a_map_that_does_not_publish_its_center():
    with raises(RuntimeError, match="can't be panned to a location"):
        pan_to(lambda: state(center=None, zoom=None), lambda start, end: None, {"latitude": 0, "longitude": 0})
