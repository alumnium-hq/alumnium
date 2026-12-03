import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Download, Page } from "playwright-core";
import {
  Downloads as BaseDownloads,
  Logger,
  sleep,
} from "@alumnium/core/internal";

const logger = Logger.get(import.meta.url);

/**
 * Saves the files a Playwright browser downloads, as Playwright deletes them
 * when the context closes.
 */
export class Downloads extends BaseDownloads {
  static readonly PARTIAL_SUFFIX = ".part";
  static readonly WAIT_TIMEOUT = 30_000;

  #pending = new Set<Promise<void>>();
  #names = new Set<string>();
  #tempDir: Promise<string> | undefined;

  watch(page: Page): void {
    page.on("download", (download) => this.#track(download));
  }

  async wait(timeout = Downloads.WAIT_TIMEOUT): Promise<void> {
    if (!this.#pending.size) return;

    await Promise.race([
      Promise.all(this.#pending),
      sleep(timeout, { ref: false }),
    ]);
  }

  #track(download: Download): void {
    const pending = this.#save(download).finally(() =>
      this.#pending.delete(pending),
    );
    this.#pending.add(pending);
  }

  async #save(download: Download): Promise<void> {
    // Only the last segment of the server-suggested name is trusted.
    const suggested = path.basename(download.suggestedFilename()) || "download";
    let filePath: string | undefined;
    try {
      filePath = await this.#reservePath(suggested);
      this.inProgress.push(filePath);

      const partialPath = filePath + Downloads.PARTIAL_SUFFIX;
      await download.saveAs(partialPath);
      await fs.rename(partialPath, filePath);

      this.successful.push(filePath);
      logger.info(`Saved download ${filePath}`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const file = filePath ? path.basename(filePath) : suggested;
      this.errored.push(`${file}: ${reason}`);
      logger.warn(`Download ${file} failed: ${reason}`);
    } finally {
      if (filePath)
        this.inProgress.splice(this.inProgress.indexOf(filePath), 1);
    }
  }

  /** Picks a free path, adding `-2`, `-3`, … before the extension. */
  async #reservePath(suggested: string): Promise<string> {
    const dir = await this.#ensureDir();
    const { name, ext } = path.parse(suggested);
    let file = suggested;
    for (
      let n = 2;
      this.#names.has(file) || existsSync(path.join(dir, file));
      n++
    ) {
      file = `${name}-${n}${ext}`;
    }
    this.#names.add(file);
    return path.join(dir, file);
  }

  async #ensureDir(): Promise<string> {
    if (this.dir) {
      await fs.mkdir(this.dir, { recursive: true });
      return this.dir;
    }

    this.#tempDir ??= fs.mkdtemp(path.join(os.tmpdir(), "alumnium-downloads-"));
    return (this.dir = await this.#tempDir);
  }
}
