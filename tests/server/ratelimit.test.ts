import { describe, expect, it } from "vitest";
import { base32, cryptoIds } from "../../src/server/ids.ts";
import { RateLimiter } from "../../src/server/ratelimit.ts";

describe("RateLimiter", () => {
  it("allows up to the limit, then refuses", () => {
    const r = new RateLimiter(3, 60_000);
    expect(r.take("a", 0)).toBe(true);
    expect(r.take("a", 0)).toBe(true);
    expect(r.take("a", 0)).toBe(true);
    expect(r.take("a", 0)).toBe(false);
    expect(r.retryAfterSeconds("a", 0)).toBe(20);
  });

  it("keeps keys apart", () => {
    const r = new RateLimiter(1, 60_000);
    expect(r.take("a", 0)).toBe(true);
    expect(r.take("b", 0)).toBe(true);
    expect(r.take("a", 0)).toBe(false);
  });

  it("refills evenly over the window", () => {
    const r = new RateLimiter(10, 60_000);
    for (let i = 0; i < 10; i++) expect(r.take("a", 0)).toBe(true);
    expect(r.take("a", 5_999)).toBe(false);
    expect(r.take("a", 6_000)).toBe(true);
    expect(r.take("a", 6_000)).toBe(false);
    expect(r.take("a", 60_000 + 6_000)).toBe(true);
  });

  it("never holds more than the limit after a long pause", () => {
    const r = new RateLimiter(2, 1_000);
    r.take("a", 0);
    expect(r.take("a", 1_000_000)).toBe(true);
    expect(r.take("a", 1_000_000)).toBe(true);
    expect(r.take("a", 1_000_000)).toBe(false);
  });

  it("does not consume when only asking", () => {
    const r = new RateLimiter(1, 60_000);
    expect(r.retryAfterSeconds("a", 0)).toBe(0);
    expect(r.retryAfterSeconds("a", 0)).toBe(0);
    expect(r.take("a", 0)).toBe(true);
    expect(r.retryAfterSeconds("a", 0)).toBe(60);
  });

  it("forgets idle keys so memory stays bounded", () => {
    const r = new RateLimiter(1, 1_000);
    for (let i = 0; i < 300; i++) r.take(`k${i}`, 0);
    for (let i = 0; i < 256; i++) r.take("x", 10_000 + i);
    expect(r.size).toBeLessThan(10);
  });

  it("rejects an invalid setup", () => {
    expect(() => new RateLimiter(0, 1000)).toThrow();
    expect(() => new RateLimiter(1, 0)).toThrow();
  });
});

describe("ids", () => {
  it("encodes base32", () => {
    expect(base32(new Uint8Array([0]))).toBe("AA");
    expect(base32(new TextEncoder().encode("foobar"))).toBe("MZXW6YTBOI");
  });

  it("makes pager ids of at least 80 bits from the crypto source (R1.6)", () => {
    const id = cryptoIds.pagerId();
    expect(id).toMatch(/^[A-Z2-7]{26}$/); // 128 bits
    expect(new Set(Array.from({ length: 50 }, () => cryptoIds.pagerId())).size).toBe(50);
  });

  it("makes distinct message ids", () => {
    expect(new Set(Array.from({ length: 50 }, () => cryptoIds.messageId())).size).toBe(50);
  });
});
