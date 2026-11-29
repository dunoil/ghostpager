// Urgent rule and message intake. See design.md section 6 and requirements R2, R4.
// Time is always passed in. This module never reads the clock.

import { nextBatch, type BatchStore } from "./batching.ts";
import { buildDigest } from "./digest.ts";
import { localDay } from "./time.ts";
import { URGENT_BATCH_PREFIX, type IdGenerator, type Message, type Pager } from "./types.ts";

export interface UrgentDecision {
  /** True when this message may be delivered immediately. */
  accepted: boolean;
  /** The pager-local day the decision was made for, "YYYY-MM-DD". */
  day: string;
}

/** True when urgent has not been used on the pager's current local day (R4.5). */
export function urgentAvailable(pager: Pick<Pager, "timezone" | "urgentUsedDay">, now: Date): boolean {
  return pager.urgentUsedDay !== localDay(now, pager.timezone);
}

/**
 * Decide whether an urgent message is accepted now (R4.1, R4.2, R4.3).
 * The flag resets implicitly: it is compared with the current local day.
 */
export function decideUrgent(pager: Pick<Pager, "timezone" | "urgentUsedDay">, now: Date): UrgentDecision {
  const day = localDay(now, pager.timezone);
  return { accepted: pager.urgentUsedDay !== day, day };
}

export interface SendResult {
  /** The pager does not exist. Nothing was stored (R2.2). */
  found: boolean;
  message: Message | null;
  /** Batch key the message is queued for, or null when delivered now. */
  queuedFor: string | null;
  /** UTC instant of queuedFor, or null. */
  queuedForAt: string | null;
  deliveredNow: boolean;
  urgentAccepted: boolean;
}

/**
 * Accept one already validated message (R2.1, R4). Runs under the pager lock,
 * so two simultaneous urgent sends resolve to exactly one immediate delivery
 * (R4.4) and seq numbers never repeat.
 */
export async function sendMessage(
  store: BatchStore,
  ids: IdGenerator,
  pagerId: string,
  input: { body: string; urgent: boolean },
  now: Date,
): Promise<SendResult> {
  return store.withPagerLock(pagerId, async () => {
    const pager = await store.getPager(pagerId);
    if (!pager) {
      return { found: false, message: null, queuedFor: null, queuedForAt: null, deliveredNow: false, urgentAccepted: false };
    }
    const nowIso = now.toISOString();
    const id = ids.messageId();
    const decision = input.urgent ? decideUrgent(pager, now) : null;

    if (decision?.accepted) {
      const message: Message = {
        id,
        pagerId,
        seq: pager.nextSeq,
        body: input.body,
        sentAt: nowIso,
        urgent: true,
        targetBatch: `${URGENT_BATCH_PREFIX}${id}`,
        deliveredAt: nowIso,
      };
      await commit(store, { ...pager, nextSeq: pager.nextSeq + 1, urgentUsedDay: decision.day }, async () => {
        await store.putMessage(message);
        await store.putBatch({
          key: message.targetBatch,
          pagerId,
          scheduledFor: nowIso,
          firedAt: nowIso,
          messageIds: [id],
        });
        await store.putDigest(buildDigest(message.targetBatch, pagerId, [message], now));
      });
      return { found: true, message, queuedFor: null, queuedForAt: null, deliveredNow: true, urgentAccepted: true };
    }

    const target = nextBatch(now, pager);
    const message: Message = {
      id,
      pagerId,
      seq: pager.nextSeq,
      body: input.body,
      sentAt: nowIso,
      urgent: false,
      targetBatch: target.key,
      deliveredAt: null,
    };
    await commit(store, { ...pager, nextSeq: pager.nextSeq + 1 }, async () => {
      await store.putMessage(message);
    });
    return {
      found: true,
      message,
      queuedFor: target.key,
      queuedForAt: target.at.toISOString(),
      deliveredNow: false,
      urgentAccepted: false,
    };
  });
}

/**
 * Save the updated pager first, then run the writes. The pager is never rolled
 * back. If a write fails, the seq stays used and the urgent slot stays taken.
 * A rollback could fail too, or race with a later send, and would let a seq be
 * reused or the urgent flag come back the same day. A burned seq is harmless
 * because order only depends on seq increasing, not on it having no gaps.
 */
async function commit(store: BatchStore, after: Pager, writes: () => Promise<void>): Promise<void> {
  await store.putPager(after);
  await writes();
}
