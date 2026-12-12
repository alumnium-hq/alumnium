package ai.alumnium.driver;

import ai.alumnium.Config;
import ai.alumnium.accessibility.AccessibilityElement;
import ai.alumnium.accessibility.BaseAccessibilityTree;
import ai.alumnium.accessibility.UIAutomator2AccessibilityTree;
import ai.alumnium.accessibility.XCUITestAccessibilityTree;
import ai.alumnium.tool.BaseTool;
import ai.alumnium.tool.ClickTool;
import ai.alumnium.tool.DragAndDropTool;
import ai.alumnium.tool.PressKeyTool;
import ai.alumnium.tool.TypeTool;
import io.appium.java_client.AppiumBy;
import io.appium.java_client.remote.SupportsContextSwitching;
import java.net.URI;
import java.util.List;
import java.util.Set;
import java.util.function.Supplier;
import org.openqa.selenium.By;
import org.openqa.selenium.Capabilities;
import org.openqa.selenium.NoSuchElementException;
import org.openqa.selenium.OutputType;
import org.openqa.selenium.TakesScreenshot;
import org.openqa.selenium.WebElement;
import org.openqa.selenium.interactions.Actions;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Appium (mobile) implementation of {@link BaseDriver}.
 *
 * <p>Switches between the {@code NATIVE_APP} and a web-view context when gathering source vs.
 * querying title/URL. Tools unsupported on mobile (e.g. tab switching, drag slider) throw {@link
 * UnsupportedOperationException}.
 */
public final class AppiumDriver extends BaseDriver {

  private static final Logger LOG = LoggerFactory.getLogger(AppiumDriver.class);
  private static final Set<String> BROWSER_APP_IDS =
      Set.of("com.apple.mobilesafari", "com.android.chrome");

  public enum Platform {
    ANDROID,
    IOS
  }

  private final io.appium.java_client.AppiumDriver driver;
  private final Platform platform;
  public boolean autoswitchContexts = true;
  public double delay = Config.DELAY;
  public boolean hideKeyboardAfterTyping = false;
  public boolean doubleFetchPageSource = false;
  public final Set<Class<? extends BaseTool>> supportedTools =
      Set.of(ClickTool.class, DragAndDropTool.class, PressKeyTool.class, TypeTool.class);

  public AppiumDriver(io.appium.java_client.AppiumDriver driver) {
    this.driver = driver;
    Object automationName = driver.getCapabilities().getCapability("automationName");
    if (automationName != null && automationName.toString().equalsIgnoreCase("uiautomator2")) {
      this.platform = Platform.ANDROID;
    } else {
      this.platform = Platform.IOS;
    }
  }

  @Override
  public String platform() {
    return platform == Platform.ANDROID ? "android" : "ios";
  }

  @Override
  public Set<Class<? extends BaseTool>> supportedTools() {
    return supportedTools;
  }

  @Override
  protected BaseAccessibilityTree fetchAccessibilityTree() {
    ensureNativeContext();
    sleep(delay);
    if (doubleFetchPageSource) {
      driver.getPageSource();
    }
    String xml = driver.getPageSource();
    return platform == Platform.ANDROID
        ? new UIAutomator2AccessibilityTree(xml)
        : new XCUITestAccessibilityTree(xml);
  }

  // region Actions

  @Override
  public void click(int id) {
    ensureNativeContext();
    WebElement element = findElement(id);
    scrollIntoView(element);
    element.click();
  }

  @Override
  public void dragSlider(int id, double value) {
    throw new UnsupportedOperationException("dragSlider not supported for Appium");
  }

  @Override
  public void dragAndDrop(int fromId, int toId) {
    ensureNativeContext();
    // Appium 9.x removed the dedicated helper; the Actions/gestures API is
    // the recommended replacement. We fall back to a simple move-press-release.
    WebElement fromElement = findElement(fromId);
    WebElement toElement = findElement(toId);
    scrollIntoView(fromElement);
    new Actions(driver).clickAndHold(fromElement).moveToElement(toElement).release().perform();
  }

