// Property-based tests (fast-check) for the batching invariants.
// Requirements: R3 (batch-only delivery), R4 (urgent rule), R5 (exactly once, in order).
// All times are fixed instants. Nothing here reads the real clock or the machine timezone.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { nextBatch, runDueBatches } from "../../src/core/batching.ts";
import { addDays, batchInstant, localDay } from "../../src/core/time.ts";
import { sendMessage } from "../../src/core/urgent.ts";
import { MemoryStore } from "../../src/store/memory-store.ts";
import { SequentialIds, makePager } from "../helpers/fixtures.ts";

const PAGER_ID = "PAGER0001";
const BASE_MS = Date.parse("2027-03-10T00:00:00Z");
const RUNS = 60;

/** Zones with different offsets and a DST change inside the tested window (March 10 to April 20). */
const zones = fc.constantFrom("Europe/Berlin", "America/New_York", "Asia/Kolkata", "Pacific/Auckland", "UTC", "America/Sao_Paulo");

const hhmm = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** 1 to 6 unique batch times, sorted. */
const batchTimes = fc
  .uniqueArray(fc.integer({ min: 0, max: 1439 }), { minLength: 1, maxLength: 6 })
  .map((mins: number[]) => mins.map(hhmm).sort());

/** A send instant in a window of about 40 days that contains several DST changes. */
const instants = fc.integer({ min: 0, max: 40 * 24 * 60 * 60 }).map((s: number) => new Date(BASE_MS + s * 1000));

type OpKind = "send" | "urgent" | "run" | "skip";
const ops = fc.array(
  fc.record({
    gapSeconds: fc.integer({ min: 1, max: 20 * 3600 }),
    kind: fc.constantFrom(...(["send", "send", "urgent", "run", "run", "skip"] as OpKind[])),
    repeat: fc.integer({ min: 1, max: 3 }),
  }),
  { minLength: 1, maxLength: 40 },
);

