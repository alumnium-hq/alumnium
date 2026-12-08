import fs from "node:fs";
import path from "node:path";
import { never } from "alwaysly";
import { lit } from "smollit";
import z from "zod";
import { Alumni } from "alumnium";
import {
  DragSliderTool,
  Driver,
  Env,
  ExecuteJavascriptTool,
  NavigateBackTool,
  NavigateToUrlTool,
  NavigationPolicy,
  PanInDirectionTool,
  PanToLocationTool,
  PrintToPdfTool,
  ScrollInDirectionTool,
  ScrollTool,
  SwitchToNextTabTool,
  SwitchToPreviousTabTool,
  Telemetry,
  TypeUtils,
  ZoomTool,
} from "@alumnium/core/internal";
import { alumniumOptionsSchema } from "../alumniumOptionsSchema.ts";
import { createMobileDevice } from "../devices/MobileDevice.ts";
import { McpArtifactsStore } from "../McpArtifactsStore.ts";
import {
  createChromeDriver,
  createFirefoxDriver,
  createMobileDriver,
  type McpDriver,
} from "../mcpDrivers.ts";
import { McpProfilesStore } from "../McpProfilesStore.ts";
import { McpState } from "../McpState.ts";
import { McpTool } from "./McpTool.ts";

const { tracer } = Telemetry.get(import.meta.url);

/**
 * Resolves whether a session analyzes UI changes: the `alumnium.ai/change-analysis` request meta
 * first, so a caller can turn it off whatever the capabilities say (e.g. a replay of a recording,
 * which never reads it), then `alumnium:options.changeAnalysis`, then `ALUMNIUM_CHANGE_ANALYSIS`
 * when it is set, and `true` otherwise.
 */
export function parseChangeAnalysisOption(
  metaValue: unknown,
  optionValue: unknown,
  envValue: boolean | undefined,
): boolean {
  if (typeof metaValue === "boolean") return metaValue;
  if (typeof optionValue === "boolean") return optionValue;
  return envValue ?? true;
}

/**
 * Start a new driver instance.
 */