  @Override
  public void pressKey(Key key) {
    ensureNativeContext();
    CharSequence code =
        switch (key) {
          case BACKSPACE -> org.openqa.selenium.Keys.BACK_SPACE;
          case ENTER -> org.openqa.selenium.Keys.ENTER;
          case ESCAPE -> org.openqa.selenium.Keys.ESCAPE;
          case SPACE -> org.openqa.selenium.Keys.SPACE;
          case TAB -> org.openqa.selenium.Keys.TAB;
          case ARROW_DOWN -> org.openqa.selenium.Keys.ARROW_DOWN;
          case ARROW_UP -> org.openqa.selenium.Keys.ARROW_UP;
          case ARROW_LEFT -> org.openqa.selenium.Keys.ARROW_LEFT;
          case ARROW_RIGHT -> org.openqa.selenium.Keys.ARROW_RIGHT;
          case HOME -> org.openqa.selenium.Keys.HOME;
          case END -> org.openqa.selenium.Keys.END;
          case PAGE_UP -> org.openqa.selenium.Keys.PAGE_UP;
          case PAGE_DOWN -> org.openqa.selenium.Keys.PAGE_DOWN;
        };
    new Actions(driver).sendKeys(code).perform();
  }

  @Override
  public void quit() {
    driver.quit();
  }

  @Override
  public void back() {
    driver.navigate().back();
  }

  @Override
  public void visit(String url) {
    driver.get(url);
  }

  @Override
  public String screenshot() {
    return ((TakesScreenshot) driver).getScreenshotAs(OutputType.BASE64);
  }

  @Override
  public String elementScreenshot(int id) {
    return findElement(id).getScreenshotAs(OutputType.BASE64);
  }

  @Override
  public void scrollTo(int id) {
    scrollIntoView(findElement(id));
  }

  @Override
  public void scrollInDirection(int id, ScrollDirection direction) {
    throw new UnsupportedOperationException("scrollInDirection not supported for Appium");
  }

  @Override
  public void panInDirection(int id, ScrollDirection direction) {
    throw new UnsupportedOperationException("panInDirection not supported for Appium");
  }

  @Override
  public void zoom(int id, ZoomDirection direction) {
    throw new UnsupportedOperationException("zoom not supported for Appium");
  }

  @Override
  public String title() {
    ensureWebviewContext();
    try {
      return driver.getTitle();
    } catch (RuntimeException e) {
      return "";
    }
  }

  @Override
  public void type(int id, String text) {
    ensureNativeContext();
    WebElement element = findElement(id);
    scrollIntoView(element);
    element.clear();
    element.sendKeys(text);
  }

  @Override
  public String url() {
    ensureWebviewContext();
    try {
      return driver.getCurrentUrl();
    } catch (RuntimeException e) {
      return "";
    }
  }

  /**
   * Identifies the app under test. In mobile browsers, it's the website rather than the browser, so
   * different websites don't share the cache and learned lessons.
   */
  @Override
  public String app() {
    return appId(driver.getCapabilities(), this::url);
  }

  /**
   * Identifies the app under test from session capabilities and, in mobile browsers, the current
   * URL.
   */
  public static String appId(Capabilities caps, Supplier<String> url) {
    String appId = null;
    for (String key :
        new String[] {"appPackage", "bundleId", "appium:appPackage", "appium:bundleId"}) {
      Object v = caps.getCapability(key);
      if (v != null && !v.toString().isEmpty()) {
        appId = v.toString();
        break;
      }
    }

    Object browserName = caps.getCapability("browserName");
    boolean isBrowser =
        (browserName != null && !browserName.toString().isEmpty())
            || BROWSER_APP_IDS.contains(appId);
    if (isBrowser) {
      String currentUrl = url.get();
      if (currentUrl != null && !currentUrl.isEmpty()) {
        try {
          String host = URI.create(currentUrl).getHost();
          return host == null ? "unknown" : host;
        } catch (RuntimeException e) {
          return "unknown";
        }
      }
    }

    return appId == null ? "unknown" : appId;
  }

