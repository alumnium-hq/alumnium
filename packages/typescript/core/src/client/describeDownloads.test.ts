import { describe, expect, it } from "vitest";
import { describeDownloads } from "./describeDownloads.ts";

describe("describeDownloads", () => {
  it("says nothing when the action downloaded nothing", () => {
    expect(
      describeDownloads({ downloads: [], errors: [], settled: true }),
    ).toBe("");
  });

  it("names every downloaded file by its path", () => {
    expect(
      describeDownloads({
        downloads: ["/tmp/downloads/a.csv", "/tmp/downloads/b.csv"],
        errors: [],
        settled: true,
      }),
    ).toBe(
      "File /tmp/downloads/a.csv was downloaded. File /tmp/downloads/b.csv was downloaded. ",
    );
  });

  it("names the downloads that failed or did not finish in time", () => {
    expect(
      describeDownloads({
        downloads: [],
        errors: ["report.csv: canceled"],
        settled: false,
      }),
    ).toBe(
      "Download failed: report.csv: canceled. A download is still in progress. ",
    );
  });
});
