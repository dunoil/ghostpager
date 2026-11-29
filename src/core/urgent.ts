// Urgent rule and message intake. See design.md section 6 and requirements R2, R4.
// Time is always passed in. This module never reads the clock.

import { nextBatch, type BatchStore } from "./batching.ts";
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
      await commit(store, pager, { ...pager, nextSeq: pager.nextSeq + 1, urgentUsedDay: decision.day }, async () => {
        await store.putMessage(message);
        await store.putBatch({
          key: message.targetBatch,
          pagerId,
          scheduledFor: nowIso,
          firedAt: nowIso,
          messageIds: [id],
        });
        await recordUrgentDigest(store, pager, message, now);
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
    await commit(store, pager, { ...pager, nextSeq: pager.nextSeq + 1 }, async () => {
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
 * Save the updated pager first, then run the writes. If a write fails, put
 * the old pager back (best effort) so the seq and urgent flag are not lost.
 */
async function commit(store: BatchStore, before: Pager, after: Pager, writes: () => Promise<void>): Promise<void> {
  await store.putPager(after);
  try {
    await writes();
  } catch (err) {
    try {
      await store.putPager(before);
    } catch {
      // The store is failing. Report the original error.
    }
    throw err;
  }
}

/** Digest wiring is added with the digest builder (task 6). */
async function recordUrgentDigest(_store: BatchStore, _pager: Pager, _message: Message, _now: Date): Promise<void> {
  // Replaced in task 6.
}
