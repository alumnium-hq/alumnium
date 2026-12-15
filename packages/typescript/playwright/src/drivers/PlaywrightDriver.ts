import { ensure } from "alwaysly";
import type {
  BrowserContext,
  CDPSession,
  Frame,
  JSHandle,
  Locator,
  Page,
} from "playwright-core";
import {
  AppId,
  BaseAccessibilityTree,
  BaseDriver,
  ChromiumAccessibilityTree,
  ClickTool,
  DragAndDropTool,
  Env,
  HoverTool,
  type Keys,
  clippedSideScriptSource,
  PanInDirectionTool,
  PanToTool,
  PressKeyTool,
  retry,
  ScrollInDirectionTool,
  scrollPoints,
  Slider,
  type SliderPoint,
  type SliderScript,
  Telemetry,
  type ToolClass,
  TreeDevDrillError,
  TypeTool,
  UploadTool,
  WAITER_SNAPSHOT_SCRIPT,
  waiterScriptSource,
  waitForPageStability,
  ZoomTool,
} from "@alumnium/core/internal";
import { Downloads } from "./Downloads.ts";

// NOTE: While macros work well in Bun, it fails when using Alumnium client from
// Node.js. A solution could be "node:sea" module, but current Bun version
// doesn't support it. For now, we bundle assets with scripts/generate.ts.
// import { readScript } from "@alumnium/core" with { type: "macro" };

const { tracer, logger } = Telemetry.get(import.meta.url);
const { span } = tracer.dec();
const stateful = BaseDriver.stateful;

interface CDPNode {
  nodeId: string;
  parentId?: string | null;
  role?: { value?: string };
  name?: { value?: string };
  childIds?: string[];
  _frame?: object;
  _parent_iframe_backend_node_id?: number | undefined;
  backendDOMNodeId?: number;
}

interface CDPFrameInfo {
  frame: {
    id: string;
    url: string;
    name?: string;
  };
  childFrames?: CDPFrameInfo[];
}

interface CDPFrameTree {
  frameTree: CDPFrameInfo;
}

interface HTMLElement {
  tagName: string;
  value: string;
  scrollIntoView: (options: {
    block: "start" | "center" | "end" | "nearest";
    behavior?: "auto" | "instant" | "smooth";
  }) => void;
}

interface NewTabAction {
  announced: boolean;
  pages: Page[];
}

const CONTEXT_WAS_DESTROYED_ERROR = "Execution context was destroyed";
const NEW_TAB_DELAY = 200;

const WAITER_SCRIPT = waiterScriptSource; // await readScript("waiter.js");
const RETRY_OPTIONS: retry.Options = {
  maxAttempts: 2,
  backOff: 500,
  doRetry: (error) => error.message.includes(CONTEXT_WAS_DESTROYED_ERROR),
};

export class PlaywrightDriver extends BaseDriver<Locator> {
  private client!: CDPSession;
  private cdpReady: Promise<void>;
  #pageSessions = new Map<Page, Promise<CDPSession>>();
  #pageOopifFrameIds = new WeakMap<Page, Map<string, string>>();
  private cdpGeneration = 0;
  page: Page;
  private trackedPages = new Set<Page>();
  #previousPage: Page | undefined;
  private newTabAction: NewTabAction | undefined;
  // frameId → url for OOPIF frames tracked via Target.attachedToTarget events
  private oopifFrameIds: Map<string, string> = new Map();
  // Playwright Frame objects that correspond to OOPIFs (populated during getAccessibilityTree)
  private oopifFrames: Set<Frame> = new Set();
  kind = "playwright" as const;
  platform = "chromium" as const;
  public supportedTools: Set<ToolClass> = new Set([
    ClickTool,
    DragAndDropTool,
    HoverTool,
    PressKeyTool,
    TypeTool,
    UploadTool,
  ]);
  public newTabTimeout = 10_000;
  public autoswitchToNewTab = true;
  public fullPageScreenshot = Env.ALUMNIUM_FULL_PAGE_SCREENSHOT;
  override readonly downloads = new Downloads();

  constructor(page: Page) {
    super();
    this.page = page;
    this.cdpReady = Promise.resolve(
      this.page.context().addInitScript({ content: WAITER_SCRIPT }),
    ).then(() => this.initCDPSession());

    this.page.context().on("page", (opened) => this.onPageOpened(opened));
    this.trackPage(page);
  }

  private trackPage(page: Page): void {
    if (this.trackedPages.has(page)) return;
    this.trackedPages.add(page);
    this.downloads.watch(page);
    page.on("close", () => this.onPageClose(page));
  }

