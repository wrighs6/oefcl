/** FIFO counting semaphore. */
export class Semaphore {
  private active = 0;
  private readonly waiters: (() => void)[] = [];

  constructor(private readonly limit: number) {}

  get inFlight() { return this.active; }
  get queued() { return this.waiters.length; }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.waiters.push(r));
    else this.active++;
    try {
      return await fn();
    } finally {
      const next = this.waiters.shift();
      if (next) next(); // hand our slot straight to the next waiter
      else this.active--;
    }
  }
}

/**
 * Per-key token buckets: each key may spend `capacity` tokens in a burst,
 * refilling continuously at `capacity` per `periodMs`.
 */
export class TokenBuckets {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  private readonly ratePerMs: number;

  constructor(
    private readonly capacity: number,
    periodMs: number,
    private readonly now: () => number = Date.now,
  ) {
    this.ratePerMs = capacity / periodMs;
  }

  /** Spend `n` tokens for `key` if available; otherwise say how long to wait. */
  take(key: string, n: number): { ok: true } | { ok: false; retryAfterMs: number } {
    const t = this.now();
    this.sweep(t);
    const b = this.buckets.get(key) ?? { tokens: this.capacity, at: t };
    b.tokens = Math.min(this.capacity, b.tokens + (t - b.at) * this.ratePerMs);
    b.at = t;
    this.buckets.set(key, b);
    if (n > this.capacity) return { ok: false, retryAfterMs: Infinity };
    if (b.tokens >= n) {
      b.tokens -= n;
      return { ok: true };
    }
    return { ok: false, retryAfterMs: Math.ceil((n - b.tokens) / this.ratePerMs) };
  }

  get size() { return this.buckets.size; }

  /** Forget buckets that have refilled completely (keeps memory bounded). */
  private sweep(t: number) {
    for (const [key, b] of this.buckets) {
      if (b.tokens + (t - b.at) * this.ratePerMs >= this.capacity) this.buckets.delete(key);
    }
  }
}
