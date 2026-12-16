---
title: Reference
description: Alumnium reference and notes
---

## Browser Support

Alumnium works by building an accessibility tree of the webpage, supporting Chromium-based browsers (such as Google Chrome, Microsoft Edge, and Opera) and Firefox. Browser support is implemented via:

- Selenium, for Chromium-based browsers and Firefox
- Playwright, for Chromium-based browsers
- CloakBrowser, for Chromium-based browsers (only in MCP server)

Firefox requires WebDriver BiDi to be enabled when creating the Selenium driver. Cross-origin frames are not supported in Firefox yet.

## Mobile Support

Alumnium supports:

- [Appium](https://appium.io) with XCUITest driver for iOS automation and UiAutomator2 driver for Android automation across all client libraries and the MCP server
- [Maestro](https://maestro.dev) driver for iOS and Android in the MCP server
- [Xcode 27+](https://developer.apple.com/xcode/) driver for iOS in the MCP server

## npm Packages

The TypeScript implementation is published as several npm packages, released together under the same version:

| Package                                                          | Description                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `alumnium`                                                       | Batteries-included package: `Alumni` accepting any supported driver, all drivers and LLM providers, and the `alumnium` CLI.                                                                                                                                |
| `@alumnium/playwright`, `@alumnium/selenium`, `@alumnium/appium` | Web and mobile drivers. Each exports an `Alumni` bound to its native driver (Playwright `Page`, Selenium `WebDriver`, WebdriverIO `Browser`).                                                                                                              |
| `@alumnium/maestro`, `@alumnium/xcode`                           | Maestro and Xcode drivers with their sessions.                                                                                                                                                                                                             |
| `@alumnium/<provider>`                                           | LLM providers, one package per provider (see below). Each exports builders of its models to pass to `Alumni`.                                                                                                                                              |
| `@alumnium/core`                                                 | `Alumni` and the AI agents, shared by all packages. Does not depend on browser drivers or LLM provider SDKs, and runs on Node.js without Bun. The agents run on the `ai` package, installed with any LLM provider package and loaded only when agents run. |
| `@alumnium/telemetry`                                            | OpenTelemetry trace and log exporters, loaded by `@alumnium/core` when `ALUMNIUM_TRACE` is enabled. Included in `alumnium`.                                                                                                                                |
| `@alumnium/test`                                                 | Record & replay of tests driven by a host agent: the recording schema, masking of run-produced values and secrets, the recorder and the test cache.                                                                                                        |
| `@alumnium/cli-<os>-<arch>`                                      | Prebuilt CLI binaries, installed automatically as optional dependencies of `alumnium`.                                                                                                                                                                     |

LLM provider packages and the model builders they export, by `ALUMNIUM_MODEL` provider:

| Provider     | Package                | Builders       |
| ------------ | ---------------------- | -------------- |
| `anthropic`  | `@alumnium/anthropic`  | `anthropic()`  |
| `aws`        | `@alumnium/aws`        | `aws()`        |
| `azure`      | `@alumnium/azure`      | `azure()`      |
| `codex`      | `@alumnium/codex`      | `codex()`      |
| `cursor`     | `@alumnium/cursor`     | `cursor()`     |
| `deepseek`   | `@alumnium/deepseek`   | `deepseek()`   |
| `google`     | `@alumnium/google`     | `google()`     |
| `meta`       | `@alumnium/meta`       | `meta()`       |
| `mistralai`  | `@alumnium/mistral`    | `mistral()`    |
| `ollama`     | `@alumnium/ollama`     | `ollama()`     |
| `openai`     | `@alumnium/openai`     | `openai()`     |
| `openrouter` | `@alumnium/openrouter` | `openrouter()` |
| `xai`        | `@alumnium/xai`        | `xai()`        |

Use `alumnium` to write tests: it includes all providers and uses `ALUMNIUM_MODEL`. To install only what you use, pick a driver package and an LLM provider package, and pass the model built by the provider package:

```typescript
import { Alumni } from "@alumnium/playwright";
import { openai } from "@alumnium/openai";

const al = new Alumni(page, { model: openai() }); // The default OpenAI model
const al2 = new Alumni(page, { model: openai("gpt-5.6-mini") });
```

Builders default to the provider's default model. `alumnium` exports all builders too, e.g. `import { Alumni, anthropic } from "alumnium";`.

To use your own [AI SDK](https://ai-sdk.dev) language model, e.g. unsupported yet by `alumnium`, build the model with `Model.builder`, naming the provider whose prompts suit it:

```typescript
import { zai } from "@ai-sdk/zai";
import { Alumni, Model } from "alumnium";

const glm = Model.builder("openai", ({ name }) => zai(name))("glm-5.3");
const al = new Alumni(page, { model: glm });
```

`@alumnium/core` is meant for tools that integrate Alumnium (e.g. test runners and agent harnesses) and talk to the Alumnium MCP server or CLI, so they don't need to install browser drivers and LLM providers.

## Environment Variables

The following environment variables can be used to control the behavior of Alumnium.

Any environment variable listed below may be set to a command substitution of the form `$(command)`. On startup Alumnium runs `command`, trims trailing newlines from its output, and uses the result as the variable's value.

### `ALUMNIUM_CACHE`

Sets the cache provider used by Alumnium. Supported values are:

- `filesystem` (default)
- `none` or `false`

### `ALUMNIUM_CACHE_DEBUG`

Set to `true` to store the full LLM request in `request.json` next to each cached response. It helps to investigate why a request misses the cache. Requests include the whole accessibility tree, so they take up most of the cache size. Default is `false`.

### `ALUMNIUM_CACHE_MAX_AGE`

Prunes cache entries that weren't used for longer than this duration, e.g. `12h` or `30d`. Supported units are `ms`, `s`, `m`, `h`, `d` and `w`. Not set by default.

### `ALUMNIUM_CACHE_MAX_SIZE`

Prunes the least recently used cache entries once the cache grows above this size, e.g. `500MB` or `2GB`. Supported units are `B`, `KB`, `MB`, `GB` and `TB`, in powers of 1024. Set to `0` to disable pruning by size. Default is `1GB`.

### `ALUMNIUM_CACHE_PATH`

Sets the directory where the filesystem cache is stored. Default is `.alumnium/cache`.

### `ALUMNIUM_KNOWLEDGE`

Set to `true` to persist examples and hints taught with `knowledge` for the app under test, so they apply to later sessions and test runs, including ones using other language bindings. When disabled, they apply to the current session only. Default is `false`.

### `ALUMNIUM_KNOWLEDGE_PATH`

Sets the directory where examples and hints taught with `knowledge` are persisted. Default is `.alumnium/knowledge`.

### `ALUMNIUM_KNOWLEDGE_TOP_K`

Maximum number of similar examples or hints of each kind sent with an instruction, in addition to exact matches. Default is `8`.

### `ALUMNIUM_KNOWLEDGE_SCOPE`

Sets the [knowledge scope][knowledge-scope] that examples and hints taught with `knowledge` persist in, such as a product name. The `knowledge` option of `Alumni` takes precedence. By default, Alumnium uses the product the knowledge manifest maps the app to, or the app itself.

### `ALUMNIUM_CHANGE_ANALYSIS`

Set to `true` to enable analysis of UI changes made by `do()`. When enabled, Alumnium captures the accessibility tree before and after each action and returns a description of what changed. Default is `false` when using Alumnium as a library and `true` when running Alumnium MCP server.

### `ALUMNIUM_CHECK_CONFIRMATIONS`

Number of times a test replay re-asks a `check()` whose verdict disagrees with its recording, bypassing the cache, before the replay diverges. Default is `2`.

### `ALUMNIUM_DELAY`

Delay in seconds between retries when an action fails. Default is `0.5`.

### `ALUMNIUM_EXCLUDE_ATTRIBUTES`

Comma-separated list of accessibility tree attributes to exclude (e.g. `focusable,url`). Useful for reducing accessibility tree size on large pages.

### `ALUMNIUM_FULL_PAGE_SCREENSHOT`

Set to `true` to capture full-page screenshots instead of viewport-only screenshots. Default is `false`.

### `ALUMNIUM_HOST`

Host the server and MCP HTTP transport bind to. Default is `127.0.0.1`. The Docker images set it to `0.0.0.0`.

### `ALUMNIUM_LOG_LEVEL`

Sets the level used by Alumnium logger. Supported values are:

- `debug`
- `info` (default)
- `warning`
- `error`
- `critical`

### `ALUMNIUM_LOG_PATH`

Sets the output location used by Alumnium logger. Supported values are:

- a path to a file (e.g. `alumnium.log`);
- `stdout` to print logs to the standard output;
- `stderr` to print logs to the standard error.

By default, `alumnium install`, `alumnium server` and `alumnium mcp` over the HTTP transport log to stdout, which works well with `docker logs` and other container log collectors. `alumnium mcp` over the stdio transport logs to a file in the Alumnium store logs directory (`.alumnium/logs`) instead, and `stdout` is redirected to `stderr` there because stdout carries the MCP protocol.

Log output is colorized only when it is written to a terminal.

:::tip[Debug logs on GitHub Actions]
The following workflow step enables debug logging in Alumnium when they are enabled in [GitHub Actions][1].

```yaml title=".github/workflows/ci.yml"
- name: Enable debug logging in Alumnium
  if: runner.debug == '1'
  run: |
    echo ALUMNIUM_LOG_LEVEL=debug >> "$GITHUB_ENV"
    echo ALUMNIUM_LOG_PATH=alumnium.log >> "$GITHUB_ENV"
```

:::

### `ALUMNIUM_LOG_DEBUG_EXTRA`

Comma-separated list of extra debug payloads to include in logs. Use `all` to enable everything. Supported values include `env` (environment variables) and others. Default is empty.

### `ALUMNIUM_PRUNE_LOGS`

Set to `false` to keep existing log files instead of truncating them on startup. Default is `true`.

### `ALUMNIUM_LOG_BUFFER_SIZE`

Buffer size, in bytes, used when writing logs to a file. Default is `4096`.

### `ALUMNIUM_LOG_FLUSH_INTERVAL`

Interval in milliseconds between flushes when writing logs to a file. Default is `500`.

### `ALUMNIUM_TRACE`

Set to `true` to enable local OpenTelemetry tracing and logs. When enabled, configure the OTLP endpoint with standard OpenTelemetry environment variables, for example:

```sh
export ALUMNIUM_TRACE="true"
export OTEL_SERVICE_NAME="alumnium"
export OTEL_EXPORTER_OTLP_ENDPOINT="http://127.0.0.1:4318"
export OTEL_EXPORTER_OTLP_PROTOCOL="http/protobuf"
```

The Alumnium CLI and the `alumnium` npm package include the exporters. When using `@alumnium/core` or a driver package without `alumnium`, also install `@alumnium/telemetry`.

### `ALUMNIUM_MODEL`

Select AI provider and model to use.

| Value      | LLM                        | Notes                                                        |
| ---------- | -------------------------- | ------------------------------------------------------------ |
| anthropic  | claude-haiku-5-5           | Anthropic API.                                               |
| aws        | us.openai.gpt-6-luna       | Serverless Amazon Bedrock API. Accepts any Bedrock model ID. |
| azure      | gpt-6-luna                 | Azure OpenAI / AI Foundry Responses API.                     |
| codex      | gpt-6-luna                 | OpenAI models via ChatGPT Plus/Pro OAuth.                    |
| cursor     | composer-2.5               | Cursor models via Cursor Agents SDK (local runtime).         |
| deepseek   | deepseek-flash             | DeepSeek Platform.                                           |
| google     | gemini-3.5-flash-lite      | Google AI Studio API.                                        |
| meta       | muse-spark-1.3-contributor | Meta Model API.                                              |
| mistralai  | mistral-large-4            | Mistral AI Studio API.                                       |
| ollama     | qwen3.6:35b                | Local model inference with Ollama.                           |
| openai     | gpt-6-luna                 | OpenAI API.                                                  |
| openrouter | openai/gpt-6-luna          | Models routed through OpenRouter.                            |
| xai        | grok-4.3                   | xAI API.                                                     |

You can also override the LLM for each provider by passing it after `/`.

```sh title="Custom OpenAI model"
export ALUMNIUM_MODEL="openai/gpt-5"
```

### `ALUMNIUM_MCP_MODE`

MCP execution mode:

- `agentic` (default) uses an LLM to interpret instructions, providing high-level tools (do/get/check)
- `direct` skips LLM, instead providing low-level interaction tools (click/type/upload/etc.)

### `ALUMNIUM_MCP_TRANSPORT`

MCP server transport: `stdio` (default) or `http`. The Docker images set it to `http`.

### `ALUMNIUM_MCP_REQUIRE_STEP`

Set to `true` to require a nonnegative integer `step` on agentic `do` and `check`
calls, plus a positive integer `attempt` on `do` calls. Use `step: 0` for setup,
`attempt: 1` for a new action, and `2` and up for retries of that action. `check`
does not require an attempt. Missing or invalid labels are rejected before
execution. Default is `false`; labels remain optional unless enabled.

### `ALUMNIUM_MCP_ARTIFACTS_DIR`

Sets the directory where the MCP server stores artifacts such as screenshots and the files a Playwright-driven browser downloads (saved in `<id>/downloads`). Default is `.alumnium/artifacts`.

### `ALUMNIUM_MCP_PROFILES_DIR`

Sets the directory where the MCP server stores persistent browser profiles. Default is `~/.alumnium/profiles`. See the [`profile` option](/docs/guides/mcp#alumniumoptions) for details.

### `ALUMNIUM_MCP_TRACE_SCREENSHOTS`

Capture screenshots in Playwright traces recorded by the MCP server. Default is `true`. Set to `false` to reduce trace size.

### `ALUMNIUM_MCP_TRACE_SNAPSHOTS`

Capture DOM snapshots in Playwright traces recorded by the MCP server. Default is `true`. Set to `false` to reduce trace size.

### `ALUMNIUM_MODEL_RETRIES`

Number of retries for failed AI model requests (e.g., rate limiting). Default is `8`.

### `ALUMNIUM_MODEL_TIMEOUT`

Timeout in seconds for AI model requests. Default is `90`.

### `ALUMNIUM_OLLAMA_URL`

Sets the URL for Ollama models if you host them externally on a server.

### `ALUMNIUM_PLANNER`

Set to `false` to disable the planning step. When disabled, the actor's own reasoning is used as the explanation. Default is `true`.

### `ALUMNIUM_RETRIES`

Number of retries when an action/verification/retrieval fails. Default is `2`.

### `ALUMNIUM_STORE_DIR`

Sets the root directory for Alumnium's persistent file store (cache, artifacts, etc.). Default is `.alumnium`.

### `ALUMNIUM_PLAYWRIGHT_HEADLESS`

Set to `false` to start Playwright in headed mode. Only used in the [MCP server][3]. Default is `true`.

### `ALUMNIUM_SELENIUM_BROWSER_VERSION`

Sets the `browserVersion` capability for Selenium, e.g. `stable`. Selenium Manager then downloads a matching browser (Chrome for Testing or Firefox) instead of using the locally installed one. Only used in the [MCP server][3].

### `ALUMNIUM_XCODE_AUTO_APPROVE`

Set to `true` to automatically approve Xcode's permission requests (agent and project folder access) for Alumnium when starting an Xcode session. Runs `sudo xcrun mcp-server approve --for-24-hours`, so it requires passwordless `sudo`. Only used in the [MCP server][3]. Default is `false`.

### `ANTHROPIC_API_KEY`

API key used when `ALUMNIUM_MODEL` is set to `anthropic`.

### `AWS_ACCESS_KEY`

AWS access key used when `ALUMNIUM_MODEL` is set to `aws`.

### `AWS_REGION_NAME`

AWS region used when `ALUMNIUM_MODEL` is set to `aws`. Default is `us-east-1`.

### `AWS_SECRET_KEY`

AWS secret key used when `ALUMNIUM_MODEL` is set to `aws`.

### `AZURE_API_KEY`

API key used when `ALUMNIUM_MODEL` is set to `azure`.

### `AZURE_DEFAULT_HEADERS`

JSON string of additional headers to send with Azure requests (e.g. `{"x-custom-header": "value"}`).

### `AZURE_ENDPOINT`

Endpoint URL of the Azure OpenAI or AI Foundry resource used when `ALUMNIUM_MODEL` is set to `azure`.

### `CURSOR_API_KEY`

API key used when `ALUMNIUM_MODEL` is set to `cursor`. Generate one in the Cursor Dashboard.

### `DEEPSEEK_API_KEY`

API key used when `ALUMNIUM_MODEL` is set to `deepseek`.

### `GOOGLE_API_KEY`

API key used when `ALUMNIUM_MODEL` is set to `google`.

### `LANGCHAIN_CODEX_LITTERBOX_UPLOAD`

Set to `true` to enable vision support for the `codex` provider by temporarily uploading screenshots to a third-party image host ([litterbox.catbox.moe][4]) before sending them to the model. Codex models only accept image URLs, so this is required for vision checks. Default is `false`.

### `META_API_KEY`

API key used when `ALUMNIUM_MODEL` is set to `meta`.

### `MISTRAL_API_KEY`

API key used when `ALUMNIUM_MODEL` is set to `mistralai`.

### `OLLAMA_HOST`

Sets the URL for Ollama models if you host them externally on a server.

### `OPENAI_API_KEY`

API key used when `ALUMNIUM_MODEL` is set to `openai`.

### `OPENAI_CUSTOM_URL`

Sets the URL for OpenAI models if you access them via custom endpoint.

### `OPENAI_DEFAULT_HEADERS`

JSON string of additional headers to send with OpenAI requests (e.g. `{"x-custom-header": "value"}`).

### `OPENAI_REASONING_EFFORT`

Reasoning effort for OpenAI reasoning models: `none`, `minimal`, `low`, `medium`, `high` or `xhigh`. Default is `low`. Ignored for `gpt-4o` models, which don't reason.

### `XAI_API_KEY`

API key used when `ALUMNIUM_MODEL` is set to `xai`.

### `OPENROUTER_API_KEY`

API key used when `ALUMNIUM_MODEL` is set to `openrouter`.

[1]: https://docs.github.com/en/actions/monitoring-and-troubleshooting-workflows/troubleshooting-workflows/enabling-debug-logging
[3]: /docs/guides/mcp
[4]: https://litterbox.catbox.moe
[knowledge-scope]: /docs/guides/knowledge#knowledge-scope
