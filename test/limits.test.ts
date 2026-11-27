import { describe, expect, it } from "vitest";
import { Semaphore, TokenBuckets } from "../src/limits";

describe("Semaphore", () => {
  it("limits concurrency and serves waiters in FIFO order", async () => {
    const sem = new Semaphore(2);
    const order: number[] = [];
    let peak = 0;
    await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        sem.run(async () => {
          peak = Math.max(peak, sem.inFlight);
          order.push(i);
          await new Promise((r) => setTimeout(r, 5));
        }),
      ),
    );
    expect(peak).toBe(2);
    expect(order).toEqual([0, 1, 2, 3, 4]);
    expect(sem.inFlight).toBe(0);
    expect(sem.queued).toBe(0);
  });

  it("releases its slot when the task throws", async () => {
    const sem = new Semaphore(1);
    await expect(sem.run(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await sem.run(async () => "ok")).toBe("ok");
    expect(sem.inFlight).toBe(0);
  });
});

describe("TokenBuckets", () => {
  it("allows a burst up to capacity, then refills over time", () => {
    let now = 0;
    const b = new TokenBuckets(10, 60_000, () => now);
    expect(b.take("a", 10)).toEqual({ ok: true });
    expect(b.take("a", 1)).toEqual({ ok: false, retryAfterMs: 6000 });
    expect(b.take("b", 1)).toEqual({ ok: true }); // separate keys

    now += 6000;
    expect(b.take("a", 1)).toEqual({ ok: true });
    expect(b.take("a", 3)).toEqual({ ok: false, retryAfterMs: 18_000 });
  });

  it("rejects requests larger than capacity", () => {
    const b = new TokenBuckets(5, 60_000, () => 0);
    expect(b.take("a", 6)).toEqual({ ok: false, retryAfterMs: Infinity });
  });

  it("forgets keys whose buckets have fully refilled", () => {
    let now = 0;
    const b = new TokenBuckets(10, 60_000, () => now);
    b.take("a", 5);
    b.take("b", 5);
    now += 60_000;
    b.take("c", 1); // triggers sweep; a and b are full again
    expect(b.size).toBe(1);
  });
});
