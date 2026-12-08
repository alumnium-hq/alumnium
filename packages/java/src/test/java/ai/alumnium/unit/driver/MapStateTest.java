package ai.alumnium.driver;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

import ai.alumnium.driver.MapGestures.Point;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class MapStateTest {
  private static final MapState.Box BOX = new MapState.Box(100, 100, 400, 400);

  private static MapState state(double longitude, double zoom, MapState.Pin... pins) {
    return new MapState(BOX, List.of(pins), new MapState.Location(0, longitude), zoom);
  }

  @Test
  void placesEastToTheRightAndNorthUp() {
    // The world is 1024px wide at zoom level 2.
    Point point = state(0, 2).pointOf(new MapState.Location(45, 90));
    assertThat(point.x()).isCloseTo(300 + 256, within(0.01));
    assertThat(point.y()).isLessThan(300);
  }

  @Test
  void goesTheShorterWayAroundTheWorld() {
    assertThat(state(170, 2).pointOf(new MapState.Location(0, -170)).x()).isGreaterThan(300);
  }

  @Test
  void tellsThePinsInViewFromThePinsOutOfView() {
    MapState state = state(0, 2, new MapState.Pin("In", 150, 450), new MapState.Pin("Out", 700, 0));
    assertThat(state.view())
        .isEqualTo(
            Map.of(
                "center", Map.of("latitude", 0.0, "longitude", 0.0),
                "zoom", 2.0,
                "pins_in_view", List.of("In"),
                "pins_out_of_view", List.of(Map.of("name", "Out", "pan", "2.0 right, 1.5 up"))));
  }

  /** A map at the equator that follows the given part of each drag. */
  private static final class FakeMap {
    final double follow;
    final List<Double> drags = new ArrayList<>();
    double longitude = 0;

    FakeMap(double follow) {
      this.follow = follow;
    }

    void panTo(double target) {
      double degrees = 360 / (256 * Math.pow(2, 4));
      MapState.panTo(
          () -> state(longitude, 4),
          (from, to) -> {
            drags.add(to.x() - from.x());
            longitude -= (to.x() - from.x()) * degrees * follow;
          },
          new MapState.Location(0, target));
    }
  }

  @Test
  void dragsUntilTheLocationIsCenteredMakingUpForDragsCutShort() {
    FakeMap map = new FakeMap(0.8);
    map.panTo(40);
    assertThat(map.drags).allMatch(drag -> drag < 0 && drag >= -160);
    assertThat(map.longitude).isCloseTo(40, within(0.5));
  }

  @Test
  void stopsWhenTheMapStopsMoving() {
    FakeMap map = new FakeMap(0);
    assertThatThrownBy(() -> map.panTo(40))
        .hasMessageContaining("stopped before the location came into view");
    assertThat(map.drags).hasSize(2);
  }

  @Test
  void failsOnAMapThatDoesNotPublishItsCenter() {
    assertThatThrownBy(
            () ->
                MapState.panTo(
                    () -> new MapState(BOX, List.of(), null, null),
                    (from, to) -> {},
                    new MapState.Location(0, 0)))
        .hasMessageContaining("can't be panned to a location");
  }
}
