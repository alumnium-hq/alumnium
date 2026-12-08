import re
from os import getenv

from pytest import mark

from alumnium.tools import PanInDirectionTool, PanToLocationTool, ZoomTool

unsupported_on_appium = mark.xfail(
    "appium" in getenv("ALUMNIUM_DRIVER", "selenium"),
    reason="Not supported on Appium driver yet",
)


def number(al, what: str) -> int:
    value = al.get(what)
    match = re.search(r"-?\d+", str(value))
    assert match, f"No number in {value!r}"
    return int(match.group())


@unsupported_on_appium
def test_pan_map_in_each_direction(al_factory, navigate):
    al = al_factory(extra_tools=[PanInDirectionTool])
    navigate("pannable_map.html")
    assert number(al, "east value of the map center") == 0
    al.do("pan the map left")
    assert number(al, "east value of the map center") < 0
    al.do("pan the map right")
    assert number(al, "east value of the map center") == 0
    al.do("pan the map up")
    assert number(al, "north value of the map center") > 0


@unsupported_on_appium
def test_zoom_map_in_and_out(al_factory, navigate):
    al = al_factory(extra_tools=[ZoomTool])
    navigate("pannable_map.html")
    al.do("zoom in the map")
    assert number(al, "zoom level of the map") == 11
    al.do("zoom out the map")
    al.do("zoom out the map")
    assert number(al, "zoom level of the map") == 9


@unsupported_on_appium
def test_pan_map_to_location(al_factory, navigate):
    al = al_factory(extra_tools=[PanToLocationTool])
    navigate("pannable_map.html")
    result = al.do("pan the map to latitude 0.2, longitude 0.5")
    assert abs(number(al, "east value of the map center") - 364) <= 6
    assert abs(number(al, "north value of the map center") - 146) <= 6
    assert abs(result.map["center"]["longitude"] - 0.5) < 0.05


@unsupported_on_appium
def test_zoom_map_on_pin(al_factory, navigate):
    al = al_factory(extra_tools=[ZoomTool])
    navigate("pannable_map.html")
    al.do("zoom in on the $120 pin")
    assert number(al, "zoom level of the map") == 11
    assert abs(number(al, "left value of the last zoom") - 90) <= 4
    assert abs(number(al, "top value of the last zoom") - 60) <= 4


@unsupported_on_appium
def test_click_map_pin_without_size(al_factory, navigate):
    al = al_factory()
    navigate("pannable_map.html")
    al.check("selected pin is none")
    al.do("click the $120 pin on the map")
    assert "120" in str(al.get("selected pin"))
