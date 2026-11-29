import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileStore } from "../../src/store/file-store.ts";
import { makeBatch, makeDigest, makeMessage, makePager } from "../helpers/fixtures.ts";
import { storeContract } from "./store-contract.ts";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ghostpager-store-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

// The shared contract runs against a fresh file in a temp folder.
storeContract("file", async () => {
  const folder = await mkdtemp(join(tmpdir(), "ghostpager-contract-"));
  return FileStore.open(join(folder, "store.json"));
});

describe("FileStore", () => {
  it("starts empty when the file does not exist", async () => {
    const store = await FileStore.open(join(dir, "missing.json"));
    expect(await store.listPagerIds()).toEqual([]);
  });

  it("does not create the file until the first write", async () => {
    await FileStore.open(join(dir, "store.json"));
    expect(await readdir(dir)).toEqual([]);
  });

  it("creates missing parent folders on the first write", async () => {
    const file = join(dir, "deep", "er", "store.json");
    const store = await FileStore.open(file);
    await store.putPager(makePager());
    expect(JSON.parse(await readFile(file, "utf8")).pagers).toHaveLength(1);
  });

  it("keeps data across a restart (R5.5)", async () => {
    const file = join(dir, "store.json");
    const first = await FileStore.open(file);
    await first.putPager(makePager());
    await first.putMessage(makeMessage({ id: "M1", seq: 1 }));
    await first.putMessage(makeMessage({ id: "M2", seq: 2, deliveredAt: "2027-01-10T17:00:00.000Z" }));
    await first.putBatch(makeBatch({ messageIds: ["M2"] }));
    await first.putDigest(makeDigest({ count: 1 }));

    const second = await FileStore.open(file);
    expect(await second.getPager("PAGER0001")).toEqual(makePager());
    const messages = await second.listMessages("PAGER0001");
    expect(messages.map((m) => m.id)).toEqual(["M1", "M2"]);
    expect(messages[1]?.deliveredAt).toBe("2027-01-10T17:00:00.000Z");
    expect((await second.getBatch("PAGER0001", "2027-01-10T18:00"))?.messageIds).toEqual(["M2"]);
    expect((await second.getDigest("PAGER0001", "2027-01-10T18:00"))?.count).toBe(1);
  });

  it("writes valid JSON and leaves no temp files behind (R8.2)", async () => {
    const file = join(dir, "store.json");
    const store = await FileStore.open(file);
    for (let i = 1; i <= 5; i++) {
      await store.putMessage(makeMessage({ id: `M${i}`, seq: i }));
    }
    expect(await readdir(dir)).toEqual(["store.json"]);
    const data = JSON.parse(await readFile(file, "utf8"));
    expect(data.version).toBe(1);
    expect(data.messages).toHaveLength(5);
  });

  it("handles many concurrent writes and ends with the latest state", async () => {
    const file = join(dir, "store.json");
    const store = await FileStore.open(file);
    await Promise.all(
      Array.from({ length: 25 }, (_, i) => store.putMessage(makeMessage({ id: `M${i}`, seq: i }))),
    );
    expect(await readdir(dir)).toEqual(["store.json"]);
    const reopened = await FileStore.open(file);
    expect(await reopened.listMessages("PAGER0001")).toHaveLength(25);
  });

  it("rolls back a failed write and reports the error", async () => {
    const file = join(dir, "store.json");
    const store = await FileStore.open(file);
    // A non-empty folder where the file should be makes the final rename fail.
    await mkdir(file);
    await writeFile(join(file, "blocker"), "x");

    await expect(store.putPager(makePager())).rejects.toThrow();
    expect(await store.getPager("PAGER0001")).toBeNull();
    expect(await store.listPagerIds()).toEqual([]);
    // The failed attempt cleaned up its temp file.
    expect((await readdir(dir)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  it("restores the previous value when an update fails", async () => {
    const file = join(dir, "store.json");
    const store = await FileStore.open(file);
    await store.putPager(makePager({ name: "Before" }));

    await rm(file);
    await mkdir(file);
    await writeFile(join(file, "blocker"), "x");

    await expect(store.putPager(makePager({ name: "After" }))).rejects.toThrow();
    expect((await store.getPager("PAGER0001"))?.name).toBe("Before");
  });

  it("refuses to start on a corrupt file instead of discarding data", async () => {
    const file = join(dir, "store.json");
    await writeFile(file, "{ this is not json");
    await expect(FileStore.open(file)).rejects.toThrow("not valid JSON");
  });

  it("refuses an unknown version", async () => {
    const file = join(dir, "store.json");
    await writeFile(file, JSON.stringify({ version: 2, pagers: [], messages: [], batches: [], digests: [] }));
    await expect(FileStore.open(file)).rejects.toThrow("unknown format");
  });

  it("refuses a file with a missing list", async () => {
    const file = join(dir, "store.json");
    await writeFile(file, JSON.stringify({ version: 1, pagers: [] }));
    await expect(FileStore.open(file)).rejects.toThrow('"messages"');
  });

  it("stores no secrets, only the domain data", async () => {
    const file = join(dir, "store.json");
    const store = await FileStore.open(file);
    await store.putPager(makePager());
    const text = await readFile(file, "utf8");
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["batches", "digests", "messages", "pagers", "version"]);
  });
});
