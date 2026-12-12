import fs from "fs/promises";
import path from "node:path";
import { always, never } from "alwaysly";
import type z from "zod";
import { Logger } from "../telemetry/Logger.ts";
import { ensureDir, safePathJoin, writeFileAtomic } from "../utils/fs.ts";
import { GlobalFileStorePaths } from "./GlobalFileStorePaths.ts";

const logger = Logger.get(import.meta.url);

export namespace FileStore {
  export type DirGetter = () => string;
}

/**
 * File system-based store for state persistence, caching, artifacts, etc.
 */
export class FileStore {
  protected static DYNAMIC_DIR_SYMBOL = Symbol();

  /**
   * Creates a new FileStore instance for the specified directory. When the
   * `dir` parameter is `FileStore.DYNAMIC_DIR_SYMBOL`, the store is expected to
   * implement dynamic directory resolution by overriding the `dir` getter.
   *
   * @param dir Directory path for the store or `FileStore.DYNAMIC_DIR_SYMBOL` for dynamic resolution.
   */
  constructor(dir: string | typeof FileStore.DYNAMIC_DIR_SYMBOL) {
    // NOTE: This is done, so that internal methods always use the dir getter.
    // It allows subclasses to override the dir getter to provide dynamic
    // directory paths if needed, i.e., for dynamic cache resolution based on
    // app and model.
    if (dir === FileStore.DYNAMIC_DIR_SYMBOL) return;
    always(typeof dir === "string");
    this.defineDir(() => dir);
  }

  protected defineDir(get: FileStore.DirGetter) {
    Object.defineProperty(this, "dir", {
      get,
      enumerable: true,
      configurable: true,
    });
  }

  /**
   * Store directory path.
   */
  get dir(): string {
    // NOTE: See note in the constructor.
    never();
    return "";
  }

  /**
   * Resolves a relative path against the store's directory. It doesn't create
   * the directory structure or check for file existence.
   *
   * @param relPath Store-relative path
   * @returns Resolved absolute path.
   */
  resolve(relPath: string): string {
    return safePathJoin(this.dir, relPath);
  }

  /**
   * Ensures that a file exists at the specified relative path, creating any
   * necessary directories. Returns the resolved file path.
   *
   * @param relPath Store-relative file path
   * @returns The resolved file path.
   */
  async ensureFilePath(relPath: string): Promise<string> {
    const filePath = this.resolve(relPath);
    await ensureDir(path.dirname(filePath));
    return filePath;
  }

  /**
   * Ensures that a directory exists at the specified relative path, creating it
   * if necessary. Returns the resolved directory path.
   *
   * @param relPath Store-relative directory path
   * @returns The resolved directory path.
   */
  async ensureDir(relPath: string): Promise<string> {
    const storeDir = this.resolve(relPath);
    await ensureDir(storeDir);
    return storeDir;
  }

  /**
   * Writes JSON-serializable data to a file at the specified relative path,
   * ensuring that the directory structure exists. Returns the resolved file path
   * after writing. The write is atomic, so concurrent readers never see
   * a partially written file.
   *
   * @param relPath Store-relative file path
   * @param data JSON-serializable data to write to the file.
   * @returns The resolved file path.
   */
  async writeJson(relPath: string, data: unknown): Promise<string> {
    const filePath = await this.ensureFilePath(relPath);
    logger.debug(`Writing JSON file ${filePath}...`);
    await writeFileAtomic(filePath, JSON.stringify(data, null, 2));
    return filePath;
  }

  /**
   * Writes data to a file at the specified relative path, ensuring that the
   * directory structure exists. Returns the resolved file path after writing.
   * The write is atomic, so concurrent readers never see a partially written
   * file.
   *
   * @param relPath Store-relative file path
   * @param data Data to write to the file.
   * @returns The resolved file path.
   */
  async writeFile(relPath: string, data: Buffer | string): Promise<string> {
    const filePath = await this.ensureFilePath(relPath);
    logger.debug(`Writing file ${filePath}...`);
    await writeFileAtomic(filePath, data);
    return filePath;
  }

  /**
   * Reads file content as a string from the specified relative path. If
   * the file doesn't exist, it returns null.
   */
  async readText(relPath: string): Promise<string | null> {
    const filePath = this.resolve(relPath);
    return fs.readFile(filePath, "utf-8").catch(() => null);
  }

  /**
   * Reads file content as JSON from the specified relative path. If
   * the file doesn't exist, it returns null.
   */
  async readJson<Type>(
    relPath: string,
    Schema?: z.Schema<Type>,
  ): Promise<Type | null> {
    const filePath = this.resolve(relPath);
    const content = await fs.readFile(filePath, "utf-8").catch(() => null);
    if (content === null) return null;
    const obj = JSON.parse(content);
    if (Schema) return Schema.parse(obj);
    return obj as Type;
  }

