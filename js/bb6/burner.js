// BB(6) token burner: a cartoon furnace whose flame follows the swarm's
// self-reported token burn rate. Built once with DOM APIs, then updated in
// place on every poll (attributes, CSS variables and textContent only), so a
// refresh never rebuilds the SVG or shifts the layout.
import { el } from "../dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const COINS = 6;
const LIST_MAX = 4;
const HEAT_FLOOR = 0.06; // smallest visible flame while anyone reports
const LOG_LO = 2.5; // log10 rate at which the flame starts growing (~300/min)
const LOG_HI = 6; // log10 rate for the full flame (1M/min)

/* ---------- pure helpers (exported for tests) ---------- */

/** Compact token count: 0 → "0", 950 → "950", 1200 → "1.2k", 340000 → "340k", 1400000 → "1.4M". */
export function formatTokens(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n < 1000) return String(Math.round(n));
  const units = [[1e9, "B"], [1e6, "M"], [1e3, "k"]];
  for (let i = units.length - 1; i >= 0; i--) {
    const [div, unit] = units[i];
    const next = units[i - 1];
    const v = n / div;
    const shown = v < 10 ? Math.round(v * 10) / 10 : Math.round(v);
    if (shown >= 1000 && next) continue; // 999 950 rounds to 1000k: use the next unit
    return `${shown}${unit}`;
  }
  return `${Math.round(n / 1e9)}B`;
}

/** Burn rate (tokens/min) mapped to 0..1 on a log scale; 0 for no burn. */
export function heatFor(rate) {
  const r = Number(rate);
  if (!Number.isFinite(r) || r <= 0) return 0;
  const t = (Math.log10(r) - LOG_LO) / (LOG_HI - LOG_LO);
  return Math.min(1, Math.max(HEAT_FLOOR, t));
}

const count = (v) => (v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : null);

/**
 * Token figures from a snapshot (normalised or raw). Totals fall back to the
 * per-node values when the snapshot predates the token fields.
 */
export function tokenStats(snapshot) {
  const s = snapshot && typeof snapshot === "object" ? snapshot : {};
  const tot = s.totals && typeof s.totals === "object" ? s.totals : {};
  const nodes = Array.isArray(s.nodes) ? s.nodes : [];
  const agents = [];
  for (const n of nodes) {
    if (!n || typeof n !== "object") continue;
    const rate = count(n.tokensPerMinute !== undefined ? n.tokensPerMinute : n.tokens_per_minute);
    const total = count(n.tokensTotal !== undefined ? n.tokensTotal : n.tokens_total);
    if (rate === null) continue; // null = not fresh, so not reporting
    agents.push({ name: String(n.name || "unnamed").slice(0, 80), rate, total });
  }
  agents.sort((a, b) => b.rate - a.rate || a.name.localeCompare(b.name));
  const sumRate = agents.reduce((a, x) => a + x.rate, 0);
  const sumTotal = nodes.reduce((a, n) => a + (count(n && (n.tokensTotal !== undefined ? n.tokensTotal : n.tokens_total)) || 0), 0);
  const reporters = count(tot.token_reporters) ?? agents.length;
  const rate = count(tot.tokens_per_minute) ?? sumRate;
  const total = count(tot.tokens_total) ?? sumTotal;
  const lit = reporters > 0;
  return {
    lit,
    reporters,
    agentCount: Math.max(nodes.length, reporters),
    rate: lit ? rate : 0,
    total,
    heat: lit ? Math.max(HEAT_FLOOR, heatFor(rate)) : 0,
    agents,
  };
}

/* ---------- SVG construction (once per container) ---------- */

function svg(tag, attrs, parent) {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
  if (parent) parent.appendChild(n);
  return n;
}

