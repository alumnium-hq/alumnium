import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { UIAutomator2AccessibilityTree } from "./UIAutomator2AccessibilityTree.ts";

const FIXTURE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "__fixtures__/uiautomator2_accessibility_tree.xml",
);

describe("UIAutomator2AccessibilityTree", () => {
  describe("elementById", () => {
    it("returns correct element for given ID", async () => {
      const xml = await fs.readFile(FIXTURE_PATH, "utf-8");
      const tree = new UIAutomator2AccessibilityTree(xml);
      expect(await tree.elementById(9)).toMatchObject({
        id: 9,
        androidResourceId: "org.wikipedia.alpha:id/fragment_container",
        type: "android.widget.FrameLayout",
      });
    });
  });

  describe("scopeToArea", () => {
    it("returns the original tree when the element is not found", async () => {
      const xml = await fs.readFile(FIXTURE_PATH, "utf-8");
      const tree = new UIAutomator2AccessibilityTree(xml);

      expect(await (await tree.scopeToArea(99999)).toStr()).toBe(
        await tree.toStr(),
      );
    });

    it("preserves IDs of the full tree", async () => {
      const xml = await fs.readFile(FIXTURE_PATH, "utf-8");
      const tree = new UIAutomator2AccessibilityTree(xml);
      const area = await tree.scopeToArea(9);

      expect(await area.elementById(9)).toEqual(await tree.elementById(9));
      expect(await area.elementById(12)).toEqual(await tree.elementById(12));
      await expect(area.elementById(8)).rejects.toThrow(
        "No element with raw_id=8 found",
      );
    });
  });
});
