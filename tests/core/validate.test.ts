import { describe, expect, it } from "vitest";
import { charCount, validateCreatePager, validateSend } from "../../src/core/validate.ts";

describe("validateCreatePager", () => {
  it("uses defaults when nothing is given (R1.4)", () => {
    for (const input of [undefined, null, {}]) {
      const r = validateCreatePager(input);
      expect(r).toEqual({ ok: true, value: { name: "", timezone: "UTC", batchTimes: ["08:00", "13:00", "18:00"] } });
    }
  });

  it("accepts and sorts custom options", () => {
    const r = validateCreatePager({ name: " Ana ", timezone: "Europe/Berlin", batchTimes: ["18:30", "07:15"] });
    expect(r).toEqual({ ok: true, value: { name: "Ana", timezone: "Europe/Berlin", batchTimes: ["07:15", "18:30"] } });
  });

  it("rejects a bad timezone with a field", () => {
    const r = validateCreatePager({ timezone: "Mars/Base" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.field).toBe("timezone");
  });

  it("rejects bad batch times with a field", () => {
    const bad: unknown[] = [[], ["1:00"], ["24:00"], ["08:00", "08:00"], "08:00", [800], ["a", "b"]];
    for (const batchTimes of bad) {
      const r = validateCreatePager({ batchTimes });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.field).toBe("batchTimes");
    }
  });

  it("allows 6 batch times and rejects 7", () => {
    expect(validateCreatePager({ batchTimes: ["01:00", "02:00", "03:00", "04:00", "05:00", "06:00"] }).ok).toBe(true);
    const r = validateCreatePager({ batchTimes: ["01:00", "02:00", "03:00", "04:00", "05:00", "06:00", "07:00"] });
    expect(r.ok).toBe(false);
  });

  it("limits the name to 40 characters", () => {
    expect(validateCreatePager({ name: "a".repeat(40) }).ok).toBe(true);
    const r = validateCreatePager({ name: "a".repeat(41) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.field).toBe("name");
  });

  it("rejects non-object bodies", () => {
    expect(validateCreatePager("x").ok).toBe(false);
    expect(validateCreatePager([]).ok).toBe(false);
  });
});

describe("validateSend", () => {
  it("accepts 1 to 500 characters (R2.1)", () => {
    expect(validateSend({ body: "a" })).toEqual({ ok: true, value: { body: "a", urgent: false } });
    expect(validateSend({ body: "a".repeat(500), urgent: true }).ok).toBe(true);
  });

  it("rejects empty and whitespace only (R2.3)", () => {
    for (const body of ["", "   ", "\n\t "]) {
      const r = validateSend({ body });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.field).toBe("body");
    }
  });

  it("rejects more than 500 characters (R2.4)", () => {
    const r = validateSend({ body: "a".repeat(501) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("message_too_long");
  });

  it("counts characters, not UTF-16 units", () => {
    expect(charCount("\u{1F47B}")).toBe(1);
    expect(validateSend({ body: "\u{1F47B}".repeat(500) }).ok).toBe(true);
    expect(validateSend({ body: "\u{1F47B}".repeat(501) }).ok).toBe(false);
  });

  it("rejects wrong types", () => {
    expect(validateSend(null).ok).toBe(false);
    expect(validateSend({ body: 5 }).ok).toBe(false);
    expect(validateSend({}).ok).toBe(false);
    const r = validateSend({ body: "x", urgent: "yes" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.field).toBe("urgent");
  });

  it("keeps the text exactly as sent", () => {
    const r = validateSend({ body: "  <b>hi</b>  " });
    expect(r.ok && r.value.body).toBe("  <b>hi</b>  ");
  });
});
