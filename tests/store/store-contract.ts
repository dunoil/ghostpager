import { beforeEach, describe, expect, it } from "vitest";
import type { Store } from "../../src/store/store.ts";
import { makeBatch, makeDigest, makeMessage, makePager } from "../helpers/fixtures.ts";

/**
 * The behavior every Store implementation must have (R8.3).
 * Each implementation's test file calls this with a factory.
 */
export function storeContract(name: string, create: () => Promise<Store>): void {
  describe(`${name} store contract`, () => {
    let store: Store;

    beforeEach(async () => {
      store = await create();
    });

    describe("pagers", () => {
      it("returns null for an unknown pager", async () => {
        expect(await store.getPager("NOPE")).toBeNull();
      });

      it("saves and reads a pager", async () => {
        const pager = makePager();
        await store.putPager(pager);
        expect(await store.getPager("PAGER0001")).toEqual(pager);
      });

      it("replaces a pager with the same id", async () => {
        await store.putPager(makePager());
        await store.putPager(makePager({ urgentUsedDay: "2027-01-10", nextSeq: 4 }));
        const got = await store.getPager("PAGER0001");
        expect(got?.urgentUsedDay).toBe("2027-01-10");
        expect(got?.nextSeq).toBe(4);
      });

      it("lists pager ids sorted", async () => {
        await store.putPager(makePager({ id: "B" }));
        await store.putPager(makePager({ id: "A" }));
        expect(await store.listPagerIds()).toEqual(["A", "B"]);
      });

      it("returns copies, so edits do not leak into the store", async () => {
        await store.putPager(makePager());
        const first = await store.getPager("PAGER0001");
        if (!first) throw new Error("missing pager");
        first.name = "Changed";
        first.batchTimes.push("23:00");
        const second = await store.getPager("PAGER0001");
        expect(second?.name).toBe("Test pager");
        expect(second?.batchTimes).toHaveLength(3);
      });

      it("copies on write, so editing the saved object later changes nothing", async () => {
        const pager = makePager();
        await store.putPager(pager);
        pager.name = "Changed after save";
        expect((await store.getPager("PAGER0001"))?.name).toBe("Test pager");
      });
    });

    describe("messages", () => {
      it("returns an empty list for a pager with no messages", async () => {
        expect(await store.listMessages("PAGER0001")).toEqual([]);
      });

      it("lists messages in seq order, whatever the insert order", async () => {
        await store.putMessage(makeMessage({ id: "M3", seq: 3 }));
        await store.putMessage(makeMessage({ id: "M1", seq: 1 }));
        await store.putMessage(makeMessage({ id: "M2", seq: 2 }));
        const ids = (await store.listMessages("PAGER0001")).map((m) => m.id);
        expect(ids).toEqual(["M1", "M2", "M3"]);
      });

      it("keeps messages of different pagers apart", async () => {
        await store.putMessage(makeMessage({ id: "A1", pagerId: "A", seq: 1 }));
        await store.putMessage(makeMessage({ id: "B1", pagerId: "B", seq: 1 }));
        expect((await store.listMessages("A")).map((m) => m.id)).toEqual(["A1"]);
        expect((await store.listMessages("B")).map((m) => m.id)).toEqual(["B1"]);
      });

      it("updates a message in place, without duplicating it (R5.1)", async () => {
        await store.putMessage(makeMessage());
        await store.putMessage(makeMessage({ deliveredAt: "2027-01-10T17:00:00.000Z" }));
        const list = await store.listMessages("PAGER0001");
        expect(list).toHaveLength(1);
        expect(list[0]?.deliveredAt).toBe("2027-01-10T17:00:00.000Z");
      });

      it("preserves message text exactly", async () => {
        const body = 'He said "hi" <b>& 100%</b>\nnew line \u{1F47B}';
        await store.putMessage(makeMessage({ body }));
        expect((await store.listMessages("PAGER0001"))[0]?.body).toBe(body);
      });
    });

    describe("batches", () => {
      it("returns null for an unknown batch", async () => {
        expect(await store.getBatch("PAGER0001", "nope")).toBeNull();
      });

      it("saves and reads normal and urgent batches", async () => {
        const normal = makeBatch({ messageIds: ["M1", "M2"], firedAt: "2027-01-10T17:00:01.000Z" });
        const urgent = makeBatch({ key: "urgent:M9", messageIds: ["M9"] });
        await store.putBatch(normal);
        await store.putBatch(urgent);
        expect(await store.getBatch("PAGER0001", "2027-01-10T18:00")).toEqual(normal);
        expect(await store.getBatch("PAGER0001", "urgent:M9")).toEqual(urgent);
      });

      it("scopes batches by pager", async () => {
        await store.putBatch(makeBatch({ pagerId: "A" }));
        expect(await store.getBatch("B", "2027-01-10T18:00")).toBeNull();
      });
    });

    describe("digests", () => {
      it("returns null for an unknown digest", async () => {
        expect(await store.getDigest("PAGER0001", "nope")).toBeNull();
      });

      it("saves, reads and lists digests in time order", async () => {
        const late = makeDigest({ batchKey: "2027-01-10T18:00", generatedAt: "2027-01-10T17:00:00.000Z" });
        const early = makeDigest({ batchKey: "2027-01-10T08:00", generatedAt: "2027-01-10T07:00:00.000Z" });
        await store.putDigest(late);
        await store.putDigest(early);
        expect(await store.getDigest("PAGER0001", "2027-01-10T08:00")).toEqual(early);
        const keys = (await store.listDigests("PAGER0001")).map((d) => d.batchKey);
        expect(keys).toEqual(["2027-01-10T08:00", "2027-01-10T18:00"]);
      });

      it("keeps digests of different pagers apart", async () => {
        await store.putDigest(makeDigest({ pagerId: "A" }));
        expect(await store.listDigests("B")).toEqual([]);
      });
    });

    describe("withPagerLock", () => {
      it("returns the value of the callback", async () => {
        expect(await store.withPagerLock("P", async () => 42)).toBe(42);
      });

      it("runs callbacks for one pager one at a time, in call order", async () => {
        const events: string[] = [];
        const task = (label: string, ms: number) =>
          store.withPagerLock("P", async () => {
            events.push(`start ${label}`);
            await new Promise((r) => setTimeout(r, ms));
            events.push(`end ${label}`);
          });
        await Promise.all([task("a", 20), task("b", 1), task("c", 1)]);
        expect(events).toEqual(["start a", "end a", "start b", "end b", "start c", "end c"]);
      });

      it("makes a read-modify-write safe (no lost updates)", async () => {
        await store.putPager(makePager({ nextSeq: 0 }));
        const bump = () =>
          store.withPagerLock("PAGER0001", async () => {
            const p = await store.getPager("PAGER0001");
            if (!p) throw new Error("missing pager");
            await new Promise((r) => setTimeout(r, 1));
            p.nextSeq += 1;
            await store.putPager(p);
          });
        await Promise.all(Array.from({ length: 10 }, bump));
        expect((await store.getPager("PAGER0001"))?.nextSeq).toBe(10);
      });

      it("lets different pagers run at the same time", async () => {
        let running = 0;
        let peak = 0;
        const task = (id: string) =>
          store.withPagerLock(id, async () => {
            running += 1;
            peak = Math.max(peak, running);
            await new Promise((r) => setTimeout(r, 10));
            running -= 1;
          });
        await Promise.all([task("A"), task("B")]);
        expect(peak).toBe(2);
      });

      it("releases the lock when the callback throws", async () => {
        await expect(
          store.withPagerLock("P", async () => {
            throw new Error("boom");
          }),
        ).rejects.toThrow("boom");
        expect(await store.withPagerLock("P", async () => "ok")).toBe("ok");
      });
    });
  });
}
