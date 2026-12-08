package ai.alumnium.driver;

import ai.alumnium.Config;
import ai.alumnium.accessibility.AccessibilityElement;
import ai.alumnium.accessibility.ChromiumAccessibilityTree;
import ai.alumnium.tool.BaseTool;
import ai.alumnium.tool.ClickTool;
import ai.alumnium.tool.DragAndDropTool;
import ai.alumnium.tool.HoverTool;
import ai.alumnium.tool.PressKeyTool;
import ai.alumnium.tool.TypeTool;
import ai.alumnium.tool.UploadTool;
import ai.alumnium.util.Retry;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.microsoft.playwright.BrowserContext;
import com.microsoft.playwright.CDPSession;
import com.microsoft.playwright.Frame;
import com.microsoft.playwright.Locator;
import com.microsoft.playwright.Mouse;
import com.microsoft.playwright.Page;
import com.microsoft.playwright.PlaywrightException;
import com.microsoft.playwright.TimeoutError;
import java.net.URI;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Playwright implementation of {@link BaseDriver}. */
public final class PlaywrightDriver extends BaseDriver {

  private static final Logger LOG = LoggerFactory.getLogger(PlaywrightDriver.class);
  private static final ObjectMapper MAPPER = new ObjectMapper();

  private static final String WAITER_SCRIPT = loadScript("/ai/alumnium/driver/scripts/waiter.js");
  private static final String CONTEXT_WAS_DESTROYED_ERROR = "Execution context was destroyed";

  private static final int NEW_TAB_DELAY = 200;
  private static final int NEW_TAB_TIMEOUT = 10_000;

  private static final class NewTabAction {
    private boolean announced;
    private final List<Page> pages = new ArrayList<>();
  }

  private Page page;
  private CDPSession client;
  private final Set<BrowserContext> watchedContexts = new HashSet<>();
  private final Set<Page> trackedPages =
      java.util.Collections.newSetFromMap(new IdentityHashMap<>());
  private Page previousPage;
  private NewTabAction newTabAction;
  private final Set<Frame> oopifFrames = new HashSet<>();
  private final Map<Page, CDPSession> pageSessions = new IdentityHashMap<>();
  public boolean autoswitchToNewTab = true;
  public int newTabTimeout = NEW_TAB_TIMEOUT;
  public boolean fullPageScreenshot = Config.FULL_PAGE_SCREENSHOT;
  public final Set<Class<? extends BaseTool>> supportedTools =
      Set.of(
          ClickTool.class,
          DragAndDropTool.class,
          HoverTool.class,
          PressKeyTool.class,
          TypeTool.class,
          UploadTool.class);

  public PlaywrightDriver(Page page) {
    this.page = page;
    page.context().addInitScript(WAITER_SCRIPT);
    watchContextOf(page);
    attachPageListeners(page);
    initCDPSession();
  }

  @Override
  public String platform() {
    return "chromium";
  }

  @Override
  public Set<Class<? extends BaseTool>> supportedTools() {
    return supportedTools;
  }

  @Override
  protected ChromiumAccessibilityTree fetchAccessibilityTree() {
    waitForPageToLoad();

    Map<String, Object> frameTreeResp = sendCdp("Page.getFrameTree", null);
    @SuppressWarnings("unchecked")
    Map<String, Object> frameTree = (Map<String, Object>) frameTreeResp.get("frameTree");
    List<String> frameIds = collectFrameIds(frameTree);
    String mainFrameId = frameIdOf(frameTree);

    Map<String, Frame> frameIdToFrame = buildPlaywrightFrameMap(frameTreeResp);
    List<String> oopifFrameIds =
        frameIdToFrame.entrySet().stream()
            .filter(e -> oopifFrames.contains(e.getValue()))
            .map(Map.Entry::getKey)
            .toList();
    LOG.debug("Found {} same-process frames, {} OOPIFs", frameIds.size(), oopifFrameIds.size());

    Map<String, Integer> frameToIframeMap =
        buildFrameOwnerMap(frameTree, mainFrameId, oopifFrameIds);

    List<Map<String, Object>> allNodes = new ArrayList<>();
    int frameIndex = 0;

    for (String frameId : frameIds) {
      Frame pwFrame = frameIdToFrame.getOrDefault(frameId, page.mainFrame());
      List<Map<String, Object>> nodes = getFrameNodes(frameId);
      mergeFrameNodes(nodes, frameId, frameToIframeMap, pwFrame, frameIndex++, allNodes);
    }

    for (String oopifFrameId : oopifFrameIds) {
      Frame pwFrame = frameIdToFrame.get(oopifFrameId);
      List<Map<String, Object>> nodes = getOopifNodes(oopifFrameId, pwFrame);
      mergeFrameNodes(nodes, oopifFrameId, frameToIframeMap, pwFrame, frameIndex++, allNodes);
    }

    Map<String, Object> cdpResponse = new LinkedHashMap<>();
    cdpResponse.put("nodes", allNodes);
    return new ChromiumAccessibilityTree(cdpResponse);
  }

