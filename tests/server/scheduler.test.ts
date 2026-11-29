import { describe, expect, it } from "vitest";
import { sendMessage } from "../../src/core/urgent.ts";
import { createScheduler } from "../../src/server/scheduler.ts";
import { MemoryStore } from "../../src/store/memory-store.ts";
import { FakeClock, SequentialIds, makeMessage, makePager } from "../helpers/fixtures.ts";

describe("scheduler", () => {
  it("tick delivers due batches and only those", async () => {
    const store = new MemoryStore();
    const clock = new FakeClock("2027-01-10T09:00:00Z");
    await store.putPager(makePager());
    await sendMessage(store, new SequentialIds(), "PAGER0001", { body: "hi", urgent: false }, clock.now());
    const scheduler = createScheduler({ store, clock, tickMs: 1000, logger: { error() {} } });

    clock.set("2027-01-10T11:59:00Z");
    await scheduler.tick();
    expect((await store.listMessages("PAGER0001"))[0]?.deliveredAt).toBe(null);

    clock.set("2027-01-10T12:00:00Z");
    expect(await scheduler.tick()).toBeGreaterThan(0);
    expect((await store.listMessages("PAGER0001"))[0]?.deliveredAt).toBe("2027-01-10T12:00:00.000Z");
    expect(await scheduler.tick()).toBe(0);
  });

  it("serves every pager and survives one that fails", async () => {
    const store = new MemoryStore();
    const clock = new FakeClock("2027-01-10T09:00:00Z");
    const logged: string[] = [];
    await store.putPager(makePager({ id: "BAD", timezone: "Not/AZone" }));
    await store.putPager(makePager({ id: "GOOD" }));
    // BAD has a queued message, so its run resolves the batch time in the
    // invalid zone and throws; with no message there would be nothing to
    // resolve and the failure would never surface. Its id differs from the
    // GOOD message id, because the memory store keys messages by id alone.
    await store.putMessage(makeMessage({ id: "MSG0009", pagerId: "BAD", targetBatch: "2027-01-10T13:00" }));
    await sendMessage(store, new SequentialIds(), "GOOD", { body: "hi", urgent: false }, clock.now());
    const scheduler = createScheduler({ store, clock, tickMs: 1000, logger: { error: (m) => void logged.push(m) } });
    clock.set("2027-01-10T12:00:00Z");
    await scheduler.tick();
    expect((await store.listMessages("GOOD"))[0]?.deliveredAt).not.toBe(null);
    expect(logged.some((m) => m.includes("BAD"))).toBe(true);
  });

  it("does not run two passes at once", async () => {
    const store = new MemoryStore();
    const clock = new FakeClock("2027-01-10T09:00:00Z");
    await store.putPager(makePager());
    const scheduler = createScheduler({ store, clock, tickMs: 1000, logger: { error() {} } });
    const a = scheduler.tick();
    const b = scheduler.tick();
    expect(a).toBe(b);
    await a;
  });

  it("starts and stops its timer", async () => {
    const store = new MemoryStore();
    const clock = new FakeClock("2027-01-10T09:00:00Z");
    await store.putPager(makePager({ createdAt: "2027-01-09T00:00:00.000Z" }));
    await sendMessage(store, new SequentialIds(), "PAGER0001", { body: "hi", urgent: false }, clock.now());
    clock.set("2027-01-10T12:00:00Z");
    const scheduler = createScheduler({ store, clock, tickMs: 5, logger: { error() {} } });
    scheduler.start();
    scheduler.start();
    await new Promise((r) => setTimeout(r, 60));
    scheduler.stop();
    scheduler.stop();
    expect((await store.listMessages("PAGER0001"))[0]?.deliveredAt).toBe("2027-01-10T12:00:00.000Z");
  });
});
