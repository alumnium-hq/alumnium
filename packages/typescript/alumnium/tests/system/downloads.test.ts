import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright-core";
import { describe } from "vitest";
import { baseIt } from "./helpers.ts";

const REPORT = "id,status\n1,Approved\n";
const EXPORT = "id,status\n1,Pending\n2,Pending\n";

describe("Downloads", () => {
  const it = baseIt.override(
    "setup",
    async ({ setup, skip, onTestFinished }) => {
      return async (options) => {
        const result = await setup(options);
        if (result.driverId !== "playwright")
          skip("Downloads are saved by the Playwright driver only");

        // No directory is set, so the driver saves to a temporary one.
        onTestFinished(async () => {
          const [file] = result.al.driver.downloads;
          if (file) await fs.rm(path.dirname(file), { recursive: true });
        });

        // Served over HTTP: an attachment response needs a server.
        const page = await fs.readFile(
          fileURLToPath(new URL("./pages/downloads.html", import.meta.url)),
        );
        const { url } = await result.$.serve((request, response) => {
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
        await result.$.navigate(url);
        return result;
      };
    },
  );

  it("saves a file the server sends as an attachment", async ({
    expect,
    setup,
  }) => {
    const { al, driver, $ } = await setup();

    expect(al.driver.downloads).toEqual([]);
    await $.click(
      (driver as Page).getByRole("link", { name: "Download report" }),
    );

    expect(await al.driver.waitForDownloads()).toBe(true);
    expect(al.driver.downloads.map((file) => path.basename(file))).toEqual([
      "report.csv",
    ]);
    expect(await fs.readFile(al.driver.downloads[0]!, "utf8")).toBe(REPORT);
  });

  it("saves a file the page builds itself", async ({ expect, setup }) => {
    const { al, driver, $ } = await setup();

    await $.click(
      (driver as Page).getByRole("button", { name: "Export table" }),
    );

    expect(await al.driver.waitForDownloads()).toBe(true);
    expect(al.driver.downloads.map((file) => path.basename(file))).toEqual([
      "export.csv",
    ]);
    expect(await fs.readFile(al.driver.downloads[0]!, "utf8")).toBe(EXPORT);
  });

  it("keeps both copies when the same file is downloaded twice", async ({
    expect,
    setup,
  }) => {
    const { al, driver, $ } = await setup();
    const exportButton = (driver as Page).getByRole("button", {
      name: "Export table",
    });

    await $.click(exportButton);
    await $.click(exportButton);

    expect(await al.driver.waitForDownloads()).toBe(true);
    expect(
      al.driver.downloads.map((file) => path.basename(file)).sort(),
    ).toEqual(["export-2.csv", "export.csv"]);
  });

  it("names the downloaded file in the changes of the action", async ({
    expect,
    setup,
  }) => {
    const { al } = await setup({ changeAnalysis: true });

    const { changes } = await al.do("click 'Export table' button");

    // `do` waited for the download, so the file is complete as soon as it returns.
    const [file] = al.driver.downloads;
    expect(path.basename(file!)).toBe("export.csv");
    expect(await fs.readFile(file!, "utf8")).toBe(EXPORT);
    expect(changes).toContain(`File ${file} was downloaded.`);
  });

  it("lists nothing when nothing was downloaded", async ({ expect, setup }) => {
    const { al } = await setup();

    expect(await al.driver.waitForDownloads()).toBe(true);
    expect(al.driver.downloads).toEqual([]);
    expect(al.driver.downloadErrors).toEqual([]);
  });
});