  // region Actions

  @Override
  public void click(int id) {
    Locator element = findElement(id);
    String tag = (String) element.evaluate("el => el.tagName");
    if (tag != null && tag.equalsIgnoreCase("option")) {
      Object value = element.evaluate("el => el.value");
      Locator parentSelect = element.locator("xpath=ancestor::select");
      autoswitchToNewTabAction(() -> parentSelect.selectOption(String.valueOf(value)));
    } else {
      autoswitchToNewTabAction(
          () -> {
            scrollElementIfNeeded(element);
            ensureNotClipped(element, id);
            try {
              element.click(new Locator.ClickOptions().setForce(true));
            } catch (PlaywrightException e) {
              // An element can have no size of its own while its content is on screen
              // around it, as a map pin does. Playwright refuses to click it, so the
              // click goes to its position.
              var box = element.boundingBox();
              if (box == null || (box.width > 0 && box.height > 0)) {
                throw e;
              }
              page.mouse().click(box.x + box.width / 2, box.y + box.height / 2);
            }
          });
    }
  }

  /** A click on an element that its container cuts off lands on something else. */
  private void ensureNotClipped(Locator element, int id) {
    Object side = element.evaluate(MapState.CLIPPED_SIDE_EVALUATE_SCRIPT);
    if (side != null) {
      throw new IllegalStateException(
          "Element "
              + id
              + " can't be clicked: it is out of view, "
              + side
              + " of the visible part of its container. Pan or scroll the container "
              + side
              + " to bring the element into view first.");
    }
  }

  @Override
  public void dragSlider(int id, double value) {
    Locator element = findElement(id);
    scrollElementIfNeeded(element);
    boolean isSlider =
        Slider.set(
            new Slider.Actions() {
              @Override
              public Object next(boolean reset) {
                return element.evaluate(Slider.EVALUATE_SCRIPT, List.of(value, reset));
              }

              @Override
              public void down(Slider.Point point) {
                moveMouseOver(element, id, point, 1);
                page.mouse().down();
              }

              @Override
              public void move(Slider.Point point) {
                moveMouseOver(element, id, point, 5);
              }

              @Override
              public void up() {
                page.mouse().up();
              }
            });
    if (!isSlider) {
      element.fill(stripTrailingZeros(value));
    }
  }

  private void moveMouseOver(Locator element, int id, Slider.Point point, int steps) {
    var box = element.boundingBox();
    if (box == null) {
      throw new IllegalStateException("Slider " + id + " is not visible");
    }
    Slider.Offset offset = point.offset();
    page.mouse()
        .move(box.x + offset.x(), box.y + offset.y(), new Mouse.MoveOptions().setSteps(steps));
  }

  @Override
  public void dragAndDrop(int fromId, int toId) {
    Locator fromElement = findElement(fromId);
    Locator toElement = findElement(toId);
    scrollElementIfNeeded(fromElement);
    fromElement.dragTo(toElement);
  }

  @Override
  public void hover(int id) {
    Locator element = findElement(id);
    scrollElementIntoCenter(element);
    element.hover();
  }

  @Override
  public void pressKey(Key key) {
    autoswitchToNewTabAction(() -> page.keyboard().press(key.value()));
  }

  @Override
  public void quit() {
    page.close();
  }

  @Override
  public void back() {
    page.goBack();
  }

  @Override
  public void visit(String url) {
    page.navigate(url);
  }

  @Override
  public String screenshot() {
    byte[] data = page.screenshot(new Page.ScreenshotOptions().setFullPage(fullPageScreenshot));
    return Base64.getEncoder().encodeToString(data);
  }

