import { describe, expect, it, vi } from "vitest";
import type { AppId } from "../AppId.ts";
import type { BaseDriver } from "../drivers/BaseDriver.ts";
import { Model } from "../Model.ts";
import { SessionManager } from "../server/session/SessionManager.ts";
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

  describe("knowledge", () => {
    const app = "example-com" as AppId;

    function setup() {
      const driver = {
        platform: "chromium",
        kind: "playwright",
        supportedTools: new Set(),
        app: async () => app,
      } as unknown as BaseDriver;
      const al = new Alumni(driver, { model: Model.parse("openai") });
      const addLesson = vi
        .spyOn(al.client, "addLesson")
        .mockResolvedValue(undefined);
      const forgetLesson = vi
        .spyOn(al.client, "forgetLesson")
        .mockResolvedValue(true);
      const purgeLayer = vi
        .spyOn(al.client, "purgeLayer")
        .mockResolvedValue(undefined);
      return { al, addLesson, forgetLesson, purgeLayer };
    }

    it("teaches do", async () => {
      const { al, addLesson } = setup();

      await al.knowledge.do("log in", ["click button 'Login'"]);

      expect(addLesson).toHaveBeenCalledWith({
        kind: "do",
        instruction: "log in",
        value: ["click button 'Login'"],
        app,
        layer: "product",
      });
    });

    it.each(["get", "check", "find", "area"] as const)(
      "teaches %s",
      async (kind) => {
        const { al, addLesson } = setup();

        await al.knowledge[kind]("total", "use the 'Total' row");

        expect(addLesson).toHaveBeenCalledWith({
          kind,
          instruction: "total",
          value: "use the 'Total' row",
          app,
          layer: "product",
        });
      },
    );
  });

  describe("knowledge layers", () => {
    function setup() {
      const driver = {
        platform: "chromium",
        kind: "playwright",
        supportedTools: new Set(),
        app: async () => "example-com" as AppId,
      } as unknown as BaseDriver;
      const al = new Alumni(driver, { model: Model.parse("openai") });
      const addLesson = vi
        .spyOn(al.client, "addLesson")
        .mockResolvedValue(undefined);
      const forgetLesson = vi
        .spyOn(al.client, "forgetLesson")
        .mockResolvedValue(true);
      const purgeLayer = vi
        .spyOn(al.client, "purgeLayer")
        .mockResolvedValue(undefined);
      return { al, addLesson, forgetLesson, purgeLayer };
    }

    it("teaches lessons for a platform", async () => {
      const { al, addLesson } = setup();

      await al.knowledge.on("android").do("log in", ["tap 'Login'"]);
      await al.knowledge.on("ios").find("login", "button 'Sign in'");

      expect(addLesson).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "do", layer: "android" }),
      );
      expect(addLesson).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "find", layer: "ios" }),
      );
    });

    it("teaches shared lessons", async () => {
      const { al, addLesson } = setup();

      await al.knowledge.shared().check("banner is gone", "no 'Accept' button");

      expect(addLesson).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "check", layer: "shared" }),
      );
    });

    it("forgets lessons in a layer", async () => {
      const { al, forgetLesson } = setup();

      await expect(al.knowledge.forget("do", "log in")).resolves.toBe(true);
      await al.knowledge.on("web").forget("find", "login");

      expect(forgetLesson).toHaveBeenNthCalledWith(1, {
        kind: "do",
        instruction: "log in",
        app: "example-com",
        layer: "product",
      });
      expect(forgetLesson).toHaveBeenNthCalledWith(2, {
        kind: "find",
        instruction: "login",
        app: "example-com",
        layer: "web",
      });
    });

    it("purges a layer", async () => {
      const { al, purgeLayer } = setup();

      await al.knowledge.purge();
      await al.knowledge.shared().purge();

      expect(purgeLayer).toHaveBeenNthCalledWith(1, {
        app: "example-com",
        layer: "product",
      });
      expect(purgeLayer).toHaveBeenNthCalledWith(2, {
        app: "example-com",
        layer: "shared",
      });
    });

    it("teaches lessons for the named app", async () => {
      const { al, addLesson, forgetLesson, purgeLayer } = setup();
      const todo = al.knowledge.app("https://todo.example.com/login");

      await todo.do("log in", ["click 'Login'"]);
      await todo.on("ios").find("login", "button 'Sign in'");
      await todo.forget("do", "log in");
      await todo.purge();

      expect(addLesson).toHaveBeenCalledWith(
        expect.objectContaining({ app: "todo-example-com", layer: "product" }),
      );
      expect(addLesson).toHaveBeenCalledWith(
        expect.objectContaining({ app: "todo-example-com", layer: "ios" }),
      );
      expect(forgetLesson).toHaveBeenCalledWith(
        expect.objectContaining({ app: "todo-example-com" }),
      );
      expect(purgeLayer).toHaveBeenCalledWith(
        expect.objectContaining({ app: "todo-example-com" }),
      );
    });
  });

  it("passes the knowledge scope to the session", () => {
    const createSession = vi.spyOn(SessionManager.prototype, "createSession");
    const driver = {
      platform: "chromium",
      kind: "playwright",
      supportedTools: new Set(),
    } as unknown as BaseDriver;

    new Alumni(driver, {
      model: Model.parse("openai"),
      knowledge: "shop",
    });

    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({ knowledge: "shop" }),
    );
    createSession.mockRestore();
  });
});
