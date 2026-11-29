import { describe, expect, it } from "vitest";
import { nextBatch, runDueBatches } from "../../src/core/batching.ts";
import { sendMessage } from "../../src/core/urgent.ts";
import { MemoryStore } from "../../src/store/memory-store.ts";
import { SequentialIds, makePager } from "../helpers/fixtures.ts";

const at = (iso: string): Date => new Date(iso);

describe("nextBatch", () => {
  const pager = makePager(); // Europe/Berlin, 08:00 13:00 18:00

  it("picks the next batch the same day", () => {
    const n = nextBatch(at("2027-01-10T09:00:00Z"), pager); // 10:00 local
    expect(n.key).toBe("2027-01-10T13:00");
    expect(n.at.toISOString()).toBe("2027-01-10T12:00:00.000Z");
  });

  it("rolls over to the next local day after the last batch", () => {
    const n = nextBatch(at("2027-01-10T17:30:00Z"), pager); // 18:30 local
    expect(n.key).toBe("2027-01-11T08:00");
  });

  it("is strictly after the send time (R5.3)", () => {
    expect(nextBatch(at("2027-01-10T12:00:00Z"), pager).key).toBe("2027-01-10T18:00");
    expect(nextBatch(at("2027-01-10T11:59:59.999Z"), pager).key).toBe("2027-01-10T13:00");
  });

  it("uses the local day, not the UTC day", () => {
    // 23:30Z is 00:30 on the 11th in Berlin.
    expect(nextBatch(at("2027-01-10T23:30:00Z"), pager).key).toBe("2027-01-11T08:00");
  });

  it("follows daylight saving changes", () => {
    const n = nextBatch(at("2027-03-27T20:00:00Z"), pager); // night before spring forward
    expect(n.key).toBe("2027-03-28T08:00");
    expect(n.at.toISOString()).toBe("2027-03-28T06:00:00.000Z"); // CEST, +2
  });

  it("does not return a time earlier than the send time inside a DST gap", () => {
    const gapPager = makePager({ batchTimes: ["02:30"] });
    const n = nextBatch(at("2027-03-28T00:30:00Z"), gapPager);
    expect(n.at.toISOString()).toBe("2027-03-28T01:00:00.000Z");
    // Sent exactly at the gap instant: the next batch is the following day.
    expect(nextBatch(at("2027-03-28T01:00:00Z"), gapPager).key).toBe("2027-03-29T02:30");
  });
});

async function setup(overrides = {}) {
  const store = new MemoryStore();
  await store.putPager(makePager(overrides));
  return { store, ids: new SequentialIds() };
}

async function send(
  s: { store: MemoryStore; ids: SequentialIds },
  body: string,
  now: string,
  urgent = false,
) {
  return sendMessage(s.store, s.ids, "PAGER0001", { body, urgent }, at(now));
}

describe("sendMessage and queueing", () => {
  it("queues a message for the next batch and assigns seq", async () => {
    const s = await setup();
    const r = await send(s, "one", "2027-01-10T09:00:00Z");
    expect(r.found).toBe(true);
    expect(r.deliveredNow).toBe(false);
    expect(r.queuedFor).toBe("2027-01-10T13:00");
    expect(r.message?.seq).toBe(1);
    const r2 = await send(s, "two", "2027-01-10T09:01:00Z");
    expect(r2.message?.seq).toBe(2);
    expect((await s.store.getPager("PAGER0001"))?.nextSeq).toBe(3);
  });

  it("stores nothing for an unknown pager (R2.2)", async () => {
    const s = await setup();
    const r = await sendMessage(s.store, s.ids, "NOPE", { body: "x", urgent: false }, at("2027-01-10T09:00:00Z"));
    expect(r.found).toBe(false);
    expect(await s.store.listMessages("NOPE")).toEqual([]);
    expect(await s.store.listPagerIds()).toEqual(["PAGER0001"]);
  });
});