  @Override
  public String elementScreenshot(int id) {
    byte[] data = findElement(id).screenshot();
    return Base64.getEncoder().encodeToString(data);
  }

  @Override
  public void scrollTo(int id) {
    scrollElementIntoCenter(findElement(id));
  }

  @Override
  public void scrollInDirection(int id, ScrollDirection direction) {
    Locator element = findElement(id);
    ScrollArea.Measurement area =
        ScrollArea.Measurement.of(element.evaluate(ScrollArea.EVALUATE_SCRIPT), id);
    var box = element.boundingBox();
    if (box == null) {
      throw new IllegalStateException("Element " + id + " has no visible scroll area");
    }
    // Wheel over the area like a user. The offset from the element's top-level
    // box keeps the point right inside cross-origin iframes too.
    page.mouse().move(box.x + area.offsetX(), box.y + area.offsetY());
    ScrollArea.Delta delta = area.wheelDelta(direction);
    page.mouse().wheel(delta.x(), delta.y());
    page.waitForTimeout(ScrollArea.SETTLE_DELAY_MS);
  }

  @Override
  public void panInDirection(int id, ScrollDirection direction) {
    MapGestures.Drag drag = visibleFrame(id).pan(direction);
    drag(drag.start(), drag.end());
  }

  @Override
  public void panToLocation(int id, MapState.Location location) {
    visibleFrame(id);
    MapState.panTo(() -> mapState(id), this::drag, location);
  }

  @Override
  public MapState mapState() {
    try {
      return MapState.of(page.evaluate(MapState.EVALUATE_PAGE_SCRIPT));
    } catch (PlaywrightException e) {
      // Only a report: a page that is navigating has none.
      return null;
    }
  }

  private MapState mapState(int id) {
    return MapState.of(findElement(id).evaluate(MapState.EVALUATE_SCRIPT));
  }

  /**
   * Drag like a user: maps ignore a press and release without moves between, and fling when
   * released while the pointer is still moving.
   */
  private void drag(MapGestures.Point start, MapGestures.Point end) {
    page.mouse().move(start.x(), start.y());
    page.mouse().down();
    try {
      page.mouse().move(end.x(), end.y(), new Mouse.MoveOptions().setSteps(MapGestures.PAN_STEPS));
      page.waitForTimeout(MapGestures.PAN_HOLD_DELAY_MS);
    } finally {
      page.mouse().up();
    }
    page.waitForTimeout(MapGestures.PAN_SETTLE_DELAY_MS);
  }

  @Override
  public void zoom(int id, ZoomDirection direction) {
    zoom(id, direction, null);
  }

  @Override
  public void zoom(int id, ZoomDirection direction, MapState.Target target) {
    MapGestures.Frame frame = visibleFrame(id);
    MapGestures.Point point =
        target == null
            ? new MapGestures.Point(frame.x() + frame.width() / 2, frame.y() + frame.height() / 2)
            : zoomPoint(id, frame, target);
    // Wheel with Control held is what a trackpad pinch sends. Maps zoom on it
    // even when they leave the plain wheel to the page. They zoom around the
    // pointer, so what is under it stays in place.
    page.mouse().move(point.x(), point.y());
    page.evaluate(MapGestures.ZOOM_WHEEL_PROBE);
    page.keyboard().down("Control");
    try {
      page.mouse().wheel(0, MapGestures.zoomWheelDelta(direction));
      Number received = (Number) page.evaluate(MapGestures.ZOOM_WHEEL_RECEIVED);
      for (double delta : MapGestures.remainingZoomWheelDeltas(direction, received)) {
        page.mouse().wheel(0, delta);
      }
    } finally {
      page.keyboard().up("Control");
    }
    page.waitForTimeout(MapGestures.ZOOM_SETTLE_DELAY_MS);
  }

