import { describe, expect, it } from "vitest";
import {
  LCD_COLUMNS,
  describeDuration,
  fitLine,
  formatCountdown,
  formatPagerDay,
  formatPagerStamp,
  formatPagerTime,
  groupByBatch,
  newIds,
  queueLines,
  sentNotice,
  wrapLcd,
} from "../../src/web/lcd.ts";

describe("formatCountdown", () => {
  it("formats HH:MM:SS", () => {
    expect(formatCountdown(0)).toBe("00:00:00");
    expect(formatCountdown(61_000)).toBe("00:01:01");
    expect(formatCountdown(3_723_000)).toBe("01:02:03");
    expect(formatCountdown(26 * 3600_000)).toBe("26:00:00");
  });

  it("rounds down partial seconds and never goes negative", () => {
    expect(formatCountdown(1999)).toBe("00:00:01");
    expect(formatCountdown(-5000)).toBe("00:00:00");
  });
});

describe("describeDuration", () => {
  it("speaks hours and minutes, rounding up to the minute", () => {
    expect(describeDuration(0)).toBe("0 minutes");
    expect(describeDuration(30_000)).toBe("1 minute");
    expect(describeDuration(65 * 60_000)).toBe("1 hour 5 minutes");
    expect(describeDuration(2 * 3600_000)).toBe("2 hours");
  });
});

describe("pager time (R7.5)", () => {
  it("shows the time in the pager timezone, not the machine timezone", () => {
    expect(formatPagerTime("2027-01-10T12:00:00Z", "Europe/Berlin")).toBe("13:00");
    expect(formatPagerTime("2027-01-10T12:00:00Z", "America/New_York")).toBe("07:00");
    expect(formatPagerTime("2027-01-10T12:00:00Z", "Asia/Kolkata")).toBe("17:30");
  });

  it("uses a 24 hour clock at midnight", () => {
    expect(formatPagerTime("2027-01-10T23:00:00Z", "Europe/Berlin")).toBe("00:00");
  });

  it("follows daylight saving time", () => {
    expect(formatPagerTime("2027-07-10T12:00:00Z", "Europe/Berlin")).toBe("14:00");
  });

  it("gives the local day and a stamp", () => {
    expect(formatPagerDay("2027-01-10T23:30:00Z", "Europe/Berlin")).toBe("2027-01-11");
    expect(formatPagerStamp("2027-01-10T23:30:00Z", "Europe/Berlin")).toBe("2027-01-11 00:30");
  });
});

describe("LCD text", () => {
  it("uppercases and shortens a line", () => {
    expect(fitLine("hello")).toBe("HELLO");
    const long = fitLine("a".repeat(40));
    expect(long).toHaveLength(LCD_COLUMNS);
    expect(long.endsWith(".")).toBe(true);
  });

  it("wraps words and splits long words", () => {
    expect(wrapLcd("hello brave new world", 11)).toEqual(["HELLO BRAVE", "NEW WORLD"]);
    expect(wrapLcd("abcdefghij", 4)).toEqual(["ABCD", "EFGH", "IJ"]);
    expect(wrapLcd("a\n\nb   c")).toEqual(["A B C"]);
    expect(wrapLcd("   ")).toEqual([]);
  });

  it("never makes a line longer than the screen", () => {
    for (const line of wrapLcd("x ".repeat(100) + "y".repeat(80))) expect(line.length).toBeLessThanOrEqual(LCD_COLUMNS);
  });
});

describe("queueLines (R3.5)", () => {
  const view = { queuedCount: 2, nextBatchAt: "2027-01-10T12:00:00Z", timezone: "Europe/Berlin" };

  it("shows the count, the next batch time and a countdown", () => {
    expect(queueLines(view, 3_723_000)).toEqual(["2 MESSAGES WAITING", "NEXT BATCH 13:00", "IN 01:02:03"]);
  });

  it("uses the singular for one message", () => {
    expect(queueLines({ ...view, queuedCount: 1 }, 0)[0]).toBe("1 MESSAGE WAITING");
  });

  it("carries no message text, only a count and times", () => {
    const text = queueLines(view, 1000).join(" ");
    expect(text).toMatch(/^[0-9A-Z: ]+$/);
  });
});

describe("sentNotice (core mechanic)", () => {
  const tz = "Europe/Berlin";

  it("says a normal message is NOT on the pager and names the batch", () => {
    const t = sentNotice({ deliveredNow: false, urgentAccepted: false, queuedForAt: "2027-01-10T12:00:00Z" }, { urgent: false }, tz);
    expect(t).toBe("Sent. It is NOT on the pager yet. It waits for the 13:00 batch.");
  });

  it("explains when urgent was already used", () => {
    const t = sentNotice({ deliveredNow: false, urgentAccepted: false, queuedForAt: "2027-01-10T12:00:00Z" }, { urgent: true }, tz);
    expect(t).toContain("waits for the 13:00 batch");
    expect(t).toContain("Urgent was already used today");
  });

  it("says an accepted urgent message was delivered now", () => {
    const t = sentNotice({ deliveredNow: true, urgentAccepted: true, queuedForAt: null }, { urgent: true }, tz);
    expect(t).toContain("delivered now");
  });
});

describe("delivery bookkeeping", () => {
  it("finds ids that were not seen before, in order", () => {
    expect(newIds(new Set(["a"]), ["a", "b", "c"])).toEqual(["b", "c"]);
    expect(newIds(new Set(["a"]), ["a"])).toEqual([]);
  });

  it("groups by batch and orders messages by seq", () => {
    const groups = groupByBatch([
      { id: "c", batch: "B2", seq: 3 },
      { id: "b", batch: "B1", seq: 2 },
      { id: "a", batch: "B1", seq: 1 },
    ]);
    expect(groups.map((g) => g.batch)).toEqual(["B2", "B1"]);
    expect(groups[1]?.items.map((i) => i.id)).toEqual(["a", "b"]);
  });
});
