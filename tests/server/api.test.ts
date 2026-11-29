import { createServer, request } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApi } from "../../src/server/api.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
import { createRequestHandler } from "../../src/server/http.ts";
import { MemoryStore } from "../../src/store/memory-store.ts";
import { FakeClock, SequentialIds } from "../helpers/fixtures.ts";

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: any;
}

describe("api", () => {
  let server: Server;
  let port: number;
  let store: MemoryStore;
  let clock: FakeClock;

  async function start(config = DEFAULT_CONFIG): Promise<void> {
    store = new MemoryStore();
    clock = new FakeClock("2027-01-10T09:00:00Z");
    const router = createApi({ store, clock, ids: new SequentialIds(), config });
    server = createServer(
      createRequestHandler({
        router,
        staticDir: "/nonexistent",
        maxBodyBytes: 4096,
        trustProxyHops: 0,
        logger: { error() {} },
      }),
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
  }

  beforeEach(async () => {
    await start();
  });

  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  function call(method: string, path: string, body?: unknown): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = request(
        { host: "127.0.0.1", port, method, path, headers: payload ? { "Content-Type": "application/json" } : {} },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text ? JSON.parse(text) : undefined });
          });
        },
      );
      req.on("error", reject);
      req.end(payload);
    });
  }

  const create = async (opts: object = {}): Promise<string> => (await call("POST", "/api/pagers", opts)).body.id;

  describe("health", () => {
    it("answers 200", async () => {
      const r = await call("GET", "/api/health");
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ ok: true });
    });
  });

  describe("create pager (R1)", () => {
    it("creates with defaults and returns a link", async () => {
      const r = await call("POST", "/api/pagers", {});
      expect(r.status).toBe(201);
      expect(r.body.id).toBe("PAGER0001");
      expect(r.body.link).toBe("/p/PAGER0001");
      expect(r.body.pager.batchTimes).toEqual(["08:00", "13:00", "18:00"]);
      expect(r.body.pager.timezone).toBe("UTC");
      expect(r.body.pager.createdAt).toBe("2027-01-10T09:00:00.000Z");
      expect(r.body.pager.nextSeq).toBeUndefined();
      expect(await store.getPager("PAGER0001")).not.toBe(null);
    });

    it("takes timezone, name and batch times", async () => {
      const r = await call("POST", "/api/pagers", { name: "Ana", timezone: "Europe/Berlin", batchTimes: ["20:00", "07:30"] });
      expect(r.status).toBe(201);
      expect(r.body.pager).toEqual({
        id: "PAGER0001",
        name: "Ana",
        timezone: "Europe/Berlin",
        batchTimes: ["07:30", "20:00"],
        createdAt: "2027-01-10T09:00:00.000Z",
      });
    });

    it("rejects invalid input with 400 and a field (R1.5)", async () => {
      const a = await call("POST", "/api/pagers", { timezone: "Mars/Base" });
      expect(a.status).toBe(400);
      expect(a.body.error.field).toBe("timezone");
      const b = await call("POST", "/api/pagers", { batchTimes: ["08:00", "08:00"] });
      expect(b.status).toBe(400);
      expect(b.body.error.field).toBe("batchTimes");
      expect(await store.listPagerIds()).toEqual([]);
    });

    it("needs no account data (R1.2)", async () => {
      expect((await call("POST", "/api/pagers", {})).status).toBe(201);
    });
  });

  describe("send (R2, R3, R4)", () => {
    it("accepts with 202 and names the batch (R2.1)", async () => {
      const id = await create({ timezone: "Europe/Berlin" });
      const r = await call("POST", `/api/pagers/${id}/messages`, { body: "hello" });
      expect(r.status).toBe(202);
      expect(r.body.queuedFor).toBe("2027-01-10T13:00");
      expect(r.body.deliveredNow).toBe(false);
      expect(r.body.urgentAccepted).toBe(false);
      expect(r.body.urgentAvailable).toBe(true);
    });

    it("returns 404 for an unknown pager and stores nothing (R2.2)", async () => {
      const r = await call("POST", "/api/pagers/NOPE/messages", { body: "hello" });
      expect(r.status).toBe(404);
      expect(r.body.error.code).toBe("pager_not_found");
      expect(await store.listMessages("NOPE")).toEqual([]);
    });

    it("rejects empty and whitespace messages (R2.3)", async () => {
      const id = await create();
      for (const body of ["", "   "]) {
        const r = await call("POST", `/api/pagers/${id}/messages`, { body });
        expect(r.status).toBe(400);
        expect(r.body.error.field).toBe("body");
      }
      expect(await store.listMessages(id)).toEqual([]);
    });

    it("rejects messages over 500 characters (R2.4)", async () => {
      const id = await create();
      expect((await call("POST", `/api/pagers/${id}/messages`, { body: "a".repeat(500) })).status).toBe(202);
      expect((await call("POST", `/api/pagers/${id}/messages`, { body: "a".repeat(501) })).status).toBe(400);
    });

    it("delivers the first urgent message now and queues the second (R4)", async () => {
      const id = await create({ timezone: "Europe/Berlin" });
      const a = await call("POST", `/api/pagers/${id}/messages`, { body: "fire", urgent: true });
      expect(a.status).toBe(202);
      expect(a.body.deliveredNow).toBe(true);
      expect(a.body.urgentAccepted).toBe(true);
      expect(a.body.queuedFor).toBe(null);
      expect(a.body.urgentAvailable).toBe(false);
      const b = await call("POST", `/api/pagers/${id}/messages`, { body: "again", urgent: true });
      expect(b.body.deliveredNow).toBe(false);
      expect(b.body.urgentAccepted).toBe(false);
      expect(b.body.queuedFor).toBe("2027-01-10T13:00");
    });

    it("delivers exactly one of simultaneous urgent sends (R4.4)", async () => {
      const id = await create();
      const rs = await Promise.all(
        [1, 2, 3].map((i) => call("POST", `/api/pagers/${id}/messages`, { body: `u${i}`, urgent: true })),
      );
      expect(rs.filter((r) => r.body.deliveredNow)).toHaveLength(1);
    });
  });

  describe("pager state (R3.5)", () => {
    it("shows the queued count and next batch, never queued text", async () => {
      const id = await create({ timezone: "Europe/Berlin" });
      await call("POST", `/api/pagers/${id}/messages`, { body: "secret plan" });
      const r = await call("GET", `/api/pagers/${id}`);
      expect(r.status).toBe(200);
      expect(r.body.queuedCount).toBe(1);
      expect(r.body.nextBatchAt).toBe("2027-01-10T12:00:00.000Z");
      expect(r.body.nextBatchKey).toBe("2027-01-10T13:00");
      expect(r.body.urgentAvailable).toBe(true);
      expect(r.body.delivered).toEqual([]);
      expect(JSON.stringify(r.body)).not.toContain("secret plan");
    });

    it("shows delivered messages after the batch fires", async () => {
      const id = await create({ timezone: "Europe/Berlin" });
      await call("POST", `/api/pagers/${id}/messages`, { body: "one" });
      await call("POST", `/api/pagers/${id}/messages`, { body: "two" });
      clock.set("2027-01-10T12:00:00Z");
      const t = await call("POST", `/api/pagers/${id}/batch`);
      expect(t.status).toBe(200);
      expect(t.body.fired).toContain("2027-01-10T13:00");
      const r = await call("GET", `/api/pagers/${id}`);
      expect(r.body.queuedCount).toBe(0);
      expect(r.body.delivered.map((m: any) => m.body)).toEqual(["one", "two"]);
      expect(r.body.nextBatchKey).toBe("2027-01-10T18:00");
    });

    it("shows urgent used today", async () => {
      const id = await create();
      await call("POST", `/api/pagers/${id}/messages`, { body: "fire", urgent: true });
      expect((await call("GET", `/api/pagers/${id}`)).body.urgentAvailable).toBe(false);
      clock.set("2027-01-11T00:00:01Z");
      expect((await call("GET", `/api/pagers/${id}`)).body.urgentAvailable).toBe(true);
    });

    it("returns 404 for an unknown pager", async () => {
      expect((await call("GET", "/api/pagers/NOPE")).status).toBe(404);
    });
  });

  describe("batch trigger", () => {
    it("never delivers early and is idempotent (R3.3, R5.4)", async () => {
      const id = await create({ timezone: "Europe/Berlin" });
      await call("POST", `/api/pagers/${id}/messages`, { body: "one" });
      clock.set("2027-01-10T11:59:59Z");
      expect((await call("POST", `/api/pagers/${id}/batch`)).body.fired).toEqual([]);
      expect((await call("GET", `/api/pagers/${id}`)).body.queuedCount).toBe(1);
      clock.set("2027-01-10T12:00:00Z");
      expect((await call("POST", `/api/pagers/${id}/batch`)).body.fired).toContain("2027-01-10T13:00");
      expect((await call("POST", `/api/pagers/${id}/batch`)).body.fired).toEqual([]);
      expect((await store.listMessages(id)).length).toBe(1);
    });

    it("returns 404 for an unknown pager", async () => {
      expect((await call("POST", "/api/pagers/NOPE/batch")).status).toBe(404);
    });
  });

  describe("digests (R6)", () => {
    it("writes no digest for a batch that delivers nothing (fix 5)", async () => {
      const id = await create({ timezone: "Europe/Berlin" });
      clock.set("2027-01-11T09:00:00Z"); // 10:00 local, the 08:00 batch passed with nothing queued
      const t = await call("POST", `/api/pagers/${id}/batch`);
      expect(t.body.fired).toContain("2027-01-11T08:00");
      expect((await call("GET", `/api/pagers/${id}/digests`)).body.digests).toEqual([]);
      expect((await call("GET", `/api/pagers/${id}/digests/2027-01-11T08:00`)).status).toBe(404);
    });

    it("lists digests with daily totals and fetches one by key", async () => {
      const id = await create({ timezone: "Europe/Berlin" });
      await call("POST", `/api/pagers/${id}/messages`, { body: "one" });
      await call("POST", `/api/pagers/${id}/messages`, { body: "fire", urgent: true });
      clock.set("2027-01-10T12:00:00Z");
      await call("POST", `/api/pagers/${id}/batch`);

      const list = await call("GET", `/api/pagers/${id}/digests`);
      expect(list.status).toBe(200);
      expect(list.body.dailyTotals).toEqual([{ day: "2027-01-10", count: 2, urgentCount: 1 }]);

      const one = await call("GET", `/api/pagers/${id}/digests/2027-01-10T13:00`);
      expect(one.status).toBe(200);
      expect(one.body.count).toBe(1);
      expect(one.body.headline).toBe("1 message");
      expect(one.body.items[0].body).toBe("one");

      const urgent = await call("GET", `/api/pagers/${id}/digests/${encodeURIComponent("urgent:MSG0002")}`);
      expect(urgent.status).toBe(200);
      expect(urgent.body.urgentCount).toBe(1);
    });

    it("returns 404 for a missing digest or pager", async () => {
      const id = await create();
      expect((await call("GET", `/api/pagers/${id}/digests/2027-01-10T13:00`)).status).toBe(404);
      expect((await call("GET", "/api/pagers/NOPE/digests")).status).toBe(404);
      expect((await call("GET", "/api/pagers/NOPE/digests/x")).status).toBe(404);
    });
  });

  describe("errors", () => {
    it("returns 405 and 404 in the standard shape", async () => {
      const a = await call("GET", "/api/pagers");
      expect(a.status).toBe(405);
      expect(a.body.error.code).toBe("method_not_allowed");
      expect((await call("GET", "/api/nothing")).status).toBe(404);
    });
  });

  describe("rate limiting", () => {
    it("limits sends per IP with Retry-After (design 9)", async () => {
      await afterEachClose();
      await start({ ...DEFAULT_CONFIG, sendLimitPerMinuteIp: 3 });
      const id = await create();
      for (let i = 0; i < 3; i++) {
        expect((await call("POST", `/api/pagers/${id}/messages`, { body: "x" })).status).toBe(202);
      }
      const r = await call("POST", `/api/pagers/${id}/messages`, { body: "x" });
      expect(r.status).toBe(429);
      expect(r.body.error.code).toBe("rate_limited");
      expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
      expect((await store.listMessages(id)).length).toBe(3);
      clock.advanceMs(60_000);
      expect((await call("POST", `/api/pagers/${id}/messages`, { body: "x" })).status).toBe(202);
    });

    it("limits sends per pager", async () => {
      await afterEachClose();
      await start({ ...DEFAULT_CONFIG, sendLimitPerHourPager: 2 });
      const id = await create();
      expect((await call("POST", `/api/pagers/${id}/messages`, { body: "x" })).status).toBe(202);
      expect((await call("POST", `/api/pagers/${id}/messages`, { body: "x" })).status).toBe(202);
      const r = await call("POST", `/api/pagers/${id}/messages`, { body: "x" });
      expect(r.status).toBe(429);
      expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
      const other = await create();
      expect((await call("POST", `/api/pagers/${other}/messages`, { body: "x" })).status).toBe(202);
    });

    it("does not charge the pager budget for invalid sends (fix 2)", async () => {
      await afterEachClose();
      await start({ ...DEFAULT_CONFIG, sendLimitPerHourPager: 2 });
      const id = await create();
      for (const body of ["", "   ", "a".repeat(501)]) {
        expect((await call("POST", `/api/pagers/${id}/messages`, { body })).status).toBe(400);
      }
      expect((await call("POST", `/api/pagers/${id}/messages`, { wrong: 1 })).status).toBe(400);
      // Both valid sends still fit in the budget of 2, the third is limited.
      expect((await call("POST", `/api/pagers/${id}/messages`, { body: "x" })).status).toBe(202);
      expect((await call("POST", `/api/pagers/${id}/messages`, { body: "x" })).status).toBe(202);
      expect((await call("POST", `/api/pagers/${id}/messages`, { body: "x" })).status).toBe(429);
      // An invalid request after exhaustion is a 400, not a 429.
      expect((await call("POST", `/api/pagers/${id}/messages`, { body: "" })).status).toBe(400);
    });

    it("limits the batch trigger per IP with Retry-After (fix 3)", async () => {
      await afterEachClose();
      await start({ ...DEFAULT_CONFIG, batchLimitPerMinuteIp: 2 });
      const id = await create();
      expect((await call("POST", `/api/pagers/${id}/batch`)).status).toBe(200);
      expect((await call("POST", `/api/pagers/${id}/batch`)).status).toBe(200);
      const r = await call("POST", `/api/pagers/${id}/batch`);
      expect(r.status).toBe(429);
      expect(r.body.error.code).toBe("rate_limited");
      expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
      clock.advanceMs(60_000);
      expect((await call("POST", `/api/pagers/${id}/batch`)).status).toBe(200);
    });

    it("limits batch probes of unknown pagers by IP (fix 3)", async () => {
      await afterEachClose();
      await start({ ...DEFAULT_CONFIG, batchLimitPerMinuteIp: 1 });
      expect((await call("POST", "/api/pagers/A/batch")).status).toBe(404);
      expect((await call("POST", "/api/pagers/B/batch")).status).toBe(429);
    });

    it("limits pager creation per IP", async () => {
      await afterEachClose();
      await start({ ...DEFAULT_CONFIG, createLimitPerHourIp: 2 });
      expect((await call("POST", "/api/pagers", {})).status).toBe(201);
      expect((await call("POST", "/api/pagers", {})).status).toBe(201);
      const r = await call("POST", "/api/pagers", {});
      expect(r.status).toBe(429);
      expect(r.headers["retry-after"]).toBeDefined();
      expect((await store.listPagerIds()).length).toBe(2);
    });

    it("limits unknown pager probes by IP", async () => {
      await afterEachClose();
      await start({ ...DEFAULT_CONFIG, sendLimitPerMinuteIp: 2 });
      expect((await call("POST", "/api/pagers/A/messages", { body: "x" })).status).toBe(404);
      expect((await call("POST", "/api/pagers/B/messages", { body: "x" })).status).toBe(404);
      expect((await call("POST", "/api/pagers/C/messages", { body: "x" })).status).toBe(429);
    });
  });

  async function afterEachClose(): Promise<void> {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
