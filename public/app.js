// Bulk lookup frontend. Sends cert numbers to /api/lookup in batches, one batch
// at a time; the Worker enforces per-batch upstream concurrency.

const $ = (id) => document.getElementById(id);
const els = {
  form: $("form"), certs: $("certs"), go: $("go"), stop: $("stop"), csv: $("csv"),
  showAll: $("showAll"), progress: $("progress"), message: $("message"),
  table: $("results"), tbody: document.querySelector("#results tbody"),
};

const SOON_DAYS = 90;
let config = { maxBatch: 20 };
let order = [];             // cert numbers, in input order
let results = new Map();    // cert -> LookupResult | undefined (pending)
let controller = null;      // AbortController for the current run

fetch("/api/config").then((r) => r.json()).then((c) => (config = c)).catch(() => {});

// ---------------------------------------------------------------------------
// Input

function parseInput(text) {
  const valid = [], invalid = [], seen = new Set();
  for (const tok of text.split(/[\s,;]+/).filter(Boolean)) {
    if (!/^\d{1,8}$/.test(tok)) { invalid.push(tok); continue; }
    const cert = String(Number(tok)); // site matches numerically; drop leading zeros
    if (!seen.has(cert)) { seen.add(cert); valid.push(cert); }
  }
  return { valid, invalid };
}

// ---------------------------------------------------------------------------
// Running lookups

els.form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const { valid, invalid } = parseInput(els.certs.value);
  showMessage(invalid.length ? `Skipped ${invalid.length} invalid entr${invalid.length === 1 ? "y" : "ies"}: ${invalid.slice(0, 8).join(", ")}${invalid.length > 8 ? ", …" : ""}` : "");
  if (!valid.length) return;
  order = valid;
  results = new Map(valid.map((c) => [c, undefined]));
  await run(valid);
});

els.stop.addEventListener("click", () => controller?.abort());
els.showAll.addEventListener("change", render);
els.csv.addEventListener("click", exportCsv);

async function run(certs) {
  controller = new AbortController();
  setRunning(true);
  render();
  try {
    for (let i = 0; i < certs.length; i += config.maxBatch) {
      await runBatch(certs.slice(i, i + config.maxBatch), controller.signal);
    }
  } catch (err) {
    if (err.name !== "AbortError") showMessage(`Stopped: ${err.message}`);
  } finally {
    controller = null;
    setRunning(false);
    render();
  }
}

async function runBatch(batch, signal) {
  let res;
  for (;;) {
    res = await fetch("/api/lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ certs: batch }),
      signal,
    });
    if (res.status !== 429) break;
    // Rate limited: wait it out, then retry the same batch.
    const wait = Number(res.headers.get("Retry-After")) || 15;
    for (let s = wait; s > 0; s--) {
      els.progress.textContent = `Rate limited — resuming in ${s}s`;
      await sleep(1000, signal);
    }
    render();
  }
  if (!res.ok) {
    const { error } = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(error);
  }
  for await (const result of ndjson(res.body)) {
    results.set(result.cert, result);
    render();
  }
}

async function* ndjson(stream) {
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) yield JSON.parse(line);
    }
  }
  if (buf.trim()) yield JSON.parse(buf);
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(t); reject(signal.reason); }, { once: true });
  });
}

function setRunning(running) {
  els.go.disabled = running;
  els.stop.hidden = !running;
  els.certs.readOnly = running;
}

function showMessage(text) {
  els.message.textContent = text;
  els.message.hidden = !text;
}

// ---------------------------------------------------------------------------
// Rendering

function render() {
  const done = [...results.values()].filter(Boolean);
  const failed = done.filter((r) => r.status === "error").length;
  els.progress.textContent = order.length
    ? `${done.length} / ${order.length} done` + (failed ? ` · ${failed} failed` : "")
    : "";
  els.csv.disabled = !done.length;
  els.table.hidden = !order.length;
  renderRetry(failed);

  els.tbody.replaceChildren(...order.map((cert) => renderRow(cert, results.get(cert))));
}