describe("runDueBatches", () => {
  it("does not deliver before the batch time (R3.3)", async () => {
    const s = await setup();
    await send(s, "one", "2027-01-10T09:00:00Z");
    expect(await runDueBatches(s.store, "PAGER0001", at("2027-01-10T11:59:59Z"))).toEqual([]);
    const m = await s.store.listMessages("PAGER0001");
    expect(m[0]?.deliveredAt).toBe(null);
  });

  it("delivers at the batch time, in send order (R5.2)", async () => {
    const s = await setup();
    await send(s, "one", "2027-01-10T09:00:00Z");
    await send(s, "two", "2027-01-10T09:00:00Z"); // same instant, order by seq
    await send(s, "three", "2027-01-10T10:00:00Z");
    const fired = await runDueBatches(s.store, "PAGER0001", at("2027-01-10T12:00:00Z"));
    expect(fired).toEqual(["2027-01-10T13:00"]);
    const batch = await s.store.getBatch("PAGER0001", "2027-01-10T13:00");
    expect(batch?.messageIds).toEqual(["MSG0001", "MSG0002", "MSG0003"]);
    expect(batch?.scheduledFor).toBe("2027-01-10T12:00:00.000Z");
    expect(batch?.firedAt).toBe("2027-01-10T12:00:00.000Z");
    const msgs = await s.store.listMessages("PAGER0001");
    expect(msgs.map((m) => m.deliveredAt)).toEqual([
      "2027-01-10T12:00:00.000Z",
      "2027-01-10T12:00:00.000Z",
      "2027-01-10T12:00:00.000Z",
    ]);
  });

  it("does not redeliver on repeated runs (R5.4)", async () => {
    const s = await setup();
    await send(s, "one", "2027-01-10T09:00:00Z");
    await runDueBatches(s.store, "PAGER0001", at("2027-01-10T12:00:00Z"));
    const before = JSON.stringify(s.store.snapshot());
    expect(await runDueBatches(s.store, "PAGER0001", at("2027-01-10T12:00:01Z"))).toEqual([]);
    expect(await runDueBatches(s.store, "PAGER0001", at("2027-01-10T12:00:01Z"))).toEqual([]);
    expect(JSON.stringify(s.store.snapshot())).toBe(before);
  });

  it("catches up after downtime and fires each batch once (R3.6)", async () => {
    const s = await setup();
    await send(s, "a", "2027-01-10T09:00:00Z"); // batch 13:00
    await send(s, "b", "2027-01-10T13:00:00Z"); // 14:00 local, batch 18:00
    await send(s, "c", "2027-01-10T18:00:00Z"); // 19:00 local, batch 11th 08:00
    const fired = await runDueBatches(s.store, "PAGER0001", at("2027-01-11T20:00:00Z"));
    expect(fired.slice(0, 3)).toEqual(["2027-01-10T13:00", "2027-01-10T18:00", "2027-01-11T08:00"]);
    const msgs = await s.store.listMessages("PAGER0001");
    expect(msgs.every((m) => m.deliveredAt === "2027-01-11T20:00:00.000Z")).toBe(true);
    expect(await runDueBatches(s.store, "PAGER0001", at("2027-01-11T20:00:00Z"))).toEqual([]);
  });

  it("keeps messages for later batches queued", async () => {
    const s = await setup();
    await send(s, "a", "2027-01-10T09:00:00Z"); // 13:00 local batch
    await send(s, "b", "2027-01-10T13:00:00Z"); // 18:00 local batch
    await runDueBatches(s.store, "PAGER0001", at("2027-01-10T12:30:00Z"));
    const msgs = await s.store.listMessages("PAGER0001");
    expect(msgs[0]?.deliveredAt).not.toBe(null);
    expect(msgs[1]?.deliveredAt).toBe(null);
  });

  it("writes nothing for an empty batch, no record and no digest (R6.4)", async () => {
    const s = await setup({ createdAt: "2027-01-09T12:00:00.000Z" });
    const fired = await runDueBatches(s.store, "PAGER0001", at("2027-01-10T07:00:00Z")); // 08:00 local
    expect(fired).toEqual([]);
    expect(await s.store.getBatch("PAGER0001", "2027-01-09T18:00")).toBe(null);
    expect(await s.store.getBatch("PAGER0001", "2027-01-10T08:00")).toBe(null);
    expect(await s.store.getDigest("PAGER0001", "2027-01-10T08:00")).toBe(null);
    expect(await s.store.listDigests("PAGER0001")).toEqual([]);
    const before = JSON.stringify(s.store.snapshot());
    expect(await runDueBatches(s.store, "PAGER0001", at("2027-01-10T07:00:30Z"))).toEqual([]);
    expect(JSON.stringify(s.store.snapshot())).toBe(before);
  });

  it("recovers after a write fails partway through a run (no duplicates, no loss)", async () => {
    const s = await setup();
    await send(s, "a", "2027-01-10T09:00:00Z"); // batch 13:00 local
    await send(s, "b", "2027-01-10T09:01:00Z"); // batch 13:00 local
    await send(s, "c", "2027-01-10T13:00:00Z"); // batch 18:00 local
    const now = at("2027-01-10T17:00:00Z"); // both batches are due

    for (const failAt of ["putBatch", "putDigest", "putMessage"] as const) {
      const store = new MemoryStore(s.store.snapshot());
      // Fail the second message write, which is in the middle of the first batch.
      let calls = 0;
      const failing = Object.create(store) as MemoryStore;
      const original = store[failAt].bind(store) as (x: never) => Promise<void>;
      let armed = true;
      (failing as unknown as Record<string, unknown>)[failAt] = async (x: never) => {
        calls += 1;
        if (armed && calls === (failAt === "putMessage" ? 2 : 1)) throw new Error("disk full");
        return original(x);
      };
      await expect(runDueBatches(failing, "PAGER0001", now)).rejects.toThrow("disk full");
      armed = false;

      // Messages that were not marked delivered stay queued, none are lost.
      const mid = await store.listMessages("PAGER0001");
      expect(mid).toHaveLength(3);
      expect(mid.filter((m) => m.deliveredAt !== null).length).toBeLessThan(3);

      // The retry fires everything exactly once and in seq order.
      await runDueBatches(store, "PAGER0001", now);
      expect(await runDueBatches(store, "PAGER0001", now)).toEqual([]);
      const done = await store.listMessages("PAGER0001");
      expect(done.map((m) => m.seq)).toEqual([1, 2, 3]);
      expect(done.every((m) => m.deliveredAt !== null)).toBe(true);
      const b1 = await store.getBatch("PAGER0001", "2027-01-10T13:00");
      const b2 = await store.getBatch("PAGER0001", "2027-01-10T18:00");
      expect(b1?.messageIds).toEqual(["MSG0001", "MSG0002"]);
      expect(b2?.messageIds).toEqual(["MSG0003"]);
      const digest = await store.getDigest("PAGER0001", "2027-01-10T13:00");
      expect(digest?.count).toBe(2);
      expect(digest?.items.map((i) => i.body)).toEqual(["a", "b"]);
    }
  });

  it("does not record batches from before the pager existed", async () => {
    const s = await setup({ createdAt: "2027-01-10T09:00:00.000Z" });
    const fired = await runDueBatches(s.store, "PAGER0001", at("2027-01-10T09:30:00Z"));
    expect(fired).toEqual([]);
  });

  it("returns nothing for an unknown pager", async () => {
    const s = await setup();
    expect(await runDueBatches(s.store, "NOPE", at("2027-01-10T12:00:00Z"))).toEqual([]);
  });

  it("is safe under concurrent runs", async () => {
    const s = await setup();
    await send(s, "a", "2027-01-10T09:00:00Z");
    const now = at("2027-01-10T12:00:00Z");
    const results = await Promise.all([1, 2, 3, 4].map(() => runDueBatches(s.store, "PAGER0001", now)));
    expect(results.filter((r) => r.length > 0)).toHaveLength(1);
    const batch = await s.store.getBatch("PAGER0001", "2027-01-10T13:00");
    expect(batch?.messageIds).toEqual(["MSG0001"]);
  });
});

