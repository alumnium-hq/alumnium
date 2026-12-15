import { Key as SeleniumKey } from "selenium-webdriver";
import type { Browser } from "webdriverio";
import {
  type AccessibilityElement,
  AppId,
  BaseAccessibilityTree,
  BaseDriver,
  ClickTool,
  DragAndDropTool,
  Driver,
  type Keys,
  PressKeyTool,
  Telemetry,
  type ToolClass,
  TreeDevDrillError,
  TypeTool,
} from "@alumnium/core/internal";
import { UIAutomator2AccessibilityTree } from "../accessibility/UIAutomator2AccessibilityTree.ts";
import { XCUITestAccessibilityTree } from "../accessibility/XCUITestAccessibilityTree.ts";

const { tracer, logger } = Telemetry.get(import.meta.url);
const { span } = tracer.dec();
const stateful = BaseDriver.stateful;

export class AppiumDriver extends BaseDriver<WebdriverIO.Element> {
  kind = "appium" as const;
  platform: Driver.MobileOs;

  private driver: Browser;

  public supportedTools: Set<ToolClass> = new Set([
    ClickTool,
    DragAndDropTool,
    PressKeyTool,
    TypeTool,
  ]);
  public autoswitchContexts: boolean = true;
  public delay: number = 0;
  public doubleFetchPageSource: boolean = false;
  public hideKeyboardAfterTyping: boolean = false;

  constructor(driver: Browser) {
    super();
    this.driver = driver;
    this.platform =
      this.driver.capabilities.platformName?.toLowerCase() === "android"
        ? "android"
        : "ios";
  }

