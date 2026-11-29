// Batch scheduling and delivery. See design.md section 5 and requirements R3, R5.
// Time is always passed in. This module never reads the clock.

import { buildDigest } from "./digest.ts";
import { addDays, batchInstant, batchKey, localDay, parseBatchKey } from "./time.ts";
import type { Batch, Digest, Message, Pager } from "./types.ts";

/**
 * The part of the Store that batching needs. The full Store interface in
 * src/store/store.ts satisfies it, and core imports nothing from src/store.
 */
export interface BatchStore {
  getPager(id: string): Promise<Pager | null>;
  putPager(pager: Pager): Promise<void>;
  listMessages(pagerId: string): Promise<Message[]>;
  putMessage(message: Message): Promise<void>;
  getBatch(pagerId: string, key: string): Promise<Batch | null>;
  putBatch(batch: Batch): Promise<void>;
  putDigest(digest: Digest): Promise<void>;
  withPagerLock<T>(pagerId: string, fn: () => Promise<T>): Promise<T>;
}

export interface NextBatch {
  /** Batch key "YYYY-MM-DDTHH:MM" in pager local time. */
  key: string;
  /** The UTC instant of the batch time. */
  at: Date;
}

/** Local days searched for the next batch. Two always suffice for valid pagers. */
const MAX_SEARCH_DAYS = 4;

/**
 * The first batch time strictly after sentAt (R5.3).
 * Walks the pager's local days from the day of sentAt, batch times ascending.
 */
export function nextBatch(sentAt: Date, pager: Pick<Pager, "timezone" | "batchTimes">): NextBatch {
  const times = [...pager.batchTimes].sort();
  if (times.length === 0) throw new RangeError("Pager has no batch times.");
  const startDay = localDay(sentAt, pager.timezone);
  for (let i = 0; i < MAX_SEARCH_DAYS; i++) {
    const day = addDays(startDay, i);
    for (const time of times) {
      const at = batchInstant(day, time, pager.timezone);
      if (at.getTime() > sentAt.getTime()) return { key: batchKey(day, time), at };
    }
  }
  throw new RangeError("No batch time found in the search window.");
}

/** The UTC instant a batch key stands for, or null if the key is not a time batch. */
export function batchKeyInstant(key: string, timeZone: string): Date | null {
  const parsed = parseBatchKey(key);
  return parsed ? batchInstant(parsed.day, parsed.time, timeZone) : null;
}

interface Group {
  key: string;
  at: Date;
  newMessages: Message[];
}

/**
 * Deliver every batch whose time has passed (R3.6, R5). Safe to call as often
 * as you like: a message with deliveredAt set is never selected again (R5.4),
 * so repeated runs and late catch-up runs cannot duplicate anything.
 * Returns the keys of the batches fired by this call, oldest first.
 */
export async function runDueBatches(store: BatchStore, pagerId: string, now: Date): Promise<string[]> {
  return store.withPagerLock(pagerId, async () => {
    const pager = await store.getPager(pagerId);
    if (!pager) return [];
    const nowIso = now.toISOString();
    const messages = await store.listMessages(pagerId);

    // 1. Queued messages whose batch time has passed, grouped by batch.
    const groups = new Map<string, Group>();
    for (const m of messages) {
      if (m.deliveredAt !== null) continue;
      const at = batchKeyInstant(m.targetBatch, pager.timezone);
      if (at === null || at.getTime() > now.getTime()) continue;
      const g = groups.get(m.targetBatch);
      if (g) g.newMessages.push(m);
      else groups.set(m.targetBatch, { key: m.targetBatch, at, newMessages: [m] });
    }

    // A batch time that passes with nothing queued writes nothing: no batch
    // record, no digest (R6.4). A later run re-scans the same slots, finds
    // nothing queued, and again writes nothing, so the empty case is
    // naturally idempotent and needs no marker record.

    const ordered = [...groups.values()].sort(
      (a, b) => a.at.getTime() - b.at.getTime() || (a.key < b.key ? -1 : 1),
    );

    const fired: string[] = [];
    for (const g of ordered) {
      const newMessages = [...g.newMessages].sort((a, b) => a.seq - b.seq);
      const existing = await store.getBatch(pagerId, g.key);
      const delivered: Message[] = [
        ...messages.filter((m) => m.targetBatch === g.key && m.deliveredAt !== null),
        ...newMessages.map((m) => ({ ...m, deliveredAt: nowIso })),
      ].sort((a, b) => a.seq - b.seq);

      const batch: Batch = {
        key: g.key,
        pagerId,
        scheduledFor: g.at.toISOString(),
        firedAt: existing?.firedAt ?? nowIso,
        messageIds: delivered.map((m) => m.id),
      };
      // Batch first, messages last. If a write fails halfway, the messages stay
      // queued and the next run repeats the batch write without duplicates.
      await store.putBatch(batch);
      // No digest for a batch that delivers nothing (R6.4). This loop only
      // sees groups with queued messages, so delivered is never empty here;
      // the guard stays as the R6.4 protection.
      if (delivered.length > 0) await recordDigest(store, pagerId, batch, delivered, now);
      for (const m of newMessages) await store.putMessage({ ...m, deliveredAt: nowIso });
      fired.push(g.key);
    }
    return fired;
  });
}

/** Write the digest of a fired batch. Overwrites, so a retry is harmless. */
async function recordDigest(
  store: BatchStore,
  pagerId: string,
  batch: Batch,
  delivered: readonly Message[],
  now: Date,
): Promise<void> {
  await store.putDigest(buildDigest(batch.key, pagerId, delivered, now));
}
