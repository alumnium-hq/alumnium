package ai.alumnium.driver;

import ai.alumnium.accessibility.BaseAccessibilityTree;
import ai.alumnium.tool.BaseTool;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;

/**
 * Abstract surface every driver flavour must provide.
 *
 * <p>Sealed on the three supported backends - Selenium, Playwright, Appium - so that {@code switch}
 * pattern matching on {@code BaseDriver} is exhaustive.
 */
public abstract sealed class BaseDriver permits SeleniumDriver, PlaywrightDriver, AppiumDriver {

  public abstract String platform();

  protected abstract BaseAccessibilityTree fetchAccessibilityTree();

  private BaseAccessibilityTree cachedAccessibilityTree;

  public BaseAccessibilityTree accessibilityTree() {
    if (cachedAccessibilityTree == null) {
      setAccessibilityTree(fetchAccessibilityTree());
    }
    return cachedAccessibilityTree;
  }

  public void setAccessibilityTree(BaseAccessibilityTree tree) {
    cachedAccessibilityTree = tree;
  }

  public void resetAccessibilityTree() {
    cachedAccessibilityTree = null;
  }

  public abstract Set<Class<? extends BaseTool>> supportedTools();

  public abstract void click(int id);

  public abstract void dragSlider(int id, double value);

  public abstract void dragAndDrop(int fromId, int toId);

  public abstract void pressKey(Key key);

  public abstract void quit();

  public abstract void back();

  public abstract void visit(String url);

  public abstract String screenshot();

  public String elementScreenshot(int id) {
    return screenshot();
  }

  public abstract void scrollTo(int id);

  public abstract void scrollInDirection(int id, ScrollDirection direction);

  public abstract void panInDirection(int id, ScrollDirection direction);

  public abstract void zoom(int id, ZoomDirection direction);

  /** Zooms on a target that stays in place. Only browsers can. */
  public void zoom(int id, ZoomDirection direction, MapState.Target target) {
    if (target != null) {
      throw new UnsupportedOperationException("Zooming on a target is not supported here");
    }
    zoom(id, direction);
  }

  /** Drags a map until the location is at its center. Only browsers can. */
  public void panToLocation(int id, MapState.Location location) {
    throw new UnsupportedOperationException("Panning a map to a location is not supported here");
  }

  /** What the map on screen shows, or null when there is none to describe. */
  public MapState mapState() {
    return null;
  }

  public abstract String title();

  public abstract void type(int id, String text);

  public abstract String url();

  public abstract String app();

  public abstract Object findElement(int id);

  public abstract void executeScript(String script);

  public abstract void switchToNextTab();

  public abstract void switchToPreviousTab();

  public abstract void printToPdf(String filepath);

  /** Hover is only meaningful for web drivers; mobile throws by default. */
  public void hover(int id) {
    throw new UnsupportedOperationException("hover is not supported by " + platform());
  }

  /** File upload is only meaningful for web drivers; mobile throws by default. */
  public void upload(int id, List<String> paths) {
    throw new UnsupportedOperationException("upload is not supported by " + platform());
  }

  /** Loads a classpath-shipped script (e.g. waiter.js) as a UTF-8 string. */
  protected static String loadScript(String resourcePath) {
    try (InputStream in = BaseDriver.class.getResourceAsStream(resourcePath)) {
      if (in == null) {
        throw new IllegalStateException("Missing driver script resource: " + resourcePath);
      }
      return new String(in.readAllBytes(), StandardCharsets.UTF_8);
    } catch (IOException e) {
      throw new IllegalStateException("Failed to read driver script resource: " + resourcePath, e);
    }
  }
}
