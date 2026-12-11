import {
  AppId,
  BaseDriver,
  ClickTool,
  DragAndDropTool,
  DragSliderTool,
  exec,
  type Keys,
  NavigateBackTool,
  PressKeyTool,
  revealPoints,
  ScrollTool,
  ScrollInDirectionTool,
  scrollPoints,
  sleep,
  Telemetry,
  type ToolClass,
  TypeTool,
} from "@alumnium/core/internal";
import { XcodeAccessibilityTree } from "../accessibility/XcodeAccessibilityTree.ts";
import type { XcodeSession } from "./XcodeSession.ts";

const { tracer, logger } = Telemetry.get(import.meta.url);
const { span } = tracer.dec();
const stateful = BaseDriver.stateful;

export class XcodeDriver extends BaseDriver<never> {
  kind = "xcode" as const;
  platform = "ios" as const;
  supportedTools: Set<ToolClass> = new Set([
    ClickTool,
    DragAndDropTool,
    DragSliderTool,
    NavigateBackTool,
    PressKeyTool,
    ScrollTool,
    ScrollInDirectionTool,
    TypeTool,
  ]);
  delay = 0;
  readonly session: XcodeSession;

  constructor(session: XcodeSession) {
    super();
    this.session = session;
  }

  @span("driver.fetch_accessibility_tree", BaseDriver.spanAttrs)
  protected async fetchAccessibilityTree(): Promise<XcodeAccessibilityTree> {
    if (this.delay > 0) await sleep(this.delay * 1000);
    return (await this.session.capture()).tree;
  }

  @span("driver.click", BaseDriver.spanAttrs)
  @stateful
  async click(id: number): Promise<void> {
    const target = await (await this.#tree()).elementById(id);
    const { node, point } = await this.#reach(target);
    await this.#perform(`t ${point.x} ${point.y}`, node.activationBundleId);
  }

  @span("driver.type", BaseDriver.spanAttrs)
  @stateful
  async type(id: number, text: string): Promise<void> {
    const target = await (await this.#tree()).elementById(id);
    const { node, point } = await this.#reach(target, {
      preferFocused: target.attributes["focused"] === "true",
    });
    await this.#perform(`t ${point.x} ${point.y}`, node.activationBundleId);
    // XCTest types into the focused control. Delete its current value before replacing it.
    const focused = await this.#resolveNode(node, { preferFocused: true });
    const value =
      focused.value === focused.attributes["placeholderValue"]
        ? ""
        : (focused.value ?? "");

    const input = "\b".repeat(value.length) + text;
    if (input) {
      await this.#perform(`sender keyboard kbd ${this.#encodeText(input)}`);
    }
  }

  @span("driver.press_key", BaseDriver.spanAttrs)
  @stateful
  async pressKey(key: Keys.Key): Promise<void> {
    const keys: Record<Keys.Key, string> = {
      Backspace: "\b",
      Enter: "\n",
      Tab: "\t",
      Escape: "\u001b",
      Space: " ",
      // XCUIKeyboardKey arrow values (NS*ArrowFunctionKey).
      ArrowUp: "\uf700",
      ArrowDown: "\uf701",
      ArrowLeft: "\uf702",
      ArrowRight: "\uf703",
      // XCUIKeyboardKey navigation values (NS*FunctionKey).
      Home: "\uf729",
      End: "\uf72b",
      PageUp: "\uf72c",
      PageDown: "\uf72d",
    };
    await this.#perform(`sender keyboard kbd ${this.#encodeText(keys[key])}`);
  }

