import { execSync } from "node:child_process";
import os from "node:os";
import { canonize } from "@js-fns/canon";
import { xxh32Str } from "@js-fns/xxhash/str";
import ansi from "picocolors";
import z from "zod";
import { Driver } from "./drivers/Driver.ts";
import { McpMode } from "./mcp/McpMode.ts";
import { McpTransport } from "./mcp/McpTransport.ts";
import { defaultModelProvider, Model } from "./Model.ts";
import { LoggerSchema } from "./telemetry/LoggerSchema.ts";
import {
  arrayString,
  durationString,
  filenameString,
  jsonString,
  pathString,
  sizeString,
} from "./utils/schema.ts";
import { maskString } from "./utils/string.ts";

let logEnabled = true;

export namespace Env {
  export type VarsRecord = Record<string, unknown>;

  export interface InspectResult {
    vars: VarsRecord;
    valid: boolean;
  }

  export type Var = keyof typeof Env;
  export type VarName = Extract<Var, Uppercase<Var>>;
}

const secrets = new Set();

let cachedVars: Env.VarsRecord = {};
let capturedSchema: { Schema?: z.ZodType } | undefined;
let envLogger: LoggerSchema.Like | undefined = undefined;

export const Env = {
  get ALUMNIUM_CACHE() {
    return envVar(
      "ALUMNIUM_CACHE",
      z
        .union([z.enum(["sqlite", "filesystem"]), z.stringbool()])
        .default("filesystem"),
    );
  },

  get ALUMNIUM_CACHE_DEBUG() {
    return envVar("ALUMNIUM_CACHE_DEBUG", z.stringbool().default(false));
  },

  get ALUMNIUM_CACHE_MAX_AGE() {
    return envVar("ALUMNIUM_CACHE_MAX_AGE", durationString().optional());
  },

  get ALUMNIUM_CACHE_MAX_SIZE() {
    return envVar(
      "ALUMNIUM_CACHE_MAX_SIZE",
      sizeString().default(1024 ** 3), // 1GB
    );
  },

  get ALUMNIUM_CACHE_PATH() {
    return envVar("ALUMNIUM_CACHE_PATH", pathString().optional());
  },

  get ALUMNIUM_KNOWLEDGE() {
    return envVar("ALUMNIUM_KNOWLEDGE", z.stringbool().default(false));
  },

  get ALUMNIUM_KNOWLEDGE_PATH() {
    return envVar("ALUMNIUM_KNOWLEDGE_PATH", pathString().optional());
  },

  get ALUMNIUM_KNOWLEDGE_TOP_K() {
    return envVar(
      "ALUMNIUM_KNOWLEDGE_TOP_K",
      z.coerce.number().int().nonnegative().default(8),
    );
  },

  get ALUMNIUM_KNOWLEDGE_SCOPE() {
    return envVar(
      "ALUMNIUM_KNOWLEDGE_SCOPE",
      z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
        .optional(),
    );
  },

  get ALUMNIUM_CHANGE_ANALYSIS() {
    return envVar("ALUMNIUM_CHANGE_ANALYSIS", z.stringbool().optional());
  },

  get ALUMNIUM_CHECK_CONFIRMATIONS() {
    return envVar(
      "ALUMNIUM_CHECK_CONFIRMATIONS",
      z.coerce.number().int().nonnegative().default(2),
    );
  },

  /**
   * Pre-installed Cursor SDK node_modules tree for compiled binaries in
   * air-gapped environments; skips the download-on-first-use install.
   */
  get ALUMNIUM_CURSOR_SDK_DIR() {
    return envVar("ALUMNIUM_CURSOR_SDK_DIR", pathString().optional());
  },

  get ALUMNIUM_DELAY() {
    return envVar("ALUMNIUM_DELAY", z.coerce.number().default(0.5));
  },

  get ALUMNIUM_EXCLUDE_ATTRIBUTES() {
    return envVar("ALUMNIUM_EXCLUDE_ATTRIBUTES", arrayString().default([]));
  },

  get ALUMNIUM_FULL_PAGE_SCREENSHOT() {
    return envVar(
      "ALUMNIUM_FULL_PAGE_SCREENSHOT",
      z.stringbool().default(false),
    );
  },

  get ALUMNIUM_LOG_LEVEL() {
    return envVar("ALUMNIUM_LOG_LEVEL", LoggerSchema.Level);
  },

  get ALUMNIUM_LOG_PATH() {
    return envVar("ALUMNIUM_LOG_PATH", pathString().optional());
  },

  get ALUMNIUM_LOG_FILENAME() {
    return envVar("ALUMNIUM_LOG_FILENAME", filenameString().optional());
  },

  get ALUMNIUM_LOG_DEBUG_EXTRA() {
    return envVar(
      "ALUMNIUM_LOG_DEBUG_EXTRA",
      arrayString(LoggerSchema.DebugExtraWithLegacy)
        .transform((extras) => [
          ...new Set(
            extras.map((extra) => (extra === "langchain" ? "ai-sdk" : extra)),
          ),
        ])
        .default([]),
    );
  },

  get ALUMNIUM_LOG_OBJECTS_DEPTH() {
    const defaultValue = 4;
    return envVar(
      "ALUMNIUM_LOG_OBJECTS_DEPTH",
      z.union([
        z.stringbool().transform((val) => (val ? defaultValue : Infinity)),
        z.coerce.number().default(defaultValue),
      ]),
    );
  },

  get ALUMNIUM_LOG_MAX_STR_LENGTH() {
    const defaultValue = 10_000;
    return envVar(
      "ALUMNIUM_LOG_MAX_STR_LENGTH",
      z.union([
        z.stringbool().transform((val) => (val ? defaultValue : Infinity)),
        z.coerce.number().default(defaultValue),
      ]),
    );
  },

  get ALUMNIUM_PRUNE_LOGS() {
    // NOTE: We ignore invalid values here to avoid missing logs due to misconfiguration.
    return envVar("ALUMNIUM_PRUNE_LOGS", z.stringbool().catch(true));
  },

  get ALUMNIUM_LOG_BUFFER_SIZE() {
    // NOTE: We ignore invalid values here to avoid missing logs due to misconfiguration.
    return envVar("ALUMNIUM_LOG_BUFFER_SIZE", z.coerce.number().catch(4096));
  },

  get ALUMNIUM_LOG_FLUSH_INTERVAL() {
    // NOTE: We ignore invalid values here to avoid missing logs due to misconfiguration.
    return envVar("ALUMNIUM_LOG_FLUSH_INTERVAL", z.coerce.number().catch(500));
  },

  get ALUMNIUM_TRACE() {
    return envVar("ALUMNIUM_TRACE", z.stringbool().default(false));
  },

  get ALUMNIUM_HOST() {
    return envVar("ALUMNIUM_HOST", z.string().default("127.0.0.1"));
  },

  get ALUMNIUM_DRIVER() {
    return envVar("ALUMNIUM_DRIVER", Driver.Id);
  },

  get ALUMNIUM_APPIUM_SERVER() {
    return envVar(
      "ALUMNIUM_APPIUM_SERVER",
      z.httpUrl().default("http://localhost:4723"),
    );
  },

  get ALUMNIUM_MAESTRO_PATH() {
    return envVar("ALUMNIUM_MAESTRO_PATH", z.string().optional());
  },

  get ALUMNIUM_MAESTRO_OS() {
    return envVar(
      "ALUMNIUM_MAESTRO_OS",
      z.enum(["ios", "android"]).default("ios"),
    );
  },

  get ALUMNIUM_XCODE_AUTO_APPROVE() {
    return envVar("ALUMNIUM_XCODE_AUTO_APPROVE", z.stringbool().default(false));
  },

  get ANDROID_HOME() {
    return envVar("ANDROID_HOME", z.string().optional());
  },

  get ANDROID_SDK_ROOT() {
    return envVar("ANDROID_SDK_ROOT", z.string().optional());
  },

  get ALUMNIUM_MODEL() {
    return envVar(
      "ALUMNIUM_MODEL",
      z
        .union([
          Model.Provider,
          z.templateLiteral([Model.Provider, "/", z.string()]),
        ])
        .optional()
        .transform((val, _ctx): Model => {
          return Model.parse(
            typeof val === "string" ? val : defaultModelProvider,
          );
        }),
    );
  },

  get ALUMNIUM_MCP_MODE() {
    return envVar("ALUMNIUM_MCP_MODE", McpMode.default("agentic"));
  },

  get ALUMNIUM_MCP_REQUIRE_STEP() {
    return envVar("ALUMNIUM_MCP_REQUIRE_STEP", z.stringbool().default(false));
  },

  get ALUMNIUM_MCP_TRANSPORT() {
    return envVar("ALUMNIUM_MCP_TRANSPORT", McpTransport.default("stdio"));
  },

  get ALUMNIUM_MCP_RECORD_VIDEOS() {
    return envVar("ALUMNIUM_MCP_RECORD_VIDEOS", z.stringbool().default(true));
  },

  get ALUMNIUM_MCP_TRACE_SCREENSHOTS() {
    return envVar(
      "ALUMNIUM_MCP_TRACE_SCREENSHOTS",
      z.stringbool().default(true),
    );
  },

  get ALUMNIUM_MCP_TRACE_SNAPSHOTS() {
    return envVar("ALUMNIUM_MCP_TRACE_SNAPSHOTS", z.stringbool().default(true));
  },

  get ALUMNIUM_MCP_ARTIFACTS_DIR() {
    return envVar("ALUMNIUM_MCP_ARTIFACTS_DIR", pathString().optional());
  },

  get ALUMNIUM_MCP_PROFILES_DIR() {
    return envVar("ALUMNIUM_MCP_PROFILES_DIR", pathString().optional());
  },

  get ALUMNIUM_SERVER_URL() {
    return envVar("ALUMNIUM_SERVER_URL", z.string().optional());
  },

  get ALUMNIUM_SERVER_DAEMONIZE() {
    return envVar("ALUMNIUM_SERVER_DAEMONIZE", z.stringbool().default(false));
  },

  get ALUMNIUM_SERVER_PID_PATH() {
    return envVar("ALUMNIUM_SERVER_PID_PATH", pathString().optional());
  },

  get ALUMNIUM_MODEL_RETRIES() {
    return envVar(
      "ALUMNIUM_MODEL_RETRIES",
      z.coerce.number().int().nonnegative().default(8),
    );
  },

  get ALUMNIUM_MODEL_TIMEOUT() {
    return envVar(
      "ALUMNIUM_MODEL_TIMEOUT",
      z.coerce.number().positive().default(90),
    );
  },

  get ALUMNIUM_OLLAMA_URL() {
    return envVar("ALUMNIUM_OLLAMA_URL", z.httpUrl().optional());
  },

  get LANGCHAIN_CODEX_LITTERBOX_UPLOAD() {
    return envVar(
      "LANGCHAIN_CODEX_LITTERBOX_UPLOAD",
      z.stringbool().default(false),
    );
  },

  get ALUMNIUM_PLANNER() {
    return envVar("ALUMNIUM_PLANNER", z.stringbool().default(true));
  },

  get ALUMNIUM_RETRIES() {
    return envVar("ALUMNIUM_RETRIES", z.coerce.number().default(2));
  },

  get ALUMNIUM_NO_RETRY() {
    return envVar("ALUMNIUM_NO_RETRY", z.stringbool().default(false));
  },

  get ALUMNIUM_STORE_DIR() {
    return envVar("ALUMNIUM_STORE_DIR", pathString().default(".alumnium"));
  },

  get ALUMNIUM_PLAYWRIGHT_HEADLESS() {
    return envVar("ALUMNIUM_PLAYWRIGHT_HEADLESS", z.stringbool().default(true));
  },

  get ALUMNIUM_SELENIUM_BROWSER() {
    return envVar(
      "ALUMNIUM_SELENIUM_BROWSER",
      z.enum(["chrome", "firefox"]).default("chrome"),
    );
  },

  get ALUMNIUM_SELENIUM_BROWSER_VERSION() {
    return envVar(
      "ALUMNIUM_SELENIUM_BROWSER_VERSION",
      z.string().nonempty().optional(),
    );
  },

  get ALUMNIUM_TEST_MAX_CONCURRENCY() {
    const defaultValue = 4;
    const cpusCount = os.cpus().length;
    return envVar(
      "ALUMNIUM_TEST_MAX_CONCURRENCY",
      z.union([
        z.stringbool().transform((val) => (val ? defaultValue : cpusCount)),
        z.coerce.number().min(1).max(cpusCount).default(defaultValue),
      ]),
    );
  },

  get ALUMNIUM_TEST_RETRY_COUNT() {
    return envVar(
      "ALUMNIUM_TEST_RETRY_COUNT",
      z.coerce.number().int().nonnegative().default(0),
    );
  },

  get ALUMNIUM_TEST_RETRY_DELAY() {
    return envVar(
      "ALUMNIUM_TEST_RETRY_DELAY",
      z.coerce.number().int().nonnegative().default(1000),
    );
  },

  get ALUMNIUM_DEV_DATA_TYPES_SCAN() {
    return envVar(
      "ALUMNIUM_DEV_DATA_TYPES_SCAN",
      z.stringbool().default(false),
    );
  },

  get ALUMNIUM_DEV_CAPTURE_TREES() {
    return envVar("ALUMNIUM_DEV_CAPTURE_TREES", z.stringbool().default(false));
  },

  get ALUMNIUM_DEV_DRILL_TEST_TREES() {
    return envVar(
      "ALUMNIUM_DEV_DRILL_TEST_TREES",
      z.stringbool().default(false),
    );
  },

  get ALUMNIUM_TEST_PASS_THRESHOLD_PCT() {
    return envVar(
      "ALUMNIUM_TEST_PASS_THRESHOLD_PCT",
      z.coerce.number().min(0).max(100).default(100),
    );
  },

  get ALUMNIUM_EVAL_TRIAL_COUNT() {
    return envVar("ALUMNIUM_EVAL_TRIAL_COUNT", z.coerce.number().default(25));
  },

  get ALUMNIUM_EVAL_RUN_TIMEOUT_MIN() {
    return envVar(
      "ALUMNIUM_EVAL_RUN_TIMEOUT_MIN",
      z.coerce.number().default(20),
    );
  },

  get ALUMNIUM_EVAL_MAX_CONCURRENCY() {
    return envVar(
      "ALUMNIUM_EVAL_MAX_CONCURRENCY",
      z.coerce.number().default(10),
    );
  },

  get ALUMNIUM_EVAL_SESSION_NAME() {
    return envVar("ALUMNIUM_EVAL_SESSION_NAME", pathString().optional());
  },

  get ALUMNIUM_EVAL_SESSION_PATH() {
    return envVar("ALUMNIUM_EVAL_SESSION_PATH", pathString().optional());
  },

  get ALUMNIUM_EVAL_SESSION_TRIM_INPUT() {
    return envVar(
      "ALUMNIUM_EVAL_SESSION_TRIM_INPUT",
      z
        .string()
        .default("100")
        .transform((value): number | false =>
          value === "false"
            ? false
            : z.coerce.number().int().nonnegative().parse(value),
        ),
    );
  },

  get ALUMNIUM_EVAL_THRESHOLD_PCT() {
    return envVar(
      "ALUMNIUM_EVAL_THRESHOLD_PCT",
      z.coerce.number().min(0).max(100).default(95),
    );
  },

  get ANTHROPIC_API_KEY() {
    return secretEnvVar("ANTHROPIC_API_KEY", z.string().optional());
  },

  get AWS_ACCESS_KEY() {
    return secretEnvVar("AWS_ACCESS_KEY", z.string().optional());
  },

  get AWS_REGION_NAME() {
    return secretEnvVar("AWS_REGION_NAME", z.string().default("us-east-1"));
  },

  get AWS_SECRET_KEY() {
    return secretEnvVar("AWS_SECRET_KEY", z.string().optional());
  },

  get AZURE_API_KEY() {
    return secretEnvVar("AZURE_API_KEY", z.string().optional());
  },

  get AZURE_DEFAULT_HEADERS() {
    return envVar(
      "AZURE_DEFAULT_HEADERS",
      jsonString(z.record(z.string(), z.string())).optional(),
    );
  },

  get AZURE_ENDPOINT() {
    return secretEnvVar("AZURE_ENDPOINT", z.string().optional());
  },

  get CURSOR_API_KEY() {
    return secretEnvVar("CURSOR_API_KEY", z.string().optional());
  },

  get DEEPSEEK_API_KEY() {
    return secretEnvVar("DEEPSEEK_API_KEY", z.string().optional());
  },

  get GOOGLE_API_KEY() {
    return secretEnvVar("GOOGLE_API_KEY", z.string().optional());
  },

  get META_API_KEY() {
    return secretEnvVar("META_API_KEY", z.string().optional());
  },

  get MISTRAL_API_KEY() {
    return secretEnvVar("MISTRAL_API_KEY", z.string().optional());
  },

  get OLLAMA_HOST() {
    return envVar("OLLAMA_HOST", z.string().optional());
  },

  get OPENAI_API_KEY() {
    return secretEnvVar("OPENAI_API_KEY", z.string().optional());
  },

  get OPENAI_CUSTOM_URL() {
    return envVar("OPENAI_CUSTOM_URL", z.string().optional());
  },

  get OPENAI_DEFAULT_HEADERS() {
    return envVar(
      "OPENAI_DEFAULT_HEADERS",
      jsonString(z.record(z.string(), z.string())).optional(),
    );
  },

  get OPENAI_REASONING_EFFORT() {
    return envVar(
      "OPENAI_REASONING_EFFORT",
      z
        .enum(["none", "minimal", "low", "medium", "high", "xhigh"])
        .default("low"),
    );
  },

  get OPENROUTER_API_KEY() {
    return secretEnvVar("OPENROUTER_API_KEY", z.string().optional());
  },

  get XAI_API_KEY() {
    return secretEnvVar("XAI_API_KEY", z.string().optional());
  },

  get LT_USERNAME() {
    return secretEnvVar("LT_USERNAME", z.string().optional());
  },

  get LT_ACCESS_KEY() {
    return secretEnvVar("LT_ACCESS_KEY", z.string().optional());
  },

  get CI() {
    return envVar("CI", z.stringbool().default(false));
  },

  get GITHUB_ACTIONS() {
    return envVar("GITHUB_ACTIONS", z.stringbool().default(false));
  },

  get VITEST_WORKER_ID() {
    return envVar("VITEST_WORKER_ID", z.coerce.number().optional());
  },

  reset(): void {
    cachedVars = {};
  },

  init(logger: LoggerSchema.Like): Env.InspectResult {
    envLogger = logger;

    const vars: Env.VarsRecord = {};
    let valid = true;

    for (const prop in Env) {
      if (Object.getOwnPropertyDescriptor(Env, prop)?.get) {
        try {
          const val = Env[prop as keyof typeof Env];
          vars[prop] = maskedValue(val, isSecret(val));
        } catch {
          valid = false;
          vars[prop] = "<INVALID VALUE>";
        }
      }
    }

    return { vars, valid };
  },

  get log() {
    return logEnabled;
  },

  set log(value: boolean) {
    logEnabled = value;
  },
};

