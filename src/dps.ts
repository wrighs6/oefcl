/**
 * Client for the Ohio DPS EMS/Fire certification verification site.
 *
 * A lookup is two form POSTs:
 *   1. POST /Verification  (SearchInfo.CertNumber=…)  → results table; each row
 *      carries an internal `personId` plus an ASP.NET anti-forgery token.
 *   2. POST /Verification/Index/Details  (personId=…) → person + certifications.
 *
 * As of 2026-11 the Details endpoint doesn't actually validate the anti-forgery
 * token/cookie, but we forward them anyway so a server-side fix won't break us.
 */

export const DPS_BASE = "https://services.dps.ohio.gov/EMSProviders/Verification";
const USER_AGENT = "oefcl-cert-lookup/0.1 (bulk certification verification)";
const TIMEOUT_MS = 15_000;

export interface Certification {
  level: string;
  status: string;
  effective: string;
  expires: string;
  info: string;
}

export interface Person {
  name: string;
  certNumber: string;
  city: string;
  state: string;
  county: string;
  certifications: Certification[];
}

export type LookupResult =
  | { cert: string; status: "found"; person: Person }
  | { cert: string; status: "not_found" }
  | { cert: string; status: "error"; error: string };

export interface SearchRow {
  name: string;
  certNumber: string;
  personId: string;
  token: string;
}

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export async function lookupCert(cert: string, fetchFn: FetchFn = fetch): Promise<LookupResult> {
  try {
    const searchRes = await post(fetchFn, DPS_BASE, { "SearchInfo.CertNumber": cert });
    if (!searchRes.ok) return { cert, status: "error", error: `Search failed: HTTP ${searchRes.status}` };
    const cookie = cookieHeader(searchRes);
    const search = await parseSearchResults(searchRes);
    if (!search.recognized) return { cert, status: "error", error: "Unrecognized search response (site may have changed)" };

    // Cert search is an exact numeric match, so expect 0 or 1 rows.
    const row = search.rows.find((r) => sameCert(r.certNumber, cert)) ?? search.rows[0];
    if (!row) return { cert, status: "not_found" };

    const detailsRes = await post(
      fetchFn,
      `${DPS_BASE}/Index/Details`,
      { __RequestVerificationToken: row.token, "SearchInfo.CertNumber": cert, personId: row.personId },
      cookie,
    );
    if (!detailsRes.ok) return { cert, status: "error", error: `Details failed: HTTP ${detailsRes.status}` };
    const person = await parseDetails(detailsRes);
    if (!person) return { cert, status: "error", error: "Unrecognized details response (site may have changed)" };
    return { cert, status: "found", person };
  } catch (e) {
    const msg = e instanceof Error ? (e.name === "TimeoutError" ? "Upstream timed out" : e.message) : String(e);
    return { cert, status: "error", error: msg };
  }
}

function post(fetchFn: FetchFn, url: string, fields: Record<string, string>, cookie?: string) {
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    "User-Agent": USER_AGENT,
  };
  if (cookie) headers.Cookie = cookie;
  return fetchFn(url, {
    method: "POST",
    headers,
    body: new URLSearchParams(fields).toString(),
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** Turn Set-Cookie headers into a Cookie request header (name=value pairs only). */
function cookieHeader(res: Response): string | undefined {
  const pairs = res.headers.getSetCookie().map((c) => c.split(";", 1)[0]!.trim()).filter(Boolean);
  return pairs.length ? pairs.join("; ") : undefined;
}

function sameCert(a: string, b: string): boolean {
  return a !== "" && Number(a) === Number(b);
}

// ---------------------------------------------------------------------------
// Parsing (HTMLRewriter — streaming, selector-based)
// ---------------------------------------------------------------------------

export async function parseSearchResults(res: Response): Promise<{ recognized: boolean; rows: SearchRow[] }> {
  const rows: SearchRow[] = [];
  let cur: SearchRow | undefined;
  let recognized = false;
  const T = "table#verificationResultTable";

  await new HTMLRewriter()
    // #resultsDiv exists both for "No Result(s) Found" and for a results table.
    .on("div#resultsDiv", { element() { recognized = true; } })
    .on(`${T} tr`, { element() { rows.push((cur = { name: "", certNumber: "", personId: "", token: "" })); } })
    .on(`${T} td[data-title="Name"]`, { text(t) { if (cur) cur.name += t.text; } })
    .on(`${T} td[data-title="Cert Number"]`, { text(t) { if (cur) cur.certNumber += t.text; } })
    .on(`${T} input[name="personId"]`, { element(e) { if (cur) cur.personId = e.getAttribute("value") ?? ""; } })
    .on(`${T} input[name="__RequestVerificationToken"]`, { element(e) { if (cur) cur.token = e.getAttribute("value") ?? ""; } })
    .transform(res)
    .arrayBuffer();

  return {
    recognized,
    rows: rows
      .filter((r) => r.personId) // drops the header row
      .map((r) => ({ ...r, name: clean(r.name), certNumber: clean(r.certNumber) })),
  };
}

export async function parseDetails(res: Response): Promise<Person | null> {
  const p = { name: "", certNumber: "", city: "", state: "", county: "" };
  const certs: Certification[] = [];
  let cur: Certification | undefined;
  const T = "table#providerCertifcationsTable"; // sic — the site's spelling

  const field = (key: keyof typeof p) => ({ text(t: Text) { p[key] += t.text; } });
  const cell = (key: keyof Certification) => ({ text(t: Text) { if (cur) cur[key] += t.text; } });

  await new HTMLRewriter()
    .on("div#fullName", field("name"))
    .on("div#certNo", field("certNumber"))
    .on("div#city", field("city"))
    .on("div#state", field("state"))
    .on("div#county", field("county"))
    .on(`${T} tr`, { element() { certs.push((cur = { level: "", status: "", effective: "", expires: "", info: "" })); } })
    .on(`${T} td[data-title="Certification"]`, cell("level"))
    .on(`${T} td[data-title="Status"]`, cell("status"))
    .on(`${T} td[data-title="Effective"]`, cell("effective"))
    .on(`${T} td[data-title="Expires"]`, cell("expires"))
    .on(`${T} td[data-title="Info"]`, cell("info"))
    .transform(res)
    .arrayBuffer();

  const name = clean(p.name);
  if (!name) return null;
  return {
    name,
    certNumber: clean(p.certNumber),
    city: clean(p.city),
    state: clean(p.state),
    county: clean(p.county),
    certifications: certs
      .map((c) => ({
        level: clean(c.level),
        status: clean(c.status),
        effective: clean(c.effective),
        expires: clean(c.expires),
        info: clean(c.info),
      }))
      .filter((c) => c.level || c.status), // drops the header row
  };
}

const NAMED_ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** HTMLRewriter text chunks are raw HTML text: decode entities, collapse whitespace. */
export function clean(s: string): string {
  return s
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, ent: string) => {
      if (ent[0] === "#") {
        const code = ent[1] === "x" || ent[1] === "X" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return NAMED_ENTITIES[ent.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, " ")
    .trim();
}