  /** Where to hold the pointer to zoom on the target, which must be in view. */
  private MapGestures.Point zoomPoint(int id, MapGestures.Frame frame, MapState.Target target) {
    MapState state = MapState.in(frame, mapState(id));
    Locator pin = target.id() == null ? null : findElement(target.id());
    MapGestures.Point point;
    if (pin != null) {
      var box = pin.boundingBox();
      if (box == null) {
        throw new IllegalStateException("The zoom target is not visible");
      }
      point = new MapGestures.Point(box.x + box.width / 2, box.y + box.height / 2);
    } else {
      point = state.pointOf(target.location());
      if (point == null) {
        throw new IllegalStateException(MapState.NO_CENTER_TO_ZOOM);
      }
    }
    List<Double> at = List.of(point.x(), point.y());
    state.ensureZoomable(
        point,
        pin != null
            ? pin.evaluate(MapState.CONTROL_AT_EVALUATE_SCRIPT, at)
            : page.evaluate(MapState.CONTROL_AT_EVALUATE_PAGE_SCRIPT, at));
    return point;
  }

  /** The part of the element that is on screen, in page viewport coordinates. */
  private MapGestures.Frame visibleFrame(int id) {
    Locator element = findElement(id);
    scrollElementIfNeeded(element);
    var box = element.boundingBox();
    if (box == null) {
      throw new IllegalStateException("Element " + id + " is not visible");
    }
    double viewportWidth = ((Number) page.evaluate("innerWidth")).doubleValue();
    double viewportHeight = ((Number) page.evaluate("innerHeight")).doubleValue();
    return new MapGestures.Frame(box.x, box.y, box.width, box.height)
        .clipTo(viewportWidth, viewportHeight);
  }

  @Override
  public String title() {
    return page.title();
  }

  @Override
  public void type(int id, String text) {
    Locator element = findElement(id);
    scrollElementIfNeeded(element);
    element.fill(text);
  }

  @Override
  public void upload(int id, List<String> paths) {
    Locator element = findElement(id);
    com.microsoft.playwright.FileChooser fc =
        page.waitForFileChooser(
            new Page.WaitForFileChooserOptions().setTimeout(5000d),
            () -> element.click(new Locator.ClickOptions().setForce(true)));
    Path[] pathArray = paths.stream().map(Paths::get).toArray(Path[]::new);
    fc.setFiles(pathArray);
  }

  @Override
  public String url() {
    return page.url();
  }

  @Override
  public String app() {
    try {
      String host = URI.create(page.url()).getHost();
      return host == null ? "unknown" : host;
    } catch (RuntimeException e) {
      return "unknown";
    }
  }

  @Override
  public Locator findElement(int id) {
    AccessibilityElement element = accessibilityTree().elementById(id);
    Frame frame = element.frame() instanceof Frame f ? f : page.mainFrame();

    Long backendNodeId = element.backendNodeId();
    if (backendNodeId == null) {
      throw new IllegalStateException("Element " + id + " has no backendNodeId");
    }

    boolean isOopif = frame != page.mainFrame() && oopifFrames.contains(frame);
    CDPSession session = isOopif ? page.context().newCDPSession(frame) : session();
    try {
      sendCdpOn(session, "DOM.enable", null);
      sendCdpOn(session, "DOM.getFlattenedDocument", null);
      Map<String, Object> pushed =
          sendCdpOn(
              session,
              "DOM.pushNodesByBackendIdsToFrontend",
              Map.of("backendNodeIds", List.of(backendNodeId)));
      @SuppressWarnings("unchecked")
      List<Number> nodeIds = (List<Number>) pushed.get("nodeIds");
      if (nodeIds == null || nodeIds.isEmpty()) {
        throw new IllegalStateException("CDP did not return a node id for " + backendNodeId);
      }
      Number nodeId = nodeIds.get(0);
      sendCdpOn(
          session,
          "DOM.setAttributeValue",
          Map.of("nodeId", nodeId, "name", "data-alumnium-id", "value", backendNodeId.toString()));
    } finally {
      if (isOopif) session.detach();
    }

    return frame.locator("css=[data-alumnium-id='" + backendNodeId + "']");
  }

  @Override
  public void executeScript(String script) {
    page.evaluate(script);
  }

  @Override
  public void switchToNextTab() {
    List<Page> tabs = openTabs();
    if (tabs.size() <= 1) return; // Only one tab, nothing to switch
    int idx = tabs.indexOf(page);
    activatePage(tabs.get((idx + 1) % tabs.size()));
    page.waitForLoadState();
  }

  @Override
  public void switchToPreviousTab() {
    List<Page> tabs = openTabs();
    if (tabs.size() <= 1) return; // Only one tab, nothing to switch
    int idx = tabs.indexOf(page);
    activatePage(tabs.get((idx - 1 + tabs.size()) % tabs.size()));
    page.waitForLoadState();
  }