/**
 * Returns the schema of an env var without reading it, e.g. to parse a CLI
 * option the same way.
 */
export function envVarSchema<Name extends Env.VarName>(
  name: Name,
): z.ZodType<(typeof Env)[Name]> {
  const capture: { Schema?: z.ZodType } = {};
  capturedSchema = capture;
  try {
    void Env[name];
  } finally {
    capturedSchema = undefined;
  }
  if (!capture.Schema) throw new Error(`Env var ${name} has no schema`);
  return capture.Schema as z.ZodType<(typeof Env)[Name]>;
}

function secretEnvVar<Type>(name: string, Schema: z.ZodType<Type>): Type {
  return envVar(name, Schema, true);
}

function envVar<Type>(
  name: string,
  Schema: z.ZodType<Type>,
  isSecretVar?: boolean,
): Type {
  if (capturedSchema) {
    capturedSchema.Schema = Schema;
    return undefined as Type;
  }

  if (!(name in cachedVars)) {
    // oxlint-disable-next-line no-process-env -- We need it to read env vars
    const envVal = expandEnvCommand(name, process.env[name], isSecretVar);
    const parsedVar = Schema.safeParse(envVal || undefined);

    if (!parsedVar.success) {
      const maskedVal = maskedValue(envVal, isSecretVar);
      const message = `Invalid environment variable ${name} value \`${maskedVal}\``;

      if (Env.log) {
        if (envLogger) envLogger.error(message);
        else console.error(`${ansi.red("Error:")} ${message}`);
      }

      throw new Error(message);
    }

    const val = parsedVar.data;
    if (isSecretVar) addSecret(val);

    cachedVars[name] = val;
  }

  return cachedVars[name] as Type;
}

