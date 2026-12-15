import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ActorAgent,
  AreaAgent,
  ChangesAnalyzerAgent,
  LocatorAgent,
  PlannerAgent,
  RetrieverAgent,
  SessionManager,
} from "@alumnium/core/agents";
import {
  CreateSessionResponse,
  Env,
  GlobalFileStorePaths,
  type Http,
  Model,
} from "@alumnium/core/internal";
import { createMockDir, pushMock } from "../../../alumnium/tests/unit/mocks.ts";
import { serverApp } from "./serverApp.ts";

describe("serverApp", () => {
  beforeEach(() => {
    serverApp.store.sessions = new SessionManager();
    // Persisting knowledge is opt-in, so enable it for the tests of persistence.
    vi.stubEnv("ALUMNIUM_KNOWLEDGE", "true");
    Env.reset();

    pushMock(
      vi
        .spyOn(PlannerAgent.prototype, "invoke")
        .mockResolvedValue([
          "Explanation",
          [
            "Step 1: Click New Todo Input field",
            "Step 2: Enter 'Buy milk'",
            "Step 3: Press Enter",
          ],
        ]),

      vi.spyOn(ActorAgent.prototype, "invoke").mockResolvedValue([
        "Clicking the element and typing text",
        [
          { name: "click", args: { id: 2 } },
          { name: "type", args: { id: 2, text: "Buy milk" } },
        ],
      ]),

      vi
        .spyOn(RetrieverAgent.prototype, "invoke")
        .mockResolvedValue([
          "Found the requested information in the accessibility tree",
          "true",
        ]),

      vi.spyOn(AreaAgent.prototype, "invoke").mockResolvedValue({
        id: 3,
        explanation: "Found the TODO list area",
      }),

      vi
        .spyOn(LocatorAgent.prototype, "invoke")
        .mockResolvedValue([
          { id: 4, explanation: "Found the checkbox element" },
        ]),

      vi
        .spyOn(ChangesAnalyzerAgent.prototype, "invoke")
        .mockResolvedValue("Button text changed from 'Click me' to 'Submit'."),
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Env.reset();
  });

  describe("GET /health", () => {
    it("responds with health status", async () => {
      const response = await serverApp.handle(createRequest("GET", "/health"));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: "healthy" });
    });
  });

  describe("cross-origin requests", () => {
    const origin = "https://example.org";

    it("rejects listing sessions", async () => {
      await createSession();
      const response = await serverApp.handle(
        createRequest("GET", "/sessions", undefined, { origin }),
      );
      expect(response.status).toBe(403);
      expect(await response.text()).toBe("");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    });

    it("rejects deleting a session", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("DELETE", `/sessions/${sessionId}`, undefined, {
          origin,
        }),
      );
      expect(response.status).toBe(403);
      expect(serverApp.store.sessions.listSessions()).toEqual([sessionId]);
    });

    it("rejects preflight requests", async () => {
      const response = await serverApp.handle(
        createRequest("OPTIONS", "/sessions", undefined, {
          origin,
          "access-control-request-method": "DELETE",
        }),
      );
      expect(response.status).toBe(403);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    });

    it("doesn't send CORS headers without an origin", async () => {
      const response = await serverApp.handle(
        createRequest("GET", "/sessions"),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    });

    it("allows same-origin requests", async () => {
      const response = await serverApp.handle(
        createRequest("GET", "/sessions", undefined, {
          origin: "http://localhost",
        }),
      );
      expect(response.status).toBe(200);
    });
  });

  describe("POST /sessions", () => {
    async function postSession(model: { provider?: string; name?: string }) {
      const response = await serverApp.handle(
        createRequest("POST", "/sessions", {
          ...model,
          platform: "chromium",
          tools: [],
        }),
      );
      const body = CreateSessionResponse.parse(await response.json());
      return {
        model: body.model,
        session: serverApp.store.sessions.getSession(body.session_id)!,
      };
    }

    it("binds the requested model to its provider", async () => {
      const { model, session } = await postSession({
        provider: "anthropic",
        name: "claude-haiku-5-5",
      });
      expect(model).toBe("anthropic/claude-haiku-5-5");
      expect(Model.hasProvider(session.model)).toBe(true);
    });

    it("defaults to ALUMNIUM_MODEL", async () => {
      vi.stubEnv("ALUMNIUM_MODEL", "google");
      const { model, session } = await postSession({});
      expect(model).toBe(`google/${Model.defaultProviderModel("google")}`);
      expect(Model.hasProvider(session.model)).toBe(true);
    });

    it("validates payload", async () => {
      const emptyBodyResponse = await serverApp.handle(
        createRequest("POST", "sessions", {}),
      );
      expect(emptyBodyResponse.status).toBe(500);
      expect(await emptyBodyResponse.json()).toEqual({
        message: expect.stringMatching("Error"),
        stack: expect.any(String),
      });
    });

    it("creates concurrent sessions", async () => {
      const sessionIds: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const response = await serverApp.handle(
          createRequest("POST", "/sessions", {
            provider: "anthropic",
            name: `test-model-${i}`,
            platform: "chromium",
            tools: getSampleToolSchemas(),
          }),
        );
        expect(response.status).toBe(200);
        const data = CreateSessionResponse.parse(await response.json());
        sessionIds.push(data.session_id);
      }

      const response = await serverApp.handle(
        createRequest("GET", "/sessions"),
      );
      expect(await response.json()).toEqual([...sessionIds]);
    });
  });

  describe("GET /sessions", () => {
    it("responds with sessions lists", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("GET", "/sessions"),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([sessionId]);
    });
  });

  describe("DELETE /sessions/:session_id", () => {
    it("deletes sessions", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("DELETE", `/sessions/${sessionId}`),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toBe(true);
    });

    it("responds with 404 when session does not exist", async () => {
      const response = await serverApp.handle(
        createRequest("DELETE", "/sessions/nonexistent"),
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        message: "Session not found",
      });
    });
  });

  describe("GET /sessions/:session_id/stats", () => {
    it("responds with session stats", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("GET", `/sessions/${sessionId}/stats`),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        cache: {
          input_tokens: 0,
          output_tokens: 0,
          total_tokens: 0,
          cache_creation: 0,
          cache_read: 0,
          reasoning: 0,
        },
        total: {
          input_tokens: 0,
          output_tokens: 0,
          total_tokens: 0,
          cache_creation: 0,
          cache_read: 0,
          reasoning: 0,
        },
      });
    });

    it("responds with 404 when session does not exist", async () => {
      const response = await serverApp.handle(
        createRequest("GET", "/sessions/nonexistent/stats"),
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        message: "Session not found",
      });
    });
  });

  describe("POST /sessions/:session_id/plans", () => {
    it("passes cache false to the planner", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/plans`, {
          app: "test",
          goal: "open settings",
          accessibility_tree: sampleAccessibilityTree,
          cache: false,
        }),
      );

      expect(response.status).toBe(200);
      expect(PlannerAgent.prototype.invoke).toHaveBeenCalledWith(
        "open settings",
        expect.any(String),
        undefined,
        {},
        false,
      );
    });

    it.each([undefined, null, "cGxhbi1pbWFnZQ=="])(
      "passes an optional screenshot to the planner (%s)",
      async (screenshot) => {
        const sessionId = await createSession();
        const response = await serverApp.handle(
          createRequest("POST", `/sessions/${sessionId}/plans`, {
            app: "test",
            goal: "open settings",
            accessibility_tree: sampleAccessibilityTree,
            screenshot,
          }),
        );

        expect(response.status).toBe(200);
        expect(PlannerAgent.prototype.invoke).toHaveBeenCalledWith(
          "open settings",
          expect.stringContaining("<RootWebArea"),
          screenshot ?? undefined,
          {},
          true,
        );
      },
    );

    it("plans actions", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/plans`, {
          app: "test",
          goal: "fill out the login form",
          accessibility_tree: sampleAccessibilityTree,
          url: "https://example.com/login",
          title: "Login Page",
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        explanation: "Explanation",
        steps: [
          "Step 1: Click New Todo Input field",
          "Step 2: Enter 'Buy milk'",
          "Step 3: Press Enter",
        ],
      });
    });

    it("responds with 404 when session does not exist", async () => {
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/nonexistent/plans`, {
          app: "test",
          goal: "click submit button",
          accessibility_tree: sampleAccessibilityTree,
        }),
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        message: "Session not found",
      });
    });

    it("validates payload", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/plans`, {
          goal: "click button",
        }),
      );
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        message: expect.stringMatching("Error"),
        stack: expect.any(String),
      });
    });
  });

  describe("POST /sessions/:session_id/steps", () => {
    it("passes cache false to the actor", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/steps`, {
          app: "test",
          goal: "create 'Buy milk' todo item",
          step: "click New Todo Input field",
          accessibility_tree: sampleAccessibilityTree,
          cache: false,
        }),
      );

      expect(response.status).toBe(200);
      expect(ActorAgent.prototype.invoke).toHaveBeenCalledWith(
        "create 'Buy milk' todo item",
        "click New Todo Input field",
        expect.any(String),
        undefined,
        {},
        false,
      );
    });

    it("executes step actions", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/steps`, {
          app: "test",
          goal: "create 'Buy milk' todo item",
          step: "click New Todo Input field",
          accessibility_tree: sampleAccessibilityTree,
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        actions: [
          { args: { id: 9 }, name: "click" },
          { args: { id: 9, text: "Buy milk" }, name: "type" },
        ],
        explanation: "Clicking the element and typing text",
      });
    });

    it("passes the screenshot to the actor while preserving raw ID mapping and URL exclusion", async () => {
      const sessionId = await createSession(["url"]);
      const screenshot = "c2NyZWVuc2hvdA==";
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/steps`, {
          app: "test",
          goal: "create 'Buy milk' todo item",
          step: "click New Todo Input field",
          accessibility_tree: sampleAccessibilityTree,
          screenshot,
        }),
      );

      expect(response.status).toBe(200);
      expect(ActorAgent.prototype.invoke).toHaveBeenCalledWith(
        "create 'Buy milk' todo item",
        "click New Todo Input field",
        expect.not.stringContaining('url="'),
        screenshot,
        {},
        true,
      );
      expect(await response.json()).toEqual({
        actions: [
          { args: { id: 9 }, name: "click" },
          { args: { id: 9, text: "Buy milk" }, name: "type" },
        ],
        explanation: "Clicking the element and typing text",
      });
    });
  });

  describe("POST /sessions/:session_id/statements", () => {
    it("executes statement", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/statements`, {
          app: "test",
          statement: "there is a submit button on the page",
          accessibility_tree: sampleAccessibilityTree,
          url: "https://example.com",
          title: "Test Page",
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        explanation:
          "Found the requested information in the accessibility tree",
        result: "true",
      });
    });

    it.each([
      [undefined, true],
      [true, true],
      [false, false],
    ])("passes cache %s to the retriever", async (cache, expected) => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/statements`, {
          app: "test",
          statement: "there is a submit button on the page",
          accessibility_tree: sampleAccessibilityTree,
          cache,
        }),
      );

      expect(response.status).toBe(200);
      expect(RetrieverAgent.prototype.invoke).toHaveBeenCalledWith(
        expect.objectContaining({ cache: expected }),
      );
    });
  });

  describe("POST /sessions/:session_id/areas", () => {
    it("responds with area", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/areas`, {
          app: "test",
          description: "find the login form area",
          accessibility_tree: sampleAccessibilityTree,
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        explanation: "Found the TODO list area",
        id: 14,
      });
    });
  });

  describe("POST /sessions/:session_id/elements", () => {
    it("finds element", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/elements`, {
          app: "test",
          description: "submit button",
          accessibility_tree: sampleAccessibilityTree,
        }),
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        elements: [{ id: 16, explanation: "Found the checkbox element" }],
      });
    });

    it.each([
      [undefined, true],
      [true, true],
      [false, false],
    ])("passes cache %s to the locator", async (cache, expected) => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/elements`, {
          app: "test",
          description: "submit button",
          accessibility_tree: sampleAccessibilityTree,
          cache,
        }),
      );

      expect(response.status).toBe(200);
      expect(LocatorAgent.prototype.invoke).toHaveBeenCalledWith(
        "submit button",
        expect.any(String),
        expected,
      );
    });
  });

  describe("POST /sessions/:session_id/changes", () => {
    it.each([
      [undefined, true],
      [false, false],
    ])("passes cache %s to the changes analyzer", async (cache, expected) => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/changes`, {
          app: "test",
          before: { accessibility_tree: sampleAccessibilityTree, url: "" },
          after: { accessibility_tree: sampleAccessibilityTree, url: "" },
          cache,
        }),
      );

      expect(response.status).toBe(200);
      expect(ChangesAnalyzerAgent.prototype.invoke).toHaveBeenCalledWith(
        expect.any(String),
        expected,
        undefined,
      );
    });

    it("passes screenshots to the changes analyzer", async () => {
      const sessionId = await createSession();
      const state = { accessibility_tree: sampleAccessibilityTree, url: "" };
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/changes`, {
          app: "test",
          before: { ...state, screenshot: "before" },
          after: { ...state, screenshot: "after" },
        }),
      );

      expect(response.status).toBe(200);
      expect(ChangesAnalyzerAgent.prototype.invoke).toHaveBeenCalledWith(
        expect.any(String),
        true,
        { before: "before", after: "after" },
      );
    });

    it("analyzes UI changes", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/changes`, {
          app: "test",
          before: {
            accessibility_tree: sampleAccessibilityTree,
            url: "https://example.com/page",
          },
          after: {
            accessibility_tree: sampleAccessibilityTree,
            url: "https://example.com/page",
          },
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        result:
          "URL did not change. Button text changed from 'Click me' to 'Submit'.",
      });
    });

    it("analyzes UI changes with URL change", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/changes`, {
          app: "test",
          before: {
            accessibility_tree: sampleAccessibilityTree,
            url: "https://example.com/page1",
          },
          after: {
            accessibility_tree: sampleAccessibilityTree,
            url: "https://example.com/page2",
          },
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        result:
          "URL changed to https://example.com/page2. Button text changed from 'Click me' to 'Submit'.",
      });
    });

    it("analyzes UI changes with empty URL", async () => {
      const sessionId = await createSession();

      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/changes`, {
          app: "test",
          before: {
            accessibility_tree: sampleAccessibilityTree,
            url: "",
          },
          after: {
            accessibility_tree: sampleAccessibilityTree,
            url: "",
          },
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        result: "Button text changed from 'Click me' to 'Submit'.",
      });
    });
  });

  describe("POST /sessions/:session_id/lessons", () => {
    it("rejects lessons before the app is known", async () => {
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/lessons`, {
          kind: "do",
          instruction: "login to the app",
          value: ["fill username field", "fill password field", "click submit"],
          app: "about:blank",
        }),
      );
      expect(response.status).toBe(500);
      expect(await response.json()).toMatchObject({
        message: expect.stringMatching(/before the app is known/),
      });
    });

    it("persists do lessons for the app", async () => {
      const storeDir = await createMockDir({ prefix: "server-knowledge" });
      pushMock(
        vi
          .spyOn(GlobalFileStorePaths, "globalSubDir")
          .mockReturnValue(storeDir.path),
      );
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/lessons`, {
          kind: "do",
          instruction: "login to the app",
          value: ["click submit"],
          app: "https://example.com",
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        success: true,
        message: "Lesson added successfully",
      });
      expect(await storeDir.flatTree()).toEqual(["example-com/lessons.json"]);
    });
  });

  describe("POST /sessions knowledge", () => {
    it("persists lessons in the knowledge scope without an app", async () => {
      const storeDir = await createMockDir({ prefix: "server-scope" });
      pushMock(
        vi
          .spyOn(GlobalFileStorePaths, "globalSubDir")
          .mockReturnValue(storeDir.path),
      );
      const sessionId = await createSession([], { knowledge: "shop" });
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/lessons`, {
          kind: "do",
          instruction: "login to the app",
          value: ["click submit"],
        }),
      );
      expect(response.status).toBe(200);
      expect(await storeDir.flatTree()).toEqual(["shop/lessons.json"]);
    });

    it("rejects invalid knowledge scopes", async () => {
      const response = await serverApp.handle(
        createRequest("POST", "/sessions", {
          provider: "anthropic",
          platform: "chromium",
          tools: [],
          knowledge: "../escape",
        }),
      );
      expect(response.status).toBe(500);
    });
  });

  describe("POST /sessions/:session_id/lessons hints", () => {
    it("persists hint lessons for the app", async () => {
      const storeDir = await createMockDir({ prefix: "server-hints" });
      pushMock(
        vi
          .spyOn(GlobalFileStorePaths, "globalSubDir")
          .mockReturnValue(storeDir.path),
      );
      const sessionId = await createSession();
      const response = await serverApp.handle(
        createRequest("POST", `/sessions/${sessionId}/lessons`, {
          kind: "get",
          instruction: "total amount",
          value: "use the 'Total' row",
          app: "https://example.com",
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        success: true,
        message: "Lesson added successfully",
      });
      expect(await storeDir.flatTree()).toEqual(["example-com/lessons.json"]);
    });

    it("rejects values that don't match the kind", async () => {
      const sessionId = await createSession();
      const request = (body: unknown) =>
        serverApp.handle(
          createRequest("POST", `/sessions/${sessionId}/lessons`, body),
        );

      const doWithHint = await request({
        kind: "do",
        instruction: "log in",
        value: "click login",
      });
      const hintWithActions = await request({
        kind: "find",
        instruction: "login",
        value: ["button Sign in"],
      });

      expect(doWithHint.status).toBe(500);
      expect(hintWithActions.status).toBe(500);
    });
  });

  describe("POST /sessions/:session_id/lessons layers", () => {
    async function setupStore() {
      const storeDir = await createMockDir({ prefix: "server-lessons" });
      pushMock(
        vi
          .spyOn(GlobalFileStorePaths, "globalSubDir")
          .mockReturnValue(storeDir.path),
      );
      const sessionId = await createSession([], { knowledge: "shop" });
      const post = (path: string, body: unknown) =>
        serverApp.handle(
          createRequest("POST", `/sessions/${sessionId}${path}`, body),
        );
      return { storeDir, post };
    }

    it("persists lessons in the requested layer", async () => {
      const { storeDir, post } = await setupStore();

      const response = await post("/lessons", {
        kind: "do",
        instruction: "login to the app",
        value: ["tap submit"],
        layer: "android",
      });

      expect(response.status).toBe(200);
      expect(await storeDir.flatTree()).toEqual(["shop/android.json"]);
    });

    it("forgets a lesson", async () => {
      const { storeDir, post } = await setupStore();
      await post("/lessons", {
        kind: "find",
        instruction: "login",
        value: "button Sign in",
      });

      const response = await post("/lessons/forget", {
        kind: "find",
        instruction: "login",
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ forgotten: true });
      expect(await storeDir.flatTree()).toEqual([]);
    });

    it("forgets and purges lessons of the requested app", async () => {
      const storeDir = await createMockDir({ prefix: "server-lessons-app" });
      pushMock(
        vi
          .spyOn(GlobalFileStorePaths, "globalSubDir")
          .mockReturnValue(storeDir.path),
      );
      const sessionId = await createSession();
      const post = (path: string, body: unknown) =>
        serverApp.handle(
          createRequest("POST", `/sessions/${sessionId}${path}`, body),
        );
      const app = "https://example.com";
      await post("/lessons", {
        kind: "find",
        instruction: "a",
        value: "x",
        app,
      });
      await post("/lessons", {
        kind: "find",
        instruction: "b",
        value: "y",
        app,
      });

      const forgotten = await post("/lessons/forget", {
        kind: "find",
        instruction: "a",
        app,
      });
      expect(await forgotten.json()).toEqual({ forgotten: true });

      const purged = await post("/lessons/purge", { app });
      expect(purged.status).toBe(200);
      expect(await storeDir.flatTree()).toEqual([]);
    });

    it("purges a layer", async () => {
      const { storeDir, post } = await setupStore();
      await post("/lessons", {
        kind: "do",
        instruction: "login to the app",
        value: ["click submit"],
        layer: "shared",
      });

      const response = await post("/lessons/purge", { layer: "shared" });

      expect(response.status).toBe(200);
      expect(await storeDir.flatTree()).toEqual([]);
    });
  });
});

