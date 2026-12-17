import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { MaestroSession } from "../drivers/MaestroSession.ts";
import { MaestroAccessibilityTree } from "./MaestroAccessibilityTree.ts";

const FIXTURE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "__fixtures__/maestro_accessibility_tree.json",
);

async function loadTree(): Promise<MaestroAccessibilityTree> {
  const json = await fs.readFile(FIXTURE_PATH, "utf-8");
  return new MaestroAccessibilityTree(
    JSON.parse(json) as MaestroSession.Hierarchy,
  );
}

describe("MaestroAccessibilityTree", () => {
  describe("toStr", () => {
    it("expands abbreviated keys and stamps raw ids", async () => {
      const tree = await loadTree();
      const xml = await tree.toStr();

      expect(xml).toContain(
        '<Text raw_id=29 accessibilityText="Buy milk" bounds="[66,177][146,203]" />',
      );
      // Maestro returns several roots, which get a synthetic parent.
      expect(xml.startsWith("<root>")).toBe(true);
    });

    it("infers a text field from a placeholder", async () => {
      const tree = new MaestroAccessibilityTree({
        ui_schema: {
          abbreviations: { b: "bounds", hint: "hintText", c: "children" },
          defaults: { hint: "" },
        },
        elements: [{ b: "[0,0][10,10]", hint: "Type something Here ..." }],
      });

      expect(await tree.toStr()).toContain("<TextField");
    });

    it("drops values that match the schema defaults", async () => {
      const tree = new MaestroAccessibilityTree({
        ui_schema: {
          abbreviations: { b: "bounds", txt: "text", c: "children" },
          defaults: { txt: "", enabled: true },
        },
        elements: [{ b: "[0,0][10,10]", txt: "", enabled: true }],
      });

      const xml = await tree.toStr();
      expect(xml).not.toContain("enabled");
      expect(xml).not.toContain("text=");
    });
  });

  describe("Android", () => {
    const load = async (name: string) =>
      new MaestroAccessibilityTree(
        JSON.parse(
          await fs.readFile(
            path.resolve(
              path.dirname(fileURLToPath(import.meta.url)),
              `__fixtures__/${name}.json`,
            ),
            "utf-8",
          ),
        ) as MaestroSession.Hierarchy,
      );

    it("derives roles from the widget class, so an EditText is a TextField even though it is clickable", async () => {
      const xml = await (await load("maestro_android_row_unchecked")).toStr();
      expect(xml).toMatch(
        /<CheckBox raw_id=\d+ class="android.widget.CheckBox"/,
      );
      expect(xml).not.toMatch(
        /<Button raw_id=\d+ class="android.widget.CheckBox"/,
      );
    });

    it("marks an unlabelled clickable view as a Button so the model can target it", async () => {
      const xml = await (await load("maestro_android_row_unchecked")).toStr();
      expect(xml).toMatch(
        /<Button raw_id=\d+ class="android.view.View" clickable/,
      );
    });

    it("emits Android's content-desc as its own attribute", async () => {
      const xml = await (await load("maestro_android_row_unchecked")).toStr();
      expect(xml).toContain('content-desc="New Task"');
    });

    it("hoists a lone child label onto its unlabelled clickable wrapper", async () => {
      const tree = await load("maestro_android_row_unchecked");
      const xml = await tree.toStr();
      // The Compose FAB: wrapper Button > (labelled View, empty widget Button).
      expect(xml).toMatch(
        /<Button raw_id=(\d+) class="android.view.View" content-desc="New Task" clickable bounds="[^"]+" \/>/,
      );
      expect(xml).not.toMatch(/<Text [^>]*content-desc="New Task"/);
      const rawId = Number(
        xml.match(/<Button raw_id=(\d+)[^>]*content-desc="New Task"/)?.[1],
      );
      expect((await tree.elementById(rawId)).name).toBe("New Task");
    });

    it("leaves a task row alone, since its checkbox is interactive", async () => {
      const xml = await (await load("maestro_android_row_unchecked")).toStr();
      expect(xml).toMatch(/<Button [^>]*clickable[^>]*>\s*<CheckBox /);
    });

    it("finds a node by resource-id anywhere in the hierarchy", async () => {
      const tree = await load("maestro_android_row_unchecked");
      expect(
        tree.hasResourceId(
          "com.android.systemui:id/status_bar_launch_animation_container",
        ),
      ).toBe(true);
      expect(tree.hasResourceId("android:id/inputArea")).toBe(false);
    });

    it("states checked=false on an unchecked checkbox", async () => {
      const xml = await (await load("maestro_android_row_unchecked")).toStr();
      expect(xml).toMatch(/<CheckBox [^>]*checked="false"/);
    });

    it("keeps checked=true on a ticked checkbox", async () => {
      const xml = await (await load("maestro_android_row_checked")).toStr();
      expect(xml).toMatch(/<CheckBox (?:[^>]* )?checked(?: |\/)/);
    });
  });

  describe("elementById", () => {
    it("returns the element with its bounds", async () => {
      const tree = await loadTree();

      expect(await tree.elementById(29)).toMatchObject({
        id: 29,
        type: "Text",
        name: "Buy milk",
        maestroBounds: "[66,177][146,203]",
      });
    });

    it("throws for an unknown raw id", async () => {
      const tree = await loadTree();

      await expect(tree.elementById(99999)).rejects.toThrow(
        "No element with raw_id",
      );
    });
  });

  describe("scopeToArea", () => {
    it("scopes the tree to the requested subtree", async () => {
      const tree = await loadTree();
      const scoped = await tree.scopeToArea(27);
      const xml = await scoped.toStr();

      expect(xml).toContain('accessibilityText="Buy milk"');
      expect(xml).not.toContain('accessibilityText="Add"');
    });

    it("returns the original tree when the element is not found", async () => {
      const tree = await loadTree();

      expect(await (await tree.scopeToArea(99999)).toStr()).toBe(
        await tree.toStr(),
      );
    });
  });

  describe("tapPoint", () => {
    // The end of a list under a floating button and a tab bar, as on the iOS Profile tab.
    function overlaid() {
      return new MaestroAccessibilityTree({
        ui_schema: {
          abbreviations: {
            b: "bounds",
            a11y: "accessibilityText",
            c: "children",
          },
          defaults: {},
        },
        elements: [
          {
            b: "[0,0][402,874]",
            c: [
              {
                b: "[0,118][402,874]",
                c: [
                  { b: "[12,642][390,698]", a11y: "Legal" },
                  {
                    b: "[12,698][390,754]",
                    a11y: "Log out",
                    c: [{ b: "[24,714][48,738]", a11y: "Door" }],
                  },
                ],
              },
              // A full-width wrapper around the floating button: touches pass through it.
              {
                b: "[0,716][402,874]",
                c: [{ b: "[107,716][294,760]", a11y: "Switch to hosting" }],
              },
              { b: "[0,784][402,840]", a11y: "Tab bar" },
            ],
          },
        ],
      });
    }

    it("taps the centre of an element nothing is drawn over", async () => {
      expect(await overlaid().tapPoint(3)).toEqual({
        x: 201,
        y: 670,
        covered: false,
        reachable: true,
      });
    });

    it("moves off the centre when a later element is drawn over it", async () => {
      const point = await overlaid().tapPoint(4);

      expect(point.covered).toBe(true);
      // Still on the row, and clear of the floating button.
      expect(point.x).toBeGreaterThanOrEqual(12);
      expect(point.x).toBeLessThanOrEqual(390);
      expect(point.y).toBeGreaterThanOrEqual(698);
      expect(point.y).toBeLessThanOrEqual(754);
      expect(point.x < 107 || point.x > 294 || point.y < 716).toBe(true);
    });

    it("stays clear of the band around a floating button, not only the button", async () => {
      const point = await overlaid().tapPoint(4);

      // The unlabelled band starts at y=716 and spans the width, so only the strip above is free.
      expect(point.reachable).toBe(true);
      expect(point.y).toBeLessThan(716);
    });

    // The same screen with the list scrolled short: the row sits under the tab bar.
    function short() {
      return new MaestroAccessibilityTree({
        ui_schema: {
          abbreviations: {
            b: "bounds",
            a11y: "accessibilityText",
            c: "children",
          },
          defaults: {},
        },
        elements: [
          {
            b: "[0,0][402,874]",
            c: [
              {
                b: "[0,118][402,874]",
                c: [
                  { b: "[12,750][390,806]", a11y: "Legal" },
                  { b: "[12,806][390,862]", a11y: "Log out" },
                ],
              },
              // Screen-sized layers around the overlays let touches through.
              {
                b: "[0,0][402,874]",
                c: [
                  {
                    b: "[0,783][402,874]",
                    c: [{ b: "[160,784][241,840]", a11y: "Your Trips" }],
                  },
                ],
              },
            ],
          },
        ],
      });
    }

    it("reports an element under a tab bar as not reachable", async () => {
      expect(await short().tapPoint(4)).toMatchObject({
        covered: true,
        reachable: false,
      });
    });

    it("still reaches an element only partly under a tab bar", async () => {
      const point = await short().tapPoint(3);

      expect(point.reachable).toBe(true);
      expect(point.y).toBeLessThan(783);
    });

    it("finds an element again by its label and where it is expected", async () => {
      const signature = await overlaid().signatureOf(4);

      expect(signature).not.toBeNull();
      expect(short().rawIdNear(signature!, { x: 200, y: 400 })).toBe(4);
      expect(
        short().rawIdNear(JSON.stringify(["Nope", "", "", "", ""]), {
          x: 200,
          y: 400,
        }),
      ).toBeNull();
    });

    it("has no signature for an element without a label or resource id", async () => {
      expect(await overlaid().signatureOf(2)).toBeNull();
    });

    it("does not treat the element's own children as covering it", async () => {
      const tree = new MaestroAccessibilityTree({
        ui_schema: {
          abbreviations: {
            b: "bounds",
            a11y: "accessibilityText",
            c: "children",
          },
          defaults: {},
        },
        elements: [
          {
            b: "[0,0][100,100]",
            a11y: "Row",
            c: [{ b: "[0,0][100,100]", a11y: "Label" }],
          },
        ],
      });

      expect(await tree.tapPoint(1)).toEqual({
        x: 50,
        y: 50,
        covered: false,
        reachable: true,
      });
    });

    it("keeps the centre when the whole element is covered", async () => {
      const tree = new MaestroAccessibilityTree({
        ui_schema: {
          abbreviations: {
            b: "bounds",
            a11y: "accessibilityText",
            c: "children",
          },
          defaults: {},
        },
        elements: [
          { b: "[0,0][100,100]", a11y: "Row" },
          { b: "[0,0][402,874]", a11y: "Sheet" },
        ],
      });

      expect(await tree.tapPoint(1)).toEqual({
        x: 50,
        y: 50,
        covered: true,
        reachable: false,
      });
    });
  });

  describe("centreOf", () => {
    it("returns the midpoint of a bounds string", () => {
      expect(MaestroAccessibilityTree.centreOf("[66,177][146,203]")).toEqual({
        x: 106,
        y: 190,
      });
    });

    it("handles negative coordinates", () => {
      expect(
        MaestroAccessibilityTree.centreOf("[-16,-1590][418,1990]"),
      ).toEqual({ x: 201, y: 200 });
    });

    it("throws for an unparsable bounds string", () => {
      expect(() => MaestroAccessibilityTree.centreOf("nope")).toThrow(
        "Unparsable Maestro bounds",
      );
    });
  });
});