  @span("driver.drag_and_drop", BaseDriver.spanAttrs)
  @stateful
  async dragAndDrop(fromId: number, toId: number): Promise<void> {
    const previous = await this.#tree();
    const from = await previous.elementById(fromId);
    const to = await previous.elementById(toId);
    if (from.activationBundleId !== to.activationBundleId)
      throw new Error("Xcode cannot drag between applications");
    const fresh = (
      await this.session.capture(undefined, from.activationBundleId)
    ).tree;
    const start = fresh.resolve(from);
    const end = fresh.resolve(to);
    if (start.activationBundleId !== end.activationBundleId)
      throw new Error("Xcode cannot drag between applications");
    const a = this.#pointOf(start);
    const b = this.#pointOf(end);
    await this.#perform(
      `drag ${a.x} ${a.y} ${b.x} ${b.y}`,
      start.activationBundleId,
    );
  }

  @span("driver.drag_slider", BaseDriver.spanAttrs)
  @stateful
  async dragSlider(id: number, value: number): Promise<void> {
    if (value < 0 || value > 100)
      throw new Error("Slider value must be between 0 and 100");
    const node = await this.#resolve(id);
    if (node.type !== "Slider" || !node.frame)
      throw new Error("Xcode target must be a slider with a frame");
    const start = this.#pointOf(node);
    const end = node.frame.x + (node.frame.width * value) / 100;
    await this.#perform(
      `drag ${start.x} ${start.y} ${end} ${start.y}`,
      node.activationBundleId,
    );
  }

  @span("driver.scroll_to", BaseDriver.spanAttrs)
  @stateful
  async scrollTo(id: number): Promise<void> {
    const target = await (await this.#tree()).elementById(id);
    for (let attempt = 0; attempt < 10; attempt++) {
      const tree = (
        await this.session.capture(undefined, target.activationBundleId)
      ).tree;
      const node = tree.resolve(target);
      if (node.hitPoint) return;
      let container = node.parent;
      while (
        container &&
        !["ScrollView", "Table", "CollectionView", "Window"].includes(
          container.type,
        )
      )
        container = container.parent;
      if (!container?.frame || !node.frame)
        throw new Error(
          "Xcode cannot determine a scroll container for this element",
        );
      const frame = container.frame;
      const x = frame.x + frame.width / 2;
      const top = frame.y + frame.height * 0.25;
      const bottom = frame.y + frame.height * 0.75;
      const up = node.frame.y > frame.y + frame.height / 2;
      await this.#perform(
        `t ${x} ${up ? bottom : top} f ${x} ${up ? top : bottom} 0.3`,
        node.activationBundleId,
      );
    }
    throw new Error("Xcode element did not become hittable after scrolling");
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
    const node = await this.#resolve(id);
    if (!node.frame)
      throw new Error(
        "Xcode cannot determine a frame for the scroll container",
      );

    let frame = node.frame;
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (parent.type !== "Window" || !parent.frame) continue;
      frame = frame.intersection(parent.frame);
    }
    const { start, end } = scrollPoints(frame, direction);
    await this.#perform(
      `t ${start.x} ${start.y} f ${end.x} ${end.y} 0.3`,
      node.activationBundleId,
    );
  }

  @span("driver.back", BaseDriver.spanAttrs)
  @stateful
  async back(): Promise<void> {
    const tree = (await this.session.capture()).tree;
    const bar = tree.find((node) => node.type === "NavigationBar");
    const back = bar?.children.find(
      (node) =>
        node.type === "Button" &&
        node.hitPoint &&
        (/^back$/i.test(node.label ?? "") ||
          /^(back|back-button|backButton)$/i.test(node.identifier ?? "")),
    );
    if (!back) {
      const window = tree.find((node) => node.type === "Window");
      if (!bar || !window?.frame)
        throw new Error("Xcode could not find a navigation back button");
      // UIKit often labels Back with the previous screen's title. Use its edge gesture then.
      const frame = window.frame;
      const y = frame.y + frame.height / 2;
      await this.#perform(
        `t ${frame.x + 1} ${y} f ${frame.x + frame.width * 0.75} ${y} 0.3`,
        window.activationBundleId,
      );
      return;
    }
    const point = this.#pointOf(back);
    await this.#perform(`t ${point.x} ${point.y}`, back.activationBundleId);
  }

  @span("driver.wait", BaseDriver.spanAttrs)
  @stateful
  async wait(seconds: number): Promise<void> {
    await this.#perform(`w ${Math.max(1, Math.min(30, seconds))}`);
  }

  @span("driver.screenshot", BaseDriver.spanAttrs)
  screenshot(): Promise<string> {
    return this.session.screenshot();
  }

  @span("driver.set_geolocation", BaseDriver.spanAttrs)
  async setGeolocation(latitude: number, longitude: number): Promise<void> {
    await exec("xcrun", [
      "simctl",
      "location",
      this.session.deviceId,
      "set",
      `${latitude},${longitude}`,
    ]);
  }

  @span("driver.quit", BaseDriver.spanAttrs)
  quit(): Promise<void> {
    return this.session.close();
  }

  app(): AppId {
    return AppId.parse(this.session.appId);
  }

  title(): string {
    return "";
  }

  url(): string {
    return "";
  }

  checkNavigationPolicy(): void {}

  //#region Unsupported

  findElement(): Promise<never> {
    throw new Error("Element handles are not supported on Xcode");
  }

  visit(): Promise<void> {
    throw new Error("Opening URLs is not supported by Xcode MCP");
  }

  executeScript(): Promise<void> {
    throw new Error("Executing JavaScript is not supported on Xcode");
  }

  switchToNextTab(): Promise<void> {
    throw new Error("Tab switching is not supported on Xcode");
  }

  switchToPreviousTab(): Promise<void> {
    throw new Error("Tab switching is not supported on Xcode");
  }

  waitForSelector(): Promise<void> {
    throw new Error("CSS selectors are not supported on Xcode");
  }

  printToPdf(): Promise<void> {
    throw new Error("Printing to PDF is not supported on Xcode");
  }

  //#endregion

  async #tree(): Promise<XcodeAccessibilityTree> {
    return (await this.getAccessibilityTree()) as XcodeAccessibilityTree;
  }

  async #resolve(id: number): Promise<XcodeAccessibilityTree.Node> {
    return this.#resolveNode(await (await this.#tree()).elementById(id));
  }

  async #resolveNode(
    target: XcodeAccessibilityTree.Node,
    options?: XcodeAccessibilityTree.ResolveOptions,
  ): Promise<XcodeAccessibilityTree.Node> {
    // Activating another app can move its windows; resolve only after activation.
    return (
      await this.session.capture(undefined, target.activationBundleId)
    ).tree.resolve(target, options);
  }

  async #perform(command: string, bundleId?: string): Promise<void> {
    try {
      await this.session.capture(command, bundleId);
    } finally {
      this.resetAccessibilityTree();
    }
  }

  /** How often a tap drags its target towards the middle of the screen before giving up. */
  static readonly #REVEAL_ATTEMPTS = 3;
  /** Slow enough for the content to follow the drag and barely coast after it. */
  static readonly #REVEAL_DRAG_SECONDS = 1.5;

  /**
   * Resolves `target` in a fresh capture, to a point that a tap will reach.
   *
   * XCTest reports a hit point without regard to what is drawn over it, so nothing scrolls a
   * target into view the way a Playwright or Appium click does. A target whose hit point is
   * under a floating button is tapped where it is free. One that is under a tab bar or off the
   * screen is first dragged to the middle of the screen, by the distance it is away from it.
   */
  async #reach(
    target: XcodeAccessibilityTree.Node,
    options?: XcodeAccessibilityTree.ResolveOptions,
  ): Promise<{
    node: XcodeAccessibilityTree.Node;
    point: XcodeAccessibilityTree.Point;
  }> {
    // Activating another app can move its windows; resolve only after activation.
    let tree = (
      await this.session.capture(undefined, target.activationBundleId)
    ).tree;
    let node = tree.resolve(target, options);
    this.#pointOf(node);
    let point = tree.tapPoint(node);

    for (
      let attempt = 0;
      !point.reachable && attempt < XcodeDriver.#REVEAL_ATTEMPTS;
      attempt++
    ) {
      const drag = revealPoints(tree.screenFrame(node), point);
      if (!drag) break;

      const { start, end, distance } = drag;
      logger.info(
        "{name} is not reachable at {x},{y}, dragging it {distance} towards the middle",
        { name: node.name ?? node.type, x: point.x, y: point.y, distance },
      );
      await this.#perform(
        `t ${start.x} ${start.y} f ${end.x} ${end.y} ${XcodeDriver.#REVEAL_DRAG_SECONDS}`,
        node.activationBundleId,
      );

      tree = (await this.session.capture(undefined, node.activationBundleId))
        .tree;
      node = tree.resolve(node, options);
      this.#pointOf(node);
      point = tree.tapPoint(node);
    }

    if (!point.reachable) {
      logger.warn(
        "{name} is still not reachable, tapping its hit point at {x},{y}",
        { name: node.name ?? node.type, x: point.x, y: point.y },
      );
    } else if (point.covered) {
      logger.info(
        "Hit point of {name} is under another element, tapping {x},{y} instead",
        { name: node.name ?? node.type, x: point.x, y: point.y },
      );
    }
    return { node, point: { x: point.x, y: point.y } };
  }

  #pointOf(node: XcodeAccessibilityTree.Node): XcodeAccessibilityTree.Point {
    if (!node.hitPoint || node.attributes["enabled"] === "false") {
      throw new Error(
        `Xcode element ${node.identifier || node.label || node.type} is not hittable`,
      );
    }
    return node.hitPoint;
  }

  #encodeText(text: string): string {
    // Properly count UTF-16 characters.
    return Array.from(
      text,
      (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`,
    ).join("");
  }
}
