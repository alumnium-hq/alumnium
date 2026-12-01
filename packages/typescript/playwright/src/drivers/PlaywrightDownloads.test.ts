import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Download, Page } from "playwright-core";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  createMockDir,
  setupBeforeEach,
} from "../../../alumnium/tests/unit/mocks.ts";
import { PlaywrightDownloads } from "./PlaywrightDownloads.ts";

describe("PlaywrightDownloads", () => {
  const setup = setupBeforeEach(async () => {
    const mockDir = await createMockDir();
    const downloads = new PlaywrightDownloads();
    downloads.dir = path.join(mockDir.path, "downloads");
    const page = fakePage();
    downloads.watch(page);
    const saved = (file: string) => path.join(mockDir.path, "downloads", file);
    return { mockDir, downloads, page, saved };
  });

  it("saves a download under its suggested name", async () => {
    const { mockDir, downloads, page, saved } = setup.cur;
    page.emit("download", fakeDownload("report.csv", "Site\nDublin\n"));

    expect(await downloads.wait()).toBe(true);

    expect(downloads.saved).toEqual([saved("report.csv")]);
    expect(downloads.errors).toEqual([]);
    expect(await mockDir.readText("downloads/report.csv")).toBe(
      "Site\nDublin\n",
    );
    expect(await mockDir.flatTree()).toEqual(["downloads/report.csv"]);
  });

  it("does not wait, or create the directory, when nothing was downloaded", async () => {
    const { mockDir, downloads } = setup.cur;

    expect(await downloads.wait()).toBe(true);

    expect(downloads.saved).toEqual([]);
    expect(await mockDir.flatTree()).toEqual([]);
  });

  it("saves to a temporary directory when none is set", async () => {
    const { downloads, page } = setup.cur;
    downloads.dir = undefined;
    page.emit("download", fakeDownload("report.csv", "a"));
    onTestFinished(() => fs.rm(downloads.dir!, { recursive: true }));

    await downloads.wait();

    expect(downloads.saved).toEqual([path.join(downloads.dir!, "report.csv")]);
    expect(path.dirname(downloads.dir!)).toBe(os.tmpdir());
    expect(await fs.readFile(downloads.saved[0]!, "utf8")).toBe("a");
  });

  it("saves the downloads of every watched page", async () => {
    const { downloads, saved } = setup.cur;
    const popup = fakePage();
    downloads.watch(popup);
    popup.emit("download", fakeDownload("popup.csv", "a"));

    await downloads.wait();

    expect(downloads.saved).toEqual([saved("popup.csv")]);
  });

  it("keeps every copy when the same name is downloaded again", async () => {
    const { mockDir, downloads, page, saved } = setup.cur;
    page.emit("download", fakeDownload("report.csv", "first"));
    page.emit("download", fakeDownload("report.csv", "second"));
    await downloads.wait();
    page.emit("download", fakeDownload("report.csv", "third"));

    await downloads.wait();

    expect([...downloads.saved].sort()).toEqual([
      saved("report-2.csv"),
      saved("report-3.csv"),
      saved("report.csv"),
    ]);
    expect(await mockDir.readText("downloads/report.csv")).toBe("first");
    expect(await mockDir.readText("downloads/report-2.csv")).toBe("second");
    expect(await mockDir.readText("downloads/report-3.csv")).toBe("third");
  });

  it("does not overwrite a file that is already in the directory", async () => {
    const { mockDir, downloads, page, saved } = setup.cur;
    await fs.mkdir(path.join(mockDir.path, "downloads"));
    await fs.writeFile(path.join(mockDir.path, "downloads/report.csv"), "old");
    page.emit("download", fakeDownload("report.csv", "new"));

    await downloads.wait();

    expect(downloads.saved).toEqual([saved("report-2.csv")]);
    expect(await mockDir.readText("downloads/report.csv")).toBe("old");
  });

  it("never saves outside the downloads directory", async () => {
    const { mockDir, downloads, page, saved } = setup.cur;
    page.emit("download", fakeDownload("../../escaped.csv", "a"));

    await downloads.wait();

    expect(downloads.saved).toEqual([saved("escaped.csv")]);
    expect(await mockDir.flatTree()).toEqual(["downloads/escaped.csv"]);
  });

  it("records a failed download as an error and leaves no file behind", async () => {
    const { mockDir, downloads, page } = setup.cur;
    page.emit("download", fakeDownload("report.csv", new Error("canceled")));

    expect(await downloads.wait()).toBe(true);

    expect(downloads.saved).toEqual([]);
    expect(downloads.errors).toEqual(["report.csv: canceled"]);
    expect(await mockDir.flatTree()).toEqual([]);
  });

  it("stops waiting for a slow download and lists the file once it completes", async () => {
    const { mockDir, downloads, page, saved } = setup.cur;
    const slow = Promise.withResolvers<void>();
    page.emit("download", fakeDownload("big.zip", "data", slow.promise));

    expect(await downloads.wait(10)).toBe(false);

    // Only the finished name is a download: a reader must never pick up a half-written file.
    expect(downloads.saved).toEqual([]);
    expect(await mockDir.flatTree()).toEqual([]);

    slow.resolve();

    expect(await downloads.wait()).toBe(true);
    expect(downloads.saved).toEqual([saved("big.zip")]);
  });
});

function fakePage(): EventEmitter & Page {
  // @ts-expect-error -- Only the events are used
  return new EventEmitter();
}

/** A download whose `saveAs` writes `content`, or rejects with it, once `ready` resolves. */
function fakeDownload(
  suggestedFilename: string,
  content: string | Error,
  ready: Promise<void> = Promise.resolve(),
): Download {
  const download: Pick<Download, "suggestedFilename" | "saveAs"> = {
    suggestedFilename: () => suggestedFilename,
    async saveAs(filePath) {
      await ready;
      if (content instanceof Error) throw content;
      await fs.writeFile(filePath, content);
    },
  };
  // @ts-expect-error -- Only the methods above are used
  return download;
}