function buildSvg() {
  const root = svg("svg", { class: "burner-art", viewBox: "0 0 240 236", role: "img", focusable: "false" });
  const title = svg("title", {}, root);
  const defs = svg("defs", {}, root);
  const clip = svg("clipPath", { id: "burner-mouth-clip" }, defs);
  svg("rect", { x: 78, y: 128, width: 94, height: 56, rx: 18 }, clip);

  // Ground and shadow.
  svg("ellipse", { class: "b-shadow", cx: 125, cy: 222, rx: 86, ry: 7 }, root);

  // Smoke from the chimney (always drawn; colour and size change with state).
  const smoke = svg("g", { class: "b-smoke" }, root);
  for (const [i, cx, r] of [[0, 182, 7], [1, 190, 9], [2, 178, 6]]) {
    const p = svg("circle", { class: `b-puff b-puff-${i}`, cx, cy: 30, r }, smoke);
    p.style.setProperty("--i", String(i));
  }

  // Chimney pipe.
  svg("rect", { class: "b-ink b-metal", x: 170, y: 34, width: 26, height: 46, rx: 3 }, root);
  svg("rect", { class: "b-ink b-metal-dark", x: 165, y: 28, width: 36, height: 11, rx: 4 }, root);

  // Falling token coins (drawn first so the hopper and body hide them as they land).
  const coins = svg("g", { class: "b-coins", "aria-hidden": "true" }, root);
  const coinEls = [];
  for (let i = 0; i < COINS; i++) {
    const g = svg("g", { class: "b-coin" }, coins);
    g.style.setProperty("--i", String(i));
    g.style.setProperty("--x", `${[0, -9, 8, -4, 10, -11][i]}px`);
    svg("circle", { class: "b-coin-face", cx: 98, cy: 0, r: 9 }, g);
    const t = svg("text", { class: "b-coin-t", x: 98, y: 4, "text-anchor": "middle" }, g);
    t.textContent = "T";
    coinEls.push(g);
  }

  // Coin hopper on the top left, drawn over the coins so they drop into it.
  svg("path", { class: "b-ink b-metal", d: "M 68 52 L 128 52 L 112 82 L 84 82 Z" }, root);

  // Body: a pot-bellied stove with stubby legs.
  svg("rect", { class: "b-ink b-leg", x: 66, y: 200, width: 18, height: 20, rx: 4 }, root);
  svg("rect", { class: "b-ink b-leg", x: 166, y: 200, width: 18, height: 20, rx: 4 }, root);
  svg("path", {
    class: "b-ink b-body",
    d: "M 64 80 Q 60 76 66 74 L 184 74 Q 190 76 186 80 Q 214 120 204 172 Q 198 206 125 206 Q 52 206 46 172 Q 36 120 64 80 Z",
  }, root);
  svg("path", { class: "b-ink b-band", d: "M 58 98 Q 125 106 192 98" }, root);
  // Rivets.
  for (const [cx, cy] of [[72, 94], [178, 94], [58, 178], [192, 178]]) svg("circle", { class: "b-rivet", cx, cy, r: 2.6 }, root);

  // Face: eyes (open when lit, sleepy lines when cold) and cheeks.
  const eyesOpen = svg("g", { class: "b-eyes-open" }, root);
  for (const cx of [100, 150]) {
    svg("ellipse", { class: "b-eye", cx, cy: 114, rx: 6, ry: 7.5 }, eyesOpen);
    svg("circle", { class: "b-eye-glint", cx: cx + 2, cy: 111, r: 1.8 }, eyesOpen);
  }
  const eyesShut = svg("g", { class: "b-eyes-shut" }, root);
  for (const cx of [100, 150]) svg("path", { class: "b-ink-line", d: `M ${cx - 7} 114 Q ${cx} 120 ${cx + 7} 114` }, eyesShut);
  svg("ellipse", { class: "b-cheek", cx: 80, cy: 128, rx: 7, ry: 4 }, root);
  svg("ellipse", { class: "b-cheek", cx: 170, cy: 128, rx: 7, ry: 4 }, root);

  // Mouth = firebox, with the flame clipped inside it.
  svg("rect", { class: "b-ink b-mouth", x: 78, y: 128, width: 94, height: 56, rx: 18 }, root);
  const fire = svg("g", { "clip-path": "url(#burner-mouth-clip)" }, root);
  const embers = svg("g", { class: "b-embers" }, fire);
  for (const [cx, r] of [[100, 6], [116, 7], [133, 6], [149, 7]]) svg("circle", { class: "b-ember", cx, cy: 182, r }, embers);
  const flame = svg("g", { class: "b-flame" }, fire);
  const flicker = svg("g", { class: "b-flicker" }, flame);
  // Flame paths drawn for full size (base at y=184, tip near y=120); scaled from the base.
  svg("path", { class: "b-ink b-flame-outer", d: "M 88 184 C 80 162 96 150 98 132 C 106 144 108 150 112 140 C 114 128 122 122 126 112 C 132 128 140 136 140 148 C 146 142 150 136 152 128 C 160 146 170 164 162 184 Z" }, flicker);
  svg("path", { class: "b-flame-mid", d: "M 100 184 C 94 168 106 160 108 148 C 114 156 116 160 120 152 C 122 142 126 136 128 130 C 134 142 140 150 140 160 C 144 156 146 152 148 148 C 152 160 156 172 150 184 Z" }, flicker);
  svg("path", { class: "b-flame-core", d: "M 112 184 C 108 174 116 168 118 160 C 122 166 126 164 128 156 C 132 166 138 172 136 184 Z" }, flicker);
  // Teeth-like grate bars over the fire.
  for (const x of [96, 125, 154]) svg("line", { class: "b-grate", x1: x, y1: 176, x2: x, y2: 184 }, root);

  return { root, title, coinEls };
}