// A seeded pseudo-random simulation of the invariants. The fast-check property
// tests for these come in task 9; this keeps task 5 honest without them.
describe("invariants under a random schedule", () => {
  function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  for (const tz of ["Europe/Berlin", "America/New_York", "Asia/Kolkata", "Pacific/Auckland"]) {
    it(`holds for ${tz} across a DST change`, async () => {
      const rand = rng(tz.length * 7919);
      const s = await setup({ timezone: tz, createdAt: "2027-03-20T00:00:00.000Z" });
      let t = Date.parse("2027-03-20T00:00:00Z");
      const end = Date.parse("2027-04-05T00:00:00Z");
      const deliveredSeen = new Map<string, string>();
      const sent: { id: string; seq: number; sentAt: number; urgent: boolean }[] = [];
      const urgentDays = new Map<string, number>();

      while (t < end) {
        t += Math.floor(rand() * 5 * 3_600_000) + 1000;
        const now = new Date(t);
        const action = rand();
        if (action < 0.45) {
          const urgent = rand() < 0.25;
          const r = await sendMessage(s.store, s.ids, "PAGER0001", { body: `m${sent.length}`, urgent }, now);
          const m = r.message;
          if (!m) throw new Error("expected a message");
          sent.push({ id: m.id, seq: m.seq, sentAt: t, urgent: m.urgent });
          if (m.urgent) {
            expect(r.deliveredNow).toBe(true);
            const pager = await s.store.getPager("PAGER0001");
            const day = pager?.urgentUsedDay ?? "";
            urgentDays.set(day, (urgentDays.get(day) ?? 0) + 1);
          } else {
            expect(r.deliveredNow).toBe(false);
            // Queued messages are never shown early: the target is after now.
            expect(Date.parse(r.queuedForAt ?? "")).toBeGreaterThan(t);
          }
        } else if (action < 0.85) {
          const repeats = 1 + Math.floor(rand() * 2);
          for (let i = 0; i < repeats; i++) await runDueBatches(s.store, "PAGER0001", now);
        } // else: the server is "down" and skips this tick (late runs later)

        for (const m of await s.store.listMessages("PAGER0001")) {
          if (m.deliveredAt === null) continue;
          const first = deliveredSeen.get(m.id);
          if (first === undefined) {
            deliveredSeen.set(m.id, m.deliveredAt);
            const info = sent.find((x) => x.id === m.id);
            // No delivery before its batch time unless urgent.
            if (!m.urgent) {
              const batch = await s.store.getBatch("PAGER0001", m.targetBatch);
              expect(Date.parse(batch?.scheduledFor ?? "")).toBeLessThanOrEqual(Date.parse(m.deliveredAt));
              expect(Date.parse(m.sentAt)).toBeLessThan(Date.parse(batch?.scheduledFor ?? ""));
            }
            expect(info).toBeDefined();
          } else {
            // Exactly once: deliveredAt never changes after the first delivery.
            expect(m.deliveredAt).toBe(first);
          }
        }
      }

      // At most one urgent delivery per local day.
      for (const count of urgentDays.values()) expect(count).toBe(1);

      // Every batch lists its messages in seq order, and no id is in two batches.
      const all = await s.store.listMessages("PAGER0001");
      const seen = new Set<string>();
      for (const key of new Set(all.map((m) => m.targetBatch))) {
        const b = await s.store.getBatch("PAGER0001", key);
        if (!b) continue;
        const seqs = b.messageIds.map((id) => all.find((m) => m.id === id)?.seq ?? -1);
        expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
        for (const id of b.messageIds) {
          expect(seen.has(id)).toBe(false);
          seen.add(id);
        }
      }
    });
  }
});
