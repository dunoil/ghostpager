import { describe, expect, it } from "vitest";
import {
  DEFAULT_BATCH_TIMES,
  MAX_BATCH_TIMES,
  MAX_MESSAGE_LENGTH,
  MIN_BATCH_TIMES,
  MIN_MESSAGE_LENGTH,
  URGENT_BATCH_PREFIX,
} from "../../src/core/types.ts";
import { FakeClock, SequentialIds, makePager } from "../helpers/fixtures.ts";

describe("shared constants", () => {
  it("defaults to the three daily batches from R3", () => {
    expect([...DEFAULT_BATCH_TIMES]).toEqual(["08:00", "13:00", "18:00"]);
  });

  it("limits messages to 1 to 500 characters (R2)", () => {
    expect(MIN_MESSAGE_LENGTH).toBe(1);
    expect(MAX_MESSAGE_LENGTH).toBe(500);
  });

  it("allows 1 to 6 batch times (R1.5)", () => {
    expect(MIN_BATCH_TIMES).toBe(1);
    expect(MAX_BATCH_TIMES).toBe(6);
  });

  it("marks urgent batch keys with a prefix", () => {
    expect(`${URGENT_BATCH_PREFIX}MSG0001`).toBe("urgent:MSG0001");
  });
});

describe("test fixtures", () => {
  it("fake clock only moves when told", () => {
    const clock = new FakeClock("2027-01-10T07:00:00.000Z");
    expect(clock.now().toISOString()).toBe("2027-01-10T07:00:00.000Z");
    clock.advanceMs(60_000);
    expect(clock.now().toISOString()).toBe("2027-01-10T07:01:00.000Z");
  });

  it("sequential ids are predictable", () => {
    const ids = new SequentialIds();
    expect(ids.pagerId()).toBe("PAGER0001");
    expect(ids.messageId()).toBe("MSG0001");
    expect(ids.messageId()).toBe("MSG0002");
  });

  it("default pager uses the default batch times", () => {
    expect(makePager().batchTimes).toEqual([...DEFAULT_BATCH_TIMES]);
  });
});
