import { describe } from "vitest";
import {
  type Alumni,
  PanInDirectionTool,
  PanToLocationTool,
  ZoomTool,
} from "alumnium";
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

  it("pans a map to a location", async ({ expect, setup }) => {
    const { al, $ } = await setup({ extraTools: [PanToLocationTool] });

    await $.navigate("pannable_map.html");
    const result = await al.do("pan the map to latitude 0.2, longitude 0.5");
    // At zoom level 10 that is 364px east and 146px north of the start.
    const east = await number(al, "east value of the map center");
    const north = await number(al, "north value of the map center");
    expect(Math.abs(east - 364)).toBeLessThanOrEqual(6);
    expect(Math.abs(north - 146)).toBeLessThanOrEqual(6);
    expect(result.map?.center?.longitude).toBeCloseTo(0.5, 1);
  });

  it("zooms a map on a pin", async ({ expect, setup }) => {
    const { al, $ } = await setup({ extraTools: [ZoomTool] });

    await $.navigate("pannable_map.html");
    await al.do("zoom in on the $120 pin");
    expect(await number(al, "zoom level of the map")).toBe(11);
    const left = await number(al, "left value of the last zoom");
    const top = await number(al, "top value of the last zoom");
    expect(Math.abs(left - 90)).toBeLessThanOrEqual(4);
    expect(Math.abs(top - 60)).toBeLessThanOrEqual(4);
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
});
