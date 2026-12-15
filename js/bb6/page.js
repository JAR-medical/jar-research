// BB(6) project page: results list, copy button, and the access-controlled
// live dashboard (sign-in → access check → request access | dashboard [+ admin]).
//
// Sign-in, access requests and the admin panel come from the shared access
// gate (js/access/gate.js); this file only adds what access unlocks here.
import { demoMode } from "../config.js";
import { $, el, clear, str, arr, obj, toDate, fetchJson, safeHref } from "../dom.js";
import { errorMessage } from "../errors.js";
import { createDashboard, normalise, isEmpty, rebase } from "./dashboard.js";
import { createAccessGate } from "../access/gate.js";
import { fakeAdminAdapter } from "../access/adapters.js";

const PROJECT = "bb6";
const POLL_MS = 30_000;

/* ====================================================================== */
/* Results (public)                                                        */
/* ====================================================================== */

const KINDS = new Set(["note", "proof", "paper", "negative"]);
const RESULT_STATUS = new Set(["verified", "candidate", "retracted"]);

async function renderResults() {
  const list = $("results-list");
  const state = $("results-state");
  try {
    const raw = await fetchJson("results.json");
    const items = arr(raw).map((r) => {
      const o = obj(r);
      return {
        date: /^\d{4}-\d{2}-\d{2}$/.test(str(o.date)) ? str(o.date) : "",
        title: str(o.title).trim() || "(untitled)",
        kind: KINDS.has(str(o.kind)) ? str(o.kind) : "note",
        status: RESULT_STATUS.has(str(o.status)) ? str(o.status) : "candidate",
        summary: str(o.summary).trim(),
        link: safeHref(o.link),
      };
    });
    // Stable numbering: R1 is the oldest entry. Shown newest first.
    const chrono = [...items].sort((a, b) => a.date.localeCompare(b.date));
    chrono.forEach((r, i) => { r.no = i + 1; });
    const shown = [...chrono].reverse();
    clear(list);
    for (const r of shown) {
      const li = el("li", "result");
      li.appendChild(el("div", "result-id", `R${r.no}`));
      const date = el("div", "result-date");
      if (r.date) {
        const t = el("time", null, r.date);
        t.dateTime = r.date;
        date.appendChild(t);
      } else date.textContent = "undated";
      li.appendChild(date);
      const body = el("div", "result-body");
      body.appendChild(el("h3", null, r.title));
      const tags = el("div", "result-tags");
      tags.append(el("span", "tag", r.kind), el("span", `pill pill-${r.status}`, r.status));
      body.appendChild(tags);
      if (r.summary) body.appendChild(el("p", null, r.summary));
      if (r.link) {
        const p = el("p", "result-link");
        const a = el("a", null, "Read →");
        a.href = r.link;
        a.setAttribute("aria-label", `Read: ${r.title}`);
        p.appendChild(a);
        body.appendChild(p);
      } else {
        body.appendChild(el("p", "result-link is-off", "No public write-up yet"));
      }
      li.appendChild(body);
      list.appendChild(li);
    }
    state.hidden = items.length > 0;
    state.textContent = items.length ? "" : "No results yet.";
  } catch (err) {
    state.hidden = false;
    state.classList.add("is-error");
    state.textContent = `Could not load the results (${err.message}).`;
  }
}

/* ====================================================================== */
/* Copy button (public)                                                    */
/* ====================================================================== */

function wireCopy() {
  const btn = $("copy-prompt");
  const status = $("copy-status");
  const prompt = $("worker-prompt");
  let timer = null;
  btn.addEventListener("click", async () => {
    const text = prompt.textContent;
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch { ok = false; }
    if (!ok) {
      const range = document.createRange();
      range.selectNodeContents(prompt);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      try { ok = document.execCommand("copy"); } catch { ok = false; }
    }
    status.textContent = ok ? "Copied to clipboard." : "Copy failed. The text is selected; press Ctrl+C or Cmd+C.";
    btn.textContent = ok ? "Copied" : "Copy";
    clearTimeout(timer);
    timer = setTimeout(() => { btn.textContent = "Copy"; status.textContent = ""; }, 4000);
  });
}