  @span("driver.fetch_accessibility_tree", BaseDriver.spanAttrs)
  protected async fetchAccessibilityTree(): Promise<BaseAccessibilityTree> {
    await this.ensureNativeAppContext();
    if (this.delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delay * 1000));
    }
    // Hacky workaround for cloud providers reporting stale page source.
    // Intentionally fetch and discard the page source to refresh internal state.
    if (this.doubleFetchPageSource) {
      await this.driver.getPageSource();
    }

    const xmlString = await this.driver.getPageSource();
    if (this.platform === "android") {
      return new UIAutomator2AccessibilityTree(xmlString);
    } else {
      return new XCUITestAccessibilityTree(xmlString);
    }
  }

  @span("driver.click", BaseDriver.spanAttrs)
  @stateful
  async click(id: number): Promise<void> {
    await this.ensureNativeAppContext();
    const element = await this.findElement(id);
    await this.scrollIntoView(element);
    await element.click();
  }

  @span("driver.drag_slider", BaseDriver.spanAttrs)
  async dragSlider(): Promise<void> {
    throw new Error("Dragging slider is not supported for this driver");
  }

  @span("driver.drag_and_drop", BaseDriver.spanAttrs)
  @stateful
  async dragAndDrop(fromId: number, toId: number): Promise<void> {
    await this.ensureNativeAppContext();
    const fromElement = await this.findElement(fromId);
    const toElement = await this.findElement(toId);
    await this.scrollIntoView(fromElement);
    await fromElement.dragAndDrop(toElement);
  }

  @span("driver.press_key", BaseDriver.spanAttrs)
  @stateful
  async pressKey(key: Keys.Key): Promise<void> {
    await this.ensureNativeAppContext();
    const keyMap: Record<Keys.Key, string> = {
      Backspace: SeleniumKey.BACK_SPACE,
      Enter: SeleniumKey.ENTER,
      Escape: SeleniumKey.ESCAPE,
      Space: SeleniumKey.SPACE,
      Tab: SeleniumKey.TAB,
      ArrowDown: SeleniumKey.ARROW_DOWN,
      ArrowUp: SeleniumKey.ARROW_UP,
      ArrowLeft: SeleniumKey.ARROW_LEFT,
      ArrowRight: SeleniumKey.ARROW_RIGHT,
      Home: SeleniumKey.HOME,
      End: SeleniumKey.END,
      PageUp: SeleniumKey.PAGE_UP,
      PageDown: SeleniumKey.PAGE_DOWN,
    };

    // Simulate ActionChains behavior
    await this.driver.performActions([
      {
        type: "key",
        id: "keyboard",
        actions: [
          { type: "keyDown", value: keyMap[key] },
          { type: "keyUp", value: keyMap[key] },
        ],
      },
    ]);
  }

  @span("driver.back", BaseDriver.spanAttrs)
  @stateful
  async back(): Promise<void> {
    await this.driver.back();
  }

  @span("driver.visit", BaseDriver.spanAttrs)
  @stateful
  async visit(url: string): Promise<void> {
    this.checkNavigationPolicy(url);
    await this.driver.url(url);
  }

  @span("driver.scroll_to", BaseDriver.spanAttrs)
  @stateful
  async scrollTo(id: number): Promise<void> {
    const element = await this.findElement(id);
    await this.scrollIntoView(element);
  }

  async scrollInDirection(): Promise<void> {
    throw new Error("Scrolling in direction is not supported for this driver");
  }

  async panInDirection(): Promise<void> {
    throw new Error("Panning in direction is not supported for this driver");
  }

  async panTo(): Promise<void> {
    throw new Error("Panning to a target is not supported for this driver");
  }

  async zoom(): Promise<void> {
    throw new Error("Zooming is not supported for this driver");
  }

  @span("driver.set_geolocation", BaseDriver.spanAttrs)
  async setGeolocation(latitude: number, longitude: number): Promise<void> {
    if (this.platform === "ios") {
      await this.driver.execute("mobile: setSimulatedLocation", {
        latitude,
        longitude,
      });
    } else {
      await this.driver.setGeoLocation({ latitude, longitude, altitude: 0 });
    }
  }

  @span("driver.quit", BaseDriver.spanAttrs)
  async quit(): Promise<void> {
    // WebdriverIO handles session termination automatically.
    return;
  }

  @span("driver.screenshot", BaseDriver.spanAttrs)
  async screenshot(): Promise<string> {
    return this.driver.takeScreenshot();
  }

  @span("driver.element_screenshot", BaseDriver.spanAttrs)
  override async elementScreenshot(id: number): Promise<string> {
    await this.ensureNativeAppContext();
    const element = await this.findElement(id);
    return this.driver.takeElementScreenshot(element.elementId);
  }

  @span("driver.title", BaseDriver.spanAttrs)
  async title(): Promise<string> {
    await this.ensureWebviewContext();
    try {
      return await this.driver.getTitle();
    } catch {
      return "";
    }
  }

  @span("driver.type", BaseDriver.spanAttrs)
  @stateful
  async type(id: number, text: string): Promise<void> {
    await this.ensureNativeAppContext();
    const element = await this.findElement(id);
    await this.scrollIntoView(element);
    await element.click();
    await element.setValue(text);
    if (this.hideKeyboardAfterTyping && (await this.driver.isKeyboardShown())) {
      await this.hideKeyboard();
    }
  }

  @span("driver.url", BaseDriver.spanAttrs)
  async url(): Promise<string> {
    await this.ensureWebviewContext();
    try {
      return await this.driver.getUrl();
    } catch {
      return "";
    }
  }

  /**
   * Identifies the app under test. In mobile browsers, it's the website
   * rather than the browser, so different websites don't share the cache and
   * learned lessons.
   */
  @span("driver.app", BaseDriver.spanAttrs)
  async app(): Promise<AppId> {
    const caps = this.driver.capabilities as Record<string, unknown>;
    const appId =
      caps["appPackage"] ||
      caps["bundleId"] ||
      caps["appium:appPackage"] ||
      caps["appium:bundleId"];

    if (caps["browserName"] || AppiumDriver.#BROWSER_APP_IDS.has(`${appId}`)) {
      const url = await this.url();
      if (url) return AppId.parse(url);
    }

    return AppId.parse(appId);
  }

  static readonly #BROWSER_APP_IDS = new Set([
    "com.apple.mobilesafari",
    "com.android.chrome",
  ]);

  @span("driver.find_element", BaseDriver.spanAttrs)
  async findElement(id: number): Promise<WebdriverIO.Element> {
    const tree = await this.getAccessibilityTree();
    const element = await tree.elementById(id);
    const locator = this.#elementLocator(element);
    const index = element.index ?? 0;
    logger.debug(`Finding element by locator: ${locator} (index ${index})`);
    if (!index) {
      return this.driver.$(locator).getElement();
    }

    // Multiple elements match the locator, pick the one from the tree
    const elements = await this.driver.$$(locator).getElements();
    const match = elements[index];
    if (!match) {
      throw new Error(
        `No element found by locator: ${locator} at index ${index}, found ${elements.length} elements`,
      );
    }
    return match;
  }

  @span("driver.execute_script", BaseDriver.spanAttrs)
  @stateful
  async executeScript(script: string): Promise<void> {
    await this.ensureWebviewContext();
    await this.driver.execute(script);
  }

  @span("driver.switch_to_next_tab", BaseDriver.spanAttrs)
  async switchToNextTab(): Promise<void> {
    throw new Error("Tab switching not supported for this driver");
  }

  @span("driver.switch_to_previous_tab", BaseDriver.spanAttrs)
  async switchToPreviousTab(): Promise<void> {
    throw new Error("Tab switching not supported for this driver");
  }

  @span("driver.wait", BaseDriver.spanAttrs)
  @stateful
  async wait(seconds: number): Promise<void> {
    const clampedSeconds = Math.max(1, Math.min(30, seconds));
    await new Promise((resolve) => setTimeout(resolve, clampedSeconds * 1000));
  }

  @span("driver.wait_for_selector", BaseDriver.spanAttrs)
  async waitForSelector(): Promise<void> {
    throw new Error("waitForSelector not supported for this driver");
  }

  @span("driver.print_to_pdf", BaseDriver.spanAttrs)
  async printToPdf(): Promise<void> {
    throw new Error("Printing to PDF not supported for this driver");
  }

  checkNavigationPolicy(_url?: string): void {
    // Appium doesn't expose URL in native context, so we can't check navigation policy here.
    // No-op until we figure out fast and reliable way to switch to webview context.
  }

  private async ensureNativeAppContext(): Promise<void> {
    if (!this.autoswitchContexts) {
      return;
    }

    const currentContext = (await this.driver.getAppiumContext()) as string;
    if (currentContext !== "NATIVE_APP") {
      await this.driver.switchContext("NATIVE_APP");
    }
  }

  private async ensureWebviewContext(): Promise<void> {
    if (!this.autoswitchContexts) {
      return;
    }

    const contexts = (await this.driver.getAppiumContexts()) as string[];
    for (const context of contexts.reverse()) {
      if (context.includes("WEBVIEW")) {
        await this.driver.switchContext(context);
        return;
      }
    }
  }

  private async hideKeyboard(): Promise<void> {
    if (this.platform === "android") {
      await this.driver.hideKeyboard();
    } else {
      // Tap to the top left corner of the keyboard to dismiss it
      const keyboard = this.driver.$(
        "-ios predicate string:type == 'XCUIElementTypeKeyboard'",
      );
      const { width, height } = await keyboard.getSize();
      await keyboard.click({
        x: -Math.ceil(width / 2),
        y: -Math.ceil(height / 2),
      });
    }
  }

  private async scrollIntoView(element: WebdriverIO.Element): Promise<void> {
    if (this.platform === "android") {
      await element.scrollIntoView();
    } else {
      await this.driver.execute("mobile: scrollToElement", {
        elementId: element.elementId,
      });
    }
  }

  #elementLocator(element: AccessibilityElement): string {
    if (this.platform === "ios") {
      // Use iOS Predicate locators for XCUITest

      let predicate = `type == "${element.type}"`;

      const props: Record<string, string> = {};
      if (element.name) props.name = element.name;
      if (element.value) props.value = element.value;
      if (element.label) props.label = element.label;

      if (Object.keys(props).length) {
        predicate += ` AND ${Object.entries(props)
          .map(([key, value]) => `${key} == "${value}"`)
          .join(" AND ")}`;
      }

      return `-ios predicate string:${predicate}`;
    }

    // Use XPath for UIAutomator2

    let xpath = `//${element.type}`;
    const props: Record<string, string> = {};
    if (element.androidResourceId)
      props["resource-id"] = element.androidResourceId;
    if (element.androidBounds) props.bounds = element.androidBounds;
    if (Object.keys(props).length) {
      xpath += `[${Object.entries(props)
        .map(([key, value]) => `@${key}="${value}"`)
        .join(" and ")}]`;
    }
    return xpath;
  }

  //#region Dev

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

    const locator = this.#elementLocator(element);
    try {
      const index = element.index ?? 0;
      const exists = index
        ? (await this.driver.$$(locator).getElements()).length > index
        : await this.driver.$(locator).isExisting();
      if (!exists)
        throw new Error(
          `No element found by locator: ${locator} at index ${index}`,
        );
      return locator;
    } catch (error) {
      throw new TreeDevDrillError("probe", error, locator);
    }
  }

  //#endregion
}
