import { lit } from "smollit";
import {
  type AccessibilityElement,
  AppId,
  type BaseAccessibilityTree,
  BaseDriver,
  ClickTool,
  type Driver,
  type Keys,
  PressKeyTool,
  ScrollTool,
  ScrollInDirectionTool,
  scrollPoints,
  sleep,
  Telemetry,
  type ToolClass,
  TreeDevDrillError,
  TypeTool,
} from "@alumnium/core/internal";
import { MaestroAccessibilityTree } from "../accessibility/MaestroAccessibilityTree.ts";
import { MaestroSession } from "./MaestroSession.ts";

const { tracer, logger } = Telemetry.get(import.meta.url);
const { span } = tracer.dec();
const stateful = BaseDriver.stateful;

export class MaestroDriver extends BaseDriver<never> {
  public kind = "maestro" as const;

  get platform(): Driver.MobileOs {
    return this.session.os;
  }

  public supportedTools: Set<ToolClass> = new Set([
    ClickTool,
    PressKeyTool,
    ScrollTool,
    ScrollInDirectionTool,
    TypeTool,
  ]);

  public delay: number = 0;
  public hideKeyboardAfterTyping: boolean = false;

  readonly session: MaestroSession;

  constructor(session: MaestroSession) {
    super();
    this.session = session;
  }

  @span("driver.fetch_accessibility_tree", BaseDriver.spanAttrs)
  protected async fetchAccessibilityTree(): Promise<BaseAccessibilityTree> {
    if (this.delay > 0) await sleep(this.delay * 1000);
    const hierarchy = await this.session.inspectScreen();
    return new MaestroAccessibilityTree(hierarchy);
  }

  @span("driver.click", BaseDriver.spanAttrs)
  @stateful
  async click(id: number): Promise<void> {
    const { x, y } = await this.#pointOf(id);
    await this.session.run(lit`
      - tapOn:
          point: "${x},${y}"
    `);
  }

