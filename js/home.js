// Landing page: renders the project index from projects.json.
import { $, el, clear, str, arr, obj, monthLabel, fetchJson, safeHref } from "./dom.js";

const STATUS = new Set(["active", "completed", "planned"]);

function normalise(raw) {
  return arr(raw).map((p) => {
    const o = obj(p);
    const status = STATUS.has(str(o.status)) ? str(o.status) : "planned";
    const n = Number(o.number);
    return {
      id: str(o.id).trim(),
      number: Number.isInteger(n) && n > 0 ? n : null,
      title: str(o.title).trim() || "(untitled project)",
      summary: str(o.summary).trim(),
      status,
      started: str(o.started).trim(),
      fields: arr(o.fields).map((f) => str(f).trim()).filter(Boolean),
      page: safeHref(o.page),
      contributors: arr(o.contributors).map((c) => str(c).trim()).filter(Boolean),
    };
  }).sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9));
}

function metaRow(label, value, cls) {
  const d = el("div");
  d.append(el("dt", null, label));
  const dd = el("dd", cls);
  if (value instanceof Node) dd.appendChild(value); else dd.textContent = value;
  d.appendChild(dd);
  return d;
}

function card(p) {
  const li = el("li", "project");
  li.appendChild(el("div", "project-num", p.number != null ? String(p.number).padStart(2, "0") : "––"));

  const body = el("div", "project-body");
  const h = el("h3", "project-title");
  if (p.page) {
    const a = el("a", null, p.title);
    a.href = p.page;
    h.appendChild(a);
  } else {
    h.textContent = p.title;
  }
  body.appendChild(h);
  if (p.summary) body.appendChild(el("p", "project-summary", p.summary));
  if (p.fields.length) {
    const tags = el("ul", "tags");
    tags.setAttribute("aria-label", "Fields");
    for (const f of p.fields) tags.appendChild(el("li", "tag", f));
    body.appendChild(tags);
  }
  li.appendChild(body);

  const meta = el("dl", "project-meta");
  meta.appendChild(metaRow("Status", el("span", `status status-${p.status}`, p.status)));
  meta.appendChild(metaRow("Started", p.started ? monthLabel(p.started) : "–"));
  meta.appendChild(metaRow("Contributors", p.contributors.length ? String(p.contributors.length) : "–"));
  const linkWrap = el("div", "project-linkrow");
  if (p.page) {
    const a = el("a", "project-link", "Project page →");
    a.href = p.page;
    a.setAttribute("aria-label", `Project page: ${p.title}`);
    linkWrap.appendChild(a);
  } else {
    linkWrap.appendChild(el("span", "project-link is-off", "Page coming"));
  }
  const wrap = el("div", "project-side");
  wrap.append(meta, linkWrap);
  li.appendChild(wrap);
  return li;
}

async function main() {
  const list = $("project-list");
  const state = $("project-state");
  try {
    const projects = normalise(await fetchJson("projects.json"));
    clear(list);
    for (const p of projects) list.appendChild(card(p));
    state.textContent = projects.length ? "" : "No projects listed yet.";
    state.hidden = projects.length > 0;
    const count = $("project-count");
    if (count) count.textContent = `${projects.length} ${projects.length === 1 ? "entry" : "entries"}`;
  } catch (err) {
    state.hidden = false;
    state.classList.add("is-error");
    state.textContent = `Could not load the project list (${err.message}).`;
  }
}

main();
