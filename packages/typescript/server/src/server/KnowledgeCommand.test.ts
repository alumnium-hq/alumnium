import { describe, expect, it, vi } from "vitest";
import { KnowledgeStore } from "@alumnium/core/agents";
import { GlobalFileStorePaths } from "@alumnium/core/internal";
import {
  createMockDir,
  pushMock,
  setupBeforeEach,
} from "../../../alumnium/tests/unit/mocks.ts";
import { KnowledgeCommand } from "./KnowledgeCommand.ts";

describe("KnowledgeCommand", () => {
  const setup = setupBeforeEach(async () => {
    const storeDir = await createMockDir({ prefix: "knowledge-command" });
    pushMock(
      vi
        .spyOn(GlobalFileStorePaths, "globalSubDir")
        .mockReturnValue(storeDir.path),
    );
    const store = new KnowledgeStore();
    await store.save(null, "shared", "check", "banner is gone", "no Accept");
    await store.save("shop", "product", "do", "start a conversation", [
      "click 'Messages'",
      "click 'New Conversation'",
    ]);
    await store.save("shop", "android", "do", "start a conversation", [
      "tap the chat bubble",
    ]);
    return { storeDir, store };
  });

  async function run(
    action: (print: KnowledgeCommand.Print) => Promise<boolean>,
  ) {
    const lines: string[] = [];
    const ok = await action((line) => lines.push(line));
    return { ok, lines };
  }

  const list = (args: Partial<KnowledgeCommand.ListArgs> = {}) =>
    run((print) =>
      KnowledgeCommand.list(KnowledgeCommand.ListArgs.parse(args), print),
    );

  const validate = () => run((print) => KnowledgeCommand.validate(print));

  const explain = (args: Partial<KnowledgeCommand.ExplainArgs>) =>
    run((print) =>
      KnowledgeCommand.explain(KnowledgeCommand.ExplainArgs.parse(args), print),
    );

  it("lists lessons by layer", async () => {
    const { ok, lines } = await list();

    expect(ok).toBe(true);
    expect(lines).toEqual([
      "shared",
      "  check  banner is gone  →  no Accept",
      "shop (product)",
      "  do  start a conversation  →  click 'Messages'; click 'New Conversation'",
      "shop (android)",
      "  do  start a conversation  →  tap the chat bubble",
    ]);
  });

  it("lists lessons of a scope given as a host", async () => {
    const { store } = setup.cur;
    await store.save(
      "example-com",
      "product",
      "get",
      "total",
      "the 'Total' row",
    );

    const { ok, lines } = await list({ scope: "https://example.com/cart" });

    expect(ok).toBe(true);
    expect(lines).toEqual([
      "shared",
      "  check  banner is gone  →  no Accept",
      "example-com (product)",
      "  get  total  →  the 'Total' row",
    ]);
  });

  it("validates the store", async () => {
    expect(await validate()).toEqual({
      ok: true,
      lines: [expect.stringMatching(/is valid$/)],
    });
  });

  it("fails validation on malformed files", async () => {
    const { store } = setup.cur;
    await store.writeJson("shop/web.json", { do: { x: "not a list" } });

    const { ok, lines } = await validate();

    expect(ok).toBe(false);
    expect(lines).toEqual([expect.stringContaining("shop/web.json")]);
  });

  it("explains which lessons are sent for an instruction", async () => {
    const { store } = setup.cur;
    await store.writeJson("knowledge.json", {
      products: { shop: { apps: ["*.example.org"] } },
    });

    const { ok, lines } = await explain({
      instruction: "start a conversation",
      app: "https://shop-static.example.org",
      platform: "android",
    });

    expect(ok).toBe(true);
    expect(lines).toEqual([
      "Scope shop, platform android: 1 of 1 do lessons sent",
      "  [android] exact  start a conversation  →  tap the chat bubble",
    ]);
  });

  it("maps a scope given as a host through the manifest", async () => {
    const { store } = setup.cur;
    await store.writeJson("knowledge.json", {
      products: { shop: { apps: ["*.example.org"] } },
    });

    const { ok, lines } = await explain({
      instruction: "start a conversation",
      scope: "shop-static.example.org",
    });

    expect(ok).toBe(true);
    expect(lines).toEqual([
      "Scope shop, platform web: 1 of 1 do lessons sent",
      "  [product] exact  start a conversation  →  click 'Messages'; click 'New Conversation'",
    ]);
  });

  it("needs a scope or an app to explain", async () => {
    const { ok, lines } = await explain({
      instruction: "start a conversation",
    });

    expect(ok).toBe(false);
    expect(lines).toEqual(["explain needs --scope or --app"]);
  });
});
