import { describe } from "vitest";
import { type Alumni, PanInDirectionTool, PanToTool, ZoomTool } from "alumnium";
import { baseIt } from "./helpers.ts";

describe("Pan And Zoom", () => {
  const it = baseIt.override("setup", async ({ setup, skip }) => {
    return async (options) => {
      const result = await setup(options);
      const { isMobile } = result;

      if (isMobile) skip("The test page is a web map");

      return result;
    };
  });

  async function number(al: Alumni, what: string): Promise<number> {
    const value = await al.get(what);
    return Number(String(value).match(/-?\d+/)?.[0]);
  }

  it("pans a map in each direction", async ({ expect, setup }) => {
    const { al, $ } = await setup({ extraTools: [PanInDirectionTool] });

    await $.navigate("pannable_map.html");
    expect(await number(al, "east value of the map center")).toBe(0);
    await al.do("pan the map left");
    expect(await number(al, "east value of the map center")).toBeLessThan(0);
    await al.do("pan the map right");
    expect(await number(al, "east value of the map center")).toBe(0);
    await al.do("pan the map up");
    expect(await number(al, "north value of the map center")).toBeGreaterThan(
      0,
    );
  });

  it("zooms a map in and out", async ({ expect, setup }) => {
    const { al, $ } = await setup({ extraTools: [ZoomTool] });

    await $.navigate("pannable_map.html");
    await al.do("zoom in the map");
    expect(await number(al, "zoom level of the map")).toBe(11);
    await al.do("zoom out the map");
    await al.do("zoom out the map");
    expect(await number(al, "zoom level of the map")).toBe(9);
  });

  it("clicks a map pin that has no size of its own", async ({
    expect,
    setup,
  }) => {
    const { al, $ } = await setup();

    await $.navigate("pannable_map.html");
    await al.check("selected pin is none");
    await al.do("click the $120 pin on the map");
    expect(await al.get("selected pin")).toContain("120");
  });

  // The pin is 210 west and 140 north of the map center, and the harbor,
  // which is only drawn, 180 east and 100 south of it.
  it("pans a map to a pin", async ({ expect, setup, skip }) => {
    const { al, $, driverId } = await setup({ extraTools: [PanToTool] });
    if (driverId !== "playwright") skip("Only Playwright pans to a target");

    await $.navigate("pannable_map.html");
    await al.do("pan the map to the $120 pin");
    expect(await number(al, "east value of the map center")).toBeCloseTo(
      -210,
      -1,
    );
    expect(await number(al, "north value of the map center")).toBeCloseTo(
      140,
      -1,
    );
  });

  it("zooms a map on a place read from the screenshot", async ({
    expect,
    setup,
    skip,
  }) => {
    const { al, $, driverId, model } = await setup({ extraTools: [ZoomTool] });
    if (driverId !== "playwright") skip("Only Playwright zooms on a target");
    if (model.provider === "deepseek") {
      skip("DeepSeek does not support vision yet");
    }

    await $.navigate("pannable_map.html");
    await al.do("zoom in on the map at Harbor", { vision: true });
    expect(await number(al, "zoom level of the map")).toBe(11);
    // The position is the model's reading of the screenshot.
    const east = await number(al, "east value of the map center");
    const north = await number(al, "north value of the map center");
    expect(Math.abs(east - 180)).toBeLessThan(60);
    expect(Math.abs(north + 100)).toBeLessThan(60);
  });
});
