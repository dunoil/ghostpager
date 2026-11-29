// Digest builder. Written with the rules of the digest-triage agent
// (.kiro/agents/digest-triage.json) and requirement R6:
//   1. Use only the delivered messages given. Never invent, add, merge,
//      reword or drop one.
//   2. Keep the original send order (by seq).
//   3. Short and factual headline with the count and the urgent count.
//   4. Counts match the messages exactly. An empty batch has count 0.
//   5. Message text is plain text data. It is copied, never interpreted.
// Deterministic: the same input always gives the same digest. No clock access.

import { localDay } from "./time.ts";
import type { Digest, DigestItem, Message } from "./types.ts";

/** Short factual line such as "3 messages, 1 urgent". */
export function digestHeadline(count: number, urgentCount: number): string {
  const noun = count === 1 ? "message" : "messages";
  return urgentCount > 0 ? `${count} ${noun}, ${urgentCount} urgent` : `${count} ${noun}`;
}

/**
 * Build the digest of one delivered batch (R6.1, R6.3, R6.4).
 * Messages that are not delivered are ignored, so a digest can never contain
 * text that was not delivered. An empty list gives an empty digest.
 */
export function buildDigest(
  batchKey: string,
  pagerId: string,
  messages: readonly Message[],
  generatedAt: Date,
): Digest {
  const delivered = messages
    .filter((m) => m.deliveredAt !== null && m.pagerId === pagerId)
    .sort((a, b) => a.seq - b.seq);

  const items: DigestItem[] = delivered.map((m) => ({
    messageId: m.id,
    sentAt: m.sentAt,
    deliveredAt: m.deliveredAt as string,
    body: m.body,
    urgent: m.urgent,
  }));
  const urgentCount = items.filter((i) => i.urgent).length;

  return {
    batchKey,
    pagerId,
    generatedAt: generatedAt.toISOString(),
    count: items.length,
    urgentCount,
    items,
    headline: digestHeadline(items.length, urgentCount),
  };
}

export interface DayTotal {
  /** "YYYY-MM-DD" in the pager timezone. */
  day: string;
  count: number;
  urgentCount: number;
}

/**
 * Per-day totals over digests (R6.2). A message counts on the pager-local day
 * it was delivered. Days are sorted ascending.
 */
export function dailyTotals(digests: readonly Digest[], timeZone: string): DayTotal[] {
  const totals = new Map<string, DayTotal>();
  for (const d of digests) {
    for (const item of d.items) {
      const day = localDay(new Date(item.deliveredAt), timeZone);
      const t = totals.get(day) ?? { day, count: 0, urgentCount: 0 };
      t.count += 1;
      if (item.urgent) t.urgentCount += 1;
      totals.set(day, t);
    }
  }
  return [...totals.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}
