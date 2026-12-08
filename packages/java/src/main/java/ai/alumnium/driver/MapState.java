package ai.alumnium.driver;

import ai.alumnium.driver.MapGestures.Point;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.function.BiConsumer;
import java.util.function.Supplier;

/** What a map shows, as measured by {@code scripts/mapState.js} in viewport coordinates. */
public record MapState(Box box, List<Pin> pins, Location center, Double zoom) {
  static final String SCRIPT = BaseDriver.loadScript("/ai/alumnium/driver/scripts/mapState.js");
  // Playwright calls an expression that evaluates to a function with the element.
  static final String EVALUATE_SCRIPT = "(" + SCRIPT + ")";
  static final String EVALUATE_PAGE_SCRIPT = "() => (" + SCRIPT + ")(null)";
  static final String EXECUTE_SCRIPT = "return (" + SCRIPT + ")(arguments[0]);";

  private static final String CLIPPED_SIDE =
      BaseDriver.loadScript("/ai/alumnium/driver/scripts/clippedSide.js");
  static final String CLIPPED_SIDE_EVALUATE_SCRIPT = "(" + CLIPPED_SIDE + ")";

  private static final String CONTROL_AT =
      BaseDriver.loadScript("/ai/alumnium/driver/scripts/controlAt.js");
  static final String CONTROL_AT_EVALUATE_SCRIPT =
      "(target, [x, y]) => (" + CONTROL_AT + ")(target, x, y)";
  static final String CONTROL_AT_EVALUATE_PAGE_SCRIPT =
      "([x, y]) => (" + CONTROL_AT + ")(null, x, y)";
  static final String CONTROL_AT_EXECUTE_SCRIPT =
      "return (" + CONTROL_AT + ")(arguments[0], arguments[1], arguments[2]);";

  /** Side of the world at zoom level 0, in pixels. */
  private static final int TILE = 256;

  /** Distance from the center, in pixels, that counts as centered. */
  private static final int TOLERANCE = 4;

  /** Part of the map's size that one drag covers at most. */
  private static final double DRAG = 0.4;

  private static final int MAX_DRAGS = 40;

  public record Box(double x, double y, double width, double height) {}

  public record Pin(String name, double x, double y) {}

  public record Location(double latitude, double longitude) {}

  /** What stays in place while zooming: an element, or a place on the map. */
  public record Target(Integer id, Location location) {}

  /** Reads the result of the script. Null when there is no map. */
  static MapState of(Object result) {
    if (!(result instanceof Map<?, ?> state)) {
      return null;
    }
    Map<?, ?> box = (Map<?, ?>) state.get("box");
    List<Pin> pins = new ArrayList<>();
    for (Object item : (List<?>) state.get("pins")) {
      Map<?, ?> pin = (Map<?, ?>) item;
      pins.add(new Pin((String) pin.get("name"), number(pin.get("x")), number(pin.get("y"))));
    }
    Map<?, ?> center = state.get("center") instanceof Map<?, ?> map ? map : null;
    return new MapState(
        new Box(
            number(box.get("x")),
            number(box.get("y")),
            number(box.get("width")),
            number(box.get("height"))),
        pins,
        center == null
            ? null
            : new Location(number(center.get("latitude")), number(center.get("longitude"))),
        state.get("zoom") == null ? null : number(state.get("zoom")));
  }

  /** The same state, or an empty one when there is none, with the box of the frame. */
  static MapState in(MapGestures.Frame frame, MapState state) {
    Box box = new Box(frame.x(), frame.y(), frame.width(), frame.height());
    return state == null
        ? new MapState(box, List.of(), null, null)
        : new MapState(box, state.pins, state.center, state.zoom);
  }

  Point centerPoint() {
    return new Point(box.x + box.width / 2, box.y + box.height / 2);
  }

  boolean inView(Point point) {
    return point.x() >= box.x
        && point.x() <= box.x + box.width
        && point.y() >= box.y
        && point.y() <= box.y + box.height;
  }

  /** Where a location is on screen by Web Mercator, or null if the center is unknown. */
  Point pointOf(Location location) {
    if (center == null || zoom == null) {
      return null;
    }
    double world = TILE * Math.pow(2, zoom);
    // The shorter way around the world.
    double turn = (((location.longitude - center.longitude + 180) % 360) + 360) % 360 - 180;
    Point middle = centerPoint();
    return new Point(
        middle.x() + (turn / 360) * world,
        middle.y() + vertical(location.latitude, world) - vertical(center.latitude, world));
  }