  @span("driver.type", BaseDriver.spanAttrs)
  @stateful
  async type(id: number, text: string): Promise<void> {
    const { x, y } = await this.#pointOf(id);
    await this.session.run(lit`
      - tapOn:
          point: "${x},${y}"
      - inputText: ${JSON.stringify(text)}
    `);

    if (this.hideKeyboardAfterTyping && (await this.#keyboardShown())) {
      await this.session.run("- hideKeyboard");
    }
  }

  @span("driver.press_key", BaseDriver.spanAttrs)
  @stateful
  async pressKey(key: Keys.Key): Promise<void> {
    await this.session.run(`- pressKey: ${key}`);
  }

  @span("driver.back", BaseDriver.spanAttrs)
  @stateful
  async back(): Promise<void> {
    await this.session.run("- back");
  }

  @span("driver.visit", BaseDriver.spanAttrs)
  @stateful
  async visit(url: string): Promise<void> {
    await this.session.run(`- openLink: ${JSON.stringify(url)}`);
  }

  @span("driver.screenshot", BaseDriver.spanAttrs)
  screenshot(): Promise<string> {
    return this.session.screenshot();
  }

  @span("driver.scroll_to", BaseDriver.spanAttrs)
  @stateful
  async scrollTo(id: number): Promise<void> {
    const tree =
      (await this.getAccessibilityTree()) as MaestroAccessibilityTree;
    const selector = await tree.selectorFor(id);
    try {
      await this.session.run(lit`
        - scrollUntilVisible:
            element: ${JSON.stringify(selector)}
            timeout: 20000
      `);
    } finally {
      this.resetAccessibilityTree();
    }
  }

  async panInDirection(): Promise<void> {
    throw new Error("Panning in direction is not supported for this driver");
  }

  async zoom(): Promise<void> {
    throw new Error("Zooming is not supported for this driver");
  }

  @span("driver.scroll_in_direction", BaseDriver.spanAttrs)
  @stateful
  async scrollInDirection(
    id: number,
    direction: ScrollInDirectionTool.Direction,
  ): Promise<void> {
    const tree =
      (await this.getAccessibilityTree()) as MaestroAccessibilityTree;
    const frame = await tree.scrollFrame(id);
    const { start, end } = scrollPoints(frame, direction);
    const command = lit`
      - swipe:
          start: "${Math.round(start.x)},${Math.round(start.y)}"
          end: "${Math.round(end.x)},${Math.round(end.y)}"
    `;
    logger.info("Scrolling {direction} within {frame}: {start} to {end}", {
      direction,
      frame,
      start,
      end,
    });
    try {
      await this.session.run(command);
    } finally {
      this.resetAccessibilityTree();
    }
  }

  @span("driver.app", BaseDriver.spanAttrs)
  async app(): Promise<AppId> {
    return AppId.parse(this.session.appId);
  }

  @span("driver.title", BaseDriver.spanAttrs)
  async title(): Promise<string> {
    return "";
  }

  @span("driver.url", BaseDriver.spanAttrs)
  async url(): Promise<string> {
    return "";
  }

  @span("driver.wait", BaseDriver.spanAttrs)
  @stateful
  async wait(seconds: number): Promise<void> {
    const clampedSeconds = Math.max(1, Math.min(30, seconds));
    await sleep(clampedSeconds * 1000);
  }

  @span("driver.set_geolocation", BaseDriver.spanAttrs)
  async setGeolocation(latitude: number, longitude: number): Promise<void> {
    await this.session.run(lit`
      - setLocation:
          latitude: ${latitude}
          longitude: ${longitude}
    `);
  }

  @span("driver.quit", BaseDriver.spanAttrs)
  async quit(): Promise<void> {
    await this.session.close();
  }

  //#region Unsupported

  /** Maestro has no programmatic access to elements. */
  @span("driver.find_element", BaseDriver.spanAttrs)
  findElement(): Promise<never> {
    throw new Error("Element handles are not supported on Maestro");
  }

  @span("driver.drag_slider", BaseDriver.spanAttrs)
  async dragSlider(): Promise<void> {
    throw new Error("Dragging slider is not supported on Maestro");
  }

  @span("driver.drag_and_drop", BaseDriver.spanAttrs)
  dragAndDrop(): Promise<void> {
    throw new Error("Dragging and dropping is not supported on Maestro");
  }

  @span("driver.execute_script", BaseDriver.spanAttrs)
  executeScript(): Promise<void> {
    throw new Error("Executing scripts is not supported on Maestro");
  }

  @span("driver.switch_to_next_tab", BaseDriver.spanAttrs)
  switchToNextTab(): Promise<void> {
    throw new Error("Tab switching not supported on Maestro");
  }

  @span("driver.switch_to_previous_tab", BaseDriver.spanAttrs)
  switchToPreviousTab(): Promise<void> {
    throw new Error("Tab switching not supported on Maestro");
  }

  @span("driver.wait_for_selector", BaseDriver.spanAttrs)
  waitForSelector(): Promise<void> {
    throw new Error("waitForSelector not supported on Maestro");
  }

  @span("driver.print_to_pdf", BaseDriver.spanAttrs)
  printToPdf(): Promise<void> {
    throw new Error("Printing to PDF not supported on Maestro");
  }

  checkNavigationPolicy(_url?: string): void {
    // Maestro drives native apps that have no URL, so there is nothing to check.
  }

  //#endregion

  //#region Dev

  /**
   * Resolves a raw id to the tap target it would produce, so the tree drill can report which ids
   * are actionable. Maestro has no locators, so the bounds string stands in for one.
   */
  protected override async devDrillProbeTree(
    tree: BaseAccessibilityTree,
    rawId: number,
  ): Promise<string> {
    let element: AccessibilityElement;
    try {
      element = await tree.elementById(rawId);
    } catch (error) {
      throw new TreeDevDrillError("resolve", error);
    }

    const bounds = element.maestroBounds;
    try {
      if (!bounds) throw new Error(`No bounds for raw_id=${rawId}`);
      const { x, y } = MaestroAccessibilityTree.centreOf(bounds);
      return `point:${x},${y}`;
    } catch (error) {
      throw new TreeDevDrillError("probe", error, bounds);
    }
  }

  //#endregion

  /**
   * On Android, Maestro's `hideKeyboard` is a Back press, which leaves the current screen when
   * no keyboard is up. So only hide a keyboard the view hierarchy actually show keyboard.
   * iOS keyboard is safe to hide even if it's not shown.
   */
  async #keyboardShown(): Promise<boolean> {
    if (this.session.os !== "android") return true;

    const hierarchy = await this.session.inspectScreen();
    const tree = new MaestroAccessibilityTree(hierarchy);
    return tree.hasResourceId("android:id/inputArea");
  }

