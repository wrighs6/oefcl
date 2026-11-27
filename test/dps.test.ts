import { describe, expect, it, vi } from "vitest";
import { clean, DPS_BASE, lookupCert, parseDetails, parseSearchResults } from "../src/dps";
import { forEachWithConcurrency } from "../src/pool";
import { detailsHtml, maintenanceHtml, noResultsHtml, searchResultsHtml } from "./fixtures";

const html = (body: string, init?: ResponseInit) =>
  new Response(body, { ...init, headers: { "Content-Type": "text/html", ...init?.headers } });

describe("clean", () => {
  it("decodes entities and collapses whitespace", () => {
    expect(clean("  &nbsp;Jane   Q&#39;Doe &amp; Co&#x21;\n ")).toBe("Jane Q'Doe & Co!");
  });
});

describe("parseSearchResults", () => {
  it("extracts rows, skipping the header", async () => {
    const { recognized, rows } = await parseSearchResults(html(searchResultsHtml));
    expect(recognized).toBe(true);
    expect(rows).toEqual([{ name: "Jane Q'Doe-Smith", certNumber: "123456", personId: "999001", token: "TOKEN-abc_123" }]);
  });

  it("recognizes an empty result page", async () => {
    expect(await parseSearchResults(html(noResultsHtml))).toEqual({ recognized: true, rows: [] });
  });

  it("flags unrecognized pages", async () => {
    expect((await parseSearchResults(html(maintenanceHtml))).recognized).toBe(false);
  });
});

describe("parseDetails", () => {
  it("extracts person and certifications", async () => {
    expect(await parseDetails(html(detailsHtml))).toEqual({
      name: "Jane Q'Doe-Smith",
      certNumber: "123456",
      city: "Springfield",
      state: "Ohio",
      county: "Clark",
      certifications: [
        { level: "Emergency Medical Technician", status: "Active", effective: "7/22/2024", expires: "7/22/2027", info: "" },
        { level: "Firefighter II", status: "Inactive", effective: "7/22/2021", expires: "7/22/2024", info: "See note" },
      ],
    });
  });

  it("returns null for unrecognized pages", async () => {
    expect(await parseDetails(html(maintenanceHtml))).toBeNull();
  });
});

describe("lookupCert", () => {
  it("searches, then fetches details forwarding token + cookie", async () => {
    const fetchFn = vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) =>
      String(url) === DPS_BASE
        ? html(searchResultsHtml, { headers: { "Set-Cookie": "__RequestVerificationToken_X=COOKIE1; path=/; HttpOnly" } })
        : html(detailsHtml),
    );
    const result = await lookupCert("123456", fetchFn);
    expect(result.status).toBe("found");
    expect(fetchFn).toHaveBeenCalledTimes(2);

    const [searchUrl, searchInit] = fetchFn.mock.calls[0]!;
    expect(String(searchUrl)).toBe(DPS_BASE);
    expect(new URLSearchParams(searchInit!.body as string).get("SearchInfo.CertNumber")).toBe("123456");

    const [detailsUrl, detailsInit] = fetchFn.mock.calls[1]!;
    expect(String(detailsUrl)).toBe(`${DPS_BASE}/Index/Details`);
    const form = new URLSearchParams(detailsInit!.body as string);
    expect(form.get("personId")).toBe("999001");
    expect(form.get("__RequestVerificationToken")).toBe("TOKEN-abc_123");
    expect((detailsInit!.headers as Record<string, string>).Cookie).toBe("__RequestVerificationToken_X=COOKIE1");
  });

  it("reports not_found without fetching details", async () => {
    const fetchFn = vi.fn(async () => html(noResultsHtml));
    expect(await lookupCert("99999998", fetchFn)).toEqual({ cert: "99999998", status: "not_found" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("reports upstream errors", async () => {
    expect(await lookupCert("1", async () => html("oops", { status: 503 }))).toMatchObject({ status: "error", error: "Search failed: HTTP 503" });
    expect(await lookupCert("1", async () => html(maintenanceHtml))).toMatchObject({ status: "error", error: expect.stringMatching(/Unrecognized/) });
    expect(await lookupCert("1", async () => { throw new TypeError("network down"); })).toMatchObject({ status: "error", error: "network down" });
  });
});

describe("forEachWithConcurrency", () => {
  it("never exceeds the limit and processes every item", async () => {
    let inFlight = 0, peak = 0;
    const seen: number[] = [];
    await forEachWithConcurrency(
      Array.from({ length: 10 }, (_, i) => i),
      3,
      async (i) => {
        peak = Math.max(peak, ++inFlight);
        await new Promise((r) => setTimeout(r, 5 + (i % 3) * 5));
        inFlight--;
        return i;
      },
      (r) => { seen.push(r); },
    );
    expect(peak).toBe(3);
    expect(seen.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("stops starting new items when asked", async () => {
    let started = 0;
    await forEachWithConcurrency([1, 2, 3, 4, 5], 1, async (i) => { started++; return i; }, () => {}, () => started >= 2);
    expect(started).toBe(2);
  });
});
