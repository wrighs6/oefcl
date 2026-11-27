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

const lookup = (certs: unknown) =>
  call("/api/lookup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ certs }) });

afterEach(() => vi.restoreAllMocks());

describe("/api/lookup", () => {
  it("validates input", async () => {
    expect((await call("/api/lookup")).res.status).toBe(405);
    expect((await lookup([])).res.status).toBe(400);
    expect((await lookup(["12a"])).res.status).toBe(400);
    expect((await lookup(["123456789"])).res.status).toBe(400);
    expect((await lookup(Array.from({ length: 21 }, (_, i) => String(i + 1)))).res.status).toBe(413);
  });

  it("streams one NDJSON line per unique cert, respecting MAX_CONCURRENCY", async () => {
    let inFlight = 0, peak = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      if (String(input) !== DPS_BASE) return new Response(detailsHtml);
      const cert = new URLSearchParams(init!.body as string).get("SearchInfo.CertNumber");
      return new Response(cert === "123456" ? searchResultsHtml : noResultsHtml);
    });

    const { res, text } = await lookup(["123456", "5", "6", "7", " 5 "]);
    expect(res.headers.get("Content-Type")).toContain("ndjson");
    const lines = text.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(4); // " 5 " deduped with "5"
    expect(lines.find((l) => l.cert === "123456")).toMatchObject({ status: "found", person: { name: "Jane Q'Doe-Smith" } });
    expect(lines.filter((l) => l.status === "not_found").map((l) => l.cert).sort()).toEqual(["5", "6", "7"]);
    expect(peak).toBeLessThanOrEqual(Number(env.MAX_CONCURRENCY));
  });
});

describe("/api/config", () => {
  it("exposes limits for the frontend", async () => {
    expect(JSON.parse((await call("/api/config")).text)).toEqual({ maxBatch: 20, maxConcurrency: 2 });
  });
});
