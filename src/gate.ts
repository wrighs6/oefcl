import { DurableObject } from "cloudflare:workers";
import { lookupCert, type LookupResult } from "./dps";
import { Semaphore, TokenBuckets } from "./limits";

/**
 * Single global Durable Object that every upstream request goes through.
 * Because one instance handles all traffic, its limits are exact:
 *   - at most GLOBAL_CONCURRENCY lookups in flight to the DPS site, site-wide
 *   - each client IP may look up IP_CERTS_PER_MINUTE certs per minute
 * State is in memory; if the object is evicted after going idle, buckets
 * would have refilled anyway.
 */
export class UpstreamGate extends DurableObject<Env> {
  private readonly upstream: Semaphore;
  private readonly perIp: TokenBuckets;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.upstream = new Semaphore(Number(env.GLOBAL_CONCURRENCY) || 3);
    this.perIp = new TokenBuckets(Number(env.IP_CERTS_PER_MINUTE) || 200, 60_000);
  }

  /** Reserve budget for `count` lookups from `ip`. */
  admit(ip: string, count: number): { ok: true } | { ok: false; retryAfterS: number } {
    const r = this.perIp.take(ip, count);
    if (r.ok) return r;
    // Infinite only if a batch exceeds the whole budget (misconfiguration).
    const s = Number.isFinite(r.retryAfterMs) ? Math.ceil(r.retryAfterMs / 1000) : 60;
    return { ok: false, retryAfterS: Math.max(1, s) };
  }

  /** Look up one cert, waiting for a global upstream slot. */
  lookup(cert: string): Promise<LookupResult> {
    return this.upstream.run(() => lookupCert(cert));
  }
}