/* ====================================================================== */
/* Dashboard behind the shared access gate                                 */
/* ====================================================================== */

const mode = demoMode();
const snap = { timer: null, loading: false };
const dashboard = createDashboard({ onRetry: () => (mode ? loadDemo() : loadSnapshot()) });
const gate = createAccessGate({
  project: PROJECT,
  onAccess: () => {
    dashboard.show(true);
    startPolling();
  },
  onReset: () => {
    stopPolling();
    dashboard.clearData();
    dashboard.status(null);
    dashboard.show(false);
  },
});

function stopPolling() {
  if (snap.timer) clearInterval(snap.timer);
  snap.timer = null;
}

function startPolling() {
  stopPolling();
  loadSnapshot();
  snap.timer = setInterval(loadSnapshot, POLL_MS);
}

async function loadSnapshot() {
  const sb = gate.client();
  if (!sb || !gate.hasAccess() || snap.loading) return;
  snap.loading = true;
  const my = gate.token();
  if (!dashboard.hasData) dashboard.status("loading", "Loading snapshot…");
  try {
    const { data, error } = await sb
      .from("research_snapshots")
      .select("data,updated_at")
      .eq("project_id", PROJECT)
      .maybeSingle();
    if (my !== gate.token()) return;
    if (error) throw error;
    const d = data ? normalise(data.data) : null;
    if (!d || isEmpty(d)) {
      dashboard.clearData();
      dashboard.status("empty", "No data yet. The queue has not published a snapshot for this project.", true);
      return;
    }
    if (!d.generatedAt) d.generatedAt = toDate(data.updated_at);
    dashboard.setData(d);
  } catch (err) {
    if (my !== gate.token()) return;
    const m = errorMessage(err, "The dashboard");
    if (dashboard.hasData) {
      dashboard.status("error", `Refresh failed: ${m} Showing the last snapshot; retrying every 30 s.`, true);
      dashboard.tick();
    } else {
      dashboard.status("error", `Could not load the dashboard. ${m}`, true);
    }
  } finally {
    snap.loading = false;
  }
}

async function initAuth() {
  await gate.start();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && gate.hasAccess()) loadSnapshot();
  });
  window.addEventListener("focus", () => { if (gate.hasAccess()) loadSnapshot(); });
}

/* ====================================================================== */
/* Local demo mode (localhost only)                                        */
/* ====================================================================== */

async function loadDemo() {
  dashboard.status("loading", "Loading demo data…");
  try {
    const raw = await fetchJson("fixture.json");
    const d = normalise(rebase(raw));
    if (!d || isEmpty(d)) throw new Error("fixture is empty");
    dashboard.setData(d);
  } catch (err) {
    dashboard.status("error", `Could not load demo data (${err.message}).`, true);
  }
}

function startDemo(mode) {
  gate.startDemo({
    label: mode === "admin"
      ? "Demo mode (admin): sample data from fixture.json and fake access requests. Sign-in is skipped."
      : "Demo mode: sample data from fixture.json. Sign-in is skipped.",
    adminAdapter: mode === "admin"
      ? fakeAdminAdapter({
        first: "I run a worker agent with spare capacity and would like to contribute to the holdout list.",
        member: "Interested in the Rocq side.",
      })
      : null,
  });
  dashboard.setDemo(true);
  dashboard.show(true);
  loadDemo();
  setInterval(() => dashboard.tick(), POLL_MS);
}

/* ====================================================================== */
/* Boot                                                                    */
/* ====================================================================== */

wireCopy();
renderResults();
if (mode) {
  startDemo(mode);
} else {
  initAuth().catch((err) => {
    gate.disable(`The dashboard failed to start. ${errorMessage(err, "Sign-in")}`);
  });
}
