// Access gate shared by every project page: sign-in with a JAR Corporate
// account, session restore, per-project access check, access request, and the
// admin panel. The page decides what "access" unlocks through two callbacks:
//
//   onAccess({ client, user })  the signed-in user has access to `project`
//   onReset()                   access state ended or is unknown again (signed
//                               out, other user, sign-in disabled, demo start);
//                               must be idempotent, it can run several times
//
// Element ids the page must provide (one gate per page):
//   app-status, session, session-label, sign-out,
//   signin, signin-form, signin-email, signin-password, signin-submit, signin-msg,
//   request, request-status, request-form, request-message, request-count,
//   request-submit, request-msg, gate-retry-row, gate-retry,
//   and the admin panel ids listed in admin.js.
//
// The Supabase client is imported dynamically so that a failure to load it
// never breaks the public parts of a page.
import { $, str, arr, obj, toDate, stamp } from "../dom.js";
import { errorMessage } from "../errors.js";
import { createAdmin } from "./admin.js";
import { supabaseAdminAdapter } from "./adapters.js";

const MESSAGE_MAX = 500;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createAccessGate({ project, onAccess, onReset }) {
  if (!project || typeof project !== "string") throw new Error("createAccessGate needs a project id");
  if (typeof onAccess !== "function" || typeof onReset !== "function") {
    throw new Error("createAccessGate needs onAccess and onReset callbacks");
  }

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
  const missing = Object.entries(ui).filter(([, n]) => !n).map(([k]) => k);
  if (missing.length) throw new Error(`Access gate markup incomplete: ${missing.join(", ")}`);

  let sb = null;
  let admin = null; // created by start() or startDemo(), depending on the mode
  let wired = false;
  const gate = { key: undefined, user: null, token: 0, access: false };

  const setText = (node, text, kind) => {
    node.textContent = text || "";
    node.classList.toggle("is-error", kind === "error");
    node.classList.toggle("is-ok", kind === "ok");
  };
  const setStatus = (text) => { ui.status.textContent = text || ""; };

  function hidePanels() {
    ui.signin.hidden = true;
    ui.request.hidden = true;
    ui.session.hidden = true;
    onReset();
    if (admin) admin.hide();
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
        sb.rpc("research_has_access", { p_project: project }),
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
      onAccess({ client: sb, user: gate.user });
    } else {
      await loadOwnRequest();
    }
    if (my === gate.token && isAdmin && admin) admin.show();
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
        .eq("project_id", project)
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
        const { error } = await sb.rpc("research_request_access", { p_project: project, p_message: message || null });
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

  /** Shows the sign-in form disabled with an error, e.g. when the library failed to load. */
  function disable(message) {
    hidePanels();
    ui.signin.hidden = false;
    ui.signinEmail.disabled = true;
    ui.signinPassword.disabled = true;
    ui.signinSubmit.disabled = true;
    setText(ui.signinMsg, message, "error");
    setStatus("");
  }

  /** Real mode: load supabase-js, restore the session and follow auth changes. */
  async function start() {
    if (wired) throw new Error("access gate already started");
    wired = true;
    admin = createAdmin({ demo: false, describeError: errorMessage, adapter: supabaseAdminAdapter(() => sb, project) });
    wireSignin();
    wireRequest();
    let getClient;
    try {
      ({ getClient } = await import("../supabase.js"));
    } catch {
      disable("Could not load the sign-in library. Reload the page to try again.");
      return;
    }
    try {
      sb = getClient();
    } catch {
      disable("Sign-in is not configured on this site.");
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
  }

  /**
   * Local demo mode (the page checks demoMode() first): skips sign-in, shows
   * `label` in the session bar and, with `adminAdapter`, the admin panel on
   * fake data. The page then shows its own demo content.
   */
  function startDemo({ label, adminAdapter }) {
    if (wired) throw new Error("access gate already started");
    wired = true;
    if (adminAdapter) admin = createAdmin({ demo: true, describeError: errorMessage, adapter: adminAdapter });
    hidePanels();
    ui.session.hidden = false;
    ui.signOut.hidden = true;
    ui.sessionLabel.textContent = label || "Demo mode. Sign-in is skipped.";
    setStatus("");
    if (admin) admin.show();
  }

  return {
    start,
    startDemo,
    disable,
    /** The supabase-js client once start() has loaded it, else null. */
    client: () => sb,
    user: () => gate.user,
    hasAccess: () => Boolean(gate.user && gate.access),
    /** Increments on every session change; compare to drop stale async results. */
    token: () => gate.token,
  };
}