function isSecret(val: unknown): boolean {
  return secrets.has(hashSecret(val));
}

function addSecret(val: unknown): void {
  secrets.add(hashSecret(val));
}

function hashSecret(val: unknown): string {
  return xxh32Str(canonize(val));
}

function maskedValue(val: unknown, isSecretVar: boolean | undefined): unknown {
  return val != null && isSecretVar ? maskString(String(val)) : val;
}

// NOTE: Matches a value that is *entirely* a command substitution, e.g.
// `$(iap-auth)`. We intentionally don't support inline substitution or
// backticks to keep the behavior predictable and the surface small.
const COMMAND_SUBSTITUTION_RE = /^\$\((.+)\)$/s;
const EXPANSION_TIMEOUT_MS = 30_000;

/**
 * Expand an environment variable value of the form `$(command)` by running the
 * command and returning its stdout. Values that are not a whole-value command
 * substitution (including `undefined`) are returned unchanged.
 *
 * On command failure, logs the error and throws so `Env.init()` marks the
 * environment invalid and startup aborts.
 */
function expandEnvCommand(
  name: string,
  rawValue: string | undefined,
  isSecretVar?: boolean,
): string | undefined {
  if (rawValue == null) return rawValue;

  const match = rawValue.trim().match(COMMAND_SUBSTITUTION_RE);
  if (!match?.[1]) return rawValue;

  const command = match[1];

  try {
    const stdout = execSync(command, {
      encoding: "utf8",
      timeout: EXPANSION_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "pipe"],
    });
    // NOTE: Mirror shell command substitution, which strips trailing newlines.
    return stdout.replace(/\n+$/, "");
  } catch (error) {
    const stderr = extractStderr(error);
    const maskedCommand = isSecretVar ? maskString(command) : command;
    const message = `Failed to expand environment variable ${name} command \`${maskedCommand}\`${
      stderr ? `: ${stderr}` : ""
    }`;

    if (Env.log) {
      if (envLogger) envLogger.error(message);
      else console.error(`${ansi.red("Error:")} ${message}`);
    }

    throw new Error(message);
  }
}

function extractStderr(error: unknown): string {
  if (error && typeof error === "object" && "stderr" in error) {
    const { stderr } = error as { stderr?: unknown };
    if (stderr != null) return String(stderr).trim();
  }
  return error instanceof Error ? error.message : String(error);
}
