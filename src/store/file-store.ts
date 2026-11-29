import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { MemoryStore } from "./memory-store.ts";
import type { StoreSnapshot } from "./memory-store.ts";

/**
 * File-backed store (R8.1). The whole state is one JSON document, loaded once
 * at start and rewritten after every change. Writes are atomic: the new
 * document goes to a temp file in the same folder, is flushed to disk, and
 * is then renamed over the real file (R8.2). A reader never sees half a file.
 *
 * On hosts with an ephemeral disk (the free tier), the file is lost when the
 * host restarts. That is expected and stated in the README (R8.4).
 */
export class FileStore extends MemoryStore {
  private readonly filePath: string;
  private writeChain: Promise<void> = Promise.resolve();
  private tmpCounter = 0;

  private constructor(filePath: string, initial?: StoreSnapshot) {
    super(initial);
    this.filePath = filePath;
  }

  /**
   * Open the store at filePath. A missing file means an empty store.
   * A file that exists but is not a valid store document is an error: the
   * store refuses to start instead of silently discarding data.
   */
  static async open(filePath: string): Promise<FileStore> {
    let text: string | null = null;
    try {
      text = await readFile(filePath, "utf8");
    } catch (err) {
      if (!isNodeError(err) || err.code !== "ENOENT") throw err;
    }
    if (text === null) return new FileStore(filePath);
    return new FileStore(filePath, parseSnapshot(text, filePath));
  }

  protected override persist(): Promise<void> {
    // Serialize writes so two temp files never race, and so the last write
    // always carries the latest state. Each write serializes the state as it
    // is when its turn comes.
    const run = this.writeChain.then(() => this.writeAtomically());
    this.writeChain = run.catch(() => undefined);
    return run;
  }

  private async writeAtomically(): Promise<void> {
    const json = JSON.stringify(this.snapshot());
    const tmp = `${this.filePath}.${process.pid}.${this.tmpCounter++}.tmp`;
    await mkdir(dirname(this.filePath), { recursive: true });
    try {
      const handle = await open(tmp, "w");
      try {
        await handle.writeFile(json, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(tmp, this.filePath);
    } catch (err) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw err;
    }
  }
}

function parseSnapshot(text: string, filePath: string): StoreSnapshot {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Store file is not valid JSON: ${filePath}`);
  }
  if (!isRecord(data) || data["version"] !== 1) {
    throw new Error(`Store file has an unknown format or version: ${filePath}`);
  }
  for (const field of ["pagers", "messages", "batches", "digests"]) {
    if (!Array.isArray(data[field])) {
      throw new Error(`Store file is missing the "${field}" list: ${filePath}`);
    }
  }
  return data as unknown as StoreSnapshot;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNodeError(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && "code" in err;
}