  private static double vertical(double latitude, double world) {
    double sin = Math.sin(clamp(latitude, 85.05) * Math.PI / 180);
    return (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world;
  }

  static final String NO_CENTER_TO_ZOOM =
      "This map doesn't tell where its center is, so it can't be zoomed on a location."
          + " Zoom on its center or on a pin instead.";

  /** Fails when the map can't zoom on the point: it is out of view or under a control. */
  void ensureZoomable(Point point, Object control) {
    if (!inView(point)) {
      throw new IllegalStateException(
          "The zoom target is out of view. Pan the map to it first: " + pansTo(point) + ".");
    }
    if (control != null) {
      throw new IllegalStateException(
          "The zoom target is under the \""
              + control
              + "\" control of the page, where the map doesn't zoom. Pan the map to move the"
              + " target away from it first.");
    }
  }

  /** The PanInDirectionTool pans, of half the view each, that center a point. */
  String pansTo(Point point) {
    Point middle = centerPoint();
    List<String> parts = new ArrayList<>();
    addPans(parts, (point.x() - middle.x()) / (box.width / 2), "right", "left");
    addPans(parts, (point.y() - middle.y()) / (box.height / 2), "down", "up");
    return parts.isEmpty() ? "none" : String.join(", ", parts);
  }

  private static void addPans(List<String> parts, double pans, String forth, String back) {
    if (Math.abs(pans) >= 0.05) {
      parts.add(String.format(Locale.ROOT, "%.1f %s", Math.abs(pans), pans > 0 ? forth : back));
    }
  }

  /** What the map shows, in the terms a caller can act on. */
  public Map<String, Object> view() {
    Map<String, Object> view = new LinkedHashMap<>();
    if (center != null) {
      view.put("center", Map.of("latitude", center.latitude, "longitude", center.longitude));
    }
    if (zoom != null) {
      view.put("zoom", zoom);
    }
    List<String> inView = new ArrayList<>();
    List<Map<String, String>> outOfView = new ArrayList<>();
    for (Pin pin : pins) {
      Point point = new Point(pin.x, pin.y);
      if (inView(point)) {
        inView.add(pin.name);
      } else {
        outOfView.add(Map.of("name", pin.name, "pan", pansTo(point)));
      }
    }
    view.put("pins_in_view", inView);
    view.put("pins_out_of_view", outOfView);
    return view;
  }

  /**
   * Drags the map until the location is centered, planning each drag anew. Fails if the map stops
   * with the location still out of view.
   */
  static void panTo(Supplier<MapState> read, BiConsumer<Point, Point> drag, Location location) {
    Location last = null;
    int still = 0;
    for (int drags = 0; ; drags++) {
      MapState state = read.get();
      Point point = state == null ? null : state.pointOf(location);
      if (point == null) {
        throw new IllegalStateException(
            "This map doesn't tell where its center is, so it can't be panned to a location."
                + " Pan it in a direction instead.");
      }
      Point middle = state.centerPoint();
      double x = point.x() - middle.x();
      double y = point.y() - middle.y();
      if (Math.hypot(x, y) <= TOLERANCE) {
        return;
      }
      // A map that didn't move for two drags has reached its edge.
      still = Objects.equals(last, state.center) ? still + 1 : 0;
      if (still >= 2 || drags >= MAX_DRAGS) {
        if (state.inView(point)) {
          return;
        }
        throw new IllegalStateException(
            "The map stopped before the location came into view: it is still "
                + state.pansTo(point)
                + " away. Zoom out first, then pan to the location again.");
      }
      last = state.center;

      // Dragging the content one way moves the view the other way.
      double moveX = clamp(x, state.box.width * DRAG);
      double moveY = clamp(y, state.box.height * DRAG);
      drag.accept(
          new Point(middle.x() + moveX / 2, middle.y() + moveY / 2),
          new Point(middle.x() - moveX / 2, middle.y() - moveY / 2));
    }
  }

  private static double clamp(double value, double limit) {
    return Math.max(-limit, Math.min(limit, value));
  }

  private static double number(Object value) {
    return ((Number) value).doubleValue();
  }
}
