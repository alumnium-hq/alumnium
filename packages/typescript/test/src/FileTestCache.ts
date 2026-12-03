import {
  Env,
  FileStore,
  GlobalFileStorePaths,
  safePathJoin,
  Telemetry,
} from "@alumnium/core/internal";
import { Recording } from "./Recording.ts";
import type { TestCache } from "./TestCache.ts";

const { logger } = Telemetry.get(import.meta.url);

export namespace FileTestCache {
  export interface Props {
    /** Directory to store recordings in, `<ALUMNIUM_CACHE_PATH>/tests` by default. */
    dir?: string | undefined;
  }
}

/**
 * Test cache storing each recording as `<xxh64(text)>/<agent>.json`, in the
 * `tests` directory of the Alumnium cache.
 */
export class FileTestCache implements TestCache {
  #store: FileStore;
  #staged = new Map<string, Recording.Type>(); // File name -> recording.
  #lookups: TestCache.Lookups = { hits: 0, misses: 0 };

  constructor(props: FileTestCache.Props = {}) {
    this.#store = new FileStore(props.dir ?? FileTestCache.defaultDir());
  }

  static defaultDir(): string {
    return safePathJoin(
      Env.ALUMNIUM_CACHE_PATH ?? GlobalFileStorePaths.globalSubDir("cache"),
      "tests",
    );
  }

  get dir(): string {
    return this.#store.dir;
  }

  get lookups(): TestCache.Lookups {
    return { ...this.#lookups };
  }

  async lookup(
    key: Recording.Key,
    options: TestCache.LookupOptions = {},
  ): Promise<Recording.Type | null> {
    const { version = Recording.DEFAULT_VERSION } = options;
    const name = this.#fileName(key);
    const found = this.#staged.get(name) ?? (await this.#read(name));
    if (found?.version === version) {
      logger.debug(`Test cache hit: ${name}`);
      this.#lookups.hits++;
      return structuredClone(found);
    }

    logger.debug(
      found
        ? `Test cache miss: ${name} is recorded in version ${found.version}, not ${version}`
        : `Test cache miss: ${name}`,
    );
    this.#lookups.misses++;
    return null;
  }

  async update(recording: Recording.Type): Promise<void> {
    this.#staged.set(this.#fileName(recording), structuredClone(recording));
  }

  async touch(key: Recording.Key): Promise<void> {
    await this.#store.touch(this.#fileName(key));
  }

  async save(): Promise<void> {
    const staged = [...this.#staged];
    if (!staged.length) return;

    logger.debug(`Saving ${staged.length} test recordings...`);

    await Promise.all(
      staged.map(([name, recording]) => this.#store.writeJson(name, recording)),
    );

    // Updates staged while writing stay staged.
    for (const [name, recording] of staged)
      if (this.#staged.get(name) === recording) this.#staged.delete(name);
  }

  async discard(): Promise<void> {
    this.#staged.clear();
  }

  async #read(name: string): Promise<Recording.Type | null> {
    try {
      return await this.#store.readJson(name, Recording.Schema);
    } catch (error) {
      logger.warn(`Failed to read test recording ${name}: {error}`, { error });
      return null;
    }
  }

  #fileName(key: Recording.Key): string {
    return `${Recording.textToId(key.text)}/${key.agent}.json`;
  }
}
