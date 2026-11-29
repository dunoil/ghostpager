import type { Batch, Clock, Digest, IdGenerator, Message, Pager } from "../../src/core/types.ts";

/** A clock the test moves by hand. */
export class FakeClock implements Clock {
  private current: number;

  constructor(startIso: string) {
    this.current = Date.parse(startIso);
  }

  now(): Date {
    return new Date(this.current);
  }

  set(iso: string): void {
    this.current = Date.parse(iso);
  }

  advanceMs(ms: number): void {
    this.current += ms;
  }
}

/** Predictable IDs: PAGER0001, MSG0001, and so on. */
export class SequentialIds implements IdGenerator {
  private pagers = 0;
  private messages = 0;

  pagerId(): string {
    this.pagers += 1;
    return `PAGER${String(this.pagers).padStart(4, "0")}`;
  }

  messageId(): string {
    this.messages += 1;
    return `MSG${String(this.messages).padStart(4, "0")}`;
  }
}

export function makePager(overrides: Partial<Pager> = {}): Pager {
  return {
    id: "PAGER0001",
    name: "Test pager",
    timezone: "Europe/Berlin",
    batchTimes: ["08:00", "13:00", "18:00"],
    createdAt: "2027-01-10T07:00:00.000Z",
    urgentUsedDay: null,
    nextSeq: 1,
    ...overrides,
  };
}

export function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "MSG0001",
    pagerId: "PAGER0001",
    seq: 1,
    body: "hello",
    sentAt: "2027-01-10T09:00:00.000Z",
    urgent: false,
    targetBatch: "2027-01-10T18:00",
    deliveredAt: null,
    ...overrides,
  };
}

export function makeBatch(overrides: Partial<Batch> = {}): Batch {
  return {
    key: "2027-01-10T18:00",
    pagerId: "PAGER0001",
    scheduledFor: "2027-01-10T17:00:00.000Z",
    firedAt: null,
    messageIds: [],
    ...overrides,
  };
}

export function makeDigest(overrides: Partial<Digest> = {}): Digest {
  return {
    batchKey: "2027-01-10T18:00",
    pagerId: "PAGER0001",
    generatedAt: "2027-01-10T17:00:00.000Z",
    count: 0,
    urgentCount: 0,
    items: [],
    headline: "0 messages",
    ...overrides,
  };
}
