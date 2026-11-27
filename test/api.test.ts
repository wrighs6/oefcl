import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { DPS_BASE } from "../src/dps";
import { detailsHtml, noResultsHtml, searchResultsHtml } from "./fixtures";

async function call(path: string, init?: RequestInit) {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`http://localhost${path}`, init) as Request<unknown, IncomingRequestCfProperties>, env, ctx);
  const text = new TextDecoder().decode(await res.arrayBuffer());
  await waitOnExecutionContext(ctx);
  return { res, text };
}

let ipCounter = 0;
const freshIp = () => `203.0.113.${++ipCounter}`; // TEST-NET-3; each test gets its own budget

const lookup = (certs: unknown, ip = freshIp()) =>
  call("/api/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
    body: JSON.stringify({ certs }),
  });

const lines = (text: string) => text.trim().split("\n").map((l) => JSON.parse(l));

/** Mock upstream with a small delay, tracking peak concurrency. */
function mockUpstream() {
  const stats = { inFlight: 0, peak: 0, calls: 0 };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    stats.calls++;
    stats.peak = Math.max(stats.peak, ++stats.inFlight);
    await new Promise((r) => setTimeout(r, 10));
    stats.inFlight--;
    if (String(input) !== DPS_BASE) return new Response(detailsHtml);
    const cert = new URLSearchParams(init!.body as string).get("SearchInfo.CertNumber");
    return new Response(cert === "123456" ? searchResultsHtml : noResultsHtml);
  });
  return stats;
}

afterEach(() => vi.restoreAllMocks());

describe("/api/lookup", () => {
  it("validates input", async () => {
    expect((await call("/api/lookup")).res.status).toBe(405);
    expect((await lookup([])).res.status).toBe(400);
    expect((await lookup(["12a"])).res.status).toBe(400);
    expect((await lookup(["123456789"])).res.status).toBe(400);
    expect((await lookup(Array.from({ length: 21 }, (_, i) => String(i + 1)))).res.status).toBe(413);
  });

  it("streams one NDJSON line per unique cert, respecting per-request concurrency", async () => {
    const stats = mockUpstream();
    const { res, text } = await lookup(["123456", "5", "6", "7", " 5 "]);
    expect(res.headers.get("Content-Type")).toContain("ndjson");
    const out = lines(text);
    expect(out).toHaveLength(4); // " 5 " deduped with "5"
    expect(out.find((l) => l.cert === "123456")).toMatchObject({ status: "found", person: { name: "Jane Q'Doe-Smith" } });
    expect(out.filter((l) => l.status === "not_found").map((l) => l.cert).sort()).toEqual(["5", "6", "7"]);
    expect(stats.peak).toBeLessThanOrEqual(Number(env.MAX_CONCURRENCY));
  });

  it("caps upstream concurrency globally across simultaneous users", async () => {
    const stats = mockUpstream();
    // Two users at MAX_CONCURRENCY=2 each would want 4 slots; the gate allows 3.
    const [a, b] = await Promise.all([lookup(["1", "2", "3", "4"]), lookup(["5", "6", "7", "8"])]);
    expect(lines(a.text)).toHaveLength(4);
    expect(lines(b.text)).toHaveLength(4);
    expect(stats.peak).toBe(Number(env.GLOBAL_CONCURRENCY));
  });

  it("enforces a per-IP cert budget without touching upstream once limited", async () => {
    const stats = mockUpstream();
    const ip = freshIp();
    // Test budget is 10 certs/min.
    expect((await lookup(["1", "2", "3", "4", "5", "6"], ip)).res.status).toBe(200);
    expect((await lookup(["7", "8", "9", "10"], ip)).res.status).toBe(200);
    const callsBefore = stats.calls;

    const limited = await lookup(["11"], ip);
    expect(limited.res.status).toBe(429);
    expect(limited.res.headers.get("Retry-After")).toBe("6"); // 1 cert at 10/min
    expect(stats.calls).toBe(callsBefore);

    expect((await lookup(["11"], freshIp())).res.status).toBe(200); // other clients unaffected
  });

  it("doesn't charge invalid requests against the budget", async () => {
    mockUpstream();
    const ip = freshIp();
    for (let i = 0; i < 15; i++) expect((await lookup(["bad"], ip)).res.status).toBe(400);
    expect((await lookup(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"], ip)).res.status).toBe(200);
  });
});

describe("/api/config", () => {
  it("exposes limits for the frontend", async () => {
    expect(JSON.parse((await call("/api/config")).text)).toEqual({
      maxBatch: 20,
      maxConcurrency: 2,
      globalConcurrency: 3,
      ipCertsPerMinute: 10, // test override
    });
  });
});
