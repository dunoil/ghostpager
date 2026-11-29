import { describe, expect, it } from "vitest";
import {
  addDays,
  batchInstant,
  isValidBatchTime,
  isValidTimezone,
  localDay,
  localParts,
  parseBatchKey,
} from "../../src/core/time.ts";

describe("isValidTimezone", () => {
  it("accepts IANA names", () => {
    for (const tz of ["Europe/Berlin", "UTC", "America/Argentina/Buenos_Aires", "Asia/Kolkata"]) {
      expect(isValidTimezone(tz)).toBe(true);
    }
  });

  it("rejects junk, offsets and non-strings", () => {
    for (const tz of ["", "Mars/Base", "+01:00", "Europe/", "../etc", "Europe Berlin", 5, null, undefined]) {
      expect(isValidTimezone(tz)).toBe(false);
    }
  });
});

describe("isValidBatchTime", () => {
  it("checks HH:MM", () => {
    expect(isValidBatchTime("08:00")).toBe(true);
    expect(isValidBatchTime("23:59")).toBe(true);
    expect(isValidBatchTime("24:00")).toBe(false);
    expect(isValidBatchTime("8:00")).toBe(false);
    expect(isValidBatchTime("08:60")).toBe(false);
    expect(isValidBatchTime(800)).toBe(false);
  });
});

describe("localDay and localParts", () => {
  it("uses the pager timezone, not the machine timezone", () => {
    const t = new Date("2027-01-10T23:30:00Z");
    expect(localDay(t, "Europe/Berlin")).toBe("2027-01-11");
    expect(localDay(t, "America/New_York")).toBe("2027-01-10");
    expect(localDay(t, "Pacific/Auckland")).toBe("2027-01-11");
  });

  it("reads midnight as hour 0", () => {
    const p = localParts(new Date("2027-01-10T23:00:00Z"), "Europe/Berlin");
    expect(p.hour).toBe(0);
    expect(p.day).toBe(11);
  });
});

describe("addDays", () => {
  it("does calendar math across month and year ends", () => {
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });
});

describe("batchInstant", () => {
  it("handles winter and summer offsets", () => {
    expect(batchInstant("2027-01-10", "08:00", "Europe/Berlin").toISOString()).toBe("2027-01-10T07:00:00.000Z");
    expect(batchInstant("2027-07-10", "08:00", "Europe/Berlin").toISOString()).toBe("2027-07-10T06:00:00.000Z");
  });

  it("handles half hour zones", () => {
    expect(batchInstant("2027-01-10", "08:00", "Asia/Kolkata").toISOString()).toBe("2027-01-10T02:30:00.000Z");
  });

  it("maps a time inside a spring forward gap to the first instant after the gap", () => {
    // Berlin 2027-03-28: 02:00 jumps to 03:00 at 01:00Z.
    expect(batchInstant("2027-03-28", "02:30", "Europe/Berlin").toISOString()).toBe("2027-03-28T01:00:00.000Z");
    expect(batchInstant("2027-03-28", "02:00", "Europe/Berlin").toISOString()).toBe("2027-03-28T01:00:00.000Z");
    expect(batchInstant("2027-03-14", "02:30", "America/New_York").toISOString()).toBe("2027-03-14T07:00:00.000Z");
  });

  it("keeps times next to the gap correct", () => {
    expect(batchInstant("2027-03-28", "01:59", "Europe/Berlin").toISOString()).toBe("2027-03-28T00:59:00.000Z");
    expect(batchInstant("2027-03-28", "03:00", "Europe/Berlin").toISOString()).toBe("2027-03-28T01:00:00.000Z");
    expect(batchInstant("2027-03-28", "08:00", "Europe/Berlin").toISOString()).toBe("2027-03-28T06:00:00.000Z");
  });

  it("maps a repeated time to its first occurrence", () => {
    // Berlin 2027-10-31: 03:00 falls back to 02:00 at 01:00Z, so 02:30 happens twice.
    expect(batchInstant("2027-10-31", "02:30", "Europe/Berlin").toISOString()).toBe("2027-10-31T00:30:00.000Z");
    expect(batchInstant("2027-11-07", "01:30", "America/New_York").toISOString()).toBe("2027-11-07T05:30:00.000Z");
  });

  it("is an exact inverse of localParts for ordinary times", () => {
    const at = batchInstant("2027-06-15", "13:00", "America/New_York");
    const p = localParts(at, "America/New_York");
    expect([p.year, p.month, p.day, p.hour, p.minute]).toEqual([2027, 6, 15, 13, 0]);
  });

  it("rejects malformed input", () => {
    expect(() => batchInstant("2027-1-1", "08:00", "UTC")).toThrow();
    expect(() => batchInstant("2027-01-01", "8:00", "UTC")).toThrow();
  });
});

describe("parseBatchKey", () => {
  it("splits time batch keys and refuses urgent keys", () => {
    expect(parseBatchKey("2027-01-10T08:00")).toEqual({ day: "2027-01-10", time: "08:00" });
    expect(parseBatchKey("urgent:MSG0001")).toBe(null);
    expect(parseBatchKey("2027-01-10T25:00")).toBe(null);
  });
});
