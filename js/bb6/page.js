// BB(6) project page: results list, copy button, and the access-controlled
// live dashboard (sign-in → access check → request access | dashboard [+ admin]).
//
// The Supabase client is imported dynamically so that a failure to load it
// never breaks the public parts of the page (results, guide, copy button).
import { demoMode } from "../config.js";
import { $, el, clear, str, arr, obj, toDate, stamp, fetchJson, safeHref } from "../dom.js";
import { errorMessage } from "../errors.js";
import { createDashboard, normalise, isEmpty, rebase } from "./dashboard.js";
import { createAdmin } from "./admin.js";

const PROJECT = "bb6";
const POLL_MS = 30_000;
const MESSAGE_MAX = 500;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ui = {
  status: $("app-status"),
  session: $("session"),
  sessionLabel: $("session-label"),
  signOut: $("sign-out"),
  signin: $("signin"),
  signinForm: $("signin-form"),
  signinEmail: $("signin-email"),
  signinPassword: $("signin-password"),
  signinSubmit: $("signin-submit"),
  signinMsg: $("signin-msg"),
  request: $("request"),
  requestStatus: $("request-status"),
  requestForm: $("request-form"),
  requestMessage: $("request-message"),
  requestCount: $("request-count"),
  requestSubmit: $("request-submit"),
  requestMsg: $("request-msg"),
  retryRow: $("gate-retry-row"),
  retry: $("gate-retry"),
};

const setText = (node, text, kind) => {
  node.textContent = text || "";
  node.classList.toggle("is-error", kind === "error");
  node.classList.toggle("is-ok", kind === "ok");
};
const setStatus = (text) => { ui.status.textContent = text || ""; };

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
    $("results-count").textContent = `${items.length} ${items.length === 1 ? "entry" : "entries"}`;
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
/* Dashboard gate                                                          */
/* ====================================================================== */

let sb = null;
const gate = { key: undefined, user: null, token: 0, timer: null, loading: false, access: false };
const mode = demoMode();
const dashboard = createDashboard({ onRetry: () => (mode ? loadDemo() : loadSnapshot()) });
// Created once per page; in demo mode it runs on fake data instead of Supabase RPCs.
const admin = mode === "admin"
  ? createAdmin({ demo: true, describeError: errorMessage, adapter: fakeAdapter() })
  : createAdmin({
  demo: false,
  describeError: errorMessage,
  adapter: {
    async overview() {
      const { data, error } = await sb.rpc("research_admin_overview", { p_project: PROJECT });
      if (error) throw error;
      return data;
    },
    async decide(id, decision) {
      const { error } = await sb.rpc("research_decide_request", { p_request_id: id, p_decision: decision });
      if (error) throw error;
    },
    async revoke(userId) {
      const { error } = await sb.rpc("research_revoke_access", { p_user_id: userId, p_project: PROJECT });
      if (error) throw error;
    },
  },
});

function hidePanels() {
  ui.signin.hidden = true;
  ui.request.hidden = true;
  ui.session.hidden = true;
  dashboard.show(false);
  admin.hide();
}

function stopPolling() {
  if (gate.timer) clearInterval(gate.timer);
  gate.timer = null;
}

function startPolling() {
  stopPolling();
  loadSnapshot();
  gate.timer = setInterval(loadSnapshot, POLL_MS);
}

async function loadSnapshot() {
  if (!sb || !gate.user || !gate.access || gate.loading) return;
  gate.loading = true;
  const my = gate.token;
  if (!dashboard.hasData) dashboard.status("loading", "Loading snapshot…");
  try {
    const { data, error } = await sb
      .from("research_snapshots")
      .select("data,updated_at")
      .eq("project_id", PROJECT)
      .maybeSingle();
    if (my !== gate.token) return;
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
    if (my !== gate.token) return;
    const m = errorMessage(err, "The dashboard");
    if (dashboard.hasData) {
      dashboard.status("error", `Refresh failed: ${m} Showing the last snapshot; retrying every 30 s.`, true);
      dashboard.tick();
    } else {
      dashboard.status("error", `Could not load the dashboard. ${m}`, true);
    }
  } finally {
    gate.loading = false;
  }
}