export const startMcpTool = McpTool.define("start", {
  description:
    "Initialize a session (browser, simulator, etc.) for automated testing. Returns an id for use in other calls.",

  inputSchema: z.object({
    capabilities: z.string().describe(
      lit`
          JSON string or path to a JSON file with Selenium/Appium/Playwright capabilities and Alumnium-specific options.

          Must include "platformName" (e.g., "chrome", "firefox", "ios", "android"). Firefox always runs through Selenium.

          Example JSON string: '{"platformName": "ios", "appium:platformVersion": "18.0", "alumnium:options": {"app": "com.example.app", "device": "iPhone 16"}}'.

          Example file path: "/path/to/capabilities.json".

          Alumnium-specific options go in "alumnium:options":
            - "app" (string) — the mobile app to run: an iOS bundle id or Android package name (e.g. "com.example.app"); path to .app/.ipa/.apk (Appium and Maestro); path to .xcodeproj/.xcworkspace (Xcode); cloud provider URL (e.g. "lt://123-456") (Appium);
            - "appArguments" (string[]) — command-line arguments to launch the mobile app with, e.g. ["-UITesting"];
            - "appEnvironment" (object) — environment variables to launch the mobile app with, e.g. {"API_URL": "https://staging.example.com"};
            - "appReset" (boolean, default false) — wipe the app's state before launching it;
            - "autoswitchToNewTab" (boolean, default true) — auto-switch to newly opened tabs;
            - "baseUrl" (string) — URL to navigate to automatically after driver start, e.g. "https://example.com";
            - "changeAnalysis" (boolean, default true) — enable UI changes analysis agent;
            - "cookies" (array) — cookies to set, supported for Selenium and Playwright, e.g. [{"name": "session", "value": "abc123", "domain": ".example.com"}];
            - "device" (string or object) — a Playwright preset name or custom viewport/userAgent/deviceScaleFactor/isMobile/hasTouch object for browsers; a device name, UDID, or serial for mobile. For local iOS simulators (Maestro and Xcode), reuse an existing simulator by name or UDID, booting it if needed, or create one from a device type such as "iPhone 17 Pro". If omitted, reuse a booted simulator or create a compatible iPhone, downloading the selected Xcode SDK's runtime if needed. Simulators are retained after stop;
            - "disabledTools" (string[]) — tool class names to disable for this session, e.g. ["ExecuteJavascriptTool"];
            - "excludeAttributes" (string[]) — accessibility attributes to exclude from the tree, e.g., ["src"];
            - "executablePath" (string) — path to a custom Chrome or Firefox executable;
            - "fullPageScreenshot" (boolean, default false) — capture full-page screenshots.
            - "geolocation" ([number, number]) — GPS coordinates [latitude, longitude], e.g. [37.7, -122.4]. Supported for Playwright, Selenium, Appium, Maestro, and Xcode, including existing simulators; browser geolocation permissions must be granted separately;
            - "headers" (object) — extra HTTP headers, supported for Selenium and Playwright. A string value is sent with every request, e.g. {"Authorization": "Bearer token"}; an object value is sent only to hosts matching the key, e.g. {".example.com": {"X-Feature": "on"}};
            - "headless" (boolean, default false) — run browsers/simulators headless, supported for Maestro, Playwright, Selenium, and Xcode;
            - "navigationPolicy" (object) — domain allowlist/denylist for navigation, e.g. {"allowedDomains": ["(^|\\.)example\\.com$"], "deniedDomains": ["internal"]}. Both fields are string[] of case-insensitive regex patterns matched against the hostname and full URL. When "allowedDomains" is non-empty, only matching URLs are allowed; otherwise everything is allowed except "deniedDomains" matches. Link-local/metadata IPs and file:// are always blocked;
            - "newTabTimeout" (number, default 10000) — maximum ms to wait after a new tab is announced, Playwright only;
            - "permissions" (string[]) — browser permissions to grant, Playwright only, e.g. ["camera"];
            - "planner" (boolean) — enable/disable planner agent;
            - "profile" (string) — name of a persistent browser profile; cookies, sessions, and storage are preserved across restarts in ~/.alumnium/profiles/{name}, e.g. "personal";
            - "proxy" (object) — HTTP/HTTPS/SOCKS5 proxy, supported for Selenium and Playwright, e.g. {"server": "http://myproxy.com:3128", "bypass": ".com, chromium.org", "username": "usr", "password": "pwd"}; if omitted, the http_proxy/HTTP_PROXY/https_proxy/HTTPS_PROXY environment variables are used automatically;
            - "recordVideos" (boolean, default true) — record video of the browser session (Playwright), the mobile device (Appium), or the iOS simulator (Maestro and Xcode). Can also be disabled via ALUMNIUM_MCP_RECORD_VIDEOS=false;
            - "userAgent" (string) — custom User-Agent header sent with every request, supported for Selenium and Playwright.

          Example: '{"platformName": "chrome", "alumnium:options": {"headless": true, "executablePath": "/Applications/Arc.app/Contents/MacOS/Arc", "profile": "work"}}'.
        `,
    ),

    server_url: z
      .string()
      .describe(
        "Optional remote Selenium/Appium server URL. Examples: 'http://localhost:4723', 'https://mobile-hub.lambdatest.com/wd/hub'. Defaults to local driver (Chrome) or localhost:4723 (Appium)",
      )
      .optional(),
  }),

  async execute(input, { logger, meta }) {
    // Resolve capabilities: file path or inline JSON string
    let rawCapabilities: string;
    const filePath = path.resolve(input.capabilities);
    if (fs.existsSync(filePath)) {
      try {
        rawCapabilities = fs.readFileSync(filePath, "utf-8");
      } catch (error) {
        const message = `Failed to read capabilities file '${filePath}': ${error}`;
        logger.error(message);
        throw new Error(message);
      }
    } else {
      rawCapabilities = input.capabilities;
    }

    // Parse capabilities JSON
    let capabilities: Record<string, unknown>;
    try {
      capabilities = JSON.parse(rawCapabilities);
    } catch (error) {
      const message = `Invalid JSON in capabilities parameter: ${error}`;
      logger.error(message);
      throw new Error(message);
    }

    // Extract and validate platformName
    if (
      typeof capabilities.platformName !== "string" ||
      !capabilities.platformName
    ) {
      const message = "Capabilities must include 'platformName' field";
      logger.error(message);
      throw new Error(message);
    }
    const platformName = capabilities.platformName.toLowerCase();
    capabilities.platformName = platformName;

    const serverUrl =
      typeof input["server_url"] === "string" ? input["server_url"] : null;

    // Extract alumnium:options for Alumnium driver configuration
    const {
      app,
      appArguments,
      appEnvironment,
      appReset,
      baseUrl,
      changeAnalysis: changeAnalysisOption,
      cookies,
      device,
      disabledTools,
      excludeAttributes,
      executablePath,
      geolocation,
      headers,
      headless,
      navigationPolicy = {},
      permissions,
      planner,
      profile,
      proxy,
      recordVideos,
      userAgent,
      ...driverSettings
    } = alumniumOptionsSchema.parse(capabilities["alumnium:options"] ?? {});
    delete capabilities["alumnium:options"];

    const changeAnalysis = parseChangeAnalysisOption(
      meta[McpTool.CHANGE_ANALYSIS_META_KEY],
      changeAnalysisOption,
      Env.ALUMNIUM_CHANGE_ANALYSIS,
    );

    // Validate the domain policy immediately, before a browser/Appium process is spawned below —
    // NavigationPolicy.create() throws on a malformed pattern; the result is discarded here and
    // rebuilt (cheaply) inside `new Alumni()`.
    try {
      NavigationPolicy.create(navigationPolicy);
    } catch (error) {
      const message = `Invalid domain policy configuration: ${error}`;
      logger.error(message);
      throw new Error(message);
    }

    // Generate driver ID from current directory and timestamp
    const cwdName = path.basename(process.cwd());
    const timestamp = Math.floor(Date.now() / 1000);
    const id = McpState.generateDriverId(`${cwdName}-${timestamp}`);

    // Create directories
    const artifactsStore = new McpArtifactsStore(id);
    const profilesStore = new McpProfilesStore();

    const driverOptions =
      TypeUtils.fromExactOptionalTypes<McpDriver.DriverOptions>({
        cookies,
        device,
        executablePath,
        headers,
        headless,
        permissions,
        profileDir:
          profile !== undefined
            ? await profilesStore.ensureDir(profile)
            : undefined,
        proxy,
        recordVideos,
        userAgent,
      });

    // Shared mobile options, translated per driver in `createMobileDriver`.
    const mobileOptions: McpDriver.MobileOptions = {
      app,
      appArguments,
      appEnvironment,
      appReset,
      device: typeof device === "string" ? device : undefined,
      headless,
    };

    logger.info(`Starting driver ${id} for platform: ${platformName}`);

    const recordsVideos = recordVideos ?? Env.ALUMNIUM_MCP_RECORD_VIDEOS;
    const mobileDevice = createMobileDevice(
      platformName,
      recordsVideos ? artifactsStore.resolve("videos/ios.mp4") : undefined,
    );
    return McpState.startDriver(async () => {
      let al: Alumni | undefined;
      try {
        const platform = Driver.Platform.safeParse(platformName).data;
        const preparedMobileOptions = mobileDevice
          ? await mobileDevice.prepare(mobileOptions)
          : mobileOptions;
        let driver: McpDriver;
        switch (platform) {
          case "chromium": {
            driver = await tracer.span(
              "mcp.driver.start",
              {
                "mcp.driver.id": id,
                "driver.kind":
                  Env.ALUMNIUM_DRIVER === "selenium"
                    ? "selenium"
                    : "playwright",
                "driver.platform": platform,
              },
              () =>
                createChromeDriver(
                  capabilities,
                  serverUrl,
                  artifactsStore,
                  driverOptions,
                ),
            );
            break;
          }

          case "ios":
          case "android":
            {
              driver = await tracer.span(
                "mcp.driver.start",
                {
                  "mcp.driver.id": id,
                  "driver.kind":
                    Env.ALUMNIUM_DRIVER === "maestro" ||
                    Env.ALUMNIUM_DRIVER === "xcode"
                      ? Env.ALUMNIUM_DRIVER
                      : "appium",
                  "driver.platform": platform,
                },
                () =>
                  createMobileDriver(
                    platform,
                    capabilities,
                    serverUrl,
                    preparedMobileOptions,
                  ),
              );
            }
            break;

          case "firefox": {
            driver = await tracer.span(
              "mcp.driver.start",
              {
                "mcp.driver.id": id,
                "driver.kind": "selenium",
                "driver.platform": platform,
              },
              () => createFirefoxDriver(capabilities, serverUrl, driverOptions),
            );
            break;
          }

          case undefined:
            logger.error(`Unsupported platformName: ${platformName}`);
            throw new Error(
              `Unsupported platformName: ${platformName}. Supported values: chrome, chromium, firefox, ios, android`,
            );

          default:
            never(platform);
        }

        tracer.span("mcp.driver.active", { "mcp.driver.id": id }, id);

        al = new Alumni(driver, {
          extraTools:
            Env.ALUMNIUM_DRIVER === "xcode"
              ? []
              : [
                  DragSliderTool,
                  ExecuteJavascriptTool,
                  NavigateBackTool,
                  NavigateToUrlTool,
                  PrintToPdfTool,
                  ScrollInDirectionTool,
                  ScrollTool,
                  SwitchToNextTabTool,
                  SwitchToPreviousTabTool,
                  // Only the browser drivers can pan and zoom a map by gesture.
                  ...(platform === "ios" || platform === "android"
                    ? []
                    : [
                        PanInDirectionTool,
                        ZoomTool,
                        // Only Playwright can pan a map to a location so far.
                        ...(Env.ALUMNIUM_DRIVER === "selenium"
                          ? []
                          : [PanToLocationTool]),
                      ]),
                ],
          planner,
          disabledTools,
          changeAnalysis,
          excludeAttributes,
          navigationPolicy,
        });

        al.driver.downloads.dir = artifactsStore.resolve("downloads");

        let videoPath: string | undefined;
        if (recordsVideos && "startRecordingScreen" in driver) {
          try {
            // Appium stops after 3 minutes by default; these are the platform maximums.
            const timeLimit = platform === "ios" ? 4200 : 1800;
            // iOS defaults to MJPEG, about 60 times larger than H.264, so ask for H.264 and
            // fall back to the default when the Appium host's ffmpeg has no libx264.
            await (platform === "ios"
              ? driver
                  .startRecordingScreen({ timeLimit, videoType: "libx264" })
                  .catch(() => driver.startRecordingScreen({ timeLimit }))
              : driver.startRecordingScreen({ timeLimit }));
            videoPath = `videos/${platform}.mp4`;
          } catch (error) {
            logger.warn(`Appium video recording failed: ${error}`);
          }
        }

        if (geolocation) await al.driver.setGeolocation(...geolocation);

        // Apply driver options to Alumnium driver
        if (Object.keys(driverSettings).length) {
          logger.debug(`Applying driver options: {driverSettings}`, {
            driverSettings,
          });
          for (const [key, value] of Object.entries(driverSettings)) {
            if (key in al.driver) {
              try {
                // @ts-expect-error -- Driver settings are applied dynamically by name.
                al.driver[key] = value;
                logger.debug(`Set driver option ${key}={value}`, { value });
              } catch (error) {
                logger.warn(`Failed to set driver option ${key}: ${error}`);
              }
            } else {
              logger.warn(`Unknown driver option: ${key}`);
            }
          }
        }

        if (baseUrl) {
          logger.info(`Navigating to baseUrl: ${baseUrl}`);
          await al.driver.visit(baseUrl);
        }

        const model = await al.model();
        let driverName: string = al.driver.kind;

        if (platform == "chromium" && Env.ALUMNIUM_DRIVER === "cloakbrowser") {
          driverName += " (cloakbrowser)";
        }

        McpState.registerDriver(
          id,
          al,
          driver,
          artifactsStore,
          mobileDevice,
          videoPath,
        );

        return [
          {
            type: "text",
            text: JSON.stringify({
              id: id,
              driver: driverName,
              model: `${model.provider}/${model.name}`,
              platform_name: platformName,
            }),
          },
        ];
      } catch (error) {
        try {
          if (al) await al.quit();
        } catch (cleanupError) {
          logger.warn(`Driver startup cleanup failed: ${cleanupError}`);
        } finally {
          await mobileDevice?.close().catch((cleanupError) => {
            logger.warn(`Device startup cleanup failed: ${cleanupError}`);
          });
        }
        tracer.end(id);
        throw error;
      }
    }, mobileDevice);
  },
});
