import { always } from "alwaysly";
import { Element } from "domhandler";
import {
  type AccessibilityElement,
  BaseAccessibilityTree,
  XmlRenderer,
} from "@alumnium/core/internal";
import type { MaestroSession } from "../drivers/MaestroSession.ts";

/** Fallback legend, used when Maestro omits `ui_schema.abbreviations`. */
const DEFAULT_ABBREVIATIONS: Record<string, string> = {
  b: "bounds",
  txt: "text",
  rid: "resource-id",
  a11y: "accessibilityText",
  hint: "hintText",
  val: "value",
  c: "children",
};

/** Attributes rendered onto every node, in the order they should appear. */
const ATTR_ORDER = [
  "resource-id",
  "class",
  "accessibilityText",
  "content-desc",
  "hintText",
  "text",
  "value",
  "checked",
  "selected",
  "focused",
  "enabled",
  "clickable",
  "bounds",
] as const;

export namespace MaestroAccessibilityTree {
  export interface Frame {
    x: number;
    y: number;
    width: number;
    height: number;
  }

  export interface TapPoint {
    x: number;
    y: number;
    /** The element's centre is under another element. */
    covered: boolean;
    /** Some part of the element is on screen and free to tap. */
    reachable: boolean;
  }

  /** Role names inferred from the attributes Maestro provides. */
  export type Role = "TextField" | "CheckBox" | "Button" | "Text" | "View";
}

/**
 * Maestro's view hierarchy, rendered as XML with `raw_id` markers.
 *
 * Maestro normalizes iOS and Android into one flat shape of `{attributes, children}`, which means
 * it drops the platform element type — there is no `XCUIElementTypeButton` or
 * `android.widget.TextView` to key off. Roles are therefore inferred from the attributes that do
 * survive, and most nodes end up as the generic `View` that the server tree collapses away.
 */
export class MaestroAccessibilityTree extends BaseAccessibilityTree<MaestroSession.Hierarchy> {
  #hierarchy: MaestroSession.Hierarchy;
  #nextRawId: number = 0;
  #elementsByRawId: Map<number, AccessibilityElement> = new Map();
  /** Maestro's abbreviation legend, merged with the fallback. */
  #attrNames: Record<string, string>;
  /** The abbreviated key that holds child nodes, per the legend. */
  #childrenKey: string;
  #defaults: Record<string, unknown>;

  protected override get kind(): string {
    return "maestro";
  }