function showSignedOut() {
  hidePanels();
  ui.signin.hidden = false;
  ui.signinEmail.disabled = false;
  ui.signinPassword.disabled = false;
  ui.signinSubmit.disabled = false;
}

function showGateError(text) {
  ui.request.hidden = false;
  ui.requestStatus.hidden = true;
  ui.requestForm.hidden = true;
  setText(ui.requestMsg, text, "error");
  ui.retryRow.hidden = false;
}

async function checkAccess() {
  const my = gate.token;
  ui.retryRow.hidden = true;
  setText(ui.requestMsg, "");
  setStatus("Checking access…");
  let access = false;
  let isAdmin = false;
  try {
    const [a, ad] = await Promise.all([
      sb.rpc("research_has_access", { p_project: PROJECT }),
      sb.rpc("is_admin").then((r) => r, (e) => ({ error: e })),
    ]);
    if (my !== gate.token) return;
    if (a.error) throw a.error;
    access = a.data === true;
    isAdmin = !ad.error && ad.data === true;
  } catch (err) {
    if (my !== gate.token) return;
    setStatus("");
    showGateError(`Could not check your access. ${errorMessage(err, "Access control")}`);
    return;
  }
  setStatus("");
  gate.access = access;
  if (access) {
    ui.request.hidden = true;
    dashboard.show(true);
    startPolling();
  } else {
    await loadOwnRequest();
  }
  if (my === gate.token && isAdmin) admin.show();
}

async function loadOwnRequest(note) {
  const my = gate.token;
  ui.request.hidden = false;
  ui.retryRow.hidden = true;
  ui.requestForm.hidden = true;
  ui.requestStatus.hidden = false;
  ui.requestStatus.className = "req-status";
  ui.requestStatus.textContent = "Loading your request status…";
  try {
    const { data, error } = await sb
      .from("research_access_requests")
      .select("id,status,created_at,decided_at")
      .eq("project_id", PROJECT)
      .order("created_at", { ascending: false })
      .limit(1);
    if (my !== gate.token) return;
    if (error) throw error;
    const r = arr(data)[0] ? obj(arr(data)[0]) : null;
    const status = r ? str(r.status) : "";
    const created = r ? toDate(r.created_at) : null;
    const decided = r ? toDate(r.decided_at) : null;
    if (!r) {
      ui.requestStatus.hidden = true;
      ui.requestForm.hidden = false;
    } else if (status === "pending") {
      ui.requestStatus.classList.add("is-pending");
      ui.requestStatus.textContent = `Request pending since ${stamp(created)}. An administrator will decide it; reload this page later.`;
    } else if (status === "rejected") {
      ui.requestStatus.classList.add("is-rejected");
      ui.requestStatus.textContent = `Your request of ${stamp(created)} was rejected${decided ? ` on ${stamp(decided)}` : ""}. You can send a new request with more context.`;
      ui.requestForm.hidden = false;
    } else {
      // Approved earlier but no access now (revoked), or an unknown status.
      ui.requestStatus.textContent = status === "approved"
        ? `Your request of ${stamp(created)} was approved, but access is no longer active. You can request access again.`
        : "Your last request has an unknown status. You can send a new request.";
      ui.requestForm.hidden = false;
    }
    setText(ui.requestMsg, note ? note.text : "", note ? note.kind : null);
  } catch (err) {
    if (my !== gate.token) return;
    ui.requestStatus.hidden = true;
    showGateError(`Could not load your request status. ${errorMessage(err, "Access requests")}`);
  }
}

function updateCount() {
  const n = ui.requestMessage.value.length;
  ui.requestCount.textContent = `${n} / ${MESSAGE_MAX}`;
  ui.requestCount.classList.toggle("is-over", n > MESSAGE_MAX);
}