  @Override
  public WebElement findElement(int id) {
    AccessibilityElement element = accessibilityTree().elementById(id);
    return platform == Platform.IOS ? findElementIos(element) : findElementAndroid(element);
  }

  @Override
  public void executeScript(String script) {
    ensureWebviewContext();
    driver.executeScript(script);
  }

  @Override
  public void switchToNextTab() {
    throw new UnsupportedOperationException("Tab switching not supported for Appium");
  }

  @Override
  public void switchToPreviousTab() {
    throw new UnsupportedOperationException("Tab switching not supported for Appium");
  }

  @Override
  public void printToPdf(String filepath) {
    throw new UnsupportedOperationException("Printing to PDF not supported for Appium");
  }

  // endregion
  // region Internals

  private WebElement findElementIos(AccessibilityElement element) {
    StringBuilder predicate = new StringBuilder();
    predicate.append("type == \"").append(element.type()).append("\"");
    appendPredicate(predicate, "name", element.name());
    appendPredicate(predicate, "value", element.value());
    appendPredicate(predicate, "label", element.label());
    String expr = predicate.toString();
    int index = element.index() == null ? 0 : element.index();
    if (index == 0) {
      return driver.findElement(AppiumBy.iOSNsPredicateString(expr));
    }

    // Multiple elements match the predicate, pick the one from the tree
    List<WebElement> elements = driver.findElements(AppiumBy.iOSNsPredicateString(expr));
    if (index >= elements.size()) {
      throw new NoSuchElementException(
          "No element found by predicate: "
              + expr
              + " at index "
              + index
              + ", found "
              + elements.size()
              + " elements");
    }
    return elements.get(index);
  }

  private void appendPredicate(StringBuilder out, String key, String value) {
    if (value == null || value.isEmpty()) return;
    out.append(" AND ").append(key).append(" == \"").append(value).append("\"");
  }

  private WebElement findElementAndroid(AccessibilityElement element) {
    StringBuilder xpath = new StringBuilder();
    xpath.append("//").append(element.type());
    StringBuilder preds = new StringBuilder();
    appendXpathPredicate(preds, "resource-id", element.androidResourceId());
    appendXpathPredicate(preds, "bounds", element.androidBounds());
    if (preds.length() > 0) {
      xpath.append('[').append(preds).append(']');
    }
    return driver.findElement(By.xpath(xpath.toString()));
  }

  private void appendXpathPredicate(StringBuilder out, String key, String value) {
    if (value == null || value.isEmpty()) return;
    if (out.length() > 0) out.append(" and ");
    out.append('@').append(key).append("=\"").append(value).append('\"');
  }

  private void ensureNativeContext() {
    if (!autoswitchContexts) return;
    var switcher = (SupportsContextSwitching) driver;
    if (!"NATIVE_APP".equals(switcher.getContext())) {
      switcher.context("NATIVE_APP");
    }
  }

  private void ensureWebviewContext() {
    if (!autoswitchContexts) return;
    var switcher = (io.appium.java_client.remote.SupportsContextSwitching) driver;
    var contexts = new java.util.ArrayList<>(switcher.getContextHandles());
    for (int i = contexts.size() - 1; i >= 0; i--) {
      String ctx = contexts.get(i);
      if (ctx.contains("WEBVIEW")) {
        switcher.context(ctx);
        return;
      }
    }
  }

  private void scrollIntoView(WebElement element) {
    if (platform == Platform.ANDROID) {
      scrollIntoViewAndroid(element);
    } else {
      driver.executeScript(
          "mobile: scrollToElement",
          java.util.Map.of(
              "elementId", ((org.openqa.selenium.remote.RemoteWebElement) element).getId()));
    }
  }

  private void scrollIntoViewAndroid(WebElement element) {
    if (element.isDisplayed()) return;
    // Minimal fallback: skip swipe gesture implementation. Real impl
    // should port the Python _scroll_into_view_android loop.
    LOG.warn("Android scroll-into-view fallback is not implemented; element may be off-screen");
  }

  private static void sleep(double seconds) {
    if (seconds <= 0) return;
    try {
      Thread.sleep((long) (seconds * 1000d));
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    }
  }

  // endregion
}