  private onPageOpened(page: Page): void {
    logger.debug(`New tab opened: ${page.url()}`);
    this.trackPage(page);
    this.newTabAction?.pages.push(page);
    void this.#initPageSession(page).catch((error) => {
      logger.debug(
        `Could not initialize new tab CDP session: ${String(error)}`,
      );
    });
  }

  private onPageClose(page: Page): void {
    logger.debug(`Page closed: ${page.url()}`);
    this.trackedPages.delete(page);
    const session = this.#pageSessions.get(page);
    this.#pageSessions.delete(page);
    this.#pageOopifFrameIds.delete(page);
    void session?.then((client) => client.detach()).catch(() => undefined);
    if (this.newTabAction)
      this.newTabAction.pages = this.newTabAction.pages.filter(
        (opened) => opened !== page,
      );
    if (page !== this.page) return;
    const previous = this.#previousPage;
    if (!previous || previous.isClosed()) return;
    this.page = previous;
    this.#previousPage = undefined;
    this.resetAccessibilityTree();
    this.cdpReady = this.initCDPSession().catch((error) => {
      logger.info(`Failed to initialize CDP session: ${String(error)}`);
    });
  }

  private async initCDPSession(): Promise<void> {
    const generation = ++this.cdpGeneration;
    const page = this.page;
    this.oopifFrames.clear();
    const client = await this.#initPageSession(page);
    if (generation !== this.cdpGeneration || page !== this.page) {
      return;
    }
    this.client = client;
    this.oopifFrameIds = this.#pageOopifFrameIds.get(page)!;
  }

  #initPageSession(page: Page): Promise<CDPSession> {
    let session = this.#pageSessions.get(page);
    if (!session) {
      session = this.#createPageSession(page).catch((error) => {
        this.#pageSessions.delete(page);
        throw error;
      });
      this.#pageSessions.set(page, session);
    }
    return session;
  }

  async #createPageSession(page: Page): Promise<CDPSession> {
    const frameIds = new Map<string, string>();
    this.#pageOopifFrameIds.set(page, frameIds);
    const session = await page.context().newCDPSession(page);
    try {
      await this.configurePageSession(session, page);
      await this.enableTargetAutoAttach(session, frameIds);
      return session;
    } catch (error) {
      await session.detach().catch(() => undefined);
      throw error;
    }
  }

  private async configurePageSession(
    session: CDPSession,
    page: Page,
  ): Promise<void> {
    await session.send("Page.enable");
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: WAITER_SCRIPT,
      runImmediately: true,
    });
    session.on("Page.windowOpen", () => {
      if (page === this.page && this.newTabAction)
        this.newTabAction.announced = true;
    });
  }

  private async enableTargetAutoAttach(
    client: CDPSession,
    frameIds: Map<string, string>,
  ): Promise<void> {
    try {
      // Track OOPIF frames: they arrive as attached targets of type "iframe"
      // but are absent from Page.getFrameTree because they run in a separate
      // renderer process. The URL is often empty at attach time; it gets
      // updated via Page.frameNavigated events.
      client.on(
        "Target.attachedToTarget",
        (event: {
          targetInfo: { type: string; targetId: string; url: string };
          sessionId: string;
        }) => {
          if (event.targetInfo.type === "iframe") {
            logger.debug(
              `OOPIF attached: frameId=${event.targetInfo.targetId} url=${event.targetInfo.url || "(empty)"}`,
            );
            frameIds.set(event.targetInfo.targetId, event.targetInfo.url);
          }
        },
      );

      client.on("Target.detachedFromTarget", (event: { targetId?: string }) => {
        if (event.targetId && frameIds.has(event.targetId)) {
          logger.debug(`OOPIF detached: frameId=${event.targetId}`);
          frameIds.delete(event.targetId);
        }
      });

      // Update URLs as OOPIF frames navigate (the initial attach URL is often empty)
      client.on(
        "Page.frameNavigated",
        (event: { frame: { id: string; url: string }; type: string }) => {
          if (frameIds.has(event.frame.id)) {
            logger.debug(
              `OOPIF navigated: frameId=${event.frame.id} url=${event.frame.url}`,
            );
            frameIds.set(event.frame.id, event.frame.url);
          }
        },
      );

      await client.send("Target.setAutoAttach", {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: true,
      });
      logger.debug("Enabled Target.setAutoAttach for OOPIF support");
    } catch (error) {
      logger.debug(
        `Could not enable Target.setAutoAttach: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  @span("driver.fetch_accessibility_tree", BaseDriver.spanAttrs)
  protected async fetchAccessibilityTree(): Promise<BaseAccessibilityTree> {
    await this.cdpReady;
    await this.waitForPageToLoad();

    const frameTree = (await this.client.send(
      "Page.getFrameTree",
    )) as CDPFrameTree;
    const frameIds = this.getAllFrameIds(frameTree.frameTree);
    const mainFrameId = frameTree.frameTree.frame.id;
    logger.debug(
      `Found ${frameIds.length} same-process frames, ${this.oopifFrameIds.size} OOPIFs`,
    );

    const frameToIframeMap = await this.buildFrameOwnerMap(
      frameTree.frameTree,
      mainFrameId,
    );
    const frameIdToPlaywrightFrame =
      await this.buildPlaywrightFrameMap(frameTree);

    const allNodes: CDPNode[] = [];
    let frameIndex = 0;

    for (const frameId of frameIds) {
      const playwrightFrame =
        frameIdToPlaywrightFrame.get(frameId) ?? this.page.mainFrame();
      const nodes = await this.getFrameNodes(frameId, playwrightFrame);
      this.mergeFrameNodes(
        nodes,
        frameId,
        frameToIframeMap,
        playwrightFrame,
        frameIndex++,
        allNodes,
      );
    }

    for (const oopifFrameId of this.oopifFrameIds.keys()) {
      const playwrightFrame = frameIdToPlaywrightFrame.get(oopifFrameId);
      if (!playwrightFrame) continue;
      const nodes = await this.getOopifNodes(oopifFrameId, playwrightFrame);
      this.mergeFrameNodes(
        nodes,
        oopifFrameId,
        frameToIframeMap,
        playwrightFrame,
        frameIndex++,
        allNodes,
      );
    }

    return new ChromiumAccessibilityTree({ nodes: allNodes });
  }

  @span("driver.click", BaseDriver.spanAttrs)
  @stateful
  async click(id: number): Promise<void> {
    const element = await this.findElement(id);
    const tagName = await element.evaluate((el: HTMLElement) => el.tagName);
    if (tagName?.toLowerCase() === "option") {
      const value = await element.evaluate((el: HTMLElement) => el.value);
      await this.synchronizeState(async () => {
        await element.locator("xpath=ancestor::select").selectOption(value);
      });
    } else {
      await this.synchronizeState(async () => {
        await this.#scrollElementIfNeeded(element);
        await this.#ensureNotClipped(element, id);
        try {
          await element.click({ force: true });
        } catch (error) {
          // An element can have no size of its own while its content is on
          // screen around it, as a map pin does. Playwright refuses to click
          // it, so the click goes to its position.
          const box = await element.boundingBox();
          if (!box || (box.width > 0 && box.height > 0)) throw error;
          await this.page.mouse.click(
            box.x + box.width / 2,
            box.y + box.height / 2,
          );
        }
      });
    }
  }

  /** A click on an element that its container cuts off lands on something else. */
  async #ensureNotClipped(element: Locator, id: number): Promise<void> {
    const side = await this.#call<string | null>(
      `(${clippedSideScriptSource})`,
      element,
    );
    if (side) {
      throw new Error(
        `Element ${id} can't be clicked: it is out of view, ${side} of the visible part of its container. Pan or scroll the container ${side} to bring the element into view first.`,
      );
    }
  }

  @span("driver.drag_slider", BaseDriver.spanAttrs)
  @stateful
  async dragSlider(id: number, value: number): Promise<void> {
    const element = await this.findElement(id);
    await this.#scrollElementIfNeeded(element);
    const script = (await element.evaluateHandle(
      Slider.EXPRESSION,
    )) as JSHandle<SliderScript>;
    let isSlider: boolean;
    try {
      isSlider = await Slider.set({
        next: (reset) =>
          element.evaluate(
            (target, [slider, sliderValue, sliderReset]) =>
              slider(target, sliderValue, sliderReset),
            [script, value, reset] as const,
          ),
        down: async (point) => {
          await this.#moveMouseOver(element, id, point);
          await this.page.mouse.down();
        },
        move: (point) => this.#moveMouseOver(element, id, point, 5),
        up: () => this.page.mouse.up(),
      });
    } finally {
      await script.dispose();
    }
    if (!isSlider) await element.fill(String(value));
  }

  async #moveMouseOver(
    element: Locator,
    id: number,
    point: SliderPoint,
    steps = 1,
  ): Promise<void> {
    const box = await element.boundingBox();
    if (!box) throw new Error(`Slider ${id} is not visible`);
    const { x, y } = point.offset();
    await this.page.mouse.move(box.x + x, box.y + y, { steps });
  }

  @span("driver.drag_and_drop", BaseDriver.spanAttrs)
  @stateful
  async dragAndDrop(fromId: number, toId: number): Promise<void> {
    const fromElement = await this.findElement(fromId);
    const toElement = await this.findElement(toId);
    await this.#scrollElementIfNeeded(fromElement);
    await fromElement.dragTo(toElement);
  }

  @span("driver.hover", BaseDriver.spanAttrs)
  @stateful
  async hover(id: number): Promise<void> {
    const element = await this.findElement(id);
    await this.#scrollElementIntoCenter(element);
    await element.hover();
  }

  @span("driver.press_key", BaseDriver.spanAttrs)
  @stateful
  async pressKey(key: Keys.Key): Promise<void> {
    const keyMap: Record<Keys.Key, string> = {
      Backspace: "Backspace",
      Enter: "Enter",
      Escape: "Escape",
      Space: "Space",
      Tab: "Tab",
      ArrowDown: "ArrowDown",
      ArrowUp: "ArrowUp",
      ArrowLeft: "ArrowLeft",
      ArrowRight: "ArrowRight",
      Home: "Home",
      End: "End",
      PageUp: "PageUp",
      PageDown: "PageDown",
    };

    await this.synchronizeState(() => this.page.keyboard.press(keyMap[key]));
  }

  @span("driver.set_geolocation", BaseDriver.spanAttrs)
  async setGeolocation(latitude: number, longitude: number): Promise<void> {
    await this.page.context().setGeolocation({ latitude, longitude });
  }

  @span("driver.quit", BaseDriver.spanAttrs)
  async quit(): Promise<void> {
    await this.cdpReady;
    await this.downloads.wait();
    await this.page.close();
  }

  @span("driver.back", BaseDriver.spanAttrs)
  @stateful
  async back(): Promise<void> {
    await this.page.goBack();
  }

  @span("driver.visit", BaseDriver.spanAttrs)
  @stateful
  async visit(url: string): Promise<void> {
    await this.checkNavigationPolicy(url);
    await this.page.goto(url);
  }

  @span("driver.scroll_to", BaseDriver.spanAttrs)
  @stateful
  async scrollTo(id: number): Promise<void> {
    const element = await this.findElement(id);
    await this.#scrollElementIntoCenter(element);
  }

  @span("driver.scroll_in_direction", BaseDriver.spanAttrs)
  @stateful
  async scrollInDirection(
    id: number,
    direction: ScrollInDirectionTool.Direction,
  ): Promise<void> {
    const element = await this.findElement(id);
    const script = (await element.evaluateHandle(
      ScrollInDirectionTool.SCROLL_AREA_EXPRESSION,
    )) as JSHandle<(target: unknown) => ScrollInDirectionTool.Area | null>;
    const area = await element
      .evaluate((target, scrollArea) => scrollArea(target), script)
      .finally(() => script.dispose());
    const box = await element.boundingBox();
    ensure(area);
    ensure(box);
    // Wheel over the area like a user. The offset from the element's top-level
    // box keeps the point right inside cross-origin iframes too.
    const { deltaX, deltaY } = ScrollInDirectionTool.wheelDelta(
      direction,
      area,
    );
    await this.page.mouse.move(box.x + area.offsetX, box.y + area.offsetY);
    await this.page.mouse.wheel(deltaX, deltaY);
    await this.page.waitForTimeout(ScrollInDirectionTool.SETTLE_DELAY);
  }

  @span("driver.pan_in_direction", BaseDriver.spanAttrs)
  @stateful
  async panInDirection(
    id: number,
    direction: PanInDirectionTool.Direction,
    amount?: number,
  ): Promise<void> {
    const { start, end } = scrollPoints(
      await this.#visibleBox(id),
      direction,
      amount,
    );
    await this.#drag(start, end);
  }

  /** Calls a page script, given as a function expression, on an element. */
  async #call<T>(script: string, element: Locator): Promise<T> {
    const handle = (await element.evaluateHandle(script)) as JSHandle<
      (target: unknown) => T
    >;
    try {
      return await element.evaluate((target, fn) => fn(target), handle);
    } finally {
      await handle.dispose();
    }
  }

  /**
   * Drag like a user: maps ignore a press and release without moves between,
   * and fling when released while the pointer is still moving.
   */
  async #drag(
    start: { x: number; y: number },
    end: { x: number; y: number },
  ): Promise<void> {
    await this.page.mouse.move(start.x, start.y);
    await this.page.mouse.down();
    try {
      await this.page.mouse.move(end.x, end.y, {
        steps: PanInDirectionTool.STEPS,
      });
      await this.page.waitForTimeout(PanInDirectionTool.HOLD_DELAY);
    } finally {
      await this.page.mouse.up();
    }
    await this.page.waitForTimeout(PanInDirectionTool.SETTLE_DELAY);
  }

  @span("driver.pan_to", BaseDriver.spanAttrs)
  @stateful
  async panTo(id: number, target: PanToTool.Target): Promise<void> {
    // A position read from a screenshot is a part of the map as it was shown
    // there: don't scroll the element then, as more of it could come on screen.
    const box = await this.#visibleBox(id, !("x" in target));
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    // A pin can be outside the visible part of the map: a drag has to start
    // and end inside it, so the pin is brought closer one drag at a time.
    for (let drags = 0; drags < PanToTool.MAX_DRAGS; drags++) {
      const point = await this.#targetPoint(box, target);
      const offset = { x: center.x - point.x, y: center.y - point.y };
      // A target that is at the center already stays where it is: a drag of
      // no length would be a click on it.
      if (Math.hypot(offset.x, offset.y) <= PanToTool.CENTERED_DISTANCE) return;
      const scale = Math.min(
        1,
        (box.width * PanToTool.MAX_DRAG) / Math.abs(offset.x),
        (box.height * PanToTool.MAX_DRAG) / Math.abs(offset.y),
      );
      if (scale < 1) {
        // The target is too far for one drag: drag across the center, or
        // half as far when something covers the map where that would start.
        const step = { x: offset.x * scale, y: offset.y * scale };
        const across = { x: center.x - step.x / 2, y: center.y - step.y / 2 };
        const start = await this.#dragStart(id, [
          across,
          { x: center.x - step.x / 4, y: center.y - step.y / 4 },
        ]);
        const half = start === across ? 1 : 0.5;
        await this.#drag(start, {
          x: start.x + step.x * half,
          y: start.y + step.y * half,
        });
        continue;
      }
      // Starting halfway makes the drag also end inside the element. A
      // position can be dragged from where it is, when something covers the
      // halfway point: a pin can't, as pressing it would click it.
      const halfway = { x: point.x + offset.x / 2, y: point.y + offset.y / 2 };
      const start = await this.#dragStart(
        id,
        "id" in target ? [halfway] : [halfway, point],
      );
      await this.#drag(start, { x: start.x + offset.x, y: start.y + offset.y });
      return;
    }
    throw new Error(
      `The target is too far from the visible part of element ${id} to drag it into view. Zoom out on element ${id}, then pan to the target again.`,
    );
  }

  @span("driver.zoom", BaseDriver.spanAttrs)
  @stateful
  async zoom(
    id: number,
    direction: ZoomTool.Direction,
    target?: PanToTool.Target,
  ): Promise<void> {
    // Maps zoom on their center when asked to by a button or a key, and a
    // target that is off it moves twice as far from it with every level. So
    // the target is dragged to the center first, every time.
    if (target) await this.panTo(id, target);
    const box = await this.#visibleBox(id);
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    // Wheel with Control held is what a trackpad pinch sends. Maps zoom on it
    // even when they leave the plain wheel to the page.
    await this.page.mouse.move(point.x, point.y);
    await this.page.evaluate(ZoomTool.WHEEL_PROBE);
    await this.page.keyboard.down("Control");
    try {
      await this.page.mouse.wheel(0, ZoomTool.wheelDelta(direction));
      const received = await this.page.evaluate<number | undefined>(
        ZoomTool.WHEEL_RECEIVED,
      );
      for (const delta of ZoomTool.remainingWheelDeltas(direction, received)) {
        await this.page.mouse.wheel(0, delta);
      }
    } finally {
      await this.page.keyboard.up("Control");
    }
    await this.page.waitForTimeout(ZoomTool.SETTLE_DELAY);
  }

  /**
   * Where the target is on screen. A pin can be anywhere, also outside the
   * visible part of the element: a position is a part of that visible part.
   */
  async #targetPoint(
    box: { x: number; y: number; width: number; height: number },
    target: PanToTool.Target,
  ): Promise<{ x: number; y: number }> {
    if ("id" in target) {
      const rect = await (await this.findElement(target.id)).boundingBox();
      if (!rect) throw new Error("The target to pan to is not visible");
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    }
    return {
      x: box.x + target.x * box.width,
      y: box.y + target.y * box.height,
    };
  }

  /**
   * The first of the points where the element is on top, to start a drag from.
   * A drag that starts on something that covers the element, such as a search
   * box over a map, would not move it.
   */
  async #dragStart(
    id: number,
    points: { x: number; y: number }[],
  ): Promise<{ x: number; y: number }> {
    const element = await this.findElement(id);
    const box = await element.boundingBox();
    if (!box) throw new Error(`Element ${id} is not visible`);
    // Points are measured from the element, as it can be inside a frame. The
    // element can be a layer of the map, next to the layers that are dragged:
    // the map is then the outermost parent that has the same box.
    const isOnTop = (await element.evaluateHandle(
      "(element, { x, y }) => { const rect = element.getBoundingClientRect(); const hit = element.getRootNode().elementFromPoint(rect.left + x, rect.top + y); let map = element; for (let parent = map.parentElement; parent && parent !== element.ownerDocument.body; parent = parent.parentElement) { const outer = parent.getBoundingClientRect(); if (Math.abs(outer.left - rect.left) > 1 || Math.abs(outer.top - rect.top) > 1 || Math.abs(outer.width - rect.width) > 1 || Math.abs(outer.height - rect.height) > 1) break; map = parent; } return map.contains(hit); }",
    )) as JSHandle<(target: unknown, at: { x: number; y: number }) => boolean>;
    try {
      for (const point of points) {
        const onTop = await element.evaluate(
          (target, [fn, at]) => fn(target, at),
          [isOnTop, { x: point.x - box.x, y: point.y - box.y }] as const,
        );
        if (onTop) return point;
      }
    } finally {
      await isOnTop.dispose();
    }
    throw new Error(
      `Something covers element ${id} where it would be dragged to bring the target to its center. Pan element ${id} in a direction to bring the target closer to its center first.`,
    );
  }

  async #viewport(): Promise<{ width: number; height: number }> {
    return (
      this.page.viewportSize() ??
      (await this.page.evaluate<{ width: number; height: number }>(
        "({ width: innerWidth, height: innerHeight })",
      ))
    );
  }

  /** The part of the element that is on screen, in page viewport coordinates. */
  async #visibleBox(
    id: number,
    scroll = true,
  ): Promise<{ x: number; y: number; width: number; height: number }> {
    const element = await this.findElement(id);
    if (scroll) await this.#scrollElementIfNeeded(element);
    const box = await element.boundingBox();
    if (!box) throw new Error(`Element ${id} is not visible`);
    const viewport = await this.#viewport();
    const x = Math.max(box.x, 0);
    const y = Math.max(box.y, 0);
    const width = Math.min(box.x + box.width, viewport.width) - x;
    const height = Math.min(box.y + box.height, viewport.height) - y;
    if (width <= 0 || height <= 0) throw new Error("Map has no visible area");
    return { x, y, width, height };
  }

  @span("driver.screenshot", BaseDriver.spanAttrs)
  async screenshot(): Promise<string> {
    return retry(RETRY_OPTIONS, async () => {
      const buffer = await this.page.screenshot({
        fullPage: this.fullPageScreenshot,
      });
      return buffer.toString("base64");
    });
  }

  @span("driver.element_screenshot", BaseDriver.spanAttrs)
  override async elementScreenshot(id: number): Promise<string> {
    const element = await this.findElement(id);
    const buffer = await element.screenshot();
    return buffer.toString("base64");
  }

  @span("driver.title", BaseDriver.spanAttrs)
  async title(): Promise<string> {
    return retry(RETRY_OPTIONS, () => this.page.title());
  }

  @span("driver.type", BaseDriver.spanAttrs)
  @stateful
  async type(id: number, text: string): Promise<void> {
    const element = await this.findElement(id);
    await this.#scrollElementIfNeeded(element);
    await element.fill(text);
  }

  @span("driver.upload", BaseDriver.spanAttrs)
  @stateful
  async upload(id: number, paths: string[]): Promise<void> {
    const element = await this.findElement(id);
    const [fileChooser] = await Promise.all([
      this.page.waitForEvent("filechooser", { timeout: 5000 }),
      element.click({ force: true }),
    ]);
    await fileChooser.setFiles(paths);
  }

  @span("driver.url", BaseDriver.spanAttrs)
  url(): Promise<string> {
    return retry(RETRY_OPTIONS, async () => this.page.url());
  }

  @span("driver.app", BaseDriver.spanAttrs)
  async app(): Promise<AppId> {
    return AppId.parse(this.page.url());
  }

  @span("driver.find_element", BaseDriver.spanAttrs)
  async findElement(id: number): Promise<Locator> {
    const tree = await this.getAccessibilityTree();
    const accessibilityElement = await tree.elementById(id);

    // Get frame reference (default to main frame)
    const frame = (accessibilityElement.frame ||
      this.page.mainFrame()) as Frame;

    const backendNodeId = accessibilityElement.backendNodeId!;

    // OOPIF elements live in a separate renderer process — the main CDP session
    // cannot resolve their backendNodeIds. Use a per-frame session instead.
    const isOopif = frame !== this.page.mainFrame() && this.isOopifFrame(frame);
    const session = isOopif
      ? await this.page.context().newCDPSession(frame)
      : this.client;

    try {
      // Beware!
      await session.send("DOM.enable");
      await session.send("DOM.getFlattenedDocument");
      const nodeIds = await session.send(
        "DOM.pushNodesByBackendIdsToFrontend",
        {
          backendNodeIds: [backendNodeId],
        },
      );
      const nodeId = nodeIds.nodeIds[0];
      ensure(nodeId);
      await session.send("DOM.setAttributeValue", {
        nodeId,
        name: "data-alumnium-id",
        value: String(backendNodeId),
      });
    } finally {
      if (isOopif) await session.detach();
    }

    // TODO: We need to remove the attribute after we are done with the element,
    // but Playwright locator is lazy and we cannot guarantee when it is safe to do so.
    return frame.locator(`css=[data-alumnium-id='${backendNodeId}']`);
  }

  async #scrollElementIfNeeded(element: Locator): Promise<void> {
    try {
      logger.debug(`Attempting to hover over element`);
      await element.hover({ trial: true, timeout: 200 });
    } catch (error) {
      logger.debug(error instanceof Error ? error.message : String(error));
      logger.debug(`Hover failed, scrolling into view instead`);
      await this.#scrollElementIntoCenter(element);
    }
  }

  async #scrollElementIntoCenter(element: Locator): Promise<void> {
    await element.evaluate((el: HTMLElement) => {
      el.scrollIntoView({ block: "center", behavior: "instant" });
    });
  }

  private isOopifFrame(frame: Frame): boolean {
    return this.oopifFrames.has(frame);
  }

  // Build frameId -> backendNodeId map for all non-main frames so nodes can be
  // stitched back to their parent <iframe> element in the merged tree.
  private async buildFrameOwnerMap(
    frameInfo: CDPFrameInfo,
    mainFrameId: string,
  ): Promise<Map<string, number>> {
    const map: Map<string, number> = new Map();
    await this.client.send("DOM.enable");

    const walk = async (fi: CDPFrameInfo) => {
      if (fi.frame.id !== mainFrameId) {
        try {
          const owner = await this.client.send("DOM.getFrameOwner", {
            frameId: fi.frame.id,
          });
          map.set(fi.frame.id, owner.backendNodeId);
          logger.debug(
            `Frame ${fi.frame.id.slice(0, 20)}... owned by iframe backendNodeId=${owner.backendNodeId}`,
          );
        } catch (error) {
          logger.debug(
            `Could not get frame owner for ${fi.frame.id.slice(0, 20)}...: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      for (const child of fi.childFrames || []) await walk(child);
    };
    await walk(frameInfo);

    // OOPIFs: their <iframe> element lives in the main DOM, so the main session resolves it fine.
    for (const oopifFrameId of this.oopifFrameIds.keys()) {
      try {
        const owner = await this.client.send("DOM.getFrameOwner", {
          frameId: oopifFrameId,
        });
        map.set(oopifFrameId, owner.backendNodeId);
        logger.debug(
          `OOPIF ${oopifFrameId.slice(0, 20)}... owned by iframe backendNodeId=${owner.backendNodeId}`,
        );
      } catch (error) {
        logger.debug(
          `Could not get frame owner for OOPIF ${oopifFrameId.slice(0, 20)}...: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return map;
  }

  // Build frameId -> Playwright Frame map for same-origin and OOPIF frames.
  private async buildPlaywrightFrameMap(
    frameTree: CDPFrameTree,
  ): Promise<Map<string, Frame>> {
    const map: Map<string, Frame> = new Map();
    this.mapFrameTree(frameTree.frameTree, this.page.mainFrame(), map);

    // OOPIFs are absent from Page.getFrameTree, so URL matching won't work.
    // Open a per-frame CDP session and compare root frame ids.
    const unmappedOopifs = new Set(
      [...this.oopifFrameIds.keys()].filter((id) => !map.has(id)),
    );
    if (unmappedOopifs.size > 0) {
      for (const playwrightFrame of this.page.frames()) {
        if (playwrightFrame === this.page.mainFrame()) continue;
        if ([...map.values()].includes(playwrightFrame)) continue;

        let frameSession: CDPSession | undefined;
        try {
          frameSession = await this.page
            .context()
            .newCDPSession(playwrightFrame);
          const ft = (await frameSession.send(
            "Page.getFrameTree",
          )) as CDPFrameTree;

          const rootFrameId = ft.frameTree.frame.id;
          if (unmappedOopifs.has(rootFrameId)) {
            map.set(rootFrameId, playwrightFrame);
            this.oopifFrames.add(playwrightFrame);
            unmappedOopifs.delete(rootFrameId);
            logger.debug(
              `Mapped OOPIF ${rootFrameId.slice(0, 20)}... to Playwright frame`,
            );
          }
        } catch {
          // frame may have been destroyed
        } finally {
          await frameSession?.detach().catch(() => undefined);
        }
      }
    }

    return map;
  }

  // Pair CDP and Playwright frames by tree position rather than by URL alone:
  // iframes written with document.write (e.g. ad slots) inherit their parent's
  // URL, and must never be mapped onto the main frame or a sibling.
  private mapFrameTree(
    frameInfo: CDPFrameInfo,
    playwrightFrame: Frame,
    map: Map<string, Frame>,
  ): void {
    map.set(frameInfo.frame.id, playwrightFrame);

    const unmatched = [...(frameInfo.childFrames || [])];
    const pending = playwrightFrame.childFrames();
    const take = (matches: (child: CDPFrameInfo, frame: Frame) => boolean) => {
      for (const frame of [...pending]) {
        const index = unmatched.findIndex((child) => matches(child, frame));
        if (index === -1) continue;
        const [child] = unmatched.splice(index, 1);
        pending.splice(pending.indexOf(frame), 1);
        this.mapFrameTree(child!, frame, map);
      }
    };
    take(
      (child, frame) =>
        child.frame.url === frame.url() &&
        (child.frame.name || "") === frame.name(),
    );
    take((child, frame) => child.frame.url === frame.url());
  }

  // Namespace and append a frame's nodes into allNodes to prevent id collisions.
  private mergeFrameNodes(
    nodes: CDPNode[],
    frameId: string,
    frameToIframeMap: Map<string, number>,
    playwrightFrame: Frame,
    frameIndex: number,
    allNodes: CDPNode[],
  ): void {
    const prefix = `f${frameIndex}:`;
    for (const node of nodes) {
      node.nodeId = prefix + node.nodeId;
      if (node.parentId != null) node.parentId = prefix + node.parentId;
      if (node.childIds) node.childIds = node.childIds.map((id) => prefix + id);
      node._frame = playwrightFrame;
      if (node.parentId === undefined && frameToIframeMap.has(frameId)) {
        node._parent_iframe_backend_node_id = frameToIframeMap.get(frameId);
      }
      allNodes.push(node);
    }
  }

  @span("driver.execute_script", BaseDriver.spanAttrs)
  @stateful
  async executeScript(script: string): Promise<void> {
    logger.debug("Executing script: {script}", { script });
    await this.page.evaluate(script);
  }

  @span("driver.print_to_pdf", BaseDriver.spanAttrs)
  async printToPdf(filepath: string): Promise<void> {
    await this.page.pdf({ path: filepath });
  }

  @span("driver.switch_to_next_tab", BaseDriver.spanAttrs)
  async switchToNextTab(): Promise<void> {
    await this.page.waitForTimeout(100).catch(() => undefined);
    const pages = this.openTabs();
    if (pages.length <= 1) {
      return; // Only one tab, nothing to switch
    }

    const currentIndex = pages.indexOf(this.page);
    const nextIndex = (currentIndex + 1) % pages.length; // Wrap to first

    await this.switchToTab(pages[nextIndex]);
  }

  @span("driver.switch_to_previous_tab", BaseDriver.spanAttrs)
  async switchToPreviousTab(): Promise<void> {
    await this.page.waitForTimeout(100).catch(() => undefined);
    const pages = this.openTabs();
    if (pages.length <= 1) {
      return; // Only one tab, nothing to switch
    }

    const currentIndex = pages.indexOf(this.page);
    const prevIndex = (currentIndex - 1 + pages.length) % pages.length; // Wrap to last

    await this.switchToTab(pages[prevIndex]);
  }

  @stateful("switchToTab")
  private async switchToTab(page: Page | undefined): Promise<void> {
    if (!page) return;
    await this.activatePage(page);
    await this.page.waitForLoadState();
  }

  private async activatePage(page: Page): Promise<void> {
    await this.cdpReady;
    if (page !== this.page) this.#previousPage = this.page;
    this.page = page;
    this.trackPage(page);
    this.resetAccessibilityTree();
    this.cdpReady = this.initCDPSession();
    await this.cdpReady;
  }

  private openTabs(): Page[] {
    return this.page
      .context()
      .pages()
      .filter((page) => !page.isClosed());
  }

  @span("driver.wait", BaseDriver.spanAttrs)
  @stateful
  async wait(seconds: number): Promise<void> {
    const clampedSeconds = Math.max(1, Math.min(30, seconds));
    logger.debug("Waiting for {clampedSeconds} seconds", {
      seconds: clampedSeconds,
    });

    await new Promise((resolve) => setTimeout(resolve, clampedSeconds * 1000));
  }

  @span("driver.wait_for_selector", BaseDriver.spanAttrs)
  @stateful
  async waitForSelector(selector: string, timeout?: number): Promise<void> {
    const timeoutMs = (timeout ?? 10) * 1000;
    logger.debug(
      "Waiting for selector {selector} with timeout {timeoutMs} ms",
      { selector, timeoutMs },
    );

    await this.page.waitForSelector(selector, {
      state: "visible",
      timeout: timeoutMs,
    });
  }

  @stateful
  async grantPermissions(permissions: string[]): Promise<void> {
    await this.page.context().grantPermissions(permissions);
  }

  async checkNavigationPolicy(url?: string): Promise<void> {
    const currentUrl = url ?? (await this.url());
    this.navigationPolicy.check(currentUrl);
  }

  @span("driver.wait_for_page_to_load", BaseDriver.spanAttrs)
  private async waitForPageToLoad(): Promise<void> {
    return retry(RETRY_OPTIONS, async () => {
      await this.cdpReady;
      logger.debug("Waiting for page to finish loading:");
      const result = await waitForPageStability(() =>
        this.page.evaluate(WAITER_SNAPSHOT_SCRIPT),
      );
      if (!result.loaded) {
        logger.debug(
          `  <- Timed out waiting for page to load; pending requests: ${result.pending.join(", ")}`,
        );
      } else {
        logger.debug("  <- Page finished loading");
      }
    });
  }

  private async synchronizeState(action: () => Promise<void>): Promise<void> {
    await this.autoswitchToNewTabAction(action);
    await this.downloads.wait();
  }

  private async autoswitchToNewTabAction(
    action: () => Promise<void>,
  ): Promise<void> {
    if (!this.autoswitchToNewTab) {
      await action();
      return;
    }

    await this.cdpReady;
    const context = this.page.context();
    const newTabAction: NewTabAction = { announced: false, pages: [] };
    this.newTabAction = newTabAction;
    try {
      await action();
      if (!newTabAction.pages.length)
        await new Promise((resolve) => setTimeout(resolve, NEW_TAB_DELAY));

      let newPage = newTabAction.pages.findLast((page) => !page.isClosed());
      if (!newPage && newTabAction.announced) {
        newPage = await this.waitForAnnouncedTab(context, newTabAction);
      }
      if (!newPage) return;

      logger.debug(`Auto-switching to new tab: ${newPage.url()}`);
      await this.activatePage(newPage);
    } finally {
      if (this.newTabAction === newTabAction) this.newTabAction = undefined;
    }
  }

  private async waitForAnnouncedTab(
    context: BrowserContext,
    action: NewTabAction,
  ): Promise<Page | undefined> {
    const deadline = Date.now() + this.newTabTimeout;
    while (Date.now() < deadline) {
      const page = await context
        .waitForEvent("page", {
          timeout: Math.max(1, Math.min(100, deadline - Date.now())),
        })
        .catch(() => undefined);
      if (page) return page;
      const captured = action.pages.findLast(
        (candidate) => !candidate.isClosed(),
      );
      if (captured) return captured;
    }
  }

  private getAllFrameIds(frameInfo: CDPFrameInfo): string[] {
    const frameIds: string[] = [frameInfo.frame.id];
    for (const child of frameInfo.childFrames || []) {
      frameIds.push(...this.getAllFrameIds(child));
    }
    return frameIds;
  }

  private async getFrameNodes(
    frameId: string,
    _playwrightFrame: Frame,
  ): Promise<CDPNode[]> {
    let nodes: CDPNode[];
    try {
      const response = (await this.client.send("Accessibility.getFullAXTree", {
        frameId,
      })) as { nodes: CDPNode[] };
      nodes = response.nodes || [];
      logger.debug(
        `  -> Frame ${frameId.slice(0, 20)}...: ${nodes.length} nodes`,
      );
    } catch (error) {
      logger.debug(
        `  -> Frame ${frameId.slice(0, 20)}...: failed (${error instanceof Error ? error.message : String(error)})`,
      );
      return [];
    }

    return nodes;
  }

  private async getOopifNodes(
    frameId: string,
    playwrightFrame: Frame,
  ): Promise<CDPNode[]> {
    let frameSession: CDPSession | undefined;
    try {
      // OOPIFs run in a separate renderer process — open a per-frame CDP session
      // scoped to that target, then call getFullAXTree without a frameId parameter.
      frameSession = await this.page.context().newCDPSession(playwrightFrame);
      const response = (await frameSession.send(
        "Accessibility.getFullAXTree",
        {},
      )) as { nodes: CDPNode[] };
      const nodes = response.nodes || [];
      logger.debug(
        `  -> OOPIF ${frameId.slice(0, 20)}...: got ${nodes.length} nodes`,
      );

      return nodes;
    } catch (oopifError) {
      logger.debug(
        `  -> OOPIF ${frameId.slice(0, 20)}...: failed (${oopifError instanceof Error ? oopifError.message : String(oopifError)})`,
      );
      return [];
    } finally {
      await frameSession?.detach().catch(() => undefined);
    }
  }

  //#region Dev

  protected override async devDrillProbeTree(
    tree: BaseAccessibilityTree,
    rawId: number,
  ): Promise<number> {
    let accessibilityElement;
    try {
      accessibilityElement = await tree.elementById(rawId);
    } catch (error) {
      throw new TreeDevDrillError("resolve", error);
    }

    const backendNodeId = accessibilityElement.backendNodeId;
    if (backendNodeId === undefined) {
      throw new TreeDevDrillError(
        "resolve",
        new Error(`Element with raw_id=${rawId} has no backend node ID`),
      );
    }

    const frame = (accessibilityElement.frame ??
      this.page.mainFrame()) as Frame;
    const isOopif = frame !== this.page.mainFrame() && this.isOopifFrame(frame);
    let session: CDPSession;
    try {
      session = isOopif
        ? await this.page.context().newCDPSession(frame)
        : this.client;
    } catch (error) {
      throw new TreeDevDrillError("resolve", error, backendNodeId);
    }

    const attribute = "data-alumnium-drill";
    let nodeId: number | undefined;
    let set = false;
    let failure: unknown;
    try {
      try {
        await session.send("DOM.enable");
        await session.send("DOM.getFlattenedDocument");
        const response = await session.send(
          "DOM.pushNodesByBackendIdsToFrontend",
          { backendNodeIds: [backendNodeId] },
        );
        nodeId = response.nodeIds[0];
        if (!nodeId) {
          throw new Error(
            `No frontend node for backend node ID ${backendNodeId}`,
          );
        }
      } catch (error) {
        throw new TreeDevDrillError("resolve", error, backendNodeId);
      }

      try {
        await session.send("DOM.setAttributeValue", {
          nodeId,
          name: attribute,
          value: crypto.randomUUID(),
        });
        set = true;
      } catch (error) {
        throw new TreeDevDrillError("probe", error, backendNodeId);
      }
    } catch (error) {
      failure = error;
    } finally {
      if (set && nodeId) {
        try {
          await session.send("DOM.removeAttribute", {
            nodeId,
            name: attribute,
          });
        } catch (error) {
          failure ??= new TreeDevDrillError("probe", error, backendNodeId);
        }
      }
      if (isOopif) {
        try {
          await session.detach();
        } catch (error) {
          failure ??= new TreeDevDrillError("resolve", error, backendNodeId);
        }
      }
    }

    if (failure) throw failure;
    return backendNodeId;
  }

  //#endregion
}