  /** How often a tap drags its target towards the middle of the screen before giving up. */
  static readonly #REVEAL_ATTEMPTS = 3;
  /** Slow enough for the content to follow the drag and barely coast after it. */
  static readonly #REVEAL_DRAG_MS = 1500;

  /**
   * Resolves `id` to a point that a tap will reach.
   *
   * Maestro hands out coordinates, not element handles, so nothing scrolls a target into view
   * the way a Playwright or Appium click does. A target whose centre is under a floating button
   * is tapped where it is free. One that is under a tab bar or off the screen is first dragged
   * to the middle of the screen, by the distance its bounds say it is away from it.
   */
  async #pointOf(id: number): Promise<{ x: number; y: number }> {
    let tree = (await this.getAccessibilityTree()) as MaestroAccessibilityTree;
    let point = await tree.tapPoint(id);

    for (
      let attempt = 0;
      !point.reachable && attempt < MaestroDriver.#REVEAL_ATTEMPTS;
      attempt++
    ) {
      // Raw ids move when the screen scrolls, so the target has to be found again by its label.
      const signature = await tree.signatureOf(id);
      const screen = tree.screenFrame();
      if (!signature || screen.empty) break;

      // A drag longer than half the screen would start or end off it; the next attempt continues.
      const middle = screen.center;
      const reach = screen.height / 2;
      const distance = Math.round(
        Math.max(-reach, Math.min(reach, point.y - middle.y)),
      );
      if (!distance) break;

      logger.info(
        "raw_id={id} is not reachable at {x},{y}, dragging it {distance} towards the middle",
        { id, x: point.x, y: point.y, distance },
      );
      const x = Math.round(middle.x);
      try {
        await this.session.run(lit`
          - swipe:
              start: "${x},${Math.round(middle.y + distance / 2)}"
              end: "${x},${Math.round(middle.y - distance / 2)}"
              duration: ${MaestroDriver.#REVEAL_DRAG_MS}
        `);
      } finally {
        this.resetAccessibilityTree();
      }

      tree = (await this.getAccessibilityTree()) as MaestroAccessibilityTree;
      const found = tree.rawIdNear(signature, {
        x: point.x,
        y: point.y - distance,
      });
      if (found === null) {
        throw new Error(
          `Element with raw_id=${id} left the screen while scrolling it into view`,
        );
      }
      id = found;
      point = await tree.tapPoint(id);
      logger.debug(
        `raw_id=${id} is at ${point.x},${point.y} after the drag, expected y=${middle.y}`,
      );
    }

    if (!point.reachable) {
      logger.warn(
        "raw_id={id} is still not reachable, tapping its centre at {x},{y}",
        { id, x: point.x, y: point.y },
      );
    } else if (point.covered) {
      logger.info(
        "Centre of raw_id={id} is under another element, tapping {x},{y} instead",
        { id, x: point.x, y: point.y },
      );
    } else {
      logger.debug(`Resolved raw_id=${id} to point ${point.x},${point.y}`);
    }
    return { x: point.x, y: point.y };
  }
}
