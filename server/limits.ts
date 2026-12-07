// Per-IP sliding-window rate limit and a daily cap on real model calls.

export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private max = 10, private windowMs = 60_000) {}
  /** Returns 0 when allowed (and counts the hit), else seconds until the next slot. */
  take(key: string, now = Date.now()): number {
    const list = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    if (list.length >= this.max) {
      this.hits.set(key, list);
      return Math.max(1, Math.ceil((list[0] + this.windowMs - now) / 1000));
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (!v.some((t) => t > now - this.windowMs)) this.hits.delete(k);
    return 0;
  }
}

export class DailyCap {
  private day = '';
  private count = 0;
  constructor(private cap: number) {}
  private roll(now: number) {
    const d = new Date(now).toISOString().slice(0, 10);
    if (d !== this.day) {
      this.day = d;
      this.count = 0;
    }
  }
  /** Returns 0 when allowed (and counts it), else seconds until UTC midnight. */
  take(now = Date.now()): number {
    this.roll(now);
    if (this.count >= this.cap) {
      const next = new Date(now);
      next.setUTCHours(24, 0, 0, 0);
      return Math.max(1, Math.ceil((next.getTime() - now) / 1000));
    }
    this.count++;
    return 0;
  }
}
