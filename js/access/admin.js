// Access-management panel for admins, shared by every project page. Works
// against an adapter so the same UI runs on Supabase RPCs (see
// supabaseAdminAdapter in adapters.js) or, in local demo mode, on fake
// in-memory data:
//   adapter.overview()              → { members: [...], requests: [...] }
//   adapter.decide(requestId, "approved" | "rejected")
//   adapter.revoke(userId)
// Every name, email and message is user-supplied: textContent only.
import { $, el, clear, str, arr, obj, toDate, stamp } from "../dom.js";

const REQ_STATUS = new Set(["pending", "approved", "rejected"]);

function normalise(raw) {
  const o = obj(raw);
  const members = arr(o.members).map((m) => {
    const x = obj(m);
    return {
      userId: str(x.user_id),
      email: str(x.email).slice(0, 254),
      name: str(x.full_name).trim().slice(0, 120),
      org: str(x.organization).trim().slice(0, 120),
      granted: toDate(x.granted_at),
    };
  }).filter((m) => m.userId);
  const requests = arr(o.requests).map((r) => {
    const x = obj(r);
    return {
      id: str(x.id),
      userId: str(x.user_id),
      email: str(x.email).slice(0, 254),
      name: str(x.full_name).trim().slice(0, 120),
      org: str(x.organization).trim().slice(0, 120),
      message: str(x.message).trim().slice(0, 500),
      status: REQ_STATUS.has(str(x.status)) ? str(x.status) : "pending",
      created: toDate(x.created_at),
      decided: toDate(x.decided_at),
    };
  }).filter((r) => r.id);
  // Pending first (oldest first, so nobody waits forever), then decided (newest first).
  requests.sort((a, b) => {
    const pa = a.status === "pending" ? 0 : 1;
    const pb = b.status === "pending" ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const ta = (a.status === "pending" ? a.created : a.decided || a.created)?.getTime() ?? 0;
    const tb = (b.status === "pending" ? b.created : b.decided || b.created)?.getTime() ?? 0;
    return pa === 0 ? ta - tb : tb - ta;
  });
  members.sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
  return { members, requests };
}

function personCell(p) {
  const td = el("td");
  td.appendChild(el("span", "who-name", p.name || p.email || "(unknown)"));
  if (p.name && p.email) td.appendChild(el("span", "who-sub", p.email));
  return td;
}

