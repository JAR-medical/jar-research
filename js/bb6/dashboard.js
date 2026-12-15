// BB(6) live dashboard: normalises an untrusted snapshot and renders the totals
// strip, the token burner, the flow chart (posters → queue → workers) and the task table.
// Ported from the BB6 prototype. All snapshot text is written with textContent.
import { $, el, str, arr, obj, toDate, rel, stamp } from "../dom.js";
import { renderBurner } from "./burner.js";
import { queueUrl, fillQueueUrl } from "./queue-url.js";

const ONLINE_MS = 5 * 60_000;
export const DELAYED_MS = 3 * 60_000;
const MAX_SQUARES = 60;
const PAGE_ROWS = 15;
const SVG_NS = "http://www.w3.org/2000/svg";
const STACK_QUERY = window.matchMedia("(max-width: 759px)");

const num = (v) => (v !== null && v !== "" && Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
const exact = (d) => (d ? stamp(d) : "unknown");
/** Non-negative integer, or null when the field is absent or not a number (older snapshots). */
const maybeCount = (v) => (v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : null);

function svgEl(tag, attrs) {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
  return n;
}
function clearChildren(node, keepFirst) {
  while (node.childNodes.length > (keepFirst ? 1 : 0)) node.removeChild(node.lastChild);
}

/* ---------- normalising untrusted snapshot data ---------- */

const STATUSES = new Set(["available", "claimed", "completed", "failed", "cancelled"]);

/** Returns a clean snapshot model, or null if `raw` is not usable at all. */
export function normalise(raw) {
  let d = raw;
  if (typeof d === "string") {
    try { d = JSON.parse(d); } catch { return null; }
  }
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  const nodes = [];
  const seen = new Set();
  for (const n of arr(d.nodes)) {
    const o = obj(n);
    const name = str(o.name).trim().slice(0, 80);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    nodes.push({
      name,
      kind: str(o.kind).trim().toLowerCase().slice(0, 24),
      roles: arr(o.roles).map((r) => str(r).toLowerCase()),
      onlineFlag: o.online === true,
      lastSeen: toDate(o.last_seen),
      hasLastSeen: "last_seen" in o && o.last_seen != null,
      subagents: Math.floor(num(o.subagents_active)),
      activity: str(o.activity).trim().slice(0, 200),
      posted: num(o.tasks_posted),
      open: num(o.tasks_open),
      holding: num(o.tasks_holding),
      completed: num(o.tasks_completed),
      failed: num(o.tasks_failed),
      tokensPerMinute: maybeCount(o.tokens_per_minute),
      tokensTotal: maybeCount(o.tokens_total),
    });
  }
  const tasks = arr(d.tasks).map((t) => {
    const o = obj(t);
    const status = STATUSES.has(str(o.status)) ? str(o.status) : "unknown";
    return {
      id: str(o.id).slice(0, 32),
      title: str(o.title).trim().slice(0, 300) || "(untitled)",
      status,
      priority: num(o.priority),
      poster: str(o.poster).trim().slice(0, 80),
      worker: str(o.worker).trim().slice(0, 80),
      created: toDate(o.created_at),
      claimed: toDate(o.claimed_at),
      finished: toDate(o.finished_at),
    };
  });
  for (const t of tasks) t.last = t.finished || t.claimed || t.created;
  tasks.sort((a, b) => (b.last ? b.last.getTime() : 0) - (a.last ? a.last.getTime() : 0));
  const edges = arr(d.edges).map((e) => {
    const o = obj(e);
    return { from: str(o.from).trim(), to: str(o.to).trim(), completed: num(o.completed), failed: num(o.failed), inProgress: num(o.in_progress) };
  }).filter((e) => e.from && e.to);
  const q = obj(d.queue);
  const tot = obj(d.totals);
  return {
    generatedAt: toDate(d.generated_at),
    windowHours: num(d.window_hours) || null,
    queue: { name: str(q.name).trim().slice(0, 80) || "queue", version: str(q.version).trim().slice(0, 24), online: q.online === true, url: queueUrl(q.url) },
    nodes,
    tasks,
    edges,
    totals: {
      available: "available" in tot ? num(tot.available) : tasks.filter((t) => t.status === "available").length,
      claimed: "claimed" in tot ? num(tot.claimed) : tasks.filter((t) => t.status === "claimed").length,
      completed_24h: num(tot.completed_24h),
      failed_24h: num(tot.failed_24h),
      subagents_active: "subagents_active" in tot ? num(tot.subagents_active) : nodes.reduce((s, n) => s + n.subagents, 0),
      tokens_per_minute: maybeCount(tot.tokens_per_minute),
      tokens_total: maybeCount(tot.tokens_total),
      token_reporters: maybeCount(tot.token_reporters),
    },
  };
}

/** True if a normalised snapshot carries nothing worth drawing. */
export function isEmpty(d) {
  return !d || (!d.nodes.length && !d.tasks.length && !d.edges.length && !d.generatedAt);
}

/** Shift every timestamp in a raw fixture so generated_at is "now" (demo only). */
export function rebase(raw) {
  const g = toDate(raw && raw.generated_at);
  if (!g) return raw;
  const shift = Date.now() - g.getTime();
  const walk = (o) => {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      if ((k.endsWith("_at") || k === "last_seen") && typeof v === "string") {
        const t = toDate(v);
        if (t) o[k] = new Date(t.getTime() + shift).toISOString();
      } else if (v && typeof v === "object") walk(v);
    }
  };
  walk(raw);
  return raw;
}

