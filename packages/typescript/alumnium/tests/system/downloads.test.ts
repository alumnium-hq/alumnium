import fs from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it as vitestIt } from "vitest";
import { Env } from "@alumnium/core/internal";
import { directMcpTools } from "../../../mcp/src/mcp/tools/directMcpTools.ts";
import { fetchAccessibilityTreeMcpTool } from "../../../mcp/src/mcp/tools/fetchAccessibilityTreeMcpTool.ts";
import type { McpTool } from "../../../mcp/src/mcp/tools/McpTool.ts";
import { startMcpTool } from "../../../mcp/src/mcp/tools/startMcpTool.ts";
import { stopMcpTool } from "../../../mcp/src/mcp/tools/stopMcpTool.ts";

const REPORT = "id,status\n1,Approved\n";
const EXPORT = "id,status\n1,Pending\n2,Pending\n";

// Downloads are saved by the MCP server, which owns the browser, so these tests drive the MCP
// tools rather than an `Alumni` instance. Only the direct tools are used: no model is called.
describe("Downloads", () => {
  const it = vitestIt.extend("session", async ({ onTestFinished, skip }) => {
    if (Env.ALUMNIUM_DRIVER !== "playwright")
      skip("Downloads are saved for Playwright only");

    return async (): Promise<Session> => {
      const url = await servePage(onTestFinished);
      const started = await startMcpTool.execute({
        capabilities: JSON.stringify({
          platformName: "chromium",
          "alumnium:options": {
            headless: Env.ALUMNIUM_PLAYWRIGHT_HEADLESS,
            baseUrl: url,
            recordVideos: false,
          },
        }),
      });
      const { id } = JSON.parse(started[0]!.text) as { id: string };

      let artifactsDir: string | undefined;
      const stop = async () => {
        if (artifactsDir) return artifactsDir;
        const stopped = await stopMcpTool.execute({ id, save_cache: false });
        ({ artifacts_dir: artifactsDir } = JSON.parse(stopped[0]!.text) as {
          artifacts_dir: string;
        });
        return artifactsDir!;
      };
      onTestFinished(async () => {
        await fs.rm(await stop(), { recursive: true, force: true });
      });

      return { id, stop };
    };
  });

  it("saves a file the server sends as an attachment", async ({
    expect,
    session,
  }) => {
    const { id, stop } = await session();

    const output = await click(id, "Download report");

    expect(downloadsIn(output)).toEqual({
      downloads: [{ file: "report.csv", bytes: REPORT.length }],
    });
    // The browser's own copy is deleted when it closes; the saved one must outlive the session.
    const artifactsDir = await stop();
    expect(await readDownload(artifactsDir, "report.csv")).toBe(REPORT);
  });

  it("saves a file the page builds itself", async ({ expect, session }) => {
    const { id, stop } = await session();

    const output = await click(id, "Export table");

    expect(downloadsIn(output)).toEqual({
      downloads: [{ file: "export.csv", bytes: EXPORT.length }],
    });
    const artifactsDir = await stop();
    expect(await readDownload(artifactsDir, "export.csv")).toBe(EXPORT);
  });

  it("keeps both copies when the same file is downloaded twice", async ({
    expect,
    session,
  }) => {
    const { id, stop } = await session();

    await click(id, "Export table");
    const output = await click(id, "Export table");

    // Each call reports only what it downloaded.
    expect(downloadsIn(output)).toEqual({
      downloads: [{ file: "export-2.csv", bytes: EXPORT.length }],
    });
    const artifactsDir = await stop();
    expect(
      (await fs.readdir(path.join(artifactsDir, "downloads"))).sort(),
    ).toEqual(["export-2.csv", "export.csv"]);
  });

  it("reports nothing for an action that downloads nothing", async ({
    expect,
    session,
  }) => {
    const { id, stop } = await session();

    const output = await click(id, "Downloads");

    expect(downloadsIn(output)).toBeUndefined();
    const artifactsDir = await stop();
    await expect(
      fs.readdir(path.join(artifactsDir, "downloads")),
    ).rejects.toThrow("ENOENT");
  });
});

interface Session {
  id: string;
  /** Stops the session, which closes the browser, and returns its artifacts directory. */
  stop: () => Promise<string>;
}

const clickMcpTool = directMcpTools.find((tool) => tool.name === "click")!;

/** Clicks the element with the given accessible name, as an agent would with the direct tools. */
async function click(id: string, name: string): Promise<McpTool.Output> {
  const [tree] = await fetchAccessibilityTreeMcpTool.execute({ id });
  const element = new RegExp(` id=(\\d+)[^>]*>${name}<`).exec(tree!.text);
  if (!element) throw new Error(`No element named "${name}" in ${tree!.text}`);
  return clickMcpTool.execute({ id, element_id: Number(element[1]) });
}

/** The download report a tool adds to its output, if it added one. */
function downloadsIn(output: McpTool.Output): unknown {
  const report = output.find(({ text }) => text.startsWith("{"));
  return report && JSON.parse(report.text);
}

function readDownload(artifactsDir: string, file: string): Promise<string> {
  return fs.readFile(path.join(artifactsDir, "downloads", file), "utf8");
}

/** Serves the test page over HTTP: an attachment response needs a server. */
async function servePage(
  onTestFinished: (fn: () => void) => void,
): Promise<string> {
  const page = await fs.readFile(
    fileURLToPath(new URL("./pages/downloads.html", import.meta.url)),
  );
  const server = createServer((request, response) => {
    if (request.url === "/report.csv") {
      response.writeHead(200, {
        "content-type": "text/csv",
        "content-disposition": 'attachment; filename="report.csv"',
      });
      response.end(REPORT);
    } else {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(page);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}/`;
}