async function createSession(
  excludeAttributes: string[] = [],
  body: Record<string, unknown> = {},
) {
  const response = await serverApp.handle(
    createRequest("POST", "/sessions", {
      provider: "anthropic",
      name: "claude-haiku-5-5",
      platform: "chromium",
      tools: getSampleToolSchemas(),
      exclude_attributes: excludeAttributes,
      ...body,
    }),
  );
  return CreateSessionResponse.parse(await response.json()).session_id;
}

function createRequest(
  method: Http.Method | "OPTIONS",
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const init: RequestInit = { method, headers };
  if (typeof body === "object" && body) {
    Object.assign(init, {
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }
  return new Request(`http://localhost/v1${path}`, init);
}

function getSampleToolSchemas() {
  return [
    {
      type: "function",
      function: {
        name: "ClickTool",
        description: "Click an element.",
        parameters: {
          type: "object",
          properties: {
            id: { type: "integer", description: "Element identifier (ID)" },
          },
          required: ["id"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "TypeTool",
        description:
          "Type text into an element. Automatically focuses the element and clears it before typing.",
        parameters: {
          type: "object",
          properties: {
            id: { type: "integer", description: "Element identifier (ID)" },
            text: {
              type: "string",
              description: "Text to type into an element",
            },
          },
          required: ["id", "text"],
        },
      },
    },
  ];
}

var sampleAccessibilityTree = `<RootWebArea raw_id="1" name="Todo app"><textbox raw_id="9" name="New Todo Input" /><group raw_id="14" name="TODO list"><checkbox raw_id="16" name="Buy milk" /></group><button raw_id="20" name="Submit" /></RootWebArea>`;
