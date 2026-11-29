/**
 * In-memory token bucket rate limiter (design section 9).
 * The bucket holds up to `limit` tokens and refills evenly over `windowMs`.
 * Time is passed in, so tests are deterministic.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; updatedMs: number }>();
  private calls = 0;

  readonly limit: number;
  readonly windowMs: number;

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
    if (!(limit >= 1) || !(windowMs > 0)) throw new RangeError("Invalid rate limit.");
  }

  /** Seconds until a token is available for key, or 0 if one is available now. Does not consume. */
  retryAfterSeconds(key: string, nowMs: number): number {
    const tokens = this.tokensAt(key, nowMs);
    if (tokens >= 1) return 0;
    const msPerToken = this.windowMs / this.limit;
    return Math.max(1, Math.ceil(((1 - tokens) * msPerToken) / 1000));
  }

  /** Use one token. Returns false when the bucket is empty. */
  take(key: string, nowMs: number): boolean {
    this.prune(nowMs);
    const tokens = this.tokensAt(key, nowMs);
    if (tokens < 1) return false;
    this.buckets.set(key, { tokens: tokens - 1, updatedMs: nowMs });
    return true;
  }

  private tokensAt(key: string, nowMs: number): number {
    const b = this.buckets.get(key);
    if (!b) return this.limit;
    const elapsed = Math.max(0, nowMs - b.updatedMs);
    return Math.min(this.limit, b.tokens + (elapsed * this.limit) / this.windowMs);
  }

  /** Forget buckets that have refilled completely, so memory stays bounded. */
  private prune(nowMs: number): void {
    this.calls += 1;
    if (this.calls % 256 !== 0) return;
    for (const [key, b] of this.buckets) {
      if (nowMs - b.updatedMs >= this.windowMs) this.buckets.delete(key);
    }
  }

  /** Number of tracked keys. For tests. */
  get size(): number {
    return this.buckets.size;
  }
}