  @Override
  public void printToPdf(String filepath) {
    page.pdf(new Page.PdfOptions().setPath(Paths.get(filepath)));
  }

  // endregion
  // region Internals

  private void scrollElementIfNeeded(Locator element) {
    try {
      LOG.debug("Attempting to hover over element");
      element.hover(new Locator.HoverOptions().setTrial(true).setTimeout(200));
    } catch (PlaywrightException e) {
      LOG.debug(e.getMessage());
      LOG.debug("Hover failed, scrolling into view instead");
      scrollElementIntoCenter(element);
    }
  }

  private void scrollElementIntoCenter(Locator element) {
    element.evaluate("el => el.scrollIntoView({block: 'center', behavior: 'instant'})");
  }

  private void initCDPSession() {
    oopifFrames.clear();
    this.client = initPageSession(page);
    enableTargetAutoAttach(client);
  }

  private CDPSession initPageSession(Page targetPage) {
    CDPSession existing = pageSessions.get(targetPage);
    if (existing != null) return existing;

    CDPSession session = targetPage.context().newCDPSession(targetPage);
    configurePageSession(session);
    pageSessions.put(targetPage, session);
    return session;
  }

  private void configurePageSession(CDPSession session) {
    sendCdpOn(session, "Page.enable", null);
    sendCdpOn(
        session,
        "Page.addScriptToEvaluateOnNewDocument",
        Map.of("source", WAITER_SCRIPT, "runImmediately", true));
    session.on(
        "Page.windowOpen",
        event -> {
          JsonElement url = event.get("url");
          String opened = url == null || url.isJsonNull() ? "" : url.getAsString();
          LOG.debug("Window open requested: {}", opened.isEmpty() ? "(empty)" : opened);
          if (newTabAction != null) newTabAction.announced = true;
        });
  }

  private static void detachSession(CDPSession session) {
    try {
      session.detach();
    } catch (RuntimeException ignored) {
      // The page or frame target may already be gone.
    }
  }

  private void mergeFrameNodes(
      List<Map<String, Object>> nodes,
      String frameId,
      Map<String, Integer> frameToIframeMap,
      Frame pwFrame,
      int frameIndex,
      List<Map<String, Object>> allNodes) {
    String prefix = "f" + frameIndex + ":";
    for (Map<String, Object> node : nodes) {
      Object nid = node.get("nodeId");
      if (nid != null) node.put("nodeId", prefix + nid);
      Object pid = node.get("parentId");
      if (pid != null) node.put("parentId", prefix + pid);
      @SuppressWarnings("unchecked")
      List<Object> childIds = (List<Object>) node.get("childIds");
      if (childIds != null) {
        List<Object> prefixed = new ArrayList<>(childIds.size());
        for (Object cid : childIds) prefixed.add(prefix + cid);
        node.put("childIds", prefixed);
      }
      node.put("_frame", pwFrame);
      if (node.get("parentId") == null && frameToIframeMap.containsKey(frameId)) {
        node.put("_parent_iframe_backend_node_id", frameToIframeMap.get(frameId));
      }
      allNodes.add(node);
    }
  }

  private List<Map<String, Object>> getOopifNodes(String frameId, Frame pwFrame) {
    try {
      CDPSession frameSession = page.context().newCDPSession(pwFrame);
      Map<String, Object> resp = sendCdpOn(frameSession, "Accessibility.getFullAXTree", null);
      frameSession.detach();
      @SuppressWarnings("unchecked")
      List<Map<String, Object>> nodes =
          (List<Map<String, Object>>) resp.getOrDefault("nodes", List.of());
      LOG.debug("  -> OOPIF {}: {} nodes", frameId, nodes.size());
      return nodes;
    } catch (RuntimeException e) {
      LOG.debug("  -> OOPIF {}: failed", frameId, e);
      return List.of();
    }
  }

  private Map<String, Object> sendCdp(String method, Map<String, Object> params) {
    return sendCdpOn(session(), method, params);
  }

  private CDPSession session() {
    if (client == null) initCDPSession();
    return client;
  }

