import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Env } from "@alumnium/core/internal";
import {
  createMockDir,
  setupBeforeEach,
} from "../../alumnium/tests/unit/mocks.ts";
import { FileTestCache } from "./FileTestCache.ts";
import { Recording } from "./Recording.ts";

const LONG_AGO = new Date("2026-01-01T00:00:00.000Z");

const AGENT = "test-agent";

function key(text: string, agent = AGENT): Recording.Key {
  return { text, agent };
}

function createRecording(
  text: string,
  version = 1,
  agent = AGENT,
): Recording.Type {
  return {
    id: Recording.textToId(text),
    version,
    text,
    agent,
    alumnium: { version: "0.0.0" },
    hostVars: [],
    steps: [{ kind: "narration", narration: "assistant", text: "Done" }],
    verdict: { status: "success", details: "" },
  };
}

describe("FileTestCache", () => {
  const dir = setupBeforeEach(() => createMockDir({ prefix: "test-cache" }));

  function createCache() {
    return new FileTestCache({ dir: dir.cur.path });
  }

  async function saveLongAgo(recording: Recording.Type): Promise<string> {
    const cache = createCache();
    await cache.update(recording);
    await cache.save();
    const filePath = path.join(
      dir.cur.path,
      recording.id,
      `${recording.agent}.json`,
    );
    await fs.utimes(filePath, LONG_AGO, LONG_AGO);
    return filePath;
  }

  it("defaults to the tests directory of the cache path", () => {
    vi.spyOn(Env, "ALUMNIUM_CACHE_PATH", "get").mockReturnValue("/tmp/cache");

    expect(new FileTestCache().dir).toBe(path.join("/tmp/cache", "tests"));
  });

  it("misses a test with no recording", async () => {
    const cache = createCache();

    expect(await cache.lookup(key("test"))).toBeNull();
    expect(cache.lookups).toEqual({ hits: 0, misses: 1 });
  });

  it("serves a staged recording before it is saved", async () => {
    const cache = createCache();
    await cache.update(createRecording("test"));

    expect(await cache.lookup(key("test"))).toEqual(createRecording("test"));
    expect(cache.lookups).toEqual({ hits: 1, misses: 0 });
    expect(await fs.readdir(dir.cur.path)).toEqual([]);
  });

  it("saves recordings as <xxh64(text)>/<agent>.json", async () => {
    const cache = createCache();
    const recording = createRecording("test");
    await cache.update(recording);
    await cache.save();

    expect(await fs.readdir(dir.cur.path)).toEqual([recording.id]);
    expect(await fs.readdir(path.join(dir.cur.path, recording.id))).toEqual([
      `${AGENT}.json`,
    ]);
    expect(await createCache().lookup(key("  test\n"))).toEqual(recording);
  });

  it("keeps updates staged while saving", async () => {
    const cache = createCache();
    await cache.update(createRecording("a"));
    const saving = cache.save();
    await cache.update(createRecording("b"));
    await cache.update(createRecording("a", 2));
    await saving;

    expect(await createCache().lookup(key("a"))).toEqual(createRecording("a"));
    expect(await createCache().lookup(key("b"))).toBeNull();

    await cache.save();

    expect(await createCache().lookup(key("a"), { version: 2 })).toEqual(
      createRecording("a", 2),
    );
    expect(await createCache().lookup(key("b"))).toEqual(createRecording("b"));
  });

  it("discards staged recordings", async () => {
    const cache = createCache();
    await cache.update(createRecording("test"));
    await cache.discard();
    await cache.save();

    expect(await cache.lookup(key("test"))).toBeNull();
    expect(await fs.readdir(dir.cur.path)).toEqual([]);
  });

  it("replaces a recording of the same key", async () => {
    const cache = createCache();
    await cache.update(createRecording("test"));
    await cache.save();
    const updated: Recording.Type = {
      ...createRecording("test"),
      verdict: { status: "failure", details: "Failed" },
    };
    await cache.update(updated);
    await cache.save();

    expect(await createCache().lookup(key("test"))).toEqual(updated);
  });

  it("keeps recordings of other agents apart", async () => {
    const cache = createCache();
    const agents = ["claude-test-data", "claude-execution", "codex"];
    for (const agent of agents)
      await cache.update(createRecording("test", 1, agent));
    await cache.save();

    const id = Recording.textToId("test");
    expect((await fs.readdir(path.join(dir.cur.path, id))).toSorted()).toEqual([
      "claude-execution.json",
      "claude-test-data.json",
      "codex.json",
    ]);
    for (const agent of agents)
      expect(await createCache().lookup(key("test", agent))).toEqual(
        createRecording("test", 1, agent),
      );
    expect(await createCache().lookup(key("test", "claude"))).toBeNull();
  });

  it("isolates returned recordings from the cache", async () => {
    const cache = createCache();
    const recording = createRecording("test");
    await cache.update(recording);
    recording.agent = "mutated";
    const found = await cache.lookup(key("test"));
    if (found) found.text = "mutated";

    expect(await cache.lookup(key("test"))).toEqual(createRecording("test"));
  });

  it("misses a recording of another version", async () => {
    const cache = createCache();
    await cache.update(createRecording("test", 1));
    await cache.save();

    expect(await cache.lookup(key("test"), { version: 2 })).toBeNull();
    expect(await cache.lookup(key("test"))).toEqual(createRecording("test", 1));
    expect(cache.lookups).toEqual({ hits: 1, misses: 1 });
  });

  it("replaces a recording of another version on save", async () => {
    const cache = createCache();
    await cache.update(createRecording("test", 1));
    await cache.save();
    await cache.update(createRecording("test", 2));
    await cache.save();

    expect(await createCache().lookup(key("test"), { version: 2 })).toEqual(
      createRecording("test", 2),
    );
    expect(await createCache().lookup(key("test"))).toBeNull();
  });

  it("leaves a saved recording's mtime alone on lookup", async () => {
    const recording = createRecording("test");
    const filePath = await saveLongAgo(recording);

    await createCache().lookup(key("test"));

    expect((await fs.stat(filePath)).mtime).toEqual(LONG_AGO);
  });

  it("touches a saved recording without changing it", async () => {
    const recording = createRecording("test");
    const filePath = await saveLongAgo(recording);

    await createCache().touch(key("test"));

    expect((await fs.stat(filePath)).mtimeMs).toBeGreaterThan(
      LONG_AGO.getTime(),
    );
    expect(await createCache().lookup(key("test"))).toEqual(recording);
  });

  it("touches only the recording of its agent", async () => {
    const filePath = await saveLongAgo(createRecording("test"));

    await createCache().touch(key("test", "codex"));

    expect((await fs.stat(filePath)).mtime).toEqual(LONG_AGO);
  });

  it("touches nothing when there's no saved recording", async () => {
    await expect(createCache().touch(key("test"))).resolves.toBeUndefined();
    expect(await fs.readdir(dir.cur.path)).toEqual([]);
  });

  it("misses a recording that fails to parse", async () => {
    const id = Recording.textToId("test");
    await fs.mkdir(path.join(dir.cur.path, id));
    await fs.writeFile(
      path.join(dir.cur.path, id, `${AGENT}.json`),
      '{"id": 1}',
    );
    const cache = createCache();

    expect(await cache.lookup(key("test"))).toBeNull();
    expect(cache.lookups).toEqual({ hits: 0, misses: 1 });
  });
});
