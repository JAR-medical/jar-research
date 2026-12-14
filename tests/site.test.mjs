// Static checks for the site. Run with: node --test tests/
// No dependencies; reads the files from disk only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set([".git", "node_modules", "tests"]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(p, out);
    } else out.push(p);
  }
  return out;
}

const files = walk(ROOT);
const rel = (p) => relative(ROOT, p).split(sep).join("/");
const htmlFiles = files.filter((f) => f.endsWith(".html"));
const ownJs = files.filter((f) => f.endsWith(".js") && !rel(f).startsWith("vendor/"));
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

/** Resolve a site URL (relative to `fromFile`, or root-absolute) to a file on disk, or null if external. */
function resolveLocal(url, fromFile) {
  if (!url || /^(https?:|mailto:|tel:|data:|javascript:|#)/i.test(url) || url.startsWith("//")) return null;
  let path = url.split("#")[0].split("?")[0];
  if (!path) return null;
  path = decodeURIComponent(path);
  let target = path.startsWith("/") ? join(ROOT, path) : join(dirname(fromFile), path);
  if (path.endsWith("/") || (existsSync(target) && statSync(target).isDirectory())) target = join(target, "index.html");
  return target;
}

test("every .html page exists where expected", () => {
  const names = htmlFiles.map(rel).sort();
  for (const must of ["index.html", "projects/bb6/index.html", "404.html"]) {
    assert.ok(names.includes(must), `missing ${must}`);
  }
});

test("every internal href/src in every .html resolves to a file", () => {
  const missing = [];
  let checked = 0;
  for (const f of htmlFiles) {
    const html = readFileSync(f, "utf8");
    for (const m of html.matchAll(/\b(?:href|src)\s*=\s*"([^"]*)"/g)) {
      const url = m[1].replace(/&amp;/g, "&");
      const target = resolveLocal(url, f);
      if (!target) continue;
      checked++;
      if (!existsSync(target)) missing.push(`${rel(f)} → ${url}`);
    }
  }
  assert.ok(checked > 10, `only ${checked} internal links found; the scan is probably broken`);
  assert.deepEqual(missing, []);
});

test("in-page anchors (#id) point at an existing id", () => {
  const missing = [];
  for (const f of htmlFiles) {
    const html = readFileSync(f, "utf8");
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    for (const m of html.matchAll(/\bhref="#([^"]+)"/g)) {
      if (!ids.has(m[1])) missing.push(`${rel(f)} → #${m[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("static ES module imports in own .js files resolve", () => {
  const missing = [];
  for (const f of ownJs) {
    const src = readFileSync(f, "utf8");
    const specs = [
      ...src.matchAll(/\bimport\s[^"']*?from\s*["']([^"']+)["']/g),
      ...src.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g),
    ].map((m) => m[1]);
    for (const s of specs) {
      if (!s.startsWith(".")) { missing.push(`${rel(f)} imports bare/remote "${s}"`); continue; }
      if (!existsSync(join(dirname(f), s))) missing.push(`${rel(f)} → ${s}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("projects.json matches the project shape", () => {
  const list = readJson("projects.json");
  assert.ok(Array.isArray(list) && list.length >= 1, "projects.json must be a non-empty array");
  const ids = new Set();
  const numbers = new Set();
  for (const p of list) {
    const where = `project ${JSON.stringify(p.id)}`;
    assert.equal(typeof p.id, "string", `${where}: id`);
    assert.match(p.id, /^[a-z0-9-]+$/, `${where}: id format`);
    assert.ok(!ids.has(p.id), `${where}: duplicate id`);
    ids.add(p.id);
    assert.ok(Number.isInteger(p.number) && p.number > 0, `${where}: number`);
    assert.ok(!numbers.has(p.number), `${where}: duplicate number`);
    numbers.add(p.number);
    assert.ok(typeof p.title === "string" && p.title.trim(), `${where}: title`);
    assert.ok(typeof p.summary === "string" && p.summary.trim(), `${where}: summary`);
    assert.ok(["active", "completed", "planned"].includes(p.status), `${where}: status`);
    assert.equal(typeof p.started, "string", `${where}: started`);
    assert.ok(p.started === "" || /^\d{4}-\d{2}$/.test(p.started), `${where}: started must be YYYY-MM or empty`);
    assert.ok(Array.isArray(p.fields) && p.fields.every((x) => typeof x === "string" && x.trim()), `${where}: fields`);
    assert.ok(Array.isArray(p.contributors) && p.contributors.every((x) => typeof x === "string" && x.trim()), `${where}: contributors`);
    assert.ok(!p.contributors.some((c) => /@/.test(c)), `${where}: contributors are display names, not emails`);
    if (p.page === null) {
      assert.equal(p.status, "planned", `${where}: only planned projects may lack a page`);
    } else {
      assert.equal(typeof p.page, "string", `${where}: page`);
      const target = resolveLocal(p.page, join(ROOT, "index.html"));
      assert.ok(target && existsSync(target), `${where}: page ${p.page} does not exist`);
    }
  }
  const bb6 = list.find((p) => p.id === "bb6");
  assert.ok(bb6, "bb6 entry present");
  assert.equal(bb6.number, 1);
  assert.equal(bb6.page, "projects/bb6/");
});

test("results.json matches the result shape", () => {
  const list = readJson("projects/bb6/results.json");
  assert.ok(Array.isArray(list), "results.json must be an array");
  for (const r of list) {
    const where = `result ${JSON.stringify(r.title)}`;
    assert.match(String(r.date), /^\d{4}-\d{2}-\d{2}$/, `${where}: date`);
    assert.ok(!Number.isNaN(new Date(r.date).getTime()), `${where}: date is a real date`);
    assert.ok(typeof r.title === "string" && r.title.trim(), `${where}: title`);
    assert.ok(["note", "proof", "paper", "negative"].includes(r.kind), `${where}: kind`);
    assert.ok(["verified", "candidate", "retracted"].includes(r.status), `${where}: status`);
    assert.ok(typeof r.summary === "string" && r.summary.trim(), `${where}: summary`);
    assert.ok(r.link === null || (typeof r.link === "string" && /^(https:\/\/|\.{0,2}\/?[\w-])/.test(r.link)), `${where}: link`);
    assert.deepEqual(Object.keys(r).sort(), ["date", "kind", "link", "status", "summary", "title"], `${where}: keys`);
  }
});

test("demo fixture is valid JSON with the snapshot keys", () => {
  const f = readJson("projects/bb6/fixture.json");
  for (const k of ["version", "generated_at", "window_hours", "queue", "nodes", "tasks", "edges", "totals"]) {
    assert.ok(k in f, `fixture missing ${k}`);
  }
});

test("no innerHTML/outerHTML/insertAdjacentHTML/document.write with dynamic content in own .js", () => {
  const bad = [];
  for (const f of ownJs) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/\.(?:innerHTML|outerHTML)\s*\+?=\s*([^;]*)/g)) {
      const rhs = m[1].trim();
      const staticString = /^(["'])(?:(?!\1)[^\\]|\\.)*\1$/.test(rhs) || /^`[^`$]*`$/.test(rhs);
      if (!staticString) bad.push(`${rel(f)}: ${m[0].slice(0, 80)}`);
    }
    for (const m of src.matchAll(/\b(?:insertAdjacentHTML|document\.write|createContextualFragment)\s*\(/g)) {
      bad.push(`${rel(f)}: ${m[0]}`);
    }
    if (/\beval\s*\(|new Function\s*\(/.test(src)) bad.push(`${rel(f)}: eval/new Function`);
  }
  assert.deepEqual(bad, []);
});

test("vendored supabase-js is present and imports only sibling files", () => {
  const dir = join(ROOT, "vendor", "supabase");
  const expected = ["LICENSES.md", "supabase-js.js", "auth-js.js", "functions-js.js", "postgrest-js.js",
    "realtime-js.js", "storage-js.js", "phoenix.js", "iceberg-js.js", "tslib.js"];
  for (const name of expected) assert.ok(existsSync(join(dir, name)), `vendor/supabase/${name} missing`);
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".js"))) {
    const src = readFileSync(join(dir, name), "utf8");
    for (const m of src.matchAll(/from\s*["']([^"']+)["']/g)) {
      assert.ok(m[1].startsWith("./"), `${name} imports ${m[1]} (must be a sibling file, no CDN)`);
      assert.ok(existsSync(join(dir, m[1])), `${name} imports missing ${m[1]}`);
    }
  }
});

test("no secret keys or CDN references in the site", () => {
  const bad = [];
  for (const f of files.filter((x) => /\.(html|js|css|json)$/.test(x))) {
    const src = readFileSync(f, "utf8");
    if (/sb_secret_|service_role/.test(src) && !rel(f).startsWith("vendor/")) bad.push(`${rel(f)}: secret key marker`);
    if (/cdn\.jsdelivr|unpkg\.com|fonts\.googleapis|fonts\.gstatic/.test(src) && !rel(f).startsWith("vendor/")) bad.push(`${rel(f)}: third-party CDN`);
  }
  assert.deepEqual(bad, []);
});

test("demo mode is gated to local hosts", () => {
  const src = readFileSync(join(ROOT, "js", "config.js"), "utf8");
  assert.match(src, /localhost\|127\\\.0\\\.0\\\.1/);
  assert.match(src, /if \(!isLocalDev\(\)\) return null;/);
});

test("CNAME and .nojekyll are kept", () => {
  assert.equal(readFileSync(join(ROOT, "CNAME"), "utf8").trim(), "research.jar-medical.tech");
  assert.ok(existsSync(join(ROOT, ".nojekyll")));
});
