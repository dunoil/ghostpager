import { describe, expect, it } from "vitest";
import { MemoryStore } from "../../src/store/memory-store.ts";
import { makeBatch, makeDigest, makeMessage, makePager } from "../helpers/fixtures.ts";
import { storeContract } from "./store-contract.ts";

storeContract("memory", async () => new MemoryStore());

describe("MemoryStore snapshot", () => {
  it("round-trips through a snapshot", async () => {
    const a = new MemoryStore();
    await a.putPager(makePager());
    await a.putMessage(makeMessage());
    await a.putBatch(makeBatch());
    await a.putDigest(makeDigest());

    const b = new MemoryStore(a.snapshot());
    expect(await b.getPager("PAGER0001")).toEqual(makePager());
    expect(await b.listMessages("PAGER0001")).toEqual([makeMessage()]);
    expect(await b.getBatch("PAGER0001", "2027-01-10T18:00")).toEqual(makeBatch());
    expect(await b.getDigest("PAGER0001", "2027-01-10T18:00")).toEqual(makeDigest());
  });

  it("produces the same snapshot whatever the insert order", async () => {
    const a = new MemoryStore();
    const b = new MemoryStore();
    await a.putPager(makePager({ id: "A" }));
    await a.putPager(makePager({ id: "B" }));
    await b.putPager(makePager({ id: "B" }));
    await b.putPager(makePager({ id: "A" }));
    expect(JSON.stringify(a.snapshot())).toBe(JSON.stringify(b.snapshot()));
  });
});
