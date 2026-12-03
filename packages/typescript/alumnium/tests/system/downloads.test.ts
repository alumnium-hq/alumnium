import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

        onTestFinished(async () => {
          const [file] = result.al.driver.downloads.successful;
          if (file) await fs.rm(path.dirname(file), { recursive: true });
        });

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

  it("saves downloaded files", async ({ expect, setup }) => {
    const { al } = await setup({ changeAnalysis: true });
    const downloaded = () =>
      al.driver.downloads.successful.map((file) => path.basename(file));

    expect(String(al.driver.downloads)).toBe("");
    await al.check("table has 2 pending rows");

    const { changes } = await al.do("click 'Export table' button");
    const [exported] = al.driver.downloads.successful;
    expect(changes).toContain(`File ${exported} was downloaded.`);
    expect(await fs.readFile(exported!, "utf8")).toBe(EXPORT);
    expect(await al.get("statuses from table")).toEqual(["Pending", "Pending"]);

    await al.do("click 'Download report' link");
    await al.do("click 'Export table' button");
    expect(downloaded()).toEqual(["export.csv", "report.csv", "export-2.csv"]);
    expect(al.driver.downloads.errored).toEqual([]);
    expect(al.driver.downloads.inProgress).toEqual([]);

    const report = al.driver.downloads.successful[1]!;
    expect(await fs.readFile(report, "utf8")).toBe(REPORT);
  });
});