describe("nextBatch properties (R5.3)", () => {
  it("is strictly after the send time and is the earliest batch instant that is", async () => {
    await fc.assert(
      fc.asyncProperty(zones, batchTimes, instants, async (tz: string, times: string[], sentAt: Date) => {
        const pager = { timezone: tz, batchTimes: times };
        const n = nextBatch(sentAt, pager);
        expect(n.at.getTime()).toBeGreaterThan(sentAt.getTime());
        // The key's wall time is one of the pager's batch times.
        expect(times).toContain(n.key.slice(11));
        // No batch instant over the surrounding days lies in (sentAt, n.at).
        const day = localDay(sentAt, tz);
        for (let d = -1; d <= 2; d++) {
          for (const t of times) {
            const at = batchInstant(addDays(day, d), t, tz).getTime();
            if (at > sentAt.getTime()) expect(at).toBeGreaterThanOrEqual(n.at.getTime());
          }
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("is strictly after a send that lands exactly on, just before or just after a batch instant", async () => {
    await fc.assert(
      fc.asyncProperty(zones, batchTimes, fc.integer({ min: 0, max: 40 }), fc.integer({ min: 0, max: 5 }), fc.constantFrom(-1000, -1, 0, 1, 1000), async (tz: string, times: string[], dayOffset: number, pick: number, delta: number) => {
        const day = addDays(localDay(new Date(BASE_MS), tz), dayOffset);
        const time = times[pick % times.length] as string;
        const sentAt = new Date(batchInstant(day, time, tz).getTime() + delta);
        const n = nextBatch(sentAt, { timezone: tz, batchTimes: times });
        expect(n.at.getTime()).toBeGreaterThan(sentAt.getTime());
        if (delta < 0) expect(n.at.getTime() - sentAt.getTime()).toBeLessThanOrEqual(-delta + 0);
      }),
      { numRuns: RUNS },
    );
  });

  it("never moves backwards: a later send gets the same or a later batch", async () => {
    await fc.assert(
      fc.asyncProperty(zones, batchTimes, instants, fc.integer({ min: 0, max: 100_000 }), async (tz: string, times: string[], a: Date, extra: number) => {
        const b = new Date(a.getTime() + extra * 1000);
        const na = nextBatch(a, { timezone: tz, batchTimes: times });
        const nb = nextBatch(b, { timezone: tz, batchTimes: times });
        expect(nb.at.getTime()).toBeGreaterThanOrEqual(na.at.getTime());
      }),
      { numRuns: RUNS },
    );
  });
});

describe("delivery properties under random schedules (R3, R4, R5)", () => {
  it("delivers exactly once, in order, never early, urgent at most once per local day", async () => {
    await fc.assert(
      fc.asyncProperty(zones, batchTimes, fc.integer({ min: 0, max: 20 * 24 * 60 }), ops, async (tz: string, times: string[], startMin: number, steps: { gapSeconds: number; kind: OpKind; repeat: number }[]) => {
        const start = BASE_MS + startMin * 60_000;
        const store = new MemoryStore();
        await store.putPager(makePager({ timezone: tz, batchTimes: times, createdAt: new Date(start).toISOString() }));
        const ids = new SequentialIds();

        let t = start;
        const firstDelivery = new Map<string, string>();
        const urgentDays = new Map<string, number>();
        const sentIds: string[] = [];

        const checkDelivered = async (): Promise<void> => {
          for (const m of await store.listMessages(PAGER_ID)) {
            if (m.deliveredAt === null) continue;
            const first = firstDelivery.get(m.id);
            if (first === undefined) {
              firstDelivery.set(m.id, m.deliveredAt);
              if (!m.urgent) {
                // Not before its batch time, and the batch is the first one after the send time.
                const target = nextBatch(new Date(m.sentAt), { timezone: tz, batchTimes: times });
                expect(m.targetBatch).toBe(target.key);
                expect(Date.parse(m.deliveredAt)).toBeGreaterThanOrEqual(target.at.getTime());
              } else {
                expect(m.deliveredAt).toBe(m.sentAt);
              }
            } else {
              // Exactly once: the delivery time never changes after the first delivery.
              expect(m.deliveredAt).toBe(first);
            }
          }
        };

        for (const step of steps) {
          t += step.gapSeconds * 1000;
          const now = new Date(t);
          if (step.kind === "send" || step.kind === "urgent") {
            const r = await sendMessage(store, ids, PAGER_ID, { body: `m${sentIds.length}`, urgent: step.kind === "urgent" }, now);
            if (!r.message) throw new Error("expected a message");
            sentIds.push(r.message.id);
            if (r.deliveredNow) {
              const day = localDay(now, tz);
              urgentDays.set(day, (urgentDays.get(day) ?? 0) + 1);
              expect(r.message.urgent).toBe(true);
            } else {
              expect(r.message.deliveredAt).toBe(null);
              // A queued message is never visible as delivered at send time (R3.1).
              expect(Date.parse(r.queuedForAt ?? "")).toBeGreaterThan(t);
            }
          } else if (step.kind === "run") {
            for (let i = 0; i < step.repeat; i++) await runDueBatches(store, PAGER_ID, now);
          } // "skip": the server is down for this step, later runs catch up
          await checkDelivered();
        }

        // At most one urgent delivery per pager-local day.
        for (const n of urgentDays.values()) expect(n).toBeLessThanOrEqual(1);

        // Catch up far in the future: everything is delivered, nothing twice.
        const end = new Date(t + 3 * 24 * 3600 * 1000);
        await runDueBatches(store, PAGER_ID, end);
        expect(await runDueBatches(store, PAGER_ID, end)).toEqual([]);
        await checkDelivered();

        const all = await store.listMessages(PAGER_ID);
        expect(all.map((m) => m.id).sort()).toEqual([...sentIds].sort());
        expect(all.every((m) => m.deliveredAt !== null)).toBe(true);
        // seq is strictly increasing in send order.
        expect(all.map((m) => m.seq)).toEqual(all.map((_, i) => i + 1));

        // Each message is in exactly one batch, and every batch lists its messages in seq order.
        const owner = new Map<string, string>();
        for (const key of new Set(all.map((m) => m.targetBatch))) {
          const b = await store.getBatch(PAGER_ID, key);
          expect(b).not.toBe(null);
          const seqs = (b?.messageIds ?? []).map((id) => all.find((m) => m.id === id)?.seq ?? -1);
          expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
          for (const id of b?.messageIds ?? []) {
            expect(owner.has(id)).toBe(false);
            owner.set(id, key);
          }
        }
        expect(owner.size).toBe(all.length);
      }),
      { numRuns: 30 },
    );
  });

  it("repeated runs at the same or a later time never duplicate or change a digest", async () => {
    await fc.assert(
      fc.asyncProperty(zones, batchTimes, fc.array(fc.integer({ min: 1, max: 30 * 3600 }), { minLength: 1, maxLength: 12 }), fc.integer({ min: 1, max: 5 }), async (tz: string, times: string[], gaps: number[], repeats: number) => {
        const start = BASE_MS;
        const store = new MemoryStore();
        await store.putPager(makePager({ timezone: tz, batchTimes: times, createdAt: new Date(start).toISOString() }));
        const ids = new SequentialIds();
        let t = start;
        for (const g of gaps) {
          t += g * 1000;
          await sendMessage(store, ids, PAGER_ID, { body: `m${t}`, urgent: false }, new Date(t));
        }
        const end = new Date(t + 2 * 24 * 3600 * 1000);
        await runDueBatches(store, PAGER_ID, end);
        const before = JSON.stringify(store.snapshot());
        for (let i = 0; i < repeats; i++) {
          expect(await runDueBatches(store, PAGER_ID, end)).toEqual([]);
        }
        // A later run may add empty batch records but must not touch delivered messages or digests.
        await runDueBatches(store, PAGER_ID, new Date(end.getTime() + 3600_000));
        const after = store.snapshot();
        expect(JSON.stringify(after.messages)).toBe(JSON.stringify(JSON.parse(before).messages));
        expect(JSON.stringify(after.digests)).toBe(JSON.stringify(JSON.parse(before).digests));
      }),
      { numRuns: 30 },
    );
  });
});
