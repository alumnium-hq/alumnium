import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { ServerXcodeAccessibilityTree } from "@alumnium/core/internal";
import { overlaidSource } from "./__fixtures__/overlaidSource.ts";
import { XcodeAccessibilityTree } from "./XcodeAccessibilityTree.ts";

describe(XcodeAccessibilityTree, () => {
  for (const name of [
    "todo-list",
    "todo-editor",
    "todo-ios27-empty",
    "todo-ios27-focused",
    "todo-ios27-populated",
    "todo-ios27-editing",
  ]) {
    it(`renders the ${name} hierarchy as XML`, async () => {
      const tree = await fixture(name);
      expect(await tree.toStr()).toMatchSnapshot();
      expect(
        new ServerXcodeAccessibilityTree(await tree.toStr()).toXml(),
      ).toMatchSnapshot();
      expect(await tree.toStr()).toBe(await tree.toStr());
    });
  }

  it("keeps hit points and frames available for targeting", async () => {
    const tree = await fixture("todo-list");
    expect(await tree.elementById(5)).toMatchObject({
      type: "Button",
      identifier: "add-task",
      label: "Add Task",
      hitPoint: { x: 360, y: 85 },
      frame: { x: 340, y: 65, width: 40, height: 40 },
      activationBundleId: "com.ayodeji.TodoList",
    });
    expect(await tree.toStr()).not.toContain("hitPoint");
    expect(await tree.toStr()).not.toContain("pid");
  });

  describe("tapPoint", () => {
    async function row(y: number) {
      const tree = new XcodeAccessibilityTree(overlaidSource(y));
      return tree.tapPoint(await tree.elementById(4));
    }

    it("is the hit point of an element nothing is drawn over", async () => {
      expect(await row(300)).toEqual({
        x: 200,
        y: 330,
        covered: false,
        reachable: true,
      });
    });

    it("moves to the free part when the hit point is under a later element", async () => {
      expect(await row(620)).toEqual({
        x: 200,
        y: 630,
        covered: true,
        reachable: true,
      });
    });

    it("reports an element under a bar as not reachable", async () => {
      expect(await row(700)).toMatchObject({ covered: true, reachable: false });
    });

    it("reports an element below the screen as not reachable", async () => {
      expect(await row(900)).toMatchObject({ reachable: false });
    });

    it("trusts the hit point of an element without a frame", async () => {
      const tree = new XcodeAccessibilityTree(
        "Application bundle identifier: com.example.app\nApplication, label: 'App'\n Button, label: 'Go', hitPoint: {10.0, 20.0}",
      );

      expect(tree.tapPoint(await tree.elementById(2))).toEqual({
        x: 10,
        y: 20,
        covered: false,
        reachable: true,
      });
    });
  });

  it("preserves raw IDs when scoped to a subtree", async () => {
    const tree = await fixture("todo-list");
    const scoped = await tree.scopeToArea(7);
    expect(await scoped.toStr()).toMatchSnapshot();
    expect(await scoped.elementById(8)).toBe(await tree.elementById(8));
    await expect(scoped.elementById(5)).rejects.toThrow("No element");
    expect(await tree.scopeToArea(1000)).toBe(tree);
  });

  it("resolves by identifier after an element moves and IDs change", async () => {
    const tree = await fixture("todo-list");
    const source = await readFixture("todo-list");
    const fresh = new XcodeAccessibilityTree(
      source
        .replace(
          "      Button,",
          "      Button, label: 'Cancel', hitPoint: {10, 10}\n      Button,",
        )
        .replace("{360.0, 85.0}", "{300.0, 90.0}"),
    );
    expect(fresh.resolve(await tree.elementById(5))).toMatchObject({
      id: 6,
      identifier: "add-task",
      hitPoint: { x: 300, y: 90 },
    });
  });

  it("uses ancestor identity to distinguish repeated labels", async () => {
    const tree = await fixture("todo-list");
    const source = (await readFixture("todo-list")).replace(
      "identifier: 'milk-completed', ",
      "",
    );
    const fresh = new XcodeAccessibilityTree(source);
    expect(
      fresh.resolve(await new XcodeAccessibilityTree(source).elementById(8))
        .parent?.label,
    ).toBe("Buy milk");
    const element = await tree.elementById(5);
    expect(() => tree.resolve({ ...element, identifier: "missing" })).toThrow(
      "no longer present",
    );
  });

  it("rejects indistinguishable controls instead of falling back to an index", async () => {
    const tree = new XcodeAccessibilityTree(
      "Application, label: 'Todo'\n  Button, label: 'Edit'\n  Button, label: 'Edit'",
    );
    const element = await tree.elementById(2);
    expect(() => tree.resolve(element)).toThrow("ambiguous");
  });

  it("uses labels when an accessibility identifier is reused", async () => {
    const source =
      "Application, label: 'App'\n  Button, identifier: 'Search', label: 'Search stays'\n  Button, identifier: 'Search', label: 'Search experiences'";
    const tree = new XcodeAccessibilityTree(source);
    const fresh = new XcodeAccessibilityTree(
      source.replace(
        "  Button,",
        "  StaticText, label: 'New content'\n  Button,",
      ),
    );
    expect(fresh.resolve(await tree.elementById(2))).toMatchObject({
      id: 3,
      label: "Search stays",
    });
  });

  it("uses placeholders to distinguish fields with the same identifier and label", async () => {
    const tree = new XcodeAccessibilityTree(
      "Application, label: 'App'\n  TextField, identifier: 'Search', label: 'Search', placeholderValue: 'City'\n  TextField, identifier: 'Search', label: 'Search', placeholderValue: 'Address'",
    );
    expect(
      tree.resolve(await tree.elementById(3)).attributes["placeholderValue"],
    ).toBe("Address");
  });

  it("uses nearby text to distinguish Search controls in generic containers", async () => {
    const source =
      "Application, label: 'App'\n  Other\n    StaticText, label: 'Destination'\n    TextField, label: 'Search'\n  Other\n    StaticText, label: 'Guest'\n    TextField, label: 'Search'";
    const tree = new XcodeAccessibilityTree(source);
    const fresh = new XcodeAccessibilityTree(
      source
        .replaceAll("Destination", "TEMP")
        .replaceAll("Guest", "Destination")
        .replaceAll("TEMP", "Guest"),
    );
    expect(fresh.resolve(await tree.elementById(4)).id).toBe(7);
  });

  it("uses child text to distinguish repeated unlabelled controls", async () => {
    const source =
      "Application, label: 'App'\n  Button, identifier: 'Search'\n    StaticText, label: 'Stays'\n  Button, identifier: 'Search'\n    StaticText, label: 'Experiences'";
    const tree = new XcodeAccessibilityTree(source);
    const fresh = new XcodeAccessibilityTree(
      source
        .replaceAll("Stays", "TEMP")
        .replaceAll("Experiences", "Stays")
        .replaceAll("TEMP", "Experiences"),
    );
    expect(fresh.resolve(await tree.elementById(2)).id).toBe(4);
  });

  it.each(["TextField", "SearchField", "SecureTextField", "TextView"])(
    "resolves the focused %s when labels and context are identical",
    async (type) => {
      const source = `Application, label: 'App'\n  Window\n    ScrollView\n      ${type}, label: 'Search', Keyboard Focused, hitPoint: {100, 200}\n      ${type}, label: 'Search', hitPoint: {100, 300}`;
      const tree = new XcodeAccessibilityTree(source);
      const fresh = new XcodeAccessibilityTree(
        source
          .replace(
            "      " + type,
            "      Button, label: 'Clear'\n      " + type,
          )
          .replace("{100, 200}", "{120, 240}"),
      );
      expect(
        fresh.resolve(await tree.elementById(4), { preferFocused: true }),
      ).toMatchObject({
        id: 5,
        attributes: { focused: "true" },
        hitPoint: { x: 120, y: 240 },
      });
    },
  );

  it("does not substitute the focused input for an unfocused ambiguous target", async () => {
    const tree = new XcodeAccessibilityTree(
      "Application, label: 'App'\n  SearchField, label: 'Search', Keyboard Focused, hitPoint: {100, 200}\n  SearchField, label: 'Search', hitPoint: {100, 300}",
    );
    expect(() => tree.resolve(tree.find((node) => node.id === 3)!)).toThrow(
      "ambiguous",
    );
  });

  it("rejects ambiguous inputs when focus is lost", async () => {
    const source =
      "Application, label: 'App'\n  SearchField, label: 'Search', Keyboard Focused, hitPoint: {100, 200}\n  SearchField, label: 'Search', hitPoint: {100, 300}";
    const tree = new XcodeAccessibilityTree(source);
    const target = await tree.elementById(2);
    const fresh = new XcodeAccessibilityTree(
      source.replace(", Keyboard Focused", ""),
    );
    expect(() => fresh.resolve(target, { preferFocused: true })).toThrow(
      "ambiguous",
    );
  });

  it("rejects inputs when multiple matches report keyboard focus", async () => {
    const tree = new XcodeAccessibilityTree(
      "Application, label: 'App'\n  SearchField, label: 'Search', Keyboard Focused, hitPoint: {100, 200}\n  SearchField, label: 'Search', Keyboard Focused, hitPoint: {100, 300}",
    );
    const target = await tree.elementById(2);
    expect(() => tree.resolve(target, { preferFocused: true })).toThrow(
      "ambiguous",
    );
  });

  it("does not substitute a differently labelled control when a duplicate disappears", async () => {
    const source =
      "Application, label: 'App'\n  Button, identifier: 'Search', label: 'Search stays'\n  Button, identifier: 'Search', label: 'Search experiences'";
    const tree = new XcodeAccessibilityTree(source);
    const fresh = new XcodeAccessibilityTree(
      source.replace(
        "  Button, identifier: 'Search', label: 'Search stays'\n",
        "",
      ),
    );
    expect(() =>
      fresh.resolve(tree.find((node) => node.label === "Search stays")!),
    ).toThrow("no longer present");
  });

  it("resolves duplicated remove icons by row text after rows move", async () => {
    const tree = await fixture("todo-ios27-editing");
    const source = await readFixture("todo-ios27-editing");
    const fresh = new XcodeAccessibilityTree(
      source
        .replace(/label: '(Buy milk|Buy bread)'/g, (_match, title) =>
          title === "Buy milk" ? "label: 'Buy bread'" : "label: 'Buy milk'",
        )
        .replaceAll("{44.0, 211.5}", "{80.0, 300.0}"),
    );
    // The second row now holds milk; neither the old ID nor coordinates identify it.
    for (const id of [36, 38]) {
      expect(fresh.resolve(await tree.elementById(id))).toMatchObject({
        id: 50,
        hitPoint: { x: 44, y: 289.8 },
      });
    }
  });

  it("rejects repeated controls at different points within the same row", async () => {
    const tree = new XcodeAccessibilityTree(
      "Application, label: 'Todo'\n Cell\n  StaticText, label: 'Buy milk'\n  Button, label: 'Delete', hitPoint: {20, 30}\n  Button, label: 'Delete', hitPoint: {40, 30}",
    );
    const element = await tree.elementById(4);
    expect(() => tree.resolve(element)).toThrow("ambiguous");
  });

  it("rejects controls in rows with identical titles", async () => {
    const source = (await readFixture("todo-ios27-editing")).replace(
      "Buy bread",
      "Buy milk",
    );
    const tree = new XcodeAccessibilityTree(source);
    const element = await tree.elementById(36);
    expect(() => tree.resolve(element)).toThrow("ambiguous");
  });

  it("handles overlapping applications and activation annotations", async () => {
    const tree = new XcodeAccessibilityTree(
      "Application bundle identifier: com.todo\nApplication, label: 'Todo'\n  Button, label: 'Allow', activationBundleId: com.apple.springboard\nApplication bundle identifier: com.other\nApplication, label: 'Other'\n  Button, label: 'Allow'",
    );
    expect((await tree.elementById(2)).activationBundleId).toBe(
      "com.apple.springboard",
    );
    expect((await tree.elementById(4)).activationBundleId).toBe("com.other");
    expect(tree.resolve(await tree.elementById(4)).id).toBe(4);
  });

  it("reports an empty or unavailable hierarchy", () => {
    expect(
      () =>
        new XcodeAccessibilityTree(
          "Device orientation: Portrait\nApplication is not responding",
        ),
    ).toThrow("no application");
  });

  it("parses XCTest's unquoted values, apostrophes, and control flags", async () => {
    const tree = new XcodeAccessibilityTree(
      "Application, 0xabc, pid: 123, label: 'Todo'\n  TextField, 0xdef, {{0, 0}, {100, 40}}, identifier: 'title', label: 'Alice's task', value: Buy milk, Focused, hitPoint: {50, 20}\n  Button, 0x123, label: 'Save', Disabled\n  Switch, value: 0, Selected, hitPoint: {20, 20}",
    );
    expect(await tree.elementById(2)).toMatchObject({
      label: "Alice's task",
      value: "Buy milk",
      attributes: { focused: "true" },
    });
    expect((await tree.elementById(3)).attributes["enabled"]).toBe("false");
    expect((await tree.elementById(4)).attributes["selected"]).toBe("true");
  });

  it("separates keyboard focus from a text field's value in a live iOS 27 tree", async () => {
    const tree = await fixture("todo-ios27-focused");
    expect(await tree.elementById(20)).toMatchObject({
      type: "TextField",
      value: "Buy milk",
      attributes: { focused: "true" },
    });
    const unfocused = new XcodeAccessibilityTree(
      (await readFixture("todo-ios27-focused")).replace(
        ", Keyboard Focused",
        "",
      ),
    );
    expect(tree.resolve(await unfocused.elementById(20)).id).toBe(20);
  });

  it("keeps every overlapping application's elements addressable on the server", async () => {
    const tree = new XcodeAccessibilityTree(
      "Application bundle identifier: com.todo\nApplication, label: 'Todo'\n  Button, label: 'Add'\nApplication bundle identifier: com.other\nApplication, label: 'Other'\n  Button, label: 'Allow'",
    );
    const server = new ServerXcodeAccessibilityTree(await tree.toStr());
    expect(server.toXml()).toContain('name="Allow"');
    expect(
      server.mapToolCallsToRawId([{ name: "ClickTool", args: { id: 4 } }])[0]
        ?.args.id,
    ).toBe(4);
  });
});

function readFixture(name: string): Promise<string> {
  return readFile(
    new URL(`./__fixtures__/xcode-${name}.txt`, import.meta.url),
    "utf-8",
  );
}

async function fixture(name: string): Promise<XcodeAccessibilityTree> {
  return new XcodeAccessibilityTree(await readFixture(name));
}
