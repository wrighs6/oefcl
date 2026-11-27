import type { LookupResult } from "./dps";
import { forEachWithConcurrency } from "./pool";

export { UpstreamGate } from "./gate";

const CERT_RE = /^\d{1,8}$/;

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    const maxBatch = Number(env.MAX_BATCH) || 20;
    const maxConcurrency = Number(env.MAX_CONCURRENCY) || 2;

    if (url.pathname === "/api/config" && request.method === "GET") {
      return Response.json({
        maxBatch,
        maxConcurrency,
        globalConcurrency: Number(env.GLOBAL_CONCURRENCY) || 3,
        ipCertsPerMinute: Number(env.IP_CERTS_PER_MINUTE) || 200,
      });
    }

    if (url.pathname === "/api/lookup") {
      if (request.method !== "POST") return error(405, "Use POST");
      return handleLookup(request, env, ctx, maxBatch, maxConcurrency);
    }

    if (url.pathname.startsWith("/api/")) return error(404, "Not found");
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

/**
 * POST /api/lookup  {"certs": ["140083", ...]}
 * Streams one JSON LookupResult per line (NDJSON) as each lookup completes.
 */
async function handleLookup(request: Request, env: Env, ctx: ExecutionContext, maxBatch: number, maxConcurrency: number) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error(400, "Body must be JSON: {\"certs\": [\"123456\", ...]}");
  }
  const raw = (body as { certs?: unknown })?.certs;
  if (!Array.isArray(raw) || raw.length === 0) return error(400, "`certs` must be a non-empty array");

  const certs = [...new Set(raw.map((c) => String(c).trim()))];
  const invalid = certs.filter((c) => !CERT_RE.test(c));
  if (invalid.length) return error(400, `Invalid cert number(s): ${invalid.slice(0, 5).join(", ")}`);
  if (certs.length > maxBatch) return error(413, `At most ${maxBatch} cert numbers per request`);

  // All upstream traffic goes through one global Durable Object, which
  // enforces the per-IP budget and the site-wide concurrency cap exactly.
  const gate = env.GATE.getByName("global");
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const admitted = await gate.admit(ip, certs.length);
  if (!admitted.ok) {
    return Response.json(
      { error: `Rate limited — too many lookups in the last minute. Retry in ${admitted.retryAfterS}s.` },
      { status: 429, headers: { "Retry-After": String(admitted.retryAfterS) } },
    );
  }

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  let clientGone = false;

  const work = forEachWithConcurrency(
    certs,
    maxConcurrency, // per request, so one user can't take every global slot
    async (cert): Promise<LookupResult> => {
      try {
        return await gate.lookup(cert);
      } catch (e) {
        return { cert, status: "error", error: `Lookup service error: ${e instanceof Error ? e.message : String(e)}` };
      }
    },
    async (result) => {
      if (clientGone) return;
      try {
        await writer.write(enc.encode(JSON.stringify(result) + "\n"));
      } catch {
        clientGone = true; // stop issuing upstream requests nobody will read
      }
    },
    () => clientGone,
  ).finally(() => writer.close().catch(() => {}));

  ctx.waitUntil(work);
  return new Response(readable, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function error(status: number, message: string) {
  return Response.json({ error: message }, { status });
}