function renderRow(cert, r) {
  const tr = el("tr");
  tr.append(el("td", { class: "cert" }, cert));
  if (!r) {
    tr.append(el("td", { class: "muted", colspan: 3 }, controller ? "Looking up…" : "Not looked up"));
  } else if (r.status === "not_found") {
    tr.append(el("td", { class: "muted", colspan: 3 }, "No matching certification number"));
  } else if (r.status === "error") {
    tr.className = "error";
    tr.append(el("td", { colspan: 3 }, `Error: ${r.error}`));
  } else {
    const p = r.person;
    tr.append(
      el("td", {}, p.name),
      el("td", {}, [p.city, p.county && `${p.county} Co.`, p.state].filter(Boolean).join(", ")),
      el("td", {}, renderCerts(visibleCerts(p))),
    );
  }
  return tr;
}

function visibleCerts(person) {
  return els.showAll.checked ? person.certifications : person.certifications.filter((c) => c.status === "Active");
}

function renderCerts(certs) {
  if (!certs.length) return el("span", { class: "muted" }, "No active certifications");
  return el("ul", { class: "certs" }, certs.map((c) => {
    const li = el("li", {}, [
      el("span", { class: "level" }, c.level),
      el("span", { class: `badge ${statusClass(c.status)}` }, c.status),
      el("span", { class: "dates" }, `${c.effective || "?"} – ${c.expires || "?"}`),
    ]);
    const days = daysUntil(c.expires);
    if (c.status === "Active" && days !== null) {
      if (days < 0) li.append(el("span", { class: "badge expired" }, "past expiration"));
      else if (days <= SOON_DAYS) li.append(el("span", { class: "badge soon" }, `expires in ${days} day${days === 1 ? "" : "s"}`));
    }
    if (c.info) li.append(el("span", { class: "info" }, c.info));
    return li;
  }));
}

function statusClass(status) {
  if (status === "Active") return "active";
  if (status === "Inactive") return "inactive";
  return "other"; // Suspension, Extension, Pending, Revoked, …
}

/** Days from today until an M/D/YYYY date, or null if unparseable. */
function daysUntil(mdy) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(mdy || "");
  if (!m) return null;
  const target = new Date(+m[3], +m[1] - 1, +m[2]);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((target - today) / 86_400_000);
}

let retryBtn = null;
function renderRetry(failed) {
  if (!retryBtn) {
    retryBtn = el("button", { type: "button" }, "");
    retryBtn.addEventListener("click", () => {
      const certs = order.filter((c) => results.get(c)?.status === "error");
      certs.forEach((c) => results.set(c, undefined));
      run(certs);
    });
    els.csv.before(retryBtn);
  }
  retryBtn.textContent = `Retry ${failed} failed`;
  retryBtn.hidden = !failed || !!controller;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...[].concat(children));
  return node;
}

// ---------------------------------------------------------------------------
// CSV export (one row per certification shown; respects "show inactive")

function exportCsv() {
  const header = ["Cert Number", "Name", "City", "County", "State", "Certification", "Status", "Effective", "Expires", "Additional Info", "Lookup Result"];
  const rows = [header];
  for (const cert of order) {
    const r = results.get(cert);
    if (!r) continue;
    if (r.status !== "found") {
      rows.push([cert, "", "", "", "", "", "", "", "", "", r.status === "error" ? `error: ${r.error}` : "not found"]);
      continue;
    }
    const p = r.person;
    const certs = visibleCerts(p);
    const base = [cert, p.name, p.city, p.county, p.state];
    if (!certs.length) rows.push([...base, "", "", "", "", "", "found"]);
    for (const c of certs) rows.push([...base, c.level, c.status, c.effective, c.expires, c.info, "found"]);
  }
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const a = el("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: `certifications-${new Date().toISOString().slice(0, 10)}.csv` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function csvCell(v) {
  const s = String(v ?? "");
  // Quote when needed; prefix formula-looking cells so spreadsheets don't evaluate them.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
