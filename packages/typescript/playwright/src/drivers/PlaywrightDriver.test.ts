import { EventEmitter } from "node:events";
import type {
  BrowserContext,
  CDPSession,
  Locator,
  Page,
} from "playwright-core";
import { describe, expect, it, vi } from "vitest";
import {
  type BaseAccessibilityTree,
  TreeDevDrillError,
  ZoomTool,
} from "@alumnium/core/internal";
import { TestTreeFactory } from "../../../core/src/drivers/__factories__/TestTreeFactory.ts";
import { PlaywrightDriver } from "./PlaywrightDriver.ts";

describe("PlaywrightDriver", () => {
  it("reuses CDP sessions across switches and close", async () => {
    const sessions = new Map<Page, ReturnType<typeof session>>();
    const pages: Page[] = [];
    const context = Object.assign(new EventEmitter(), {
      addInitScript: vi.fn(async () => undefined),
      newCDPSession: vi.fn(async (page: Page) => {
        const client = session();
        sessions.set(page, client);
        return client as CDPSession;
      }),
      pages: () => pages,
    }) as unknown as BrowserContext & EventEmitter;
    function page(): Page & EventEmitter {
      let closed = false;
      const tab = Object.assign(new EventEmitter(), {
        context: () => context,
        frames: () => [],
        isClosed: () => closed,
        waitForTimeout: vi.fn(async () => undefined),
        waitForLoadState: vi.fn(async () => undefined),
        url: () => "https://example.com",
        close: async () => {
          closed = true;
          tab.emit("close");
        },
      }) as unknown as Page & EventEmitter;
      pages.push(tab);
      return tab;
    }
    function session() {
      return Object.assign(new EventEmitter(), {
        send: vi.fn(async () => ({})),
        detach: vi.fn(async () => undefined),
      });
    }
    const first = page();
    const driver = new PlaywrightDriver(first);
    const second = page();
    context.emit("page", second);
    await driver.switchToNextTab();
    expect(driver.page).toBe(second);
    await driver.switchToPreviousTab();
    expect(driver.page).toBe(first);
    await driver.switchToNextTab();
    expect(context.newCDPSession).toHaveBeenCalledTimes(2);
    await second.close();
    await vi.waitFor(() => expect(driver.page).toBe(first));
    expect(sessions.get(second)!.detach).toHaveBeenCalledOnce();
  });

  it("waits for CDP initialization before closing the page", async () => {
    const initScript = Promise.withResolvers<void>();
    const frame = {};
    const session = {
      send: vi.fn(async () => ({})),
      on: vi.fn(),
      detach: vi.fn(),
    };
    const close = vi.fn(async () => undefined);
    const page = {
      on: vi.fn(),
      context: () => ({
        addInitScript: vi.fn(() => initScript.promise),
        newCDPSession: vi.fn(async () => session),
        on: vi.fn(),
      }),
      mainFrame: () => frame,
      frames: () => [frame],
      close,
    };
    const driver = new PlaywrightDriver(page as unknown as Page);

    const quitting = driver.quit();
    await Promise.resolve();
    expect(close).not.toHaveBeenCalled();

    initScript.resolve();
    await quitting;
    expect(close).toHaveBeenCalledOnce();
  });

  it("waits for a page only after CDP announces a new tab", async () => {
    let onPage: (page: Page) => void = () => {};
    let onWindowOpen: () => void = () => {};
    const session = {
      send: vi.fn(async () => ({})),
      on: vi.fn((event: string, listener: () => void) => {
        if (event === "Page.windowOpen") onWindowOpen = listener;
      }),
      detach: vi.fn(),
    };
    const context = {
      addInitScript: vi.fn(),
      newCDPSession: vi.fn(async () => session),
      on: vi.fn((event: string, listener: (page: Page) => void) => {
        if (event === "page") onPage = listener;
      }),
      waitForEvent: vi.fn(async () => {
        onPage(newPage as unknown as Page);
        throw new Error("one-shot listener missed the page event");
      }),
    };
    const frame = {};
    const initialPage = {
      on: vi.fn(),
      context: () => context,
      mainFrame: () => frame,
      frames: () => [frame],
      waitForTimeout: vi.fn(),
      isClosed: () => false,
    };
    const newPage = {
      on: vi.fn(),
      context: () => context,
      mainFrame: () => frame,
      frames: () => [frame],
      isClosed: () => false,
      url: () => "https://example.com/slow",
    };
    const element = {
      evaluateHandle: vi.fn(async () => ({ dispose: vi.fn() })),
      evaluate: vi.fn(async (_script: unknown, arg?: unknown) =>
        arg ? null : "BUTTON",
      ),
      click: vi.fn(async () => onWindowOpen()),
    };
    const driver = new ClickTestPlaywrightDriver(
      initialPage as unknown as Page,
      element as unknown as Locator,
    );

    await driver.click(1);

    expect(context.waitForEvent).toHaveBeenCalledWith("page", {
      timeout: 100,
    });
    expect(driver.page).toBe(newPage);
  });

  it("does not wait for a page when no tab is announced", async () => {
    const session = {
      send: vi.fn(async () => ({})),
      on: vi.fn(),
      detach: vi.fn(),
    };
    const context = {
      addInitScript: vi.fn(),
      newCDPSession: vi.fn(async () => session),
      on: vi.fn(),
      waitForEvent: vi.fn(),
    };
    const frame = {};
    const page = {
      on: vi.fn(),
      context: () => context,
      mainFrame: () => frame,
      frames: () => [frame],
      waitForTimeout: vi.fn(),
      isClosed: () => false,
    };
    const element = {
      evaluateHandle: vi.fn(async () => ({ dispose: vi.fn() })),
      evaluate: vi.fn(async (_script: unknown, arg?: unknown) =>
        arg ? null : "BUTTON",
      ),
      click: vi.fn(),
    };
    const driver = new ClickTestPlaywrightDriver(
      page as unknown as Page,
      element as unknown as Locator,
    );

    await driver.click(1);

    expect(context.waitForEvent).not.toHaveBeenCalled();
    expect(driver.page).toBe(page);
  });

  it("does not click an element that its container cuts off", async () => {
    const context = {
      addInitScript: vi.fn(),
      newCDPSession: vi.fn(async () => ({
        send: vi.fn(async () => ({})),
        on: vi.fn(),
        detach: vi.fn(),
      })),
      on: vi.fn(),
      waitForEvent: vi.fn(),
    };
    const frame = {};
    const page = {
      on: vi.fn(),
      context: () => context,
      mainFrame: () => frame,
      frames: () => [frame],
      waitForTimeout: vi.fn(),
      isClosed: () => false,
    };
    // A pin that the map has panned away from, right of its visible part.
    const element = {
      evaluateHandle: vi.fn(async () => ({ dispose: vi.fn() })),
      evaluate: vi.fn(async (_script: unknown, arg?: unknown) =>
        arg ? "right" : "DIV",
      ),
      click: vi.fn(),
    };
    const driver = new ClickTestPlaywrightDriver(
      page as unknown as Page,
      element as unknown as Locator,
    );

    await expect(driver.click(1)).rejects.toThrow(
      "it is out of view, right of the visible part of its container",
    );
    expect(element.click).not.toHaveBeenCalled();
  });

  it("clicks an element without a size at its position", async () => {
    const context = {
      addInitScript: vi.fn(),
      newCDPSession: vi.fn(async () => ({
        send: vi.fn(async () => ({})),
        on: vi.fn(),
        detach: vi.fn(),
      })),
      on: vi.fn(),
      waitForEvent: vi.fn(),
    };
    const frame = {};
    const page = {
      on: vi.fn(),
      context: () => context,
      mainFrame: () => frame,
      frames: () => [frame],
      waitForTimeout: vi.fn(),
      isClosed: () => false,
      mouse: { click: vi.fn() },
    };
    // A map pin: no size of its own, with a label drawn around its position.
    const refused = new Error("Element is outside of the viewport");
    const element = (box: { width: number; height: number }) => ({
      evaluateHandle: vi.fn(async () => ({ dispose: vi.fn() })),
      evaluate: vi.fn(async (_script: unknown, arg?: unknown) =>
        arg ? null : "GMP-ADVANCED-MARKER",
      ),
      boundingBox: vi.fn(async () => ({ x: 400, y: 300, ...box })),
      click: vi.fn(async () => {
        throw refused;
      }),
    });
    const click = (target: ReturnType<typeof element>) =>
      new ClickTestPlaywrightDriver(
        page as unknown as Page,
        target as unknown as Locator,
      ).click(1);

    await click(element({ width: 0, height: 0 }));
    expect(page.mouse.click).toHaveBeenCalledExactlyOnceWith(400, 300);

    // A failed click on an element that has a size is not retried.
    await expect(click(element({ width: 80, height: 20 }))).rejects.toBe(
      refused,
    );
    expect(page.mouse.click).toHaveBeenCalledOnce();
  });

  it("serializes AX nodes without fetching DOM metadata", async () => {
    const frame = {
      url: () => "https://example.com",
      name: () => "",
      childFrames: () => [],
    };
    const send = vi.fn(async (command: string) => {
      if (command === "Page.getFrameTree") {
        return {
          frameTree: {
            frame: { id: "main", url: "https://example.com" },
          },
        };
      }
      if (command === "DOM.getFlattenedDocument") {
        return {
          nodes: [{ nodeId: 1, backendNodeId: 42, nodeType: 1 }],
        };
      }
      if (command === "Accessibility.getFullAXTree") {
        return {
          nodes: [
            {
              nodeId: "ax-1",
              backendDOMNodeId: 42,
              role: { value: "button" },
            },
          ],
        };
      }
      return {};
    });
    const session = { send, on: vi.fn(), detach: vi.fn() };
    const page = {
      on: vi.fn(),
      context: () => ({
        addInitScript: vi.fn(),
        newCDPSession: vi.fn(async () => session),
        on: vi.fn(),
      }),
      mainFrame: () => frame,
      frames: () => [frame],
      evaluate: vi.fn(async () => ({
        lastMutationAt: 0,
        now: performance.now(),
        pendingTimeouts: 0,
        readyState: "complete",
      })),
    };
    const driver = new FetchTestPlaywrightDriver(page as unknown as Page);
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "Target.setAutoAttach",
        expect.anything(),
      ),
    );

    await expect(driver.fetchTree().then((tree) => tree.toStr())).resolves.toBe(
      '<button raw_id=1 backendDOMNodeId=42 nodeId="f0:ax-1" />',
    );
    expect(send).not.toHaveBeenCalledWith(
      "DOM.getFlattenedDocument",
      expect.anything(),
    );
  });

  it("keeps the main frame mapped when a child iframe shares its URL", async () => {
    const url = "https://example.com/page";
    const ad = { url: () => url, name: () => "ad_slot", childFrames: () => [] };
    const widget = {
      url: () => "https://widget.example.com",
      name: () => "",
      childFrames: () => [],
    };
    const main = {
      url: () => url,
      name: () => "",
      childFrames: () => [widget, ad],
    };
    const session = {
      send: vi.fn(async () => ({})),
      on: vi.fn(),
      detach: vi.fn(),
    };
    const page = {
      on: vi.fn(),
      context: () => ({
        addInitScript: vi.fn(),
        newCDPSession: vi.fn(async () => session),
        on: vi.fn(),
      }),
      mainFrame: () => main,
      frames: () => [main, widget, ad],
    };
    const driver = new FetchTestPlaywrightDriver(page as unknown as Page);

    const map = await driver.frameMap({
      frameTree: {
        frame: { id: "main", url },
        childFrames: [
          { frame: { id: "ad", url, name: "ad_slot" } },
          { frame: { id: "widget", url: "https://widget.example.com" } },
        ],
      },
    });

    expect(map.get("main")).toBe(main);
    expect(map.get("ad")).toBe(ad);
    expect(map.get("widget")).toBe(widget);
  });

  it("drags and pinches the visible part of a map", async () => {
    const mouse = { move: vi.fn(), down: vi.fn(), up: vi.fn(), wheel: vi.fn() };
    const keyboard = { down: vi.fn(), up: vi.fn() };
    const page = {
      on: vi.fn(),
      context: () => ({
        addInitScript: vi.fn(async () => undefined),
        newCDPSession: vi.fn(async () => ({ send: vi.fn(), on: vi.fn() })),
        on: vi.fn(),
      }),
      mainFrame: () => ({}),
      frames: () => [],
      waitForTimeout: vi.fn(async () => undefined),
      viewportSize: () => ({ width: 1000, height: 600 }),
      // The page reports twice the wheel distance, as a headed browser does.
      evaluate: vi.fn(async (script: string) =>
        script === ZoomTool.WHEEL_RECEIVED ? -80 : undefined,
      ),
      mouse,
      keyboard,
    };
    // A map whose bottom 200px are below the fold.
    // Whether the map is on top at the point a drag would start from.
    const onTop = vi.fn(async (_call: unknown, _args: unknown[]) => true);
    const element = {
      hover: vi.fn(async () => undefined),
      evaluateHandle: vi.fn(async () => ({ dispose: vi.fn() })),
      evaluate: onTop,
      boundingBox: vi.fn(async () => ({
        x: 100,
        y: 200,
        width: 800,
        height: 600,
      })),
    };
    const driver = new PlaywrightDriver(page as unknown as Page);
    vi.spyOn(driver, "findElement").mockResolvedValue(
      element as unknown as Locator,
    );

    // Panning left drags the content right, across the visible center.
    await driver.panInDirection(1, "left");
    expect(mouse.move.mock.calls).toEqual([
      [300, 400],
      [700, 400, { steps: 10 }],
    ]);
    expect(mouse.down).toHaveBeenCalledOnce();
    expect(mouse.up).toHaveBeenCalledOnce();

    await driver.zoom(1, "in");
    expect(mouse.move).toHaveBeenLastCalledWith(500, 400);
    expect(keyboard.down).toHaveBeenCalledWith("Control");
    expect(mouse.wheel.mock.calls).toEqual([
      [0, -40],
      ...Array(4).fill([0, -15]),
    ]);
    expect(keyboard.up).toHaveBeenCalledWith("Control");

    // An amount sets how much of the visible height the drag covers.
    mouse.move.mockClear();
    await driver.panInDirection(1, "down", 0.2);
    expect(mouse.move.mock.calls).toEqual([
      [500, 440],
      [500, 360, { steps: 10 }],
    ]);

    // A position is a part of the visible part of the map. It is dragged to
    // the center of the map.
    mouse.move.mockClear();
    await driver.panTo(1, { x: 0.25, y: 0.25 });
    expect(mouse.move.mock.calls).toEqual([
      [400, 350],
      [600, 450, { steps: 10 }],
    ]);
    expect(onTop).toHaveBeenLastCalledWith(expect.any(Function), [
      expect.anything(),
      { x: 300, y: 150 },
    ]);

    // A position at the center stays where it is: a drag of no length
    // would be a click.
    mouse.move.mockClear();
    mouse.down.mockClear();
    await driver.panTo(1, { x: 0.5, y: 0.5 });
    expect(mouse.down).not.toHaveBeenCalled();
    expect(mouse.move).not.toHaveBeenCalled();

    // When something covers the halfway point, the drag starts on the place.
    mouse.move.mockClear();
    onTop.mockResolvedValueOnce(false);
    await driver.panTo(1, { x: 0.25, y: 0.25 });
    expect(mouse.move.mock.calls).toEqual([
      [300, 300],
      [500, 400, { steps: 10 }],
    ]);

    // When something covers the place as well, the map can't be dragged.
    onTop.mockResolvedValue(false);
    await expect(driver.panTo(1, { x: 0.25, y: 0.5 })).rejects.toThrow(
      "Something covers element 1",
    );
    // A pin is not dragged by itself, as pressing it would click it.
    onTop.mockReset().mockResolvedValueOnce(false).mockResolvedValue(true);
    await expect(driver.panTo(1, { id: 2 })).rejects.toThrow(
      "Something covers element 1",
    );

    // A pin outside the visible part of the map is dragged closer, across the
    // center, until one more drag brings it to the center.
    onTop.mockReset().mockResolvedValue(true);
    const pin = {
      boundingBox: vi
        .fn()
        .mockResolvedValueOnce({ x: 2000, y: 400, width: 0, height: 0 })
        .mockResolvedValueOnce({ x: 1360, y: 400, width: 0, height: 0 })
        .mockResolvedValueOnce({ x: 720, y: 400, width: 0, height: 0 }),
    };
    vi.spyOn(driver, "findElement").mockImplementation(
      async (id) => (id === 3 ? pin : element) as unknown as Locator,
    );
    mouse.move.mockClear();
    await driver.panTo(1, { id: 3 });
    expect(mouse.move.mock.calls).toEqual([
      [820, 400],
      [180, 400, { steps: 10 }],
      [820, 400],
      [180, 400, { steps: 10 }],
      [610, 400],
      [390, 400, { steps: 10 }],
    ]);

    // A zoom on a place drags it to the center, then zooms on the center.
    mouse.move.mockClear();
    mouse.wheel.mockClear();
    await driver.zoom(1, "in", { x: 0.25, y: 0.25 });
    expect(mouse.move.mock.calls).toEqual([
      [400, 350],
      [600, 450, { steps: 10 }],
      [500, 400],
    ]);
    expect(mouse.wheel).toHaveBeenCalledTimes(ZoomTool.WHEEL_STEPS);
  });

  it("wheels over the middle of the visible scroll area", async () => {
    const mouse = { move: vi.fn(), wheel: vi.fn() };
    const page = {
      on: vi.fn(),
      context: () => ({
        addInitScript: vi.fn(async () => undefined),
        newCDPSession: vi.fn(async () => ({ send: vi.fn(), on: vi.fn() })),
        on: vi.fn(),
      }),
      mainFrame: () => ({}),
      frames: () => [],
      waitForTimeout: vi.fn(async () => undefined),
      mouse,
    };
    const element = {
      evaluateHandle: vi.fn(async () => ({ dispose: vi.fn() })),
      // A 500px tall thread whose visible center is 2300px below the top of
      // the mostly scrolled away element.
      evaluate: vi.fn(async () => ({
        offsetX: 300,
        offsetY: 2300,
        width: 600,
        height: 500,
      })),
      boundingBox: vi.fn(async () => ({
        x: 400,
        y: -2000,
        width: 600,
        height: 3000,
      })),
    };
    const driver = new PlaywrightDriver(page as unknown as Page);
    vi.spyOn(driver, "findElement").mockResolvedValue(
      element as unknown as Locator,
    );

    await driver.scrollInDirection(1, "up");

    expect(mouse.move).toHaveBeenCalledWith(700, 300);
    // 80% of the area's visible height, not the viewport.
    expect(mouse.wheel).toHaveBeenCalledWith(0, -400);
  });

  describe("drill probe", () => {
    it("runs the exact Playwright set/remove CDP probe", async () => {
      const send = vi.fn(async (command: string) => {
        if (command === "DOM.pushNodesByBackendIdsToFrontend") {
          return { nodeIds: [7] };
        }
        return {};
      });
      const session = { send, on: vi.fn(), detach: vi.fn() };
      const frame = {};
      const context = {
        addInitScript: vi.fn(),
        newCDPSession: vi.fn(async () => session),
        on: vi.fn(),
      };
      const page = {
        on: vi.fn(),
        context: () => context,
        mainFrame: () => frame,
        frames: () => [frame],
      };
      const driver = new TestPlaywrightDriver(page as unknown as Page);
      await vi.waitFor(() =>
        expect(send).toHaveBeenCalledWith(
          "Target.setAutoAttach",
          expect.anything(),
        ),
      );

      await expect(
        driver.probe(TestTreeFactory.tree({ backendNodeId: 42, frame }), 1),
      ).resolves.toBe(42);
      expect(send).toHaveBeenCalledWith("DOM.setAttributeValue", {
        nodeId: 7,
        name: "data-alumnium-drill",
        value: expect.any(String),
      });
      expect(send).toHaveBeenCalledWith("DOM.removeAttribute", {
        nodeId: 7,
        name: "data-alumnium-drill",
      });
    });

    it("classifies Playwright non-elements as probe failures", async () => {
      const protocolError = new Error(
        "Protocol error (DOM.setAttributeValue): Node is not an Element",
      );
      const send = vi.fn(async (command: string) => {
        if (command === "DOM.pushNodesByBackendIdsToFrontend") {
          return { nodeIds: [7] };
        }
        if (command === "DOM.setAttributeValue") throw protocolError;
        return {};
      });
      const session = { send, on: vi.fn(), detach: vi.fn() };
      const frame = {};
      const page = {
        on: vi.fn(),
        context: () => ({
          addInitScript: vi.fn(),
          newCDPSession: vi.fn(async () => session),
          on: vi.fn(),
        }),
        mainFrame: () => frame,
        frames: () => [frame],
      };
      const driver = new TestPlaywrightDriver(page as unknown as Page);
      await vi.waitFor(() => expect(send).toHaveBeenCalled());

      const error = await driver
        .probe(TestTreeFactory.tree({ backendNodeId: 42, frame }), 1)
        .catch((value: unknown) => value);
      expect(error).toBeInstanceOf(TreeDevDrillError);
      expect(error).toMatchObject({
        stage: "probe",
        external: 42,
        cause: protocolError,
      });
    });

    it("classifies Playwright push errors as resolution failures", async () => {
      const pushError = new Error("No node with given backend id");
      const send = vi.fn(async (command: string) => {
        if (command === "DOM.pushNodesByBackendIdsToFrontend") throw pushError;
        return {};
      });
      const session = { send, on: vi.fn(), detach: vi.fn() };
      const frame = {};
      const page = {
        on: vi.fn(),
        context: () => ({
          addInitScript: vi.fn(),
          newCDPSession: vi.fn(async () => session),
          on: vi.fn(),
        }),
        mainFrame: () => frame,
        frames: () => [frame],
      };
      const driver = new TestPlaywrightDriver(page as unknown as Page);
      await vi.waitFor(() => expect(send).toHaveBeenCalled());

      const error = await driver
        .probe(TestTreeFactory.tree({ backendNodeId: 42, frame }), 1)
        .catch((value: unknown) => value);
      expect(error).toMatchObject({
        stage: "resolve",
        external: 42,
        cause: pushError,
      });
    });

    it("detaches Playwright OOPIF sessions after cleanup failures", async () => {
      const cleanupError = new Error("cleanup failed");
      const send = vi.fn(async (command: string) => {
        if (command === "DOM.pushNodesByBackendIdsToFrontend") {
          return { nodeIds: [7] };
        }
        if (command === "DOM.removeAttribute") throw cleanupError;
        return {};
      });
      const detach = vi.fn(async () => undefined);
      const session = { send, on: vi.fn(), detach };
      const mainFrame = {};
      const oopifFrame = {};
      const page = {
        on: vi.fn(),
        context: () => ({
          addInitScript: vi.fn(),
          newCDPSession: vi.fn(async () => session),
          on: vi.fn(),
        }),
        mainFrame: () => mainFrame,
        frames: () => [mainFrame],
      };
      const driver = new TestPlaywrightDriver(page as unknown as Page);
      await vi.waitFor(() =>
        expect(send).toHaveBeenCalledWith(
          "Target.setAutoAttach",
          expect.anything(),
        ),
      );
      Object.assign(driver, { oopifFrames: new Set([oopifFrame]) });

      await expect(
        driver.probe(
          TestTreeFactory.tree({ backendNodeId: 42, frame: oopifFrame }),
          1,
        ),
      ).rejects.toMatchObject({ stage: "probe", cause: cleanupError });
      expect(detach).toHaveBeenCalledOnce();
    });

    class TestPlaywrightDriver extends PlaywrightDriver {
      probe(tree: BaseAccessibilityTree, rawId: number): Promise<number> {
        return this.devDrillProbeTree(tree, rawId);
      }
    }
  });
});

class FetchTestPlaywrightDriver extends PlaywrightDriver {
  fetchTree(): Promise<BaseAccessibilityTree> {
    return this.fetchAccessibilityTree();
  }

  frameMap(frameTree: object): Promise<Map<string, unknown>> {
    return (this as any).buildPlaywrightFrameMap(frameTree);
  }
}

class ClickTestPlaywrightDriver extends PlaywrightDriver {
  readonly #element: Locator;

  constructor(page: Page, element: Locator) {
    super(page);
    this.#element = element;
  }

  override async findElement(): Promise<Locator> {
    return this.#element;
  }
}
