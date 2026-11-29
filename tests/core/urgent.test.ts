import { describe, expect, it } from "vitest";
import { runDueBatches } from "../../src/core/batching.ts";
import { decideUrgent, sendMessage, urgentAvailable } from "../../src/core/urgent.ts";
import { MemoryStore } from "../../src/store/memory-store.ts";
import { SequentialIds, makePager } from "../helpers/fixtures.ts";

const at = (iso: string): Date => new Date(iso);

describe("decideUrgent and urgentAvailable", () => {
  it("accepts when urgent was never used", () => {
    const p = makePager();
    expect(decideUrgent(p, at("2027-01-10T09:00:00Z"))).toEqual({ accepted: true, day: "2027-01-10" });
    expect(urgentAvailable(p, at("2027-01-10T09:00:00Z"))).toBe(true);
  });

  it("refuses on the same pager-local day", () => {
    const p = makePager({ urgentUsedDay: "2027-01-10" });
    expect(decideUrgent(p, at("2027-01-10T20:00:00Z")).accepted).toBe(false);
    expect(urgentAvailable(p, at("2027-01-10T20:00:00Z"))).toBe(false);
  });

  it("resets at the start of the next pager-local day (R4.3)", () => {
    const p = makePager({ urgentUsedDay: "2027-01-10" });
    // 22:59Z is still the 10th in Berlin, 23:00Z is midnight on the 11th.
    expect(decideUrgent(p, at("2027-01-10T22:59:59Z")).accepted).toBe(false);
    expect(decideUrgent(p, at("2027-01-10T23:00:00Z")).accepted).toBe(true);
  });

  it("uses the pager timezone for the day boundary", () => {
    const p = makePager({ timezone: "America/New_York", urgentUsedDay: "2027-01-10" });
    // 23:30Z on the 10th is still the 10th in New York, so urgent is used up.
    expect(decideUrgent(p, at("2027-01-10T23:30:00Z")).accepted).toBe(false);
    expect(decideUrgent(p, at("2027-01-11T05:00:00Z")).accepted).toBe(true);
  });
});

async function setup() {
  const store = new MemoryStore();
  await store.putPager(makePager());
  return { store, ids: new SequentialIds() };
}

describe("urgent sends", () => {
  it("delivers the first urgent message immediately (R4.1)", async () => {
    const s = await setup();
    const r = await sendMessage(s.store, s.ids, "PAGER0001", { body: "fire", urgent: true }, at("2027-01-10T09:00:00Z"));
    expect(r.deliveredNow).toBe(true);
    expect(r.urgentAccepted).toBe(true);
    expect(r.queuedFor).toBe(null);
    expect(r.message?.urgent).toBe(true);
    expect(r.message?.deliveredAt).toBe("2027-01-10T09:00:00.000Z");
    expect(r.message?.targetBatch).toBe("urgent:MSG0001");
    expect((await s.store.getPager("PAGER0001"))?.urgentUsedDay).toBe("2027-01-10");
    const batch = await s.store.getBatch("PAGER0001", "urgent:MSG0001");
    expect(batch?.messageIds).toEqual(["MSG0001"]);
    expect(batch?.firedAt).toBe("2027-01-10T09:00:00.000Z");
  });

  it("queues a second urgent message like a normal one (R4.2)", async () => {
    const s = await setup();
    await sendMessage(s.store, s.ids, "PAGER0001", { body: "one", urgent: true }, at("2027-01-10T09:00:00Z"));
    const r = await sendMessage(s.store, s.ids, "PAGER0001", { body: "two", urgent: true }, at("2027-01-10T09:05:00Z"));
    expect(r.deliveredNow).toBe(false);
    expect(r.urgentAccepted).toBe(false);
    expect(r.message?.urgent).toBe(false);
    expect(r.queuedFor).toBe("2027-01-10T13:00");
    expect(r.message?.deliveredAt).toBe(null);
  });

  it("allows urgent again on the next pager-local day", async () => {
    const s = await setup();
    await sendMessage(s.store, s.ids, "PAGER0001", { body: "one", urgent: true }, at("2027-01-10T09:00:00Z"));
    const r = await sendMessage(s.store, s.ids, "PAGER0001", { body: "two", urgent: true }, at("2027-01-10T23:00:00Z"));
    expect(r.deliveredNow).toBe(true);
    expect((await s.store.getPager("PAGER0001"))?.urgentUsedDay).toBe("2027-01-11");
  });

  it("delivers exactly one of several simultaneous urgent sends (R4.4)", async () => {
    const s = await setup();
    const now = at("2027-01-10T09:00:00Z");
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((i) => sendMessage(s.store, s.ids, "PAGER0001", { body: `u${i}`, urgent: true }, now)),
    );
    expect(results.filter((r) => r.deliveredNow)).toHaveLength(1);
    expect(results.filter((r) => !r.deliveredNow)).toHaveLength(4);
    const seqs = results.map((r) => r.message?.seq).sort();
    expect(seqs).toEqual([1, 2, 3, 4, 5]);
  });

  it("keeps urgent messages out of the normal batch run", async () => {
    const s = await setup();
    await sendMessage(s.store, s.ids, "PAGER0001", { body: "fire", urgent: true }, at("2027-01-10T09:00:00Z"));
    await runDueBatches(s.store, "PAGER0001", at("2027-01-10T12:00:00Z"));
    const msgs = await s.store.listMessages("PAGER0001");
    expect(msgs[0]?.deliveredAt).toBe("2027-01-10T09:00:00.000Z");
    const b = await s.store.getBatch("PAGER0001", "2027-01-10T13:00");
    expect(b?.messageIds).toEqual([]);
  });

  it("does not reuse the seq or free the urgent slot when a write fails", async () => {
    const s = await setup();
    const failing = Object.create(s.store) as MemoryStore;
    failing.putMessage = async () => {
      throw new Error("disk full");
    };
    await expect(
      sendMessage(failing, s.ids, "PAGER0001", { body: "x", urgent: true }, at("2027-01-10T09:00:00Z")),
    ).rejects.toThrow("disk full");
    // The pager keeps the bumped seq and the used urgent day: no rollback.
    const p = await s.store.getPager("PAGER0001");
    expect(p?.nextSeq).toBe(2);
    expect(p?.urgentUsedDay).toBe("2027-01-10");
    // A later urgent send the same day is queued, not delivered a second time.
    const later = await sendMessage(s.store, s.ids, "PAGER0001", { body: "y", urgent: true }, at("2027-01-10T10:00:00Z"));
    expect(later.deliveredNow).toBe(false);
    expect(later.urgentAccepted).toBe(false);
    expect(later.message?.seq).toBe(2);
  });

  it("does not reuse the seq when a normal write fails", async () => {
    const s = await setup();
    const failing = Object.create(s.store) as MemoryStore;
    failing.putMessage = async () => {
      throw new Error("disk full");
    };
    await expect(
      sendMessage(failing, s.ids, "PAGER0001", { body: "x", urgent: false }, at("2027-01-10T09:00:00Z")),
    ).rejects.toThrow("disk full");
    const next = await sendMessage(s.store, s.ids, "PAGER0001", { body: "y", urgent: false }, at("2027-01-10T09:01:00Z"));
    expect(next.message?.seq).toBe(2);
    expect((await s.store.listMessages("PAGER0001")).map((m) => m.seq)).toEqual([2]);
  });
});
