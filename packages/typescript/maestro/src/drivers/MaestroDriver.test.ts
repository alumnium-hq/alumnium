import { lit } from "smollit";
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import { ScrollInDirectionTool, ScrollTool } from "@alumnium/core";
import { MaestroDriver } from "./MaestroDriver.ts";
import { MaestroSession } from "./MaestroSession.ts";

describe(MaestroDriver, () => {
  let driver: MaestroDriver;
  let run: MockInstance<MaestroSession["run"]>;
  let inspect: MockInstance<MaestroSession["inspectScreen"]>;

  beforeEach(() => {
    const session = new MaestroSession({ appId: "com.todo" });
    run = vi.spyOn(session, "run").mockResolvedValue();
    inspect = vi.spyOn(session, "inspectScreen").mockResolvedValue({
      ui_schema: { abbreviations: {}, defaults: {} },
      elements: [
        {
          b: "[0,0][400,800]",
          c: [
            {
              b: "[0,100][400,700]",
              c: [
                {
                  rid: "log.out[0]",
                  a11y: "Log out (now)",
                  b: "[0,1000][400,1050]",
                },
              ],
            },
          ],
        },
      ],
    });
    driver = new MaestroDriver(session);
  });

  it("advertises scroll-to and directional scrolling", () => {
    expect(driver.supportedTools.has(ScrollTool)).toBe(true);
    expect(driver.supportedTools.has(ScrollInDirectionTool)).toBe(true);
  });

  it.each([
    ["down", "200,550", "200,250"],
    ["up", "200,250", "200,550"],
    ["right", "300,400", "100,400"],
    ["left", "100,400", "300,400"],
  ] as const)(
    "scrolls a container %s and invalidates its tree",
    async (direction, start, end) => {
      const previous = await driver.getAccessibilityTree();
      await driver.scrollInDirection(2, direction);
      expect(run).toHaveBeenCalledWith(
        `- swipe:\n    start: "${start}"\n    end: "${end}"`,
      );
      expect(await driver.getAccessibilityTree()).not.toBe(previous);
    },
  );

  describe("click", () => {
    function screen(bounds: string) {
      return {
        ui_schema: { abbreviations: {}, defaults: {} },
        elements: [
          {
            b: "[0,0][400,800]",
            c: [
              {
                b: "[0,100][400,700]",
                c: [{ rid: "log.out[0]", a11y: "Log out (now)", b: bounds }],
              },
              {
                b: "[0,700][400,800]",
                c: [{ a11y: "Home", b: "[0,700][100,800]" }],
              },
            ],
          },
        ],
      };
    }

    it("taps the centre of a target that is on screen", async () => {
      inspect.mockResolvedValue(screen("[0,300][400,350]"));

      await driver.click(3);

      expect(run.mock.calls.map(([command]) => command)).toEqual([
        '- tapOn:\n    point: "200,325"',
      ]);
    });

    it("drags a target under a bar to the middle of the screen and taps it there", async () => {
      inspect
        .mockResolvedValueOnce(screen("[0,710][400,760]"))
        .mockResolvedValue(screen("[0,375][400,425]"));

      await driver.click(3);

      expect(run.mock.calls.map(([command]) => command)).toEqual([
        lit`
          - swipe:
              start: "200,568"
              end: "200,233"
              duration: 1500
        `,
        lit`
          - tapOn:
              point: "200,400"
        `,
      ]);
    });

    it("drags down for a target above the screen, by half the screen at most", async () => {
      inspect
        .mockResolvedValueOnce(screen("[0,-200][400,-150]"))
        .mockResolvedValue(screen("[0,200][400,250]"));

      await driver.click(3);

      expect(run.mock.calls[0]![0]).toBe(lit`
        - swipe:
            start: "200,200"
            end: "200,600"
            duration: 1500
      `);
    });

    it("gives up after a few drags and taps the centre", async () => {
      inspect.mockResolvedValue(screen("[0,1000][400,1050]"));

      await driver.click(3);

      const commands = run.mock.calls.map(([command]) => command);
      expect(
        commands.filter((command) => command.includes("swipe")),
      ).toHaveLength(3);
      expect(commands.at(-1)).toBe(lit`
        - tapOn:
            point: "200,1025"
      `);
    });
  });

  it("keeps the Profile swipe on screen and above its bottom controls", async () => {
    inspect.mockResolvedValueOnce({
      ui_schema: { abbreviations: {}, defaults: {} },
      elements: [
        {
          b: "[0,0][402,874]",
          c: [
            {
              b: "[0,0][402,874]",
              c: [
                { b: "[0,221][402,1091]" },
                { a11y: "Switch to hosting", b: "[108,717][294,761]" },
                { a11y: "Tab bar", b: "[0,783][402,874]" },
              ],
            },
          ],
        },
        { b: "[0,0][402,54]" },
      ],
    });

    await driver.scrollInDirection(3, "down");

    expect(run).toHaveBeenCalledWith(
      '- swipe:\n    start: "201,711"\n    end: "201,384"',
    );
  });

  it("clips a container to its nested viewport on both axes", async () => {
    inspect.mockResolvedValueOnce({
      ui_schema: { abbreviations: {}, defaults: {} },
      elements: [
        {
          b: "[0,0][400,800]",
          c: [{ b: "[20,150][380,650]", c: [{ b: "[-100,-200][600,1200]" }] }],
        },
      ],
    });

    await driver.scrollInDirection(3, "right");

    expect(run).toHaveBeenCalledWith(
      '- swipe:\n    start: "290,400"\n    end: "110,400"',
    );
  });

  it("rejects a fully offscreen container without sending a gesture", async () => {
    await expect(driver.scrollInDirection(3, "down")).rejects.toThrow(
      "no visible area",
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("scrolls to an offscreen target with literal selector text", async () => {
    const previous = await driver.getAccessibilityTree();
    await driver.scrollTo(3);
    expect(run).toHaveBeenCalledWith(lit`
      - scrollUntilVisible:
          element: ${JSON.stringify({ id: "log\\.out\\[0\\]", text: "Log out \\(now\\)" })}
          timeout: 20000
    `);
    expect(await driver.getAccessibilityTree()).not.toBe(previous);
  });

  it("rejects an unnamed target and recommends directional scrolling", async () => {
    await expect(driver.scrollTo(2)).rejects.toThrow(
      "use directional scrolling",
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("rejects unknown IDs without sending a gesture", async () => {
    await expect(driver.scrollInDirection(1000, "down")).rejects.toThrow(
      "No element",
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("sends integer coordinates for containers with odd dimensions", async () => {
    inspect.mockResolvedValueOnce({
      ui_schema: { abbreviations: {}, defaults: {} },
      elements: [{ b: "[1,101][394,702]" }],
    });
    await driver.scrollInDirection(1, "down");
    expect(run).toHaveBeenCalledWith(
      '- swipe:\n    start: "198,552"\n    end: "198,251"',
    );
  });

  it.each(["scrollInDirection", "scrollTo"] as const)(
    "invalidates the cached tree when %s fails",
    async (action) => {
      const previous = await driver.getAccessibilityTree();
      run.mockRejectedValueOnce(new Error("gesture failed"));
      await expect(
        action === "scrollInDirection"
          ? driver.scrollInDirection(2, "down")
          : driver.scrollTo(3),
      ).rejects.toThrow("gesture failed");
      expect(await driver.getAccessibilityTree()).not.toBe(previous);
    },
  );
});
