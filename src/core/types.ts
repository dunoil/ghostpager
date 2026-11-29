// Shared domain types for GhostPager. Pure data, no behavior.
// See .kiro/specs/ghostpager/design.md section 2.

/** Default daily batch times, in the pager's local timezone (R3.2). */
export const DEFAULT_BATCH_TIMES: readonly string[] = ["08:00", "13:00", "18:00"];

export const MIN_MESSAGE_LENGTH = 1;
export const MAX_MESSAGE_LENGTH = 500;
export const MAX_PAGER_NAME_LENGTH = 40;
export const MIN_BATCH_TIMES = 1;
export const MAX_BATCH_TIMES = 6;

/** Batch key prefix for a message delivered immediately as urgent (R4). */
export const URGENT_BATCH_PREFIX = "urgent:";

/** Source of the current time. The server injects a real one, tests a fake one. */
export interface Clock {
  now(): Date;
}

/** Source of unique IDs. Tests inject a deterministic generator. */
export interface IdGenerator {
  /** An unguessable pager ID with at least 80 bits of randomness (R1.6). */
  pagerId(): string;
  /** A message ID, unique within the store. */
  messageId(): string;
}

export interface Pager {
  /** Base32, at least 80 bits of randomness. The link is the identity (R1.3). */
  id: string;
  /** Display only, 0 to 40 characters. */
  name: string;
  /** IANA timezone, for example "Europe/Berlin". */
  timezone: string;
  /** Sorted, unique "HH:MM" strings, 1 to 6 of them. */
  batchTimes: string[];
  /** ISO 8601 UTC instant. */
  createdAt: string;
  /** "YYYY-MM-DD" in the pager timezone, or null if urgent was never used. */
  urgentUsedDay: string | null;
  /** Monotonic counter that decides send order. */
  nextSeq: number;
}

export interface Message {
  id: string;
  pagerId: string;
  /** Send order within the pager. Order is decided by seq, never by time alone. */
  seq: number;
  /** Plain text, 1 to 500 characters. */
  body: string;
  /** ISO 8601 UTC instant. */
  sentAt: string;
  /** True only if the message was actually delivered as urgent. */
  urgent: boolean;
  /** Batch key "YYYY-MM-DDTHH:MM" in pager local time, or "urgent:<messageId>". */
  targetBatch: string;
  /** ISO 8601 UTC instant, or null while queued. */
  deliveredAt: string | null;
}

export interface Batch {
  /** "YYYY-MM-DDTHH:MM" in pager local time, or "urgent:<messageId>". */
  key: string;
  pagerId: string;
  /** ISO 8601 UTC instant of the batch time. */
  scheduledFor: string;
  /** ISO 8601 UTC instant the batch was delivered, or null. */
  firedAt: string | null;
  /** Message IDs in seq order. */
  messageIds: string[];
}

export interface DigestItem {
  messageId: string;
  sentAt: string;
  deliveredAt: string;
  body: string;
  urgent: boolean;
}

export interface Digest {
  batchKey: string;
  pagerId: string;
  /** ISO 8601 UTC instant. */
  generatedAt: string;
  count: number;
  urgentCount: number;
  items: DigestItem[];
  /** Short factual line, for example "3 messages, 1 urgent". */
  headline: string;
}
