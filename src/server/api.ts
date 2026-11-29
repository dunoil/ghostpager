import { runDueBatches, nextBatch } from "../core/batching.ts";
import { dailyTotals } from "../core/digest.ts";
import { sendMessage, urgentAvailable } from "../core/urgent.ts";
import type { Clock, IdGenerator, Message, Pager } from "../core/types.ts";
import { validateCreatePager, validateSend } from "../core/validate.ts";
import type { Store } from "../store/store.ts";
import type { Config } from "./config.ts";
import { HttpError, json } from "./http.ts";
import type { Handler, RequestContext } from "./http.ts";
import { RateLimiter } from "./ratelimit.ts";
import { Router } from "./router.ts";

export interface ApiOptions {
  store: Store;
  clock: Clock;
  ids: IdGenerator;
  config: Pick<Config, "sendLimitPerMinuteIp" | "sendLimitPerHourPager" | "batchLimitPerMinuteIp" | "createLimitPerHourIp">;
}

/** Delivered messages returned by GET /api/pagers/:id, newest last. */
export const MAX_DELIVERED_IN_STATE = 100;

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

/** The pager fields that are safe and useful to show. Internal counters stay private. */
function publicPager(p: Pager) {
  return { id: p.id, name: p.name, timezone: p.timezone, batchTimes: p.batchTimes, createdAt: p.createdAt };
}

function tooManyRequests(retryAfterSeconds: number, what: string): HttpError {
  return new HttpError(429, "rate_limited", `Too many ${what}. Try again later.`, {
    headers: { "Retry-After": String(retryAfterSeconds) },
  });
}

/** Build the router for every endpoint in design.md section 4. */
export function createApi(options: ApiOptions): Router<Handler> {
  const { store, clock, ids, config } = options;
  const sendPerIp = new RateLimiter(config.sendLimitPerMinuteIp, MINUTE_MS);
  const sendPerPager = new RateLimiter(config.sendLimitPerHourPager, HOUR_MS);
  const batchPerIp = new RateLimiter(config.batchLimitPerMinuteIp, MINUTE_MS);
  const createPerIp = new RateLimiter(config.createLimitPerHourIp, HOUR_MS);

  const requirePager = async (id: string): Promise<Pager> => {
    const pager = await store.getPager(id);
    if (!pager) throw new HttpError(404, "pager_not_found", "Pager not found.");
    return pager;
  };

  const router = new Router<Handler>();

  router.get("/api/health", () => json(200, { ok: true }));

  // R1: create a pager.
  router.post("/api/pagers", async (ctx: RequestContext) => {
    const nowMs = clock.now().getTime();
    const wait = createPerIp.retryAfterSeconds(ctx.ip, nowMs);
    if (wait > 0 || !createPerIp.take(ctx.ip, nowMs)) throw tooManyRequests(wait || 1, "pagers created");

    const input = await ctx.readJson();
    const checked = validateCreatePager(input);
    if (!checked.ok) {
      throw new HttpError(400, checked.error.code, checked.error.message, { field: checked.error.field });
    }
    const pager: Pager = {
      id: ids.pagerId(),
      name: checked.value.name,
      timezone: checked.value.timezone,
      batchTimes: checked.value.batchTimes,
      createdAt: clock.now().toISOString(),
      urgentUsedDay: null,
      nextSeq: 1,
    };
    await store.putPager(pager);
    return json(201, { id: pager.id, link: `/p/${pager.id}`, pager: publicPager(pager) });
  });

  // R2, R4: send a message.
  router.post("/api/pagers/:id/messages", async (ctx) => {
    const id = ctx.params["id"] as string;
    const nowMs = clock.now().getTime();

    // The IP limit applies to every attempt, including unknown pagers and malformed requests. It bounds all attempts from one address; only the per-pager budget is spared for invalid requests (see the validate-first comment below).
    const ipWait = sendPerIp.retryAfterSeconds(ctx.ip, nowMs);
    if (ipWait > 0 || !sendPerIp.take(ctx.ip, nowMs)) throw tooManyRequests(ipWait || 1, "messages from this address");

    await requirePager(id);

    // Validate first. Only a valid request is charged to the pager budget, so
    // malformed requests cannot use up the 60 per hour allowance.
    const checked = validateSend(await ctx.readJson());
    if (!checked.ok) {
      throw new HttpError(400, checked.error.code, checked.error.message, { field: checked.error.field });
    }
    const pagerWait = sendPerPager.retryAfterSeconds(id, nowMs);
    if (pagerWait > 0 || !sendPerPager.take(id, nowMs)) throw tooManyRequests(pagerWait || 1, "messages for this pager");

    const result = await sendMessage(store, ids, id, checked.value, clock.now());
    if (!result.found || !result.message) throw new HttpError(404, "pager_not_found", "Pager not found.");
    const after = await requirePager(id);
    return json(202, {
      messageId: result.message.id,
      queuedFor: result.queuedFor,
      queuedForAt: result.queuedForAt,
      deliveredNow: result.deliveredNow,
      urgentAccepted: result.urgentAccepted,
      // Tells the sender whether a later urgent message would be delivered now (R4.5).
      urgentAvailable: urgentAvailable(after, clock.now()),
    });
  });

  // Pager state. Never contains the text of queued messages (R3.5).
  router.get("/api/pagers/:id", async (ctx) => {
    const pager = await requirePager(ctx.params["id"] as string);
    const now = clock.now();
    const messages = await store.listMessages(pager.id);
    const queued = messages.filter((m) => m.deliveredAt === null);
    const delivered = messages.filter((m) => m.deliveredAt !== null).slice(-MAX_DELIVERED_IN_STATE);
    const next = nextBatch(now, pager);
    return json(200, {
      pager: publicPager(pager),
      now: now.toISOString(),
      queuedCount: queued.length,
      nextBatchAt: next.at.toISOString(),
      nextBatchKey: next.key,
      urgentAvailable: urgentAvailable(pager, now),
      delivered: delivered.map(deliveredView),
    });
  });

  // Idempotent trigger. It only delivers batches whose time has passed.
  router.post("/api/pagers/:id/batch", async (ctx) => {
    const nowMs = clock.now().getTime();
    const wait = batchPerIp.retryAfterSeconds(ctx.ip, nowMs);
    if (wait > 0 || !batchPerIp.take(ctx.ip, nowMs)) throw tooManyRequests(wait || 1, "batch requests from this address");
    const pager = await requirePager(ctx.params["id"] as string);
    const fired = await runDueBatches(store, pager.id, clock.now());
    return json(200, { fired });
  });

  // R6: digests.
  router.get("/api/pagers/:id/digests", async (ctx) => {
    const pager = await requirePager(ctx.params["id"] as string);
    const digests = await store.listDigests(pager.id);
    return json(200, { digests, dailyTotals: dailyTotals(digests, pager.timezone) });
  });

  router.get("/api/pagers/:id/digests/:batchKey", async (ctx) => {
    const pager = await requirePager(ctx.params["id"] as string);
    const digest = await store.getDigest(pager.id, ctx.params["batchKey"] as string);
    if (!digest) throw new HttpError(404, "digest_not_found", "Digest not found.");
    return json(200, digest);
  });

  return router;
}

function deliveredView(m: Message) {
  return {
    id: m.id,
    seq: m.seq,
    body: m.body,
    sentAt: m.sentAt,
    deliveredAt: m.deliveredAt,
    urgent: m.urgent,
    batch: m.targetBatch,
  };
}
