// The web client against the real API handlers, in process, with a fake clock.
// This checks that the types and paths the SPA uses match the server (R1, R2, R3, R6).

import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApi } from "../../src/server/api.ts";
import { DEFAULT_CONFIG } from "../../src/server/config.ts";
import { createRequestHandler } from "../../src/server/http.ts";
import { MemoryStore } from "../../src/store/memory-store.ts";
import { ApiError, createApiClient } from "../../src/web/api.ts";
import type { Api, Fetch } from "../../src/web/api.ts";
import { FakeClock, SequentialIds } from "../helpers/fixtures.ts";

describe("web api client", () => {
  let server: Server;
  let api: Api;
  let clock: FakeClock;

  beforeEach(async () => {
    clock = new FakeClock("2027-01-10T09:00:00Z");
    const router = createApi({ store: new MemoryStore(), clock, ids: new SequentialIds(), config: DEFAULT_CONFIG });
    server = createServer(
      createRequestHandler({ router, staticDir: "/nonexistent", maxBodyBytes: 4096, trustProxyHops: 0, logger: { error() {} } }),
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const doFetch: Fetch = (input, init) => fetch(base + input, init);
    api = createApiClient(doFetch);
  });

  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("creates a pager, sends, waits for the batch, then shows the message and digest", async () => {
    const created = await api.createPager({ timezone: "Europe/Berlin", batchTimes: ["08:00", "13:00"] });
    expect(created.link).toBe(`/p/${created.id}`);

    const sent = await api.send(created.id, { body: "hello", urgent: false });
    expect(sent.deliveredNow).toBe(false);
    expect(sent.queuedFor).toBe("2027-01-10T13:00");

    // R3: the text is not visible before the batch.
    const before = await api.getPager(created.id);
    expect(before.queuedCount).toBe(1);
    expect(before.delivered).toEqual([]);
    expect(JSON.stringify(before)).not.toContain("hello");
    expect(before.nextBatchAt).toBe("2027-01-10T12:00:00.000Z");

    clock.set("2027-01-10T12:00:01Z");
    expect((await api.triggerBatch(created.id)).fired).toContain("2027-01-10T13:00");
    const after = await api.getPager(created.id);
    expect(after.queuedCount).toBe(0);
    expect(after.delivered.map((m) => m.body)).toEqual(["hello"]);

    const digests = await api.listDigests(created.id);
    expect(digests.digests).toHaveLength(1);
    expect(digests.digests[0]?.headline).toBe("1 message");
    expect(digests.dailyTotals).toEqual([{ day: "2027-01-10", count: 1, urgentCount: 0 }]);
  });

  it("delivers an urgent message at once and reports urgent used", async () => {
    const { id } = await api.createPager({});
    const r = await api.send(id, { body: "fire", urgent: true });
    expect(r.deliveredNow).toBe(true);
    expect(r.urgentAvailable).toBe(false);
    const state = await api.getPager(id);
    expect(state.urgentAvailable).toBe(false);
    expect(state.delivered[0]?.urgent).toBe(true);
  });

  it("turns server errors into ApiError with status, code and field", async () => {
    const bad = await api.createPager({ timezone: "Mars/Base" }).catch((e: unknown) => e);
    expect(bad).toBeInstanceOf(ApiError);
    expect((bad as ApiError).status).toBe(400);
    expect((bad as ApiError).field).toBe("timezone");

    const missing = await api.getPager("NOPE").catch((e: unknown) => e);
    expect((missing as ApiError).status).toBe(404);
    expect((missing as ApiError).code).toBe("pager_not_found");

    const { id } = await api.createPager({});
    const empty = await api.send(id, { body: "  ", urgent: false }).catch((e: unknown) => e);
    expect((empty as ApiError).status).toBe(400);
    expect((empty as ApiError).field).toBe("body");
  });

  it("escapes the pager id in the path", async () => {
    const seen: string[] = [];
    const client = createApiClient(async (input) => {
      seen.push(input);
      return { ok: false, status: 404, text: async () => "" };
    });
    await client.getPager("a/b?c").catch(() => {});
    expect(seen).toEqual(["/api/pagers/a%2Fb%3Fc"]);
  });

  it("reports a network failure and a non-JSON error body", async () => {
    const down = createApiClient(async () => {
      throw new Error("offline");
    });
    const e1 = await down.getPager("x").catch((e: unknown) => e);
    expect((e1 as ApiError).code).toBe("network");
    expect((e1 as ApiError).status).toBe(0);

    const html = createApiClient(async () => ({ ok: false, status: 502, text: async () => "<html>bad gateway</html>" }));
    const e2 = await html.getPager("x").catch((e: unknown) => e);
    expect((e2 as ApiError).status).toBe(502);
    expect((e2 as ApiError).message).toBe("Request failed (502).");
  });
});
