import { existsSync } from "node:fs";
import path from "node:path";
import { exec, Logger } from "@alumnium/core/internal";
import type { McpDriver } from "../mcpDrivers.ts";
import { IosRecording } from "./IosRecording.ts";
import {
  findIosSimulator,
  resolveIosSimulatorProfile,
} from "./iosSimulatorProfile.ts";
import type { MobileDevice } from "./MobileDevice.ts";

const logger = Logger.get(import.meta.url);

export class IosSimulator implements MobileDevice {
  readonly #videoPath: string | undefined;
  #recording: IosRecording | undefined;
  #closing: Promise<void> | undefined;
  #preparing: Promise<McpDriver.MobileOptions> | undefined;
  readonly #preparation = new AbortController();

  /** @param videoPath Where to save a video of the session; no video is recorded without it. */
  constructor(videoPath?: string) {
    this.#videoPath = videoPath;
  }

  prepare(options: McpDriver.MobileOptions): Promise<McpDriver.MobileOptions> {
    this.#preparing = this.#prepare(options);
    return this.#preparing;
  }

  async #prepare(
    options: McpDriver.MobileOptions,
  ): Promise<McpDriver.MobileOptions> {
    const signal = this.#preparation.signal;
    const commandOptions = { signal, killSignal: "SIGKILL" as const };
    const existing = await findIosSimulator(options.device, signal);
    let device = existing?.udid;
    if (!device) {
      const profile = await resolveIosSimulatorProfile(options.device, signal);
      const created = await exec(
        "xcrun",
        ["simctl", "create", profile.name, profile.deviceType, profile.runtime],
        commandOptions,
      );
      device = created.stdout.trim();
    }
    if (existing?.state !== "Booted") {
      await exec("xcrun", ["simctl", "boot", device], commandOptions);
    }
    await exec("xcrun", ["simctl", "bootstatus", device, "-b"], commandOptions);
    let app = options.app;
    if (app && /\.app[\\/]?$/.test(app) && existsSync(app)) {
      const appPath = path.resolve(app);
      const bundle = await exec(
        "/usr/libexec/PlistBuddy",
        ["-c", "Print :CFBundleIdentifier", path.join(appPath, "Info.plist")],
        commandOptions,
      );
      await exec(
        "xcrun",
        ["simctl", "install", device, appPath],
        commandOptions,
      );
      app = bundle.stdout.trim();
    }
    if (this.#videoPath) {
      const recording = new IosRecording();
      try {
        await recording.start(device, this.#videoPath);
        this.#recording = recording;
      } catch (error) {
        logger.warn(`iOS video recording failed: ${error}`);
      }
    }
    return {
      ...options,
      device,
      app,
    };
  }

  close(): Promise<void> {
    this.#closing ??= this.#close();
    return this.#closing;
  }

  async #close(): Promise<void> {
    this.#preparation.abort();
    await this.#preparing?.catch(() => {});
    try {
      await this.#recording?.stop();
    } catch (error) {
      logger.warn(`iOS video finalization failed: ${error}`);
    }
  }
}