  /**
   * Lists names of files in the directory at the specified relative path. If
   * the directory doesn't exist, it returns an empty list.
   *
   * @param relPath Store-relative directory path
   */
  async list(relPath = ""): Promise<string[]> {
    const dirPath = this.resolve(relPath);
    const entries = await fs
      .readdir(dirPath, { withFileTypes: true })
      .catch(() => []);
    return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  }

  /**
   * Removes the store directory.
   */
  async clear(): Promise<void> {
    await fs.rm(this.dir, { recursive: true, force: true });
  }

  /**
   * Removes a single file at the specified relative path. Doesn't throw if
   * the file doesn't exist.
   *
   * @param relPath Store-relative file path
   */
  async remove(relPath: string): Promise<void> {
    const filePath = this.resolve(relPath);
    await fs.rm(filePath, { force: true });
  }

  /**
   * Renames (moves) a file from one store-relative path to another.
   *
   * @param fromRelPath Store-relative source file path
   * @param toRelPath Store-relative destination file path
   */
  async rename(fromRelPath: string, toRelPath: string): Promise<void> {
    await fs.rename(this.resolve(fromRelPath), this.resolve(toRelPath));
  }

  /**
   * Returns the last-modified time (in milliseconds since epoch) of the file
   * at the specified relative path, or `null` if it doesn't exist.
   *
   * @param relPath Store-relative file path
   */
  async mtime(relPath: string): Promise<number | null> {
    const filePath = this.resolve(relPath);
    return await fs
      .stat(filePath)
      .then((stat) => stat.mtimeMs)
      .catch(() => null);
  }

  /**
   * Sets the last-modified time of the file at the specified relative path to
   * now without changing its content. Doesn't throw if the file doesn't exist.
   *
   * @param relPath Store-relative file path
   */
  async touch(relPath: string): Promise<void> {
    const now = new Date();
    await fs.utimes(this.resolve(relPath), now, now).catch(() => {});
  }

  /**
   * Creates a sub-store under the current store directory. The subdirectory is
   * resolved from the specified relative (to the current store directory) path.
   *
   * @param subDir Relative subdirectory path.
   * @returns FileStore instance for the resolved subdirectory.
   */
  subStore(subDir: string): FileStore {
    if (path.isAbsolute(subDir))
      throw new RangeError(
        `Subdirectory path '${subDir}' must be relative to the store directory '${this.dir}'`,
      );
    return new FileStore(safePathJoin(this.dir, subDir));
  }

  /**
   * Creates a sub-store under the global store directory. The subdirectory can
   * be configured via environment variable or resolved from the specified
   * relative (to the global store directory `.alumnium`) path.
   *
   * @param envDir Environment variable value, e.g. `Env.ALUMNIUM_MCP_ARTIFACTS_DIR`.
   * @param defaultDir Default subdirectory under global store, e.g. `artifacts`.
   * @param nestedDir Optional nested directory under the resolved subdirectory, e.g. driver ID.
   * @returns FileStore instance for the resolved directory.
   */
  static subStore(
    envDir: string | undefined,
    defaultDir: string,
    nestedDir?: string,
  ): FileStore {
    return new FileStore(this.subResolve(envDir, defaultDir, nestedDir));
  }

  /**
   * Creates a store at a path relative to the current working directory.
   *
   * @param nestedDir Optional directory under the current working directory.
   * @returns FileStore instance for the resolved directory.
   */
  static cwdRelStore(nestedDir?: string): FileStore {
    if (nestedDir && path.isAbsolute(nestedDir))
      throw new RangeError(`Nested store path '${nestedDir}' must be relative`);
    return new FileStore(path.resolve(nestedDir ?? ""));
  }

  /**
   * Resolves a subdirectory path under the global store directory, allowing
   * override via environment variable.
   *
   * @param envDir Environment variable value, e.g. `Env.ALUMNIUM_MCP_ARTIFACTS_DIR`.
   * @param defaultDir Default subdirectory under global store, e.g. `artifacts`.
   * @param nestedDir Optional nested directory under the resolved subdirectory, e.g. driver ID.
   * @returns Resolved path.
   */
  static subResolve(
    envDir: string | undefined,
    defaultDir: string,
    nestedDir?: string,
  ): string {
    return safePathJoin(
      envDir ?? GlobalFileStorePaths.globalSubDir(defaultDir),
      nestedDir ?? "",
    );
  }
}