  private Map<String, Object> sendCdpOn(
      CDPSession session, String method, Map<String, Object> params) {
    JsonObject paramsJson;
    if (params == null || params.isEmpty()) {
      paramsJson = new JsonObject();
    } else {
      try {
        String json = MAPPER.writeValueAsString(params);
        paramsJson = com.google.gson.JsonParser.parseString(json).getAsJsonObject();
      } catch (Exception e) {
        throw new IllegalStateException("Failed to encode CDP params for " + method, e);
      }
    }
    JsonObject resp = session.send(method, paramsJson);
    if (resp == null) return Map.of();
    return jsonObjectToMap(resp);
  }

  private static Map<String, Object> jsonObjectToMap(JsonObject value) {
    try {
      JsonNode parsed = MAPPER.readTree(value.toString());
      @SuppressWarnings("unchecked")
      Map<String, Object> out = MAPPER.convertValue(parsed, Map.class);
      return out == null ? Map.of() : out;
    } catch (Exception e) {
      throw new IllegalStateException("Failed to parse CDP payload", e);
    }
  }

  private void enableTargetAutoAttach(CDPSession session) {
    try {
      sendCdpOn(
          session,
          "Target.setAutoAttach",
          Map.of("autoAttach", true, "waitForDebuggerOnStart", false, "flatten", true));
    } catch (RuntimeException e) {
      LOG.debug("Could not enable Target.setAutoAttach", e);
    }
  }

  private void waitForPageToLoad() {
    Retry.Options opts = new Retry.Options();
    opts.maxAttempts = 2;
    opts.backOffMillis = 500L;
    opts.doRetry =
        e -> e.getMessage() != null && e.getMessage().contains(CONTEXT_WAS_DESTROYED_ERROR);
    Retry.execute(
        opts,
        () -> {
          PageWaiter.Result result =
              new PageWaiter(
                      this::waiterSnapshot,
                      Config.WAITER_IDLE_MS,
                      Config.WAITER_TIMEOUT_MS,
                      () -> page.waitForTimeout(10))
                  .waitForPageStability();
          if (!result.loaded()) {
            LOG.debug("Timed out waiting for page; pending requests: {}", result.pending());
          }
          return null;
        });
  }

  private PageWaiter.Snapshot waiterSnapshot() {
    Object value = page.evaluate(PageWaiter.WAITER_SNAPSHOT_SCRIPT);
    if (value == null) {
      page.evaluate(WAITER_SCRIPT);
      value = page.evaluate(PageWaiter.WAITER_SNAPSHOT_SCRIPT);
    }
    if (!(value instanceof Map<?, ?> snapshot)) return null;
    return PageWaiter.Snapshot.fromScript(snapshot);
  }

  private void watchContextOf(Page page) {
    BrowserContext context = page.context();
    if (!watchedContexts.add(context)) return;

    context.onPage(this::onPageOpened);
    LOG.debug("Watching browser context for new tabs");
  }

  private void onPageOpened(Page opened) {
    LOG.debug("New tab opened: {}", opened.url());
    if (newTabAction != null) newTabAction.pages.add(opened);
    watchContextOf(opened);
    attachPageListeners(opened);
    try {
      initPageSession(opened);
    } catch (RuntimeException error) {
      LOG.debug("Could not initialize new tab CDP session", error);
    }
  }

  private void attachPageListeners(Page page) {
    if (!trackedPages.add(page)) return;
    page.onClose(this::onPageClosed);
  }

  private void onPageClosed(Page closed) {
    if (newTabAction != null) newTabAction.pages.remove(closed);
    trackedPages.remove(closed);
    CDPSession session = pageSessions.remove(closed);
    if (session != null) detachSession(session);

    if (closed != page) return;
    this.client = null;

    if (previousPage == null || previousPage.isClosed()) {
      LOG.warn("Active tab was closed and the tab it came from is gone");
      return;
    }

    LOG.debug("Active tab was closed, returning to {}", previousPage.url());
    this.page = previousPage;
    this.previousPage = null;
    resetAccessibilityTree();
    // Opening a session here would run inside whatever call delivered this
    // event, on a tab that may be gone as well. Let the next command open one.
  }

