// Small DOM and formatting helpers shared by every page.
// Untrusted text is only ever written with textContent.

export const $ = (id) => document.getElementById(id);

export function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = String(text);
  return n;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));
export const arr = (v) => (Array.isArray(v) ? v : []);
export const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

export function toDate(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

const pad = (n) => String(n).padStart(2, "0");

/** Local time as "YYYY-MM-DD HH:MM", or "–". */
export function stamp(d) {
  if (!d) return "–";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Local date as "YYYY-MM-DD", or "–". */
export function day(d) {
  if (!d) return "–";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Human relative time ("3 min ago"). */
export function rel(d) {
  if (!d) return "–";
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** "2026-12" → "Dec 2026"; anything else is returned unchanged (trimmed). */
export function monthLabel(v) {
  const s = str(v).trim();
  const m = /^(\d{4})-(\d{2})$/.exec(s);
  if (!m) return s || "–";
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const i = Number(m[2]) - 1;
  return i >= 0 && i < 12 ? `${names[i]} ${m[1]}` : s;
}

/** Fetch a JSON file next to the page; throws with a readable message. */
export async function fetchJson(url) {
  let res;
  try {
    res = await fetch(url, { cache: "no-cache" });
  } catch {
    throw new Error("network error");
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error("invalid JSON");
  }
}

/** Only allow relative links or http(s) URLs from data files. */
export function safeHref(v) {
  const s = str(v).trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith("//")) return null;
  return s;
}