  constructor(hierarchy: MaestroSession.Hierarchy) {
    super(hierarchy);
    this.#hierarchy = hierarchy;
    this.#attrNames = {
      ...DEFAULT_ABBREVIATIONS,
      ...hierarchy.ui_schema?.abbreviations,
    };
    this.#childrenKey =
      Object.entries(this.#attrNames).find(
        ([, name]) => name === "children",
      )?.[0] ?? "children";
    this.#defaults = hierarchy.ui_schema?.defaults ?? {};
  }

  /** Renders the hierarchy as XML, stamping `raw_id` on every node. */
  async toStr(): Promise<string> {
    if (this.xml !== null) {
      return this.xml;
    }

    // Maestro returns a list of roots (the app window plus overlay layers such as the status
    // bar), so they get a synthetic parent the way the UIAutomator2 tree does.
    const root = new Element("root", {});
    root.children = this.#hierarchy.elements.map((node) =>
      this.#nodeToXml(node, root),
    );

    return (this.xml = XmlRenderer.render([root], {
      preserveFalseAttrs: new Set(["checked"]),
    }));
  }

  #nodeToXml(node: MaestroSession.Node, parent: Element | null): Element {
    const attrs = this.#expand(node);
    const children = this.#childrenOf(node);
    const rawId = (this.#nextRawId += 1);
    const role = this.#inferRole(attrs, children.length);

    const xmlAttrs: Record<string, string> = { raw_id: String(rawId) };
    for (const name of ATTR_ORDER) {
      const value = attrs[name];
      if (value !== undefined && value !== "") xmlAttrs[name] = value;
    }

    const element = new Element(role, xmlAttrs);
    element.parent = parent;
    element.children = children.map((child) => this.#nodeToXml(child, element));
    this.#hoistWrapperLabel(element);

    const label =
      element.attribs["accessibilityText"] ?? element.attribs["content-desc"];
    this.#elementsByRawId.set(rawId, {
      id: rawId,
      type: role,
      name: label,
      label,
      value: element.attribs["text"] ?? element.attribs["value"],
      maestroBounds: attrs["bounds"],
    });

    return element;
  }

  /** Attributes a leaf may carry and still count as "nothing but a label". */
  static readonly #INERT_ATTRS = new Set([
    "raw_id",
    "class",
    "bounds",
    "enabled",
    "content-desc",
    "text",
  ]);

  /**
   * Compose renders a control as an unlabelled clickable wrapper around a labelled leaf and an
   * empty widget shell: `<Button clickable><Text content-desc="New Task"/><Button/></Button>`.
   * The label belongs to the control. Left on the child, the wrapper is just "a Button", which
   * the elements cache can only tell apart from its siblings by position — so the cached "add
   * button" click lands on whatever unlabelled button now sits at that index. Move the label up
   * and drop the leaves that carried nothing else.
   */
  #hoistWrapperLabel(element: Element): void {
    if (element.name !== "Button") return;
    if (element.attribs["content-desc"] || element.attribs["text"]) return;
    if (element.children.length === 0) return;

    const leaves = element.children.filter(
      (child): child is Element =>
        child instanceof Element &&
        child.children.length === 0 &&
        Object.keys(child.attribs).every((attr) =>
          MaestroAccessibilityTree.#INERT_ATTRS.has(attr),
        ),
    );
    if (leaves.length !== element.children.length) return;

    const labelled = leaves.filter(
      (leaf) => leaf.attribs["content-desc"] || leaf.attribs["text"],
    );
    if (labelled.length !== 1) return;

    const [source] = labelled;
    always(source);
    const attrName = source.attribs["content-desc"] ? "content-desc" : "text";
    const merged: Record<string, string> = {
      raw_id: element.attribs["raw_id"] ?? "",
    };
    for (const name of ATTR_ORDER) {
      const value =
        name === attrName ? source.attribs[name] : element.attribs[name];
      if (value !== undefined && value !== "") merged[name] = value;
    }
    element.attribs = merged;
    element.children = [];
  }

  /**
   * Expands Maestro's abbreviated keys into full attribute names, dropping values that match
   * `ui_schema.defaults` since those carry no information.
   */
  #expand(node: MaestroSession.Node): Record<string, string> {
    const attrs: Record<string, string> = {};
    for (const [key, value] of Object.entries(node)) {
      const name = this.#attrNames[key] ?? key;
      if (name === "children") continue;
      if (value === null || value === undefined) continue;
      if (key in this.#defaults && this.#defaults[key] === value) continue;
      attrs[name] = String(value);
    }
    // Maestro omits any attribute equal to its schema default, and `checked` defaults to false —
    // so an unchecked checkbox arrives with no `checked` at all. Every other platform's source
    // (CDP on web, UIAutomator2 on Appium) reports `checked="false"` outright, and the retriever
    // relies on that: given a CheckBox with no state it declines to infer one, in either
    // direction (measured against gpt-5 with the captured Android row). For a node that is a
    // checkbox, absence *is* the state, so say so the way the other sources do.
    if (
      attrs["checked"] === undefined &&
      this.#roleFromClass(attrs["class"]) === "CheckBox"
    ) {
      attrs["checked"] = "false";
    }
    return attrs;
  }

  /** True when any node in the hierarchy carries the given `resource-id`. */
  hasResourceId(resourceId: string): boolean {
    const visit = (node: MaestroSession.Node): boolean =>
      this.#expand(node)["resource-id"] === resourceId ||
      this.#childrenOf(node).some(visit);
    return this.#hierarchy.elements.some(visit);
  }

  #childrenOf(node: MaestroSession.Node): MaestroSession.Node[] {
    const children = node[this.#childrenKey] ?? node["children"];
    return Array.isArray(children) ? (children as MaestroSession.Node[]) : [];
  }

  /**
   * Guesses a role from the attributes Maestro exposes. `hintText` is the only strong signal it
   * gives — a placeholder means a text input. Everything else is either a leaf that carries text
   * or a structural wrapper.
   */
  #inferRole(
    attrs: Record<string, string>,
    childCount: number,
  ): MaestroAccessibilityTree.Role {
    // Android reports the widget class, which is the most reliable signal there is. It must win
    // over the interactivity flag below: a Compose `EditText` is clickable too, and treating it as
    // a button would send typed text to the wrong kind of control.
    const fromClass = this.#roleFromClass(attrs["class"]);
    if (fromClass) return fromClass;
    if (attrs["hintText"]) return "TextField";
    if (attrs["checked"] !== undefined) return "CheckBox";
    const hasText =
      !!attrs["text"] ||
      !!attrs["accessibilityText"] ||
      !!attrs["content-desc"] ||
      !!attrs["value"];
    if (childCount === 0 && hasText) return "Text";
    // Android reports interactivity as a flag rather than a type. A clickable node with nothing
    // to say for itself — an unlabelled icon button, say — is still a control the model must be
    // able to target, so it must not collapse into a structural `View`.
    if (attrs["clickable"] === "true") return "Button";
    return "View";
  }

  /** Maps an Android widget class (e.g. `android.widget.EditText`) to a role, if it names one. */
  #roleFromClass(
    cls: string | undefined,
  ): MaestroAccessibilityTree.Role | null {
    const simple = cls?.split(".").at(-1);
    switch (simple) {
      case "EditText":
      case "AutoCompleteTextView":
        return "TextField";
      case "CheckBox":
      case "CheckedTextView":
      case "Switch":
      case "ToggleButton":
        return "CheckBox";
      case "Button":
      case "ImageButton":
        return "Button";
      default:
        return null;
    }
  }

  async elementById(rawId: number): Promise<AccessibilityElement> {
    // Rendering populates the id map.
    await this.toStr();

    const element = this.#elementsByRawId.get(rawId);
    if (!element) {
      throw new Error(`No element with raw_id=${rawId} found`);
    }
    return element;
  }

  async selectorFor(rawId: number): Promise<{ id?: string; text?: string }> {
    await this.elementById(rawId);
    const node = this.#findNode(this.#hierarchy.elements, rawId)!;
    const attrs = this.#expand(node);
    const resourceId = attrs["resource-id"];
    const text =
      attrs["accessibilityText"] ||
      attrs["content-desc"] ||
      attrs["text"] ||
      attrs["hintText"];
    if (!resourceId && !text)
      throw new Error(
        `Element with raw_id=${rawId} has no Maestro selector; use directional scrolling`,
      );

    const exact = (value: string) =>
      value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return {
      ...(resourceId ? { id: exact(resourceId) } : {}),
      ...(text ? { text: exact(text) } : {}),
    };
  }

  async scrollFrame(rawId: number): Promise<MaestroAccessibilityTree.Frame> {
    const element = await this.elementById(rawId);
    if (!element.maestroBounds)
      throw new Error(`Element with raw_id=${rawId} has no bounds to act on`);

    let frame = MaestroAccessibilityTree.frameOf(element.maestroBounds);
    const ancestors = this.#pathToNode(this.#hierarchy.elements, rawId)!;
    for (const ancestor of ancestors.slice(0, -1)) {
      const bounds = this.#expand(ancestor)["bounds"];
      if (!bounds) continue;
      const parent = MaestroAccessibilityTree.frameOf(bounds);
      const x = Math.max(frame.x, parent.x);
      const y = Math.max(frame.y, parent.y);
      frame = {
        x,
        y,
        width: Math.min(frame.x + frame.width, parent.x + parent.width) - x,
        height: Math.min(frame.y + frame.height, parent.y + parent.height) - y,
      };
    }
    return frame;
  }

  /**
   * The point to tap for `rawId`: the centre of its bounds, unless that point cannot be reached.
   *
   * Maestro's hierarchy gives each element's bounds, but not whether another element is drawn
   * over them, and a tap goes to whatever is on top. So the centre of an element can belong to
   * something else, for example a list row that ends up under a tab bar or a floating button
   * after a scroll: tapping it does nothing for the row and may fire the overlay's action.
   *
   * `covered` says the centre is under another element; the point is then the free point of the
   * element furthest from any cover. `reachable` is false when no part of the element is free,
   * which is the caller's cue to scroll it into view first.
   */
  async tapPoint(rawId: number): Promise<MaestroAccessibilityTree.TapPoint> {
    const element = await this.elementById(rawId);
    if (!element.maestroBounds)
      throw new Error(`Element with raw_id=${rawId} has no bounds to act on`);

    const centre = MaestroAccessibilityTree.centreOf(element.maestroBounds);
    const frame = await this.scrollFrame(rawId);
    // Nothing of it is on screen.
    if (frame.width <= 0 || frame.height <= 0)
      return { ...centre, covered: false, reachable: false };

    const covers = this.#coversOf(rawId, frame);
    const inside = (
      point: { x: number; y: number },
      cover: MaestroAccessibilityTree.Frame,
    ) =>
      point.x >= cover.x &&
      point.x <= cover.x + cover.width &&
      point.y >= cover.y &&
      point.y <= cover.y + cover.height;
    const onScreen =
      centre.x >= frame.x &&
      centre.x <= frame.x + frame.width &&
      centre.y >= frame.y &&
      centre.y <= frame.y + frame.height;
    if (onScreen && !covers.some((cover) => inside(centre, cover)))
      return { ...centre, covered: false, reachable: true };

    const clearance = (point: { x: number; y: number }) =>
      Math.min(
        Infinity,
        ...covers.map((cover) =>
          Math.hypot(
            Math.max(cover.x - point.x, 0, point.x - cover.x - cover.width),
            Math.max(cover.y - point.y, 0, point.y - cover.y - cover.height),
          ),
        ),
      );
    let best: { x: number; y: number; clearance: number } | null = null;
    for (let row = 0; row < 3; row++) {
      for (let column = 0; column < 5; column++) {
        const point = {
          x: Math.round(frame.x + (frame.width * (column + 0.5)) / 5),
          y: Math.round(frame.y + (frame.height * (row + 0.5)) / 3),
        };
        if (covers.some((cover) => inside(point, cover))) continue;
        const candidate = { ...point, clearance: clearance(point) };
        if (!best || candidate.clearance > best.clearance) best = candidate;
      }
    }
    if (!best) return { ...centre, covered: true, reachable: false };
    return { x: best.x, y: best.y, covered: true, reachable: true };
  }

  /**
   * Frames of what is drawn over `frame`, the visible part of `rawId`.
   *
   * The hierarchy lists later nodes on top of earlier ones, so a node after the element that is
   * not inside it covers whatever it overlaps. A labelled node always counts. An unlabelled one
   * counts when it holds labelled nodes and is a bar or a strip, as a tab bar or the band around
   * a floating button is: its background takes the touch between its items. Larger unlabelled
   * nodes are layout layers that span the screen and let touches through.
   */
  #coversOf(
    rawId: number,
    frame: MaestroAccessibilityTree.Frame,
  ): MaestroAccessibilityTree.Frame[] {
    const covers: MaestroAccessibilityTree.Frame[] = [];
    const screen = this.#screenFrame();
    const screenArea = screen.width * screen.height;
    let counter = 0;

    /** Returns whether the node or anything below it carries a label. */
    const visit = (node: MaestroSession.Node, within: boolean): boolean => {
      counter += 1;
      const id = counter;
      const own = within || id === rawId;
      let holdsLabel = false;
      for (const child of this.#childrenOf(node))
        holdsLabel = visit(child, own) || holdsLabel;

      const attrs = this.#expand(node);
      const labelled = MaestroAccessibilityTree.#LABEL_ATTRS.some(
        (name) => attrs[name],
      );
      // Ancestors and earlier nodes are drawn below the element, and its own nodes are part of it.
      if (own || id < rawId || !attrs["bounds"]) return labelled || holdsLabel;

      const cover = MaestroAccessibilityTree.frameOf(attrs["bounds"]);
      const strip =
        holdsLabel &&
        cover.width * cover.height <
          screenArea * MaestroAccessibilityTree.#STRIP_SHARE;
      const overlaps =
        cover.width > 0 &&
        cover.height > 0 &&
        cover.x < frame.x + frame.width &&
        cover.x + cover.width > frame.x &&
        cover.y < frame.y + frame.height &&
        cover.y + cover.height > frame.y;
      if ((labelled || strip) && overlaps) covers.push(cover);
      return labelled || holdsLabel;
    };
    for (const node of this.#hierarchy.elements) visit(node, false);
    return covers;
  }

  static readonly #LABEL_ATTRS = [
    "accessibilityText",
    "content-desc",
    "text",
    "hintText",
    "resource-id",
  ];
  /** Share of the screen below which an unlabelled node around labelled ones is a bar. */
  static readonly #STRIP_SHARE = 0.25;

  /** The screen: the bounds of the app's root node. */
  #screenFrame(): MaestroAccessibilityTree.Frame {
    for (const node of this.#hierarchy.elements) {
      const bounds = this.#expand(node)["bounds"];
      if (bounds) return MaestroAccessibilityTree.frameOf(bounds);
    }
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  /** Points for a swipe that scrolls the screen's content in `direction`. */
  screenScrollPoints(direction: "up" | "down"): {
    start: { x: number; y: number };
    end: { x: number; y: number };
  } {
    const screen = this.#screenFrame();
    const x = Math.round(screen.x + screen.width / 2);
    const middle = screen.y + screen.height / 2;
    const distance = screen.height / 4;
    const sign = direction === "down" ? 1 : -1;
    return {
      start: { x, y: Math.round(middle + distance * sign) },
      end: { x, y: Math.round(middle - distance * sign) },
    };
  }

  /**
   * What identifies `rawId` beyond its position, or null when it has neither a label nor a
   * resource id. Raw ids are positions in the hierarchy and move when the screen scrolls.
   */
  async signatureOf(rawId: number): Promise<string | null> {
    await this.elementById(rawId);
    const node = this.#findNode(this.#hierarchy.elements, rawId)!;
    return this.#signature(node);
  }

  /** The raw id of the first node with `signature`, or null. */
  rawIdOf(signature: string): number | null {
    let counter = 0;
    const visit = (node: MaestroSession.Node): number | null => {
      counter += 1;
      const id = counter;
      if (this.#signature(node) === signature) return id;
      for (const child of this.#childrenOf(node)) {
        const found = visit(child);
        if (found) return found;
      }
      return null;
    };
    for (const node of this.#hierarchy.elements) {
      const found = visit(node);
      if (found) return found;
    }
    return null;
  }

  #signature(node: MaestroSession.Node): string | null {
    const attrs = this.#expand(node);
    const parts = MaestroAccessibilityTree.#LABEL_ATTRS.map(
      (name) => attrs[name] ?? "",
    );
    return parts.some(Boolean) ? JSON.stringify(parts) : null;
  }

  /** Scopes the tree to the subtree rooted at `rawId`. */
  async scopeToArea(rawId: number): Promise<MaestroAccessibilityTree> {
    const found = this.#findNode(this.#hierarchy.elements, rawId);
    if (!found) return this;

    return new MaestroAccessibilityTree({
      ...this.#hierarchy,
      elements: [found],
    });
  }

  /**
   * Walks the raw hierarchy counting nodes in the same pre-order the renderer uses, so raw ids
   * resolve back to source nodes without re-parsing the rendered XML.
   */
  #findNode(
    nodes: MaestroSession.Node[],
    rawId: number,
  ): MaestroSession.Node | null {
    return this.#pathToNode(nodes, rawId)?.at(-1) ?? null;
  }

  #pathToNode(
    nodes: MaestroSession.Node[],
    rawId: number,
  ): MaestroSession.Node[] | null {
    let counter = 0;

    const visit = (node: MaestroSession.Node): MaestroSession.Node[] | null => {
      counter += 1;
      if (counter === rawId) return [node];
      for (const child of this.#childrenOf(node)) {
        const found = visit(child);
        if (found) return [node, ...found];
      }
      return null;
    };

    for (const node of nodes) {
      const found = visit(node);
      if (found) return found;
    }
    return null;
  }

  /** Parses the centre point of a Maestro `[x1,y1][x2,y2]` bounds string. */
  static centreOf(bounds: string): { x: number; y: number } {
    const frame = this.frameOf(bounds);
    return {
      x: Math.round(frame.x + frame.width / 2),
      y: Math.round(frame.y + frame.height / 2),
    };
  }

  static frameOf(bounds: string): MaestroAccessibilityTree.Frame {
    const match = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(bounds);
    if (!match) throw new Error(`Unparsable Maestro bounds: ${bounds}`);
    const [x1, y1, x2, y2] = match.slice(1).map(Number) as [
      number,
      number,
      number,
      number,
    ];
    return {
      x: x1,
      y: y1,
      width: x2 - x1,
      height: y2 - y1,
    };
  }
}