/* ---------- flow model ---------- */

function buildModel(d) {
  const byName = new Map(d.nodes.map((n) => [n.name, n]));
  const postsSomething = new Set([...d.edges.map((e) => e.from), ...d.tasks.map((t) => t.poster).filter(Boolean)]);
  const worksSomething = new Set([...d.edges.map((e) => e.to), ...d.tasks.map((t) => t.worker).filter(Boolean)]);

  // Nodes referenced only by edges/tasks still get a box.
  for (const name of [...postsSomething, ...worksSomething]) {
    if (!byName.has(name)) {
      byName.set(name, {
        name, kind: "", roles: [], onlineFlag: false, lastSeen: null, hasLastSeen: false,
        subagents: 0, activity: "", posted: 0, open: 0, holding: 0, completed: 0, failed: 0,
      });
    }
  }

  const now = Date.now();
  const nodes = [...byName.values()].map((n) => {
    const isPoster = n.roles.includes("poster") || n.kind === "orchestrator" || n.kind === "poster" || postsSomething.has(n.name);
    const isWorker = n.roles.includes("worker") || n.kind === "worker" || n.kind === "coordinator" || worksSomething.has(n.name);
    const online = n.hasLastSeen ? (n.lastSeen ? now - n.lastSeen.getTime() <= ONLINE_MS : false) : n.onlineFlag;
    const kind = n.kind || (isPoster ? "poster" : "worker");
    return { ...n, isPoster, isWorker: isWorker || !isPoster, online, kindLabel: kind };
  });

  const sum = (list) => list.reduce((a, e) => ({
    completed: a.completed + e.completed, failed: a.failed + e.failed, inProgress: a.inProgress + e.inProgress,
  }), { completed: 0, failed: 0, inProgress: 0 });

  const posters = nodes.filter((n) => n.isPoster).sort((a, b) =>
    (a.kindLabel === "orchestrator" ? 0 : 1) - (b.kindLabel === "orchestrator" ? 0 : 1) || a.name.localeCompare(b.name));
  const workers = nodes.filter((n) => !n.isPoster).sort((a, b) => a.name.localeCompare(b.name));

  const posterEdges = posters.map((n) => ({ side: "in", node: n.name, ...sum(d.edges.filter((e) => e.from === n.name)) }));
  const workerEdges = nodes.filter((n) => n.isWorker && (!n.isPoster || worksSomething.has(n.name) || n.roles.includes("worker")))
    .map((n) => ({ side: "out", node: n.name, leftColumn: n.isPoster, ...sum(d.edges.filter((e) => e.to === n.name)) }));

  // Directed: fedTo.get(p) = workers that took p's tasks; fedBy.get(w) = posters whose tasks w took.
  const fedTo = new Map();
  const fedBy = new Map();
  const add = (m, a, b) => { if (!m.has(a)) m.set(a, new Set()); m.get(a).add(b); };
  for (const e of d.edges) { add(fedTo, e.from, e.to); add(fedBy, e.to, e.from); }

  return { posters, workers, posterEdges, workerEdges, fedTo, fedBy, names: new Set(nodes.map((n) => n.name)) };
}