function wireRequest() {
  ui.requestMessage.addEventListener("input", updateCount);
  ui.requestForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!sb || !gate.user) return;
    const message = ui.requestMessage.value.trim();
    if (message.length > MESSAGE_MAX) {
      setText(ui.requestMsg, `The message is too long (max. ${MESSAGE_MAX} characters).`, "error");
      ui.requestMessage.focus();
      return;
    }
    const my = gate.token;
    ui.requestSubmit.disabled = true;
    setText(ui.requestMsg, "Sending request…");
    try {
      const { error } = await sb.rpc("research_request_access", { p_project: PROJECT, p_message: message || null });
      if (my !== gate.token) return;
      if (error) throw error;
      ui.requestMessage.value = "";
      updateCount();
      await loadOwnRequest({ text: "Request sent.", kind: "ok" });
    } catch (err) {
      if (my !== gate.token) return;
      setText(ui.requestMsg, `Could not send the request. ${errorMessage(err, "Access requests")}`, "error");
    } finally {
      ui.requestSubmit.disabled = false;
    }
  });
  ui.retry.addEventListener("click", () => { if (gate.user) checkAccess(); });
}

/** Central transition: called with the current user (or null) whenever the session may have changed. */
function onSession(user) {
  const key = user ? str(user.id) : "anon";
  if (key === gate.key) return; // token refresh or duplicate event: nothing to do
  gate.key = key;
  gate.user = user || null;
  gate.access = false;
  gate.token += 1;
  stopPolling();
  dashboard.clearData();
  dashboard.status(null);
  hidePanels();
  if (!user) {
    setStatus("");
    showSignedOut();
    return;
  }
  ui.session.hidden = false;
  ui.signOut.hidden = false;
  ui.sessionLabel.textContent = user.email ? `Signed in as ${user.email}` : "Signed in";
  checkAccess();
}

function wireSignin() {
  ui.signinForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!sb) return;
    const email = ui.signinEmail.value.trim();
    const password = ui.signinPassword.value;
    if (!EMAIL_RE.test(email)) {
      setText(ui.signinMsg, "Enter a valid email address.", "error");
      ui.signinEmail.focus();
      return;
    }
    if (!password) {
      setText(ui.signinMsg, "Enter your password.", "error");
      ui.signinPassword.focus();
      return;
    }
    ui.signinSubmit.disabled = true;
    setText(ui.signinMsg, "Signing in…");
    try {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) {
        setText(ui.signinMsg, errorMessage(error, "Sign-in"), "error");
        ui.signinPassword.focus();
        return;
      }
      ui.signinPassword.value = "";
      setText(ui.signinMsg, "");
      onSession(data && data.user ? data.user : null);
    } catch (err) {
      setText(ui.signinMsg, errorMessage(err, "Sign-in"), "error");
    } finally {
      ui.signinSubmit.disabled = false;
    }
  });

  ui.signOut.addEventListener("click", async () => {
    if (!sb) return;
    ui.signOut.disabled = true;
    try {
      // Local scope: ends the session on this site only, not on jar-medical.tech.
      const { error } = await sb.auth.signOut({ scope: "local" });
      setStatus(error ? `Signed out on this device (${errorMessage(error, "Sign-out")})` : "Signed out.");
    } catch (err) {
      setStatus(`Signed out on this device (${errorMessage(err, "Sign-out")})`);
    } finally {
      ui.signOut.disabled = false;
    }
    onSession(null);
  });
}

function disableSignin(message) {
  hidePanels();
  ui.signin.hidden = false;
  ui.signinEmail.disabled = true;
  ui.signinPassword.disabled = true;
  ui.signinSubmit.disabled = true;
  setText(ui.signinMsg, message, "error");
  setStatus("");
}

