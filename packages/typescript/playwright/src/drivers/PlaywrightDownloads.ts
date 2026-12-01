import { existsSync, mkdtempSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Download, Page } from "playwright-core";
import { Logger } from "@alumnium/core/internal";

const logger = Logger.get(import.meta.url);

/**
 * Saves the files a Playwright browser downloads.
 *
 * Playwright keeps a download in a temporary directory and deletes it when the context closes,
 * so without this a caller has no way to look at an exported file.
 */
export class PlaywrightDownloads {
  /** A file is saved under this suffix and renamed when complete, so readers never see half of it. */
  static readonly PARTIAL_SUFFIX = ".part";
  /** How long to wait for the downloads in progress, by default. */
  static readonly WAIT_TIMEOUT = 30_000;

  /** Directory the files are saved to. A temporary one is created for the first download when unset. */
  dir: string | undefined;
  /** Paths of the saved files, in the order the downloads finished. */
  readonly saved: string[] = [];
  /** Why each failed download failed, in the order the downloads failed. */
  readonly errors: string[] = [];

  #pending = new Set<Promise<void>>();
  #names = new Set<string>();

  /**
   * Starts saving the downloads of a page. Playwright reports downloads per page, so every page
   * of the context has to be watched.
   */
  watch(page: Page): void {
    page.on("download", (download) => this.#track(download));
  }

  /**
   * Waits for the downloads in progress. Resolves `false` when some are still in progress after
   * `timeout` milliseconds; they keep being saved and show up in `saved` once complete.
   */
  async wait(timeout = PlaywrightDownloads.WAIT_TIMEOUT): Promise<boolean> {
    if (!this.#pending.size) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeout);
    });
    const settled = Promise.all(this.#pending).then(() => true);
    return Promise.race([settled, timedOut]).finally(() => clearTimeout(timer));
  }

  #track(download: Download): void {
    // The server suggests the name, so only its last segment is trusted.
    const suggested = path.basename(download.suggestedFilename()) || "download";
    // Named before anything is awaited, so files are numbered in the order downloads started.
    const filePath = this.#reservePath(suggested);
    const pending = this.#save(download, filePath).finally(() =>
      this.#pending.delete(pending),
    );
    this.#pending.add(pending);
  }

  async #save(download: Download, filePath: string): Promise<void> {
    try {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      const partialPath = filePath + PlaywrightDownloads.PARTIAL_SUFFIX;
      // Waits for the download to finish, and rejects when it fails or is canceled.
      await download.saveAs(partialPath);
      await fs.rename(partialPath, filePath);
      this.saved.push(filePath);
      logger.info(`Saved download ${filePath}`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const file = path.basename(filePath);
      this.errors.push(`${file}: ${reason}`);
      logger.warn(`Download ${file} failed: ${reason}`);
    }
  }

  /**
   * Picks a free path, adding `-2`, `-3`, … before the extension: a retried action downloads the
   * same file again. Synchronous, so two downloads starting together cannot pick the same name.
   * A name stays taken after a failed download.
   */
  #reservePath(suggested: string): string {
    const dir = (this.dir ??= mkdtempSync(
      path.join(os.tmpdir(), "alumnium-downloads-"),
    ));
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
}
