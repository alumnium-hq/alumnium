import { describe, expect, it, vi } from "vitest";
import type { BaseDriver } from "../drivers/BaseDriver.ts";
import { Model } from "../Model.ts";
import { Tracer } from "../telemetry/Tracer.ts";
import { Alumni } from "./Alumni.ts";

describe("Alumni", () => {
  it("waits for tracing to initialize before starting operations", async () => {
    const driver = {
      platform: "chromium",
      kind: "playwright",
      supportedTools: new Set(),
    } as unknown as BaseDriver;
    const al = new Alumni(driver, { model: Model.parse("openai") });
    const model = await al.model();

    let initialized!: () => void;
    vi.spyOn(Tracer, "init").mockReturnValue(
      new Promise((resolve) => (initialized = resolve)),
    );
    const getModel = vi.spyOn(al.client, "getModel");

    const result = al.model();
    await new Promise((resolve) => setTimeout(resolve));
    expect(getModel).not.toHaveBeenCalled();

    initialized();
    await expect(result).resolves.toEqual(model);
    expect(getModel).toHaveBeenCalledOnce();
  });

  describe("do", () => {
    it("reports the files the action downloaded in front of the changes analysis", async () => {
      const { al, driver } = setupDo({ changeAnalysis: true });
      driver.downloads.push("/downloads/earlier.csv");
      driver.onWait = () => {
        driver.downloads.push("/downloads/report.csv");
        driver.downloadErrors.push("broken.csv: canceled");
      };

      const { changes } = await al.do("export the report");

      expect(changes).toBe(
        "File /downloads/report.csv was downloaded. Download failed: broken.csv: canceled. The table was exported.",
      );
    });

    it("reports a download that starts while the changes are analyzed", async () => {
      const { al, driver, analyzeChanges } = setupDo({ changeAnalysis: true });
      analyzeChanges.mockImplementation(() => {
        driver.downloads.push("/downloads/late.csv");
        return Promise.resolve("The table was exported.");
      });

      const { changes } = await al.do("export the report");

      expect(changes).toBe(
        "File /downloads/late.csv was downloaded. The table was exported.",
      );
    });

    it("says when a download did not finish in time", async () => {
      const { al, driver } = setupDo({ changeAnalysis: true });
      driver.settled = false;

      const { changes } = await al.do("export the report");

      expect(changes).toBe(
        "A download is still in progress. The table was exported.",
      );
    });

    // A replay runs without the analysis and reads the file right after the action.
    it("waits for downloads when change analysis is off", async () => {
      const { al, driver, analyzeChanges } = setupDo({ changeAnalysis: false });
      driver.onWait = () => driver.downloads.push("/downloads/report.csv");

      const { changes } = await al.do("export the report");

      expect(driver.waitForDownloads).toHaveBeenCalledOnce();
      expect(changes).toBe("");
      expect(analyzeChanges).not.toHaveBeenCalled();
    });

    it("does not wait for downloads when the action did nothing", async () => {
      const { al, driver } = setupDo({ changeAnalysis: true, steps: [] });

      await al.do("export the report");

      expect(driver.waitForDownloads).not.toHaveBeenCalled();
    });
  });
});

function setupDo(options: { changeAnalysis: boolean; steps?: string[] }) {
  const tree = { toStr: () => Promise.resolve("<tree />") };
  const driver = {
    platform: "chromium",
    kind: "playwright",
    supportedTools: new Set(),
    app: () => "app",
    url: () => "https://example.com/",
    resetAccessibilityTree: () => undefined,
    getAccessibilityTree: () => Promise.resolve(tree),
    downloads: [] as string[],
    downloadErrors: [] as string[],
    settled: true,
    /** Stands for the downloads that finish while `do` waits. */
    onWait: () => {},
    waitForDownloads: vi.fn(() => {
      driver.onWait();
      driver.onWait = () => {};
      return Promise.resolve(driver.settled);
    }),
  };
  const al = new Alumni(driver as unknown as BaseDriver, {
    model: Model.parse("openai"),
    changeAnalysis: options.changeAnalysis,
  });
  vi.spyOn(al.client, "planActions").mockResolvedValue({
    explanation: "Export",
    steps: options.steps ?? ["click Export"],
  });
  vi.spyOn(al.client, "executeAction").mockResolvedValue({
    explanation: "Clicked",
    actions: [],
  });
  const analyzeChanges = vi
    .spyOn(al.client, "analyzeChanges")
    .mockResolvedValue("The table was exported.");
  return { al, driver, analyzeChanges };
}