async function initAuth() {
  wireSignin();
  wireRequest();
  let getClient;
  try {
    ({ getClient } = await import("../supabase.js"));
  } catch {
    disableSignin("Could not load the sign-in library. Reload the page to try again.");
    return;
  }
  try {
    sb = getClient();
  } catch {
    disableSignin("Sign-in is not configured on this site.");
    return;
  }
  sb.auth.onAuthStateChange((_event, session) => {
    // Deferred: supabase-js advises against awaiting other client calls inside this callback.
    setTimeout(() => onSession(session && session.user ? session.user : null), 0);
  });
  try {
    const { data, error } = await sb.auth.getSession();
    if (error) throw error;
    onSession(data && data.session ? data.session.user : null);
  } catch (err) {
    onSession(null);
    setText(ui.signinMsg, `Could not restore your session. ${errorMessage(err, "Sign-in")}`, "error");
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && gate.user && gate.access) loadSnapshot();
  });
  window.addEventListener("focus", () => { if (gate.user && gate.access) loadSnapshot(); });
}

/* ====================================================================== */
/* Local demo mode (localhost only)                                        */
/* ====================================================================== */

function fakeAdapter() {
  const iso = (minAgo) => new Date(Date.now() - minAgo * 60_000).toISOString();
  const db = {
    members: [
      { user_id: "u-1", email: "member.one@example.invalid", full_name: "Demo Member One", organization: "J.A.R. Medical", granted_at: iso(60 * 24 * 6) },
      { user_id: "u-2", email: "member.two@example.invalid", full_name: "Demo Member Two", organization: "Example University", granted_at: iso(60 * 24 * 2) },
      { user_id: "u-3", email: "no-name@example.invalid", full_name: "", organization: "", granted_at: iso(60 * 5) },
    ],
    requests: [
      { id: "r-1", user_id: "u-4", email: "applicant.a@example.invalid", full_name: "Demo Applicant A", organization: "Example Lab", message: "I run a worker agent with spare capacity and would like to contribute to the holdout list.", status: "pending", created_at: iso(60 * 3), decided_at: null },
      { id: "r-2", user_id: "u-5", email: "applicant.b@example.invalid", full_name: "Demo Applicant B", organization: "", message: "", status: "pending", created_at: iso(40), decided_at: null },
      { id: "r-3", user_id: "u-2", email: "member.two@example.invalid", full_name: "Demo Member Two", organization: "Example University", message: "Interested in the Rocq side.", status: "approved", created_at: iso(60 * 24 * 3), decided_at: iso(60 * 24 * 2) },
      { id: "r-4", user_id: "u-6", email: "applicant.c@example.invalid", full_name: "Demo Applicant C", organization: "Example Corp", message: "A very long message to check wrapping: " + "lorem ipsum ".repeat(30).trim(), status: "rejected", created_at: iso(60 * 24 * 4), decided_at: iso(60 * 24 * 3) },
    ],
  };
  const wait = () => new Promise((r) => setTimeout(r, 250));
  return {
    async overview() { await wait(); return JSON.parse(JSON.stringify(db)); },
    async decide(id, decision) {
      await wait();
      const r = db.requests.find((x) => x.id === id);
      if (!r || r.status !== "pending") throw { code: "22023", message: "invalid-input" };
      r.status = decision;
      r.decided_at = new Date().toISOString();
      if (decision === "approved" && !db.members.some((m) => m.user_id === r.user_id)) {
        db.members.push({ user_id: r.user_id, email: r.email, full_name: r.full_name, organization: r.organization, granted_at: r.decided_at });
      }
    },
    async revoke(userId) {
      await wait();
      db.members = db.members.filter((m) => m.user_id !== userId);
    },
  };
}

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
  hidePanels();
  ui.session.hidden = false;
  ui.signOut.hidden = true;
  ui.sessionLabel.textContent = mode === "admin"
    ? "Demo mode (admin): sample data from fixture.json and fake access requests. Sign-in is skipped."
    : "Demo mode: sample data from fixture.json. Sign-in is skipped.";
  setStatus("");
  dashboard.setDemo(true);
  dashboard.show(true);
  loadDemo();
  setInterval(() => dashboard.tick(), POLL_MS);
  if (mode === "admin") admin.show();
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
    disableSignin(`The dashboard failed to start. ${errorMessage(err, "Sign-in")}`);
  });
}
