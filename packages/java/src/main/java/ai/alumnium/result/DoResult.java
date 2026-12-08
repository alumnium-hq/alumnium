package ai.alumnium.result;

import java.util.List;
import java.util.Map;

/**
 * Result of executing {@code Alumni.act}. {@code map} is what the map on screen shows after the
 * actions, or null when there is no map.
 */
public record DoResult(
    String explanation, List<DoStep> steps, String changes, Map<String, Object> map) {

  public DoResult {
    steps = steps == null ? List.of() : List.copyOf(steps);
    changes = changes == null ? "" : changes;
  }

  public DoResult(String explanation, List<DoStep> steps, String changes) {
    this(explanation, steps, changes, null);
  }

  public DoResult(String explanation, List<DoStep> steps) {
    this(explanation, steps, "");
  }
}
