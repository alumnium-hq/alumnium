package ai.alumnium.system;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import ai.alumnium.tool.PanInDirectionTool;
import ai.alumnium.tool.PanToLocationTool;
import ai.alumnium.tool.ZoomTool;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledIfEnvironmentVariable;

@DisabledIfEnvironmentVariable(named = "ALUMNIUM_DRIVER", matches = "appium.*")
public class PanAndZoomTest extends BaseTest {

  static {
    extraTools = List.of(PanInDirectionTool.class, PanToLocationTool.class, ZoomTool.class);
  }

  private static int number(String what) {
    Object value = al.get(what);
    Matcher match = Pattern.compile("-?\\d+").matcher(String.valueOf(value));
    assertTrue(match.find(), "No number in " + value);
    return Integer.parseInt(match.group());
  }

  @Test
  void testPanMapInEachDirection() {
    navigate("pannable_map.html");
    assertEquals(0, number("east value of the map center"));
    al.act("pan the map left");
    int east = number("east value of the map center");
    assertTrue(east < 0, east + " should be less than 0");
    al.act("pan the map right");
    assertEquals(0, number("east value of the map center"));
    al.act("pan the map up");
    int north = number("north value of the map center");
    assertTrue(north > 0, north + " should be greater than 0");
  }

  @Test
  void testZoomMapInAndOut() {
    navigate("pannable_map.html");
    al.act("zoom in the map");
    assertEquals(11, number("zoom level of the map"));
    al.act("zoom out the map");
    al.act("zoom out the map");
    assertEquals(9, number("zoom level of the map"));
  }

  @Test
  void testPanMapToLocation() {
    navigate("pannable_map.html");
    var result = al.act("pan the map to latitude 0.2, longitude 0.5");
    assertEquals(364, number("east value of the map center"), 6);
    assertEquals(146, number("north value of the map center"), 6);
    var center = (java.util.Map<?, ?>) result.map().get("center");
    assertEquals(0.5, ((Number) center.get("longitude")).doubleValue(), 0.05);
  }

  @Test
  void testZoomOnMapPin() {
    navigate("pannable_map.html");
    al.act("zoom in on the $120 pin");
    assertEquals(11, number("zoom level of the map"));
    assertEquals(90, number("left value of the last zoom"), 4);
    assertEquals(60, number("top value of the last zoom"), 4);
  }

  @Test
  void testClickMapPinWithoutSize() {
    navigate("pannable_map.html");
    al.check("selected pin is none");
    al.act("click the $120 pin on the map");
    assertEquals(120, number("selected pin"));
  }
}