function buildStats() {
  const box = el("div", "burner-stats");
  const rateWrap = el("p", "burner-rate");
  const rate = el("span", "burner-rate-num", "0");
  rateWrap.append(rate, el("span", "burner-rate-unit", "tokens per minute"));
  const facts = el("dl", "burner-facts");
  const totalRow = el("div");
  const total = el("dd", null, "0");
  totalRow.append(el("dt", null, "Total burned"), total);
  const repRow = el("div");
  const reporters = el("dd", null, "0 of 0");
  repRow.append(el("dt", null, "Agents reporting"), reporters);
  facts.append(totalRow, repRow);
  const list = el("ol", "burner-list");
  list.setAttribute("aria-label", "Burn rate per agent, highest first");
  box.append(rateWrap, facts, list);
  return { box, rate, total, reporters, list };
}

/* ---------- render ---------- */

const instances = new WeakMap();

function ensure(container) {
  let ui = instances.get(container);
  if (ui) return ui;
  while (container.firstChild) container.removeChild(container.firstChild);
  const art = buildSvg();
  const stats = buildStats();
  const artWrap = el("div", "burner-art-wrap");
  artWrap.appendChild(art.root);
  container.append(artWrap, stats.box);
  ui = { art, stats, rows: [] };
  instances.set(container, ui);
  return ui;
}

function renderList(ui, s) {
  const list = ui.stats.list;
  const shown = s.agents.slice(0, LIST_MAX);
  const lines = shown.map((a) => [a.name, `${formatTokens(a.rate)}/min`]);
  if (s.agents.length > LIST_MAX) lines.push([`${s.agents.length - LIST_MAX} more`, ""]);
  if (!lines.length) lines.push([s.lit ? "No per-agent rates in this snapshot." : "No reports yet.", ""]);
  // Reuse rows; only add or drop the difference.
  while (ui.rows.length < lines.length) {
    const li = el("li");
    const name = el("span", "burner-agent");
    const rate = el("span", "burner-agent-rate");
    li.append(name, rate);
    list.appendChild(li);
    ui.rows.push({ li, name, rate });
  }
  while (ui.rows.length > lines.length) list.removeChild(ui.rows.pop().li);
  lines.forEach(([name, rate], i) => {
    const row = ui.rows[i];
    if (row.name.textContent !== name) row.name.textContent = name;
    if (row.rate.textContent !== rate) row.rate.textContent = rate;
    row.name.title = name;
    row.li.classList.toggle("is-note", !rate);
  });
}

/**
 * Draw or update the burner inside `container` from a dashboard snapshot.
 * Idempotent: the first call builds the DOM, later calls only update it.
 */
export function renderBurner(container, snapshot) {
  if (!container) return null;
  const ui = ensure(container);
  const s = tokenStats(snapshot);
  const heat = s.heat;
  const root = ui.art.root;

  container.classList.toggle("is-cold", !s.lit);
  container.classList.toggle("is-lit", s.lit);
  container.style.setProperty("--heat", heat.toFixed(3));
  // Faster drops and flicker as the burn grows.
  container.style.setProperty("--drop", `${(2.8 - 1.8 * heat).toFixed(2)}s`);
  container.style.setProperty("--flick", `${(1.1 - 0.5 * heat).toFixed(2)}s`);
  const coinsOn = s.lit ? Math.max(1, Math.round(heat * COINS)) : 0;
  ui.art.coinEls.forEach((g, i) => g.classList.toggle("is-on", i < coinsOn));

  const label = s.lit
    ? `Token burner: ${formatTokens(s.rate)} tokens per minute from ${s.reporters} of ${s.agentCount} agents, ${formatTokens(s.total)} tokens burned in total.`
    : "Token burner, unlit: no agent reports token usage yet.";
  root.setAttribute("aria-label", label);
  ui.art.title.textContent = label;

  const { stats } = ui;
  stats.rate.textContent = s.lit ? formatTokens(s.rate) : "0";
  stats.total.textContent = formatTokens(s.total);
  stats.reporters.textContent = `${s.reporters} of ${s.agentCount}`;
  renderList(ui, s);

  // The figure caption leads with the state when nobody reports.
  const note = container.closest("figure")?.querySelector(".burner-state");
  if (note) note.textContent = s.lit ? "" : "No agent reports token usage yet. ";
  return s;
}
