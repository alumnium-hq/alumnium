export namespace describeDownloads {
  export interface Props {
    /** Paths of the files an action downloaded. */
    downloads: readonly string[];
    /** Why each download the action started failed. */
    errors: readonly string[];
    /** `false` when a download was still in progress when the wait for it ended. */
    settled: boolean;
  }
}

/**
 * Describes what an action downloaded, as sentences that go in front of the changes analysis.
 * Empty when the action downloaded nothing.
 */
export function describeDownloads(props: describeDownloads.Props): string {
  const { downloads, errors, settled } = props;
  return [
    ...downloads.map((path) => `File ${path} was downloaded.`),
    // Named, so that the caller does not wait for a file that is not coming.
    ...errors.map((error) => `Download failed: ${error}.`),
    ...(settled ? [] : ["A download is still in progress."]),
  ]
    .map((sentence) => `${sentence} `)
    .join("");
}
