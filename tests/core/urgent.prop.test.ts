// Property-based tests (fast-check) for the urgent rule (R4).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { localDay } from "../../src/core/time.ts";
import { sendMessage } from "../../src/core/urgent.ts";
import { MemoryStore } from "../../src/store/memory-store.ts";
import { SequentialIds, makePager } from "../helpers/fixtures.ts";

const BASE_MS = Date.parse("2027-03-10T00:00:00Z");
const zones = fc.constantFrom("Europe/Berlin", "America/New_York", "Asia/Kolkata", "Pacific/Auckland", "UTC");

describe("urgent rule properties (R4)", () => {
  it("delivers at most one urgent message per pager-local day, and the first one each day", async () => {
    await fc.assert(
      fc.asyncProperty(zones, fc.array(fc.integer({ min: 1, max: 30 * 3600 }), { minLength: 1, maxLength: 30 }), async (tz: string, gaps: number[]) => {
        const store = new MemoryStore();
        await store.putPager(makePager({ timezone: tz, createdAt: new Date(BASE_MS).toISOString() }));
        const ids = new SequentialIds();
        const delivered = new Map<string, number>();
        const seenDays = new Set<string>();
        let t = BASE_MS;
        for (const g of gaps) {
          t += g * 1000;
          const now = new Date(t);
          const day = localDay(now, tz);
          const r = await sendMessage(store, ids, "PAGER0001", { body: "u", urgent: true }, now);
          if (r.deliveredNow) delivered.set(day, (delivered.get(day) ?? 0) + 1);
          // The first urgent send of a local day is accepted, later ones that day are queued.
          expect(r.deliveredNow).toBe(!seenDays.has(day));
          expect(r.urgentAccepted).toBe(r.deliveredNow);
          seenDays.add(day);
        }
        for (const n of delivered.values()) expect(n).toBe(1);
        expect(delivered.size).toBe(seenDays.size);
      }),
      { numRuns: 50 },
    );
  });

  it("resolves simultaneous urgent sends to exactly one delivery with unique seq numbers (R4.4)", async () => {
    await fc.assert(
      fc.asyncProperty(zones, fc.integer({ min: 2, max: 12 }), fc.integer({ min: 0, max: 30 * 24 * 3600 }), async (tz: string, n: number, offset: number) => {
        const store = new MemoryStore();
        await store.putPager(makePager({ timezone: tz, createdAt: new Date(BASE_MS).toISOString() }));
        const ids = new SequentialIds();
        const now = new Date(BASE_MS + offset * 1000);
        const results = await Promise.all(
          Array.from({ length: n }, (_, i) => sendMessage(store, ids, "PAGER0001", { body: `u${i}`, urgent: true }, now)),
        );
        expect(results.filter((r) => r.deliveredNow)).toHaveLength(1);
        const seqs = results.map((r) => r.message?.seq ?? -1).sort((a, b) => a - b);
        expect(seqs).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      }),
      { numRuns: 30 },
    );
  });
});