/* ---------- the dashboard ---------- */

const STATUS_LABEL = { available: "available", claimed: "in progress", completed: "completed", failed: "failed", cancelled: "cancelled", unknown: "unknown" };

export function createDashboard({ onRetry } = {}) {
  const ui = {
    dash: $("dash"),
    demoBadge: $("demo-badge"),
    updated: $("updated"),
    delayed: $("delayed"),
    totals: $("totals"),
    state: $("dash-state"),
    stateText: $("dash-state-text"),
    retry: $("retry"),
    flowFigure: $("flow-figure"),
    burnerFigure: $("burner-figure"),
    burner: $("burner"),
    stage: $("flow"),
    svg: $("flow-edges"),
    colPosters: $("col-posters"),
    colQueue: $("col-queue"),
    colWorkers: $("col-workers"),
    taskBody: $("task-body"),
    taskEmpty: $("task-empty"),
    taskNote: $("task-filter-note"),
    showMore: $("show-more"),
  };
  const state = { data: null, model: null, selected: null, hover: null, rows: PAGE_ROWS, demo: false };

  /* ----- meta + totals ----- */
  function renderMeta(d) {
    ui.demoBadge.hidden = !state.demo;
    const g = d.generatedAt;
    ui.updated.textContent = g ? `Updated ${rel(g)} (${stamp(g)})` : "Update time unknown";
    const delayed = !g || Date.now() - g.getTime() > DELAYED_MS;
    ui.delayed.hidden = !delayed;
    ui.delayed.textContent = g ? `Feed delayed: last snapshot ${rel(g)}` : "Feed delayed: no timestamp";
    for (const dd of ui.totals.querySelectorAll("dd[data-k]")) {
      dd.textContent = String(d.totals[dd.dataset.k] ?? 0);
    }
  }

  /* ----- flow chart ----- */
  function edgeText(e) {
    const first = [`${e.completed} done`];
    if (e.failed) first.push(`${e.failed} failed`);
    return { first: first.join(", "), run: e.inProgress ? `${e.inProgress} running` : "" };
  }

  function subagentGrid(count) {
    const wrap = el("div", "subgrid");
    if (count > 0) {
      const sq = el("div", "squares");
      sq.setAttribute("aria-hidden", "true");
      for (let i = 0; i < Math.min(count, MAX_SQUARES); i++) sq.appendChild(el("i"));
      wrap.appendChild(sq);
      if (count > MAX_SQUARES) wrap.appendChild(el("span", "squares-more", `+${count - MAX_SQUARES}`));
    }
    wrap.appendChild(el("span", "subgrid-label", count === 1 ? "1 subagent" : count ? `${count} subagents` : "no subagents"));
    return wrap;
  }

  function nodeButton(n, model) {
    const b = el("button", "node");
    b.type = "button";
    b.dataset.node = n.name;
    b.setAttribute("aria-pressed", String(state.selected === n.name));

    const top = el("div", "node-top");
    const dot = el("span", `node-dot${n.online ? " on" : ""}`);
    dot.title = n.lastSeen ? `Last seen ${rel(n.lastSeen)} (${exact(n.lastSeen)})` : "Never seen";
    top.append(dot, el("span", "node-name", n.name), el("span", "node-kind", n.kindLabel));
    b.appendChild(top);

    const act = n.activity || (n.online ? "No activity reported" : n.lastSeen ? `Offline, last seen ${rel(n.lastSeen)}` : "Offline");
    const actEl = el("div", "node-activity", act);
    actEl.title = act;
    b.appendChild(actEl);
    b.appendChild(subagentGrid(n.subagents));

    const parts = [];
    if (n.isPoster) parts.push(`posted ${n.posted}`, `open ${n.open}`);
    if (n.isWorker && !n.isPoster) parts.push(`holding ${n.holding}`, `delivered ${n.completed}`);
    else if (n.isPoster) parts.push(`done ${n.completed}`);
    if (n.failed) parts.push(`failed ${n.failed}`);
    const stats = el("div", "node-stats");
    parts.forEach((part, i) => {
      if (i) stats.append(", ");
      stats.appendChild(el("span", "nowrap", part));
    });
    b.appendChild(stats);

    // Edge counts as text inside the box; shown only in the stacked layout where labels on lines don't fit.
    const own = [...model.posterEdges, ...model.workerEdges].filter((e) => e.node === n.name);
    for (const e of own) {
      const t = edgeText(e);
      const prefix = e.side === "in" ? "to queue: " : "from queue: ";
      b.appendChild(el("div", "node-edge-stat", prefix + [t.first, t.run].filter(Boolean).join(", ")));
    }

    const label = [
      n.name, n.kindLabel, n.online ? "online" : "offline",
      `${n.subagents} subagents active`, act,
      ...own.map((e) => { const t = edgeText(e); return `${e.side === "in" ? "to queue" : "from queue"} ${t.first}${t.run ? ", " + t.run : ""}`; }),
    ].join(". ");
    b.setAttribute("aria-label", label);

    b.addEventListener("click", () => selectNode(state.selected === n.name ? null : n.name));
    b.addEventListener("mouseenter", () => { state.hover = n.name; applyHighlight(); });
    b.addEventListener("mouseleave", () => { state.hover = null; applyHighlight(); });
    b.addEventListener("focus", () => { state.hover = n.name; applyHighlight(); });
    b.addEventListener("blur", () => { state.hover = null; applyHighlight(); });
    return b;
  }

  function queueBox(d) {
    const q = el("div", "node node-queue");
    q.dataset.queue = "1";
    const top = el("div", "node-top");
    top.append(el("span", `node-dot${d.queue.online ? " on" : ""}`), el("span", "node-name", d.queue.name), el("span", "node-kind", "queue"));
    q.appendChild(top);
    q.appendChild(el("div", "node-activity", d.queue.online ? "Online" : "Offline"));
    const stats = [`available ${d.totals.available}`, `in progress ${d.totals.claimed}`];
    q.appendChild(el("div", "node-stats", stats.join(", ")));
    if (d.queue.version) q.appendChild(el("div", "node-stats", `v${d.queue.version}${d.windowHours ? `, ${d.windowHours} h window` : ""}`));
    q.setAttribute("role", "img");
    q.setAttribute("aria-label", `Queue ${d.queue.name}, ${d.queue.online ? "online" : "offline"}, ${stats.join(", ")}`);
    return q;
  }

  function renderFlow(d) {
    const model = buildModel(d);
    state.model = model;
    if (state.selected && !model.names.has(state.selected)) state.selected = null;
    const focused = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.node : null;

    clearChildren(ui.colPosters, true);
    clearChildren(ui.colQueue, true);
    clearChildren(ui.colWorkers, true);

    if (!model.posters.length) ui.colPosters.appendChild(el("p", "muted small", "No posters yet."));
    for (const n of model.posters) ui.colPosters.appendChild(nodeButton(n, model));
    ui.colQueue.appendChild(queueBox(d));
    if (!model.workers.length) ui.colWorkers.appendChild(el("p", "muted small", "No dedicated workers yet."));
    for (const n of model.workers) ui.colWorkers.appendChild(nodeButton(n, model));

    if (focused) {
      const again = ui.stage.querySelector(`.node[data-node="${CSS.escape(focused)}"]`);
      if (again) again.focus({ preventScroll: true });
    }
    requestAnimationFrame(drawEdges);
  }

  function rectIn(node, base) {
    const r = node.getBoundingClientRect();
    return { l: r.left - base.left, r: r.right - base.left, t: r.top - base.top, b: r.bottom - base.top, cy: (r.top + r.bottom) / 2 - base.top };
  }
  function spread(i, count, top, bottom) {
    if (count <= 1) return (top + bottom) / 2;
    return top + ((bottom - top) * i) / (count - 1);
  }

  function drawEdges() {
    const model = state.model;
    const svg = ui.svg;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!model || ui.dash.hidden || ui.flowFigure.hidden) return;

    const base = ui.stage.getBoundingClientRect();
    if (!base.width) return;
    svg.setAttribute("viewBox", `0 0 ${base.width} ${base.height}`);
    const queueNode = ui.colQueue.querySelector(".node-queue");
    if (!queueNode) return;
    const q = rectIn(queueNode, base);
    const stacked = STACK_QUERY.matches;
    const maxIn = Math.max(0, ...model.posterEdges.map((e) => e.completed));
    const maxOut = Math.max(0, ...model.workerEdges.map((e) => e.completed));
    const width = (c, max) => (max > 0 ? Math.min(6, Math.max(1, 1 + (5 * c) / max)) : 1);
    const pad = Math.min(18, (q.b - q.t) / 4);
    const boxOf = (name) => {
      const box = ui.stage.querySelector(`.node[data-node="${CSS.escape(name)}"]`);
      return box ? rectIn(box, base) : null;
    };

    // Every edge gets a slot on the queue, ordered by the node's vertical position so lines don't cross.
    const left = [];
    const right = [];
    for (const e of model.posterEdges) { const n = boxOf(e.node); if (n) left.push({ e, n, key: n.cy }); }
    for (const e of model.workerEdges) {
      const n = boxOf(e.node);
      if (!n) continue;
      if (e.leftColumn) left.push({ e, n, key: n.cy + 0.5 });
      else right.push({ e, n, key: n.cy });
    }
    left.sort((x, y) => x.key - y.key);
    right.sort((x, y) => x.key - y.key);

    const items = [];
    if (stacked) {
      // Single column: all edges run in the left gutter. Poster edges enter the queue's upper half,
      // worker edges leave from its lower half.
      const ins = left.filter((it) => it.e.side === "in");
      const outs = [...left.filter((it) => it.e.side === "out"), ...right];
      ins.forEach((it, i) => {
        const y2 = spread(i, ins.length, q.t + pad, q.cy - 4);
        const k = 22 + i * 2;
        items.push({ ...it, d: `M ${it.n.l} ${it.n.cy} C ${it.n.l - k} ${it.n.cy}, ${q.l - k} ${y2}, ${q.l} ${y2}` });
      });
      outs.forEach((it, i) => {
        const y1 = spread(i, outs.length, q.cy + 4, q.b - pad);
        const ny = it.e.leftColumn ? it.n.cy + 10 : it.n.cy;
        const k = 22 + i * 2;
        items.push({ ...it, d: `M ${q.l} ${y1} C ${q.l - k} ${y1}, ${it.n.l - k} ${ny}, ${it.n.l} ${ny}` });
      });
    } else {
      left.forEach((it, i) => {
        const y = spread(i, left.length, q.t + pad, q.b - pad);
        const ny = it.e.side === "in" ? it.n.cy : it.n.cy + 14;
        const dx = (q.l - it.n.r) * 0.55;
        items.push({
          ...it,
          d: it.e.side === "in"
            ? `M ${it.n.r} ${ny} C ${it.n.r + dx} ${ny}, ${q.l - dx} ${y}, ${q.l} ${y}`
            : `M ${q.l} ${y} C ${q.l - dx} ${y}, ${it.n.r + dx} ${ny}, ${it.n.r} ${ny}`,
          label: it.e.side === "in" ? { x: it.n.r + 6, y: ny - 7, anchor: "start", up: true } : { x: it.n.r + 6, y: ny + 15, anchor: "start", up: false },
        });
      });
      right.forEach((it, i) => {
        const y = spread(i, right.length, q.t + pad, q.b - pad);
        const dx = (it.n.l - q.r) * 0.55;
        items.push({
          ...it,
          d: `M ${q.r} ${y} C ${q.r + dx} ${y}, ${it.n.l - dx} ${it.n.cy}, ${it.n.l} ${it.n.cy}`,
          label: { x: it.n.l - 6, y: it.n.cy - 7, anchor: "end", up: true },
        });
      });
    }

    const edgeLayer = svgEl("g");
    const labelLayer = svgEl("g");
    svg.append(edgeLayer, labelLayer);
    for (const it of items) {
      const e = it.e;
      const w = e.side === "in" ? width(e.completed, maxIn) : width(e.completed, maxOut);
      const zero = !e.completed && !e.inProgress && !e.failed;
      const g = svgEl("g", { class: "edge-group" });
      g.dataset.side = e.side;
      g.dataset.node = e.node;
      g.appendChild(svgEl("path", { class: `edge${zero ? " is-zero" : ""}`, d: it.d, "stroke-width": w.toFixed(2) }));
      if (e.inProgress > 0) g.appendChild(svgEl("path", { class: "edge-flow", d: it.d }));
      edgeLayer.appendChild(g);

      if (!it.label || zero) continue;
      // Labels sit in their own top layer on an opaque tag so crossing lines never run through the text.
      const t = edgeText(e);
      const lines = [t.first];
      if (t.run) lines.push(t.run);
      const lg = svgEl("g", { class: "edge-group edge-label-group" });
      lg.dataset.side = e.side;
      lg.dataset.node = e.node;
      const text = svgEl("text", { class: "edge-label", "text-anchor": it.label.anchor });
      const baseY = it.label.up ? it.label.y - 13 * (lines.length - 1) : it.label.y;
      lines.forEach((line, i) => {
        const span = svgEl("tspan", { x: it.label.x, y: baseY + 13 * i });
        if (line === t.run) span.setAttribute("class", "run");
        span.textContent = line;
        text.appendChild(span);
      });
      lg.appendChild(text);
      labelLayer.appendChild(lg);
      try {
        const bb = text.getBBox();
        lg.insertBefore(svgEl("rect", { class: "edge-label-bg", x: bb.x - 3, y: bb.y - 1, width: bb.width + 6, height: bb.height + 2 }), text);
      } catch { /* getBBox can fail while hidden; the label stays readable without its tag */ }
    }
    applyHighlight();
  }

  function activeSet(name) {
    if (!name || !state.model) return null;
    const s = new Set([name]);
    for (const p of state.model.fedTo.get(name) || []) s.add(p);
    for (const p of state.model.fedBy.get(name) || []) s.add(p);
    return s;
  }

  function applyHighlight() {
    const focus = state.hover || state.selected;
    const set = activeSet(focus);
    const model = state.model;
    for (const b of ui.stage.querySelectorAll(".node[data-node]")) {
      b.classList.toggle("is-dim", !!set && !set.has(b.dataset.node));
      b.setAttribute("aria-pressed", String(state.selected === b.dataset.node));
    }
    for (const g of ui.svg.querySelectorAll(".edge-group")) {
      let active = false;
      if (set && model) {
        const node = g.dataset.node;
        const fedTo = model.fedTo.get(focus) || new Set();
        const fedBy = model.fedBy.get(focus) || new Set();
        active = node === focus ||
          (g.dataset.side === "out" && fedTo.has(node)) ||
          (g.dataset.side === "in" && fedBy.has(node));
      }
      g.classList.toggle("is-active", active);
      g.classList.toggle("is-dim", !!set && !active);
    }
  }

  function selectNode(name) {
    state.selected = name;
    state.rows = PAGE_ROWS;
    applyHighlight();
    renderTasks(state.data);
  }

  /* ----- tasks ----- */
  function renderTasks(d) {
    clearChildren(ui.taskBody);
    if (!d) return;
    const sel = state.selected;
    const list = sel ? d.tasks.filter((t) => t.poster === sel || t.worker === sel) : d.tasks;
    ui.taskNote.textContent = "";
    if (sel) {
      ui.taskNote.append(`Showing ${list.length} task${list.length === 1 ? "" : "s"} for `, el("strong", null, sel), ". ");
      const clearBtn = el("button", "btn-text", "Clear filter");
      clearBtn.type = "button";
      clearBtn.addEventListener("click", () => selectNode(null));
      ui.taskNote.appendChild(clearBtn);
    } else {
      ui.taskNote.textContent = `${list.length} task${list.length === 1 ? "" : "s"}${d.windowHours ? ` in the last ${d.windowHours} h` : ""}, newest first`;
    }

    const shown = list.slice(0, state.rows);
    for (const t of shown) {
      const tr = el("tr");
      const tdTime = el("td", "t-time", rel(t.last));
      tdTime.title = [
        `Created ${exact(t.created)}`,
        t.claimed ? `Claimed ${exact(t.claimed)}` : null,
        t.finished ? `Finished ${exact(t.finished)}` : null,
      ].filter(Boolean).join("\n");

      const tdTitle = el("td", "t-title");
      tdTitle.appendChild(el("span", null, t.title));
      if (t.id) tdTitle.appendChild(el("span", "t-id", t.id));

      const tdRoute = el("td", "t-route");
      tdRoute.appendChild(el("span", t.poster ? null : "none", t.poster || "unknown"));
      tdRoute.append(" → ");
      tdRoute.appendChild(el("span", t.worker ? null : "none", t.worker || "unclaimed"));

      const tdStatus = el("td", "t-status");
      tdStatus.appendChild(el("span", `pill pill-${t.status}`, STATUS_LABEL[t.status]));

      tr.append(tdTime, tdTitle, tdRoute, tdStatus);
      ui.taskBody.appendChild(tr);
    }
    ui.taskEmpty.hidden = list.length > 0;
    ui.taskEmpty.textContent = sel ? "No tasks for this node in the current window." : "No tasks in this window.";
    ui.showMore.hidden = list.length <= shown.length;
    ui.showMore.textContent = `Show more (${list.length - shown.length} left)`;
  }

  /* ----- public API ----- */
  function showState(kind, text, retry) {
    ui.state.hidden = !kind;
    ui.state.classList.toggle("is-error", kind === "error");
    ui.stateText.textContent = text || "";
    ui.retry.hidden = !retry;
  }

  function render() {
    const d = state.data;
    if (!d) return;
    ui.flowFigure.hidden = false;
    ui.burnerFigure.hidden = false;
    renderMeta(d);
    fillQueueUrl(d.queue.url);
    renderBurner(ui.burner, d);
    renderFlow(d);
    renderTasks(d);
  }

  ui.retry.addEventListener("click", () => onRetry && onRetry());
  ui.showMore.addEventListener("click", () => { state.rows += PAGE_ROWS; renderTasks(state.data); });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && state.selected) selectNode(null);
  });
  if (typeof ResizeObserver === "function") new ResizeObserver(() => drawEdges()).observe(ui.stage);
  else window.addEventListener("resize", drawEdges);
  STACK_QUERY.addEventListener?.("change", drawEdges);
  document.fonts?.ready.then(() => drawEdges());

  return {
    get hasData() { return !!state.data; },
    setDemo(on) { state.demo = !!on; },
    show(visible) {
      ui.dash.hidden = !visible;
      if (visible && state.data) requestAnimationFrame(drawEdges);
    },
    /** Loading / empty / error banner above the chart. `keep` leaves the last data visible. */
    status(kind, text, retry) {
      showState(kind, text, retry);
      if (!state.data) {
        ui.flowFigure.hidden = true;
        ui.burnerFigure.hidden = true;
        clearChildren(ui.taskBody);
        ui.taskNote.textContent = "";
        ui.taskEmpty.hidden = true;
        ui.showMore.hidden = true;
      }
    },
    setData(d) {
      state.data = d;
      showState(null);
      render();
    },
    clearData() {
      fillQueueUrl("");
      state.data = null;
      state.model = null;
      state.selected = null;
      ui.flowFigure.hidden = true;
      ui.burnerFigure.hidden = true;
      clearChildren(ui.taskBody);
      ui.taskNote.textContent = "";
      for (const dd of ui.totals.querySelectorAll("dd[data-k]")) dd.textContent = "–";
      ui.updated.textContent = "";
      ui.delayed.hidden = true;
    },
    /** Re-render relative times (and the delayed flag) without new data. */
    tick() { if (state.data) { renderMeta(state.data); renderTasks(state.data); } },
  };
}