export function createAdmin({ adapter, describeError, demo }) {
  const ui = {
    root: $("admin"),
    msg: $("admin-msg"),
    reqBody: $("req-body"),
    memberBody: $("member-body"),
    membersHeading: $("members-heading"),
    refresh: $("admin-refresh"),
    demoBadge: $("admin-demo"),
  };
  let busy = false;
  let confirming = null; // user id awaiting revoke confirmation
  let data = { members: [], requests: [] };

  function setMsg(text, kind) {
    ui.msg.textContent = text || "";
    ui.msg.classList.toggle("is-error", kind === "error");
    ui.msg.classList.toggle("is-ok", kind === "ok");
  }

  function setBusy(on) {
    busy = on;
    for (const b of ui.root.querySelectorAll("button")) b.disabled = on;
  }

  function emptyRow(cols, text) {
    const tr = el("tr", "empty-row");
    const td = el("td", null, text);
    td.colSpan = cols;
    tr.appendChild(td);
    return tr;
  }

  function render() {
    clear(ui.reqBody);
    clear(ui.memberBody);
    if (!data.requests.length) ui.reqBody.appendChild(emptyRow(5, "No requests yet."));
    for (const r of data.requests) {
      const tr = el("tr");
      const tdTime = el("td", "t-time", stamp(r.created));
      if (r.decided) tdTime.title = `Decided ${stamp(r.decided)}`;
      const tdPerson = personCell(r);
      if (r.org) tdPerson.appendChild(el("span", "who-sub", r.org));
      const tdMsg = el("td", "req-msg", r.message || "–");
      const tdStatus = el("td");
      tdStatus.appendChild(el("span", `pill pill-${r.status}`, r.status));
      const tdAct = el("td");
      const actions = el("div", "actions");
      if (r.status === "pending") {
        const approve = el("button", "btn btn-sm", "Approve");
        approve.type = "button";
        approve.setAttribute("aria-label", `Approve request from ${r.name || r.email}`);
        approve.addEventListener("click", () => decide(r, "approved"));
        const reject = el("button", "btn btn-sm btn-ghost", "Reject");
        reject.type = "button";
        reject.setAttribute("aria-label", `Reject request from ${r.name || r.email}`);
        reject.addEventListener("click", () => decide(r, "rejected"));
        actions.append(approve, reject);
      } else {
        actions.appendChild(el("span", "t-time", r.decided ? `decided ${stamp(r.decided)}` : "decided"));
      }
      tdAct.appendChild(actions);
      tr.append(tdTime, tdPerson, tdMsg, tdStatus, tdAct);
      ui.reqBody.appendChild(tr);
    }

    ui.membersHeading.textContent = `Members (${data.members.length})`;
    if (!data.members.length) ui.memberBody.appendChild(emptyRow(4, "Nobody has access yet."));
    for (const m of data.members) {
      const tr = el("tr");
      tr.appendChild(el("td", "t-time", stamp(m.granted)));
      tr.appendChild(personCell(m));
      tr.appendChild(el("td", null, m.org || "–"));
      const tdAct = el("td");
      const actions = el("div", "actions");
      if (confirming === m.userId) {
        actions.appendChild(el("span", "confirm-q", `Revoke access for ${m.name || m.email}?`));
        const yes = el("button", "btn btn-sm btn-danger", "Confirm revoke");
        yes.type = "button";
        yes.addEventListener("click", () => revoke(m));
        const no = el("button", "btn btn-sm btn-ghost", "Cancel");
        no.type = "button";
        no.addEventListener("click", () => { confirming = null; render(); focusRevoke(m.userId); });
        actions.append(yes, no);
        requestAnimationFrame(() => yes.focus());
      } else {
        const rv = el("button", "btn btn-sm btn-ghost", "Revoke");
        rv.type = "button";
        rv.dataset.revoke = m.userId;
        rv.setAttribute("aria-label", `Revoke access for ${m.name || m.email}`);
        rv.addEventListener("click", () => { confirming = m.userId; render(); });
        actions.appendChild(rv);
      }
      tdAct.appendChild(actions);
      tr.appendChild(tdAct);
      ui.memberBody.appendChild(tr);
    }
    if (busy) setBusy(true);
  }

  function focusRevoke(userId) {
    const b = [...ui.memberBody.querySelectorAll("button[data-revoke]")].find((x) => x.dataset.revoke === userId);
    if (b) b.focus();
  }

  async function load(note) {
    if (busy) return;
    setBusy(true);
    if (!note) setMsg("Loading access data…");
    try {
      data = normalise(await adapter.overview());
      confirming = null;
      setBusy(false);
      render();
      setMsg(note ? note.text : "", note ? note.kind : null);
    } catch (err) {
      setBusy(false);
      render();
      setMsg(`Could not load access data. ${describeError(err, "Access management")}`, "error");
    }
  }

  async function decide(r, decision) {
    if (busy) return;
    setBusy(true);
    setMsg(decision === "approved" ? "Approving…" : "Rejecting…");
    try {
      await adapter.decide(r.id, decision);
      setBusy(false);
      await load({ text: `${decision === "approved" ? "Approved" : "Rejected"}: ${r.name || r.email}.`, kind: "ok" });
    } catch (err) {
      setBusy(false);
      setMsg(`Could not save the decision. ${describeError(err, "Access management")}`, "error");
    }
  }

  async function revoke(m) {
    if (busy) return;
    setBusy(true);
    setMsg("Revoking…");
    try {
      await adapter.revoke(m.userId);
      setBusy(false);
      await load({ text: `Access revoked: ${m.name || m.email}.`, kind: "ok" });
    } catch (err) {
      setBusy(false);
      confirming = null;
      render();
      setMsg(`Could not revoke access. ${describeError(err, "Access management")}`, "error");
    }
  }

  ui.refresh.addEventListener("click", () => load());

  return {
    show() {
      ui.root.hidden = false;
      ui.demoBadge.hidden = !demo;
      load();
    },
    hide() {
      ui.root.hidden = true;
      data = { members: [], requests: [] };
      confirming = null;
      clear(ui.reqBody);
      clear(ui.memberBody);
      setMsg("");
    },
  };
}