  private void autoswitchToNewTabAction(Runnable action) {
    if (!autoswitchToNewTab) {
      action.run();
      return;
    }

    // Page.windowOpen is watched on the CDP session, so it has to be live
    // before the action runs. The session is dropped when a tab closes.
    session();
    BrowserContext context = page.context();
    NewTabAction tabs = new NewTabAction();
    newTabAction = tabs;
    try {
      action.run();
      if (tabs.pages.isEmpty()) page.waitForTimeout(NEW_TAB_DELAY);

      Page opened = lastOpenPage(tabs);
      if (opened == null && tabs.announced) opened = waitForAnnouncedTab(context, tabs);
      if (opened == null) return;

      LOG.debug("Auto-switching to new tab: {}", opened.url());
      activatePage(opened);
    } finally {
      if (newTabAction == tabs) newTabAction = null;
    }
  }

  private Page waitForAnnouncedTab(BrowserContext context, NewTabAction action) {
    LOG.debug("A tab is opening, waiting for the browser to report it");
    long deadline = System.currentTimeMillis() + newTabTimeout;
    while (System.currentTimeMillis() < deadline) {
      long timeout = Math.max(1, Math.min(100, deadline - System.currentTimeMillis()));
      Page reported = null;
      try {
        reported =
            context.waitForPage(
                new BrowserContext.WaitForPageOptions().setTimeout(timeout), () -> {});
      } catch (TimeoutError ignored) {
        // Not reported yet, check what the context listener captured meanwhile.
      }
      if (reported != null) return reported;
      Page captured = lastOpenPage(action);
      if (captured != null) return captured;
    }
    LOG.debug("  <- No tab was reported, continuing");
    return null;
  }

  private static Page lastOpenPage(NewTabAction action) {
    Page opened = null;
    for (Page candidate : action.pages) {
      if (!candidate.isClosed()) opened = candidate;
    }
    return opened;
  }

  private void activatePage(Page target) {
    if (target != page) this.previousPage = page;
    this.page = target;
    watchContextOf(target);
    resetAccessibilityTree();
    initCDPSession();
  }

  private List<Page> openTabs() {
    // Playwright for Java only dispatches context events during a call to the
    // driver; a round trip makes sure a tab that just opened is listed.
    page.context().cookies();

    List<Page> tabs = new ArrayList<>();
    for (Page tab : page.context().pages()) {
      if (!tab.isClosed()) tabs.add(tab);
    }
    return tabs;
  }

  private static String frameIdOf(Map<String, Object> frameInfo) {
    @SuppressWarnings("unchecked")
    Map<String, Object> frame = (Map<String, Object>) frameInfo.get("frame");
    return frame == null ? "" : String.valueOf(frame.get("id"));
  }

  private static List<String> collectFrameIds(Map<String, Object> frameInfo) {
    List<String> out = new ArrayList<>();
    out.add(frameIdOf(frameInfo));
    @SuppressWarnings("unchecked")
    List<Map<String, Object>> children = (List<Map<String, Object>>) frameInfo.get("childFrames");
    if (children != null) {
      for (Map<String, Object> child : children) {
        out.addAll(collectFrameIds(child));
      }
    }
    return out;
  }

  private Map<String, Frame> buildPlaywrightFrameMap(Map<String, Object> frameTreeResp) {
    @SuppressWarnings("unchecked")
    Map<String, Object> frameTree = (Map<String, Object>) frameTreeResp.get("frameTree");
    Map<String, Frame> map = new HashMap<>();
    mapFrameTree(frameTree, page.mainFrame(), map);

    oopifFrames.clear();
    for (Frame pwFrame : page.frames()) {
      if (pwFrame == page.mainFrame()) continue;
      if (map.containsValue(pwFrame)) continue;
      try {
        CDPSession frameSession = page.context().newCDPSession(pwFrame);
        Map<String, Object> ft = sendCdpOn(frameSession, "Page.getFrameTree", null);
        frameSession.detach();
        @SuppressWarnings("unchecked")
        Map<String, Object> ftTree = (Map<String, Object>) ft.get("frameTree");
        String rootFrameId = frameIdOf(ftTree);
        map.put(rootFrameId, pwFrame);
        oopifFrames.add(pwFrame);
        LOG.debug("Mapped OOPIF {}... to Playwright frame", rootFrameId);
      } catch (RuntimeException e) {
        LOG.debug("Could not detect OOPIF frame", e);
      }
    }
    return map;
  }

