/**
 * @module MCP Server
 * MCP Server for Alumnium - exposes browser automation capabilities to AI
 * coding agents.
 */

import { McpServer as Server } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  ALUMNIUM_CORE_VERSION,
  Env,
  Logger,
  McpMode,
  McpTransport,
} from "@alumnium/core/internal";
import { McpState } from "./McpState.ts";
import { checkMcpTool, getCheckMcpInputSchema } from "./tools/checkMcpTool.ts";
import { directMcpTools } from "./tools/directMcpTools.ts";
import { doMcpTool, getDoMcpInputSchema } from "./tools/doMcpTool.ts";
import { fetchAccessibilityTreeMcpTool } from "./tools/fetchAccessibilityTreeMcpTool.ts";
import { forgetMcpTool } from "./tools/forgetMcpTool.ts";
import { getMcpTool } from "./tools/getMcpTool.ts";
import { learnMcpTool } from "./tools/learnMcpTool.ts";
import type { McpTool } from "./tools/McpTool.ts";
import { startMcpTool } from "./tools/startMcpTool.ts";
import { stopMcpTool } from "./tools/stopMcpTool.ts";
import { waitMcpTool } from "./tools/waitMcpTool.ts";

const logger = Logger.get(import.meta.url);

const AGENTIC_MCP_TOOLS = [
  checkMcpTool,
  doMcpTool,
  fetchAccessibilityTreeMcpTool,
  forgetMcpTool,
  getMcpTool,
  learnMcpTool,
  startMcpTool,
  stopMcpTool,
  waitMcpTool,
];

const DIRECT_MCP_TOOLS = [
  startMcpTool,
  stopMcpTool,
  fetchAccessibilityTreeMcpTool,
  ...directMcpTools,
];

export namespace McpServer {
  export interface Props {
    mode?: McpMode;
    transport?: McpTransport;
    host?: string;
    port?: number;
    requireStep?: boolean;
  }
}

export class McpServer {
  #mode: McpMode;
  #transport: McpTransport;
  #host: string;
  #port: number;
  #requireStep: boolean;

  constructor({
    mode = "agentic",
    transport = "stdio",
    host = "127.0.0.1",
    port = 8014,
    requireStep = Env.ALUMNIUM_MCP_REQUIRE_STEP,
  }: McpServer.Props = {}) {
    this.#mode = mode;
    this.#transport = transport;
    this.#host = host;
    this.#port = port;
    this.#requireStep = requireStep;
    logger.info("MCP server initialized");
  }

  async run(): Promise<void> {
    if (this.#transport === "http") {
      const server = Bun.serve({
        hostname: this.#host,
        port: this.#port,
        idleTimeout: 0,
        fetch: (request) => this.#handleRequest(request),
      });
      logger.info(`Started MCP server at ${new URL("/mcp", server.url)}`);
    } else {
      logger.info("Starting MCP server with stdio transport");
      const server = this.#createServer(this.#mode);
      const shutdown = () => {
        void McpState.cleanupAllDrivers().finally(() => process.exit(0));
      };
      server.server.onclose = () => process.stdin.off("end", shutdown);
      await server.connect(new StdioServerTransport());
      process.stdin.once("end", shutdown);
    }
  }

  async #handleRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/mcp") return new Response(null, { status: 404 });

    const origin = request.headers.get("origin");
    if (origin !== null && origin !== url.origin)
      return new Response(null, { status: 403 });

    if (request.method !== "POST")
      return new Response(null, { status: 405, headers: { Allow: "POST" } });

    let mode = this.#mode;
    const modeParam = url.searchParams.get("mode");
    if (modeParam !== null) {
      const parsed = McpMode.safeParse(modeParam);
      if (!parsed.success) return new Response(null, { status: 400 });
      mode = parsed.data;
    }

    // Stateless MCP transports must be created per request. Browser and mobile
    // sessions remain in McpState until stop is called or the process exits.
    const server = this.#createServer(mode);
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      return await transport.handleRequest(request);
    } finally {
      await server.close();
    }
  }

  #createServer(mode: McpMode): Server {
    const server = new Server({
      name: "alumnium",
      version: ALUMNIUM_CORE_VERSION,
    });
    this.#registerTools(server, mode);
    return server;
  }

  /**
   * Register all MCP tools.
   */
  #registerTools(server: Server, mode: McpMode) {
    const tools = mode === "direct" ? DIRECT_MCP_TOOLS : AGENTIC_MCP_TOOLS;
    tools.forEach((toolDef) => {
      const { name, description, execute } = toolDef;
      const inputSchema =
        name === "do"
          ? getDoMcpInputSchema(this.#requireStep)
          : name === "check"
            ? getCheckMcpInputSchema(this.#requireStep)
            : toolDef.inputSchema;
      server.registerTool(
        toolDef.name,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { description, inputSchema: inputSchema as any },
        async (input: any, { _meta }: { _meta?: McpTool.Meta }) => {
          try {
            return { content: await execute(input, _meta) };
          } catch (error) {
            logger.error(`Error executing tool ${name}: {error}`, { error });
            return {
              isError: true,
              content: [
                { type: "text" as const, text: `Error: ${String(error)}` },
              ],
            };
          }
        },
      );
    });
  }
}
