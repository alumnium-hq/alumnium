import type { Recording } from "./Recording.ts";

export namespace TestCache {
  export interface LookupOptions {
    /**
     * Recording version to accept, `Recording.DEFAULT_VERSION` by default. A
     * recording of another version is a miss, see `Recording.Schema` `version`.
     */
    version?: number | undefined;
  }

  export interface Lookups {
    hits: number;
    misses: number;
  }
}

export interface TestCache {
  readonly lookups: TestCache.Lookups;

  /**
   * Looks up the recording of a test by an agent, staged or saved.
   *
   * @param key - Test text and agent.
   * @param options - Lookup options.
   * @returns Recording if found in the accepted version, `null` otherwise.
   */
  lookup(
    key: Recording.Key,
    options?: TestCache.LookupOptions,
  ): Promise<Recording.Type | null>;

  /**
   * Stages a recording, replacing any other one of the same key.
   *
   * @param recording - Recording to stage.
   */
  update(recording: Recording.Type): Promise<void>;

  /**
   * Marks a saved recording as used, so a cache that evicts recordings by
   * disuse keeps it. Lookup leaves this to the caller, which knows whether
   * the replay passed: a recording that keeps diverging should still expire.
   * Doesn't throw if there's no saved recording.
   *
   * @param key - Test text and agent.
   */
  touch(key: Recording.Key): Promise<void>;

  /** Persists the staged recordings. */
  save(): Promise<void>;

  /** Drops the staged recordings. */
  discard(): Promise<void>;
}