  private Map<String, Integer> buildFrameOwnerMap(
      Map<String, Object> frameInfo, String mainFrameId, List<String> oopifFrameIds) {
    Map<String, Integer> map = new HashMap<>();
    sendCdp("DOM.enable", null);
    walkFrameOwners(frameInfo, mainFrameId, map);
    for (String oopifFrameId : oopifFrameIds) {
      try {
        Map<String, Object> owner = sendCdp("DOM.getFrameOwner", Map.of("frameId", oopifFrameId));
        Object backend = owner.get("backendNodeId");
        if (backend instanceof Number n) {
          map.put(oopifFrameId, n.intValue());
          LOG.debug("OOPIF {}... owned by iframe backendNodeId={}", oopifFrameId, n.intValue());
        }
      } catch (RuntimeException e) {
        LOG.debug("Could not get frame owner for OOPIF {}", oopifFrameId, e);
      }
    }
    return map;
  }

  private void walkFrameOwners(
      Map<String, Object> frameInfo, String mainFrameId, Map<String, Integer> map) {
    String id = frameIdOf(frameInfo);
    if (!id.equals(mainFrameId)) {
      try {
        Map<String, Object> owner = sendCdp("DOM.getFrameOwner", Map.of("frameId", id));
        Object backend = owner.get("backendNodeId");
        if (backend instanceof Number n) {
          map.put(id, n.intValue());
          LOG.debug("Frame {}... owned by iframe backendNodeId={}", id, n.intValue());
        }
      } catch (RuntimeException e) {
        LOG.debug("Could not get frame owner for {}", id, e);
      }
    }
    @SuppressWarnings("unchecked")
    List<Map<String, Object>> children = (List<Map<String, Object>>) frameInfo.get("childFrames");
    if (children != null) {
      for (Map<String, Object> child : children) walkFrameOwners(child, mainFrameId, map);
    }
  }

  private List<Map<String, Object>> getFrameNodes(String frameId) {
    try {
      Map<String, Object> resp = sendCdp("Accessibility.getFullAXTree", Map.of("frameId", frameId));
      @SuppressWarnings("unchecked")
      List<Map<String, Object>> nodes =
          (List<Map<String, Object>>) resp.getOrDefault("nodes", List.of());
      LOG.debug("  -> Frame {}: {} nodes", frameId, nodes.size());
      return nodes;
    } catch (RuntimeException e) {
      LOG.debug("  -> Frame {}: failed", frameId, e);
      return List.of();
    }
  }

  // Pair CDP and Playwright frames by tree position rather than by URL alone:
  // iframes written with document.write (e.g. ad slots) inherit their parent's
  // URL, and must never be mapped onto the main frame or a sibling.
  static void mapFrameTree(Map<String, Object> frameInfo, Frame pwFrame, Map<String, Frame> map) {
    @SuppressWarnings("unchecked")
    Map<String, Object> frame = (Map<String, Object>) frameInfo.get("frame");
    map.put(String.valueOf(frame.get("id")), pwFrame);

    @SuppressWarnings("unchecked")
    List<Map<String, Object>> children = (List<Map<String, Object>>) frameInfo.get("childFrames");
    List<Map<String, Object>> unmatched =
        children == null ? new ArrayList<>() : new ArrayList<>(children);
    List<Frame> pending = new ArrayList<>(pwFrame.childFrames());
    takeFrames(unmatched, pending, map, true);
    takeFrames(unmatched, pending, map, false);
  }

  private static void takeFrames(
      List<Map<String, Object>> unmatched,
      List<Frame> pending,
      Map<String, Frame> map,
      boolean byName) {
    for (Frame pwChild : new ArrayList<>(pending)) {
      for (Map<String, Object> child : unmatched) {
        @SuppressWarnings("unchecked")
        Map<String, Object> frame = (Map<String, Object>) child.get("frame");
        boolean sameUrl = String.valueOf(frame.get("url")).equals(pwChild.url());
        Object name = frame.get("name");
        boolean sameName = (name == null ? "" : String.valueOf(name)).equals(pwChild.name());
        if (!sameUrl || (byName && !sameName)) continue;
        unmatched.remove(child);
        pending.remove(pwChild);
        mapFrameTree(child, pwChild, map);
        break;
      }
    }
  }

  private static String stripTrailingZeros(double value) {
    if (value == (long) value) return Long.toString((long) value);
    String s = Double.toString(value);
    if (s.contains(".")) s = s.replaceAll("0+$", "").replaceAll("\\.$", "");
    return s;
  }

  // endregion
}
