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

const rel = (p) => relative(ROOT, p).split(sep).join("/");
// projects/fahrzeugcheck/app/ is the built Fahrzeugcheck bundle (its own German UI, minified);
// the site's style rules don't apply to it. It has its own checks in the Fahrzeugcheck test.
const BUILT_APP = "projects/fahrzeugcheck/app/";
const files = walk(ROOT).filter((f) => !rel(f).startsWith(BUILT_APP));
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
  for (const must of ["index.html", "projects/bb6/index.html", "projects/fahrzeugcheck/index.html", "404.html"]) {
    assert.ok(names.includes(must), `missing ${must}`);
  }
});

// The Fahrzeugcheck app is a separate static bundle that is copied into this
// folder later; until then its link on the project page is expected to 404.
const PENDING_TARGETS = new Set();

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
      if (!existsSync(target) && !PENDING_TARGETS.has(rel(target))) missing.push(`${rel(f)} → ${url}`);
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
  assert.deepEqual(list.map((p) => [p.number, p.id]), [[1, "bb6"], [2, "fahrzeugcheck"], [3, "ems-asr"]]);
  const byId = Object.fromEntries(list.map((p) => [p.id, p]));
  assert.equal(byId.bb6.page, "projects/bb6/");
  assert.equal(byId.fahrzeugcheck.page, "projects/fahrzeugcheck/");
  assert.equal(byId.fahrzeugcheck.status, "active");
  assert.equal(byId.fahrzeugcheck.started, "2026-12");
  assert.equal(byId["ems-asr"].page, null);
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

test("no page, script or data file spells the name with dots (J.A.R.)", () => {
  const bad = files
    .filter((f) => /\.(html|js|css|json|md)$/.test(f) && !rel(f).startsWith("vendor/"))
    .filter((f) => readFileSync(f, "utf8").includes("J.A.R."))
    .map(rel);
  assert.deepEqual(bad, []);
});

test("no middle dot (·) in HTML or own JS UI files", () => {
  const bad = [...htmlFiles, ...ownJs]
    .filter((f) => readFileSync(f, "utf8").includes("·"))
    .map(rel);
  assert.deepEqual(bad, []);
});

test("CSS has no background-image grid and no grid variables", () => {
  for (const f of files.filter((x) => x.endsWith(".css"))) {
    const css = readFileSync(f, "utf8");
    assert.doesNotMatch(css, /background(?:-image)?\s*:[^;]*linear-gradient/, `${rel(f)}: gradient background`);
    assert.doesNotMatch(css, /--grid-/, `${rel(f)}: grid variable`);
  }
});

test("Yantramanav is the only web font, and every @font-face file exists", () => {
  const css = readFileSync(join(ROOT, "css", "site.css"), "utf8");
  const families = new Set([...css.matchAll(/@font-face\s*\{[^}]*font-family:\s*'([^']+)'/g)].map((m) => m[1]));
  assert.deepEqual([...families], ["Yantramanav"]);
  const srcs = [...css.matchAll(/url\('([^']+\.woff2)'\)/g)].map((m) => m[1]);
  assert.equal(srcs.length, 4);
  for (const s of srcs) assert.ok(existsSync(join(ROOT, "css", s)), `missing font ${s}`);
  const fonts = readdirSync(join(ROOT, "assets", "fonts")).filter((n) => n.endsWith(".woff2"));
  assert.ok(fonts.every((n) => n.startsWith("Yantramanav-")), `unexpected font files: ${fonts}`);
  assert.doesNotMatch(css, /Archivo|Space Mono/);
});

test("pages with a table of contents load the chapter axis and link to real sections", () => {
  for (const p of ["index.html", "projects/bb6/index.html", "projects/fahrzeugcheck/index.html"]) {
    const html = readFileSync(join(ROOT, p), "utf8");
    assert.match(html, /<section class="toc" id="contents"/, `${p}: toc`);
    assert.match(html, /src="[./]*js\/achse\.js"/, `${p}: achse.js`);
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    const targets = [...html.matchAll(/class="toc__link" href="#([^"]+)"/g)].map((m) => m[1]);
    assert.ok(targets.length >= 2, `${p}: toc entries`);
    for (const t of targets) assert.ok(ids.has(t), `${p}: toc target #${t}`);
  }
});

test("header and footer use the mark and the JAR research wordmark", () => {
  for (const f of htmlFiles) {
    const html = readFileSync(f, "utf8");
    assert.match(html, /class="brand-mark" src="[^"]*assets\/mark\.svg"/, `${rel(f)}: mark`);
    assert.match(html, /<span class="brand-word" aria-hidden="true">JAR research<\/span>/, `${rel(f)}: wordmark`);
  }
});

test("every site footer links to JAR Compute download page", () => {
  for (const p of ["index.html", "projects/bb6/index.html", "projects/fahrzeugcheck/index.html"]) {
    const html = readFileSync(join(ROOT, p), "utf8");
    const footer = html.slice(html.indexOf('<footer class="site-footer">'));
    assert.match(footer, /<a href="https:\/\/jar-medical\.tech\/get-involved\.html">JAR Compute<\/a>/, `${p}: footer JAR Compute link`);
  }
});

/* ---------- shared access gate and the Fahrzeugcheck page ---------- */

const PROJECT_PAGES = {
  bb6: { html: "projects/bb6/index.html", js: "js/bb6/page.js" },
  fahrzeugcheck: { html: "projects/fahrzeugcheck/index.html", js: "js/fahrzeugcheck/page.js" },
};
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const idsOf = (html) => new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

test("the Fahrzeugcheck page loads its module and the chapter axis", () => {
  const html = read(PROJECT_PAGES.fahrzeugcheck.html);
  assert.match(html, /<script type="module" src="\.\.\/\.\.\/js\/fahrzeugcheck\/page\.js"><\/script>/);
  assert.match(html, /<script type="module" src="\.\.\/\.\.\/js\/achse\.js"><\/script>/);
  assert.match(html, /<h1>Fahrzeugcheck: material control for emergency vehicles<\/h1>/);
  assert.match(html, /Project 02/);
  const targets = [...html.matchAll(/class="toc__link" href="#([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(targets, ["abstract", "zugang", "how", "privacy", "status"]);
});

test("the #zugang section holds sign-in, request, open-app and admin UI", () => {
  const html = read(PROJECT_PAGES.fahrzeugcheck.html);
  const start = html.indexOf('<section class="section" id="zugang"');
  assert.ok(start > 0, "section#zugang missing");
  const end = html.indexOf('<section class="section"', start + 1);
  const zugang = html.slice(start, end > 0 ? end : undefined);
  for (const id of ["signin", "signin-form", "request", "request-form", "open-app", "admin"]) {
    assert.match(zugang, new RegExp(`id="${id}"`), `#zugang must contain #${id}`);
  }
  assert.match(zugang, /<a class="btn[^"]*" id="open-app-link" href="app\/">Open Fahrzeugcheck/);
  assert.match(zugang, /in German/);
  assert.match(zugang, /href="https:\/\/jar-medical\.tech\/corporate\/#register"/);
  assert.match(zugang, /href="https:\/\/jar-medical\.tech\/corporate\/#forgot"/);
  const appHtml = readFileSync(join(ROOT, "projects/fahrzeugcheck/app/index.html"), "utf8");
  const assets = [...appHtml.matchAll(/(?:src|href)="\/projects\/fahrzeugcheck\/app\/([^"]+)"/g)].map(m => m[1]);
  assert.ok(assets.length >= 2, "app bundle references its built assets");
  for (const a of assets) {
    assert.ok(existsSync(join(ROOT, "projects/fahrzeugcheck/app", a)), `app asset exists: ${a}`);
    assert.ok(!readFileSync(join(ROOT, "projects/fahrzeugcheck/app", a), "utf8").includes("sb_secret"), `no secret key in ${a}`);
  }
});

test("both project pages use the shared access gate with their own project id", () => {
  for (const [id, { js }] of Object.entries(PROJECT_PAGES)) {
    const src = read(js);
    assert.match(src, /import \{ createAccessGate \} from "\.\.\/access\/gate\.js";/, `${js}: imports the gate`);
    assert.match(src, new RegExp(`const PROJECT = "${id}";`), `${js}: project id`);
    assert.match(src, /createAccessGate\(\{\s*project: PROJECT,/, `${js}: passes the project id`);
    assert.doesNotMatch(src, /research_has_access|research_request_access|signInWithPassword/, `${js}: access logic belongs in js/access/`);
  }
  for (const f of ["js/access/gate.js", "js/access/adapters.js", "js/access/admin.js"]) {
    assert.doesNotMatch(read(f), /["']bb6["']|["']fahrzeugcheck["']/, `${f} must not hard-code a project`);
  }
  assert.ok(!existsSync(join(ROOT, "js/bb6/admin.js")), "js/bb6/admin.js moved to js/access/admin.js");
  const gate = read("js/access/gate.js");
  for (const rpc of ["research_has_access", "research_request_access"]) {
    assert.match(gate, new RegExp(`rpc\\("${rpc}", \\{ p_project: project`), `gate.js: ${rpc} uses the project id`);
  }
  const adapters = read("js/access/adapters.js");
  assert.match(adapters, /research_admin_overview", \{ p_project: project \}/);
  assert.match(adapters, /research_revoke_access", \{ p_user_id: userId, p_project: project \}/);
});

test("both project pages provide every element id the gate and admin panel look up", () => {
  const needed = ["js/access/gate.js", "js/access/admin.js"]
    .flatMap((f) => [...read(f).matchAll(/\$\("([a-z-]+)"\)/g)].map((m) => m[1]));
  assert.ok(needed.length > 20, `only ${needed.length} ids found; the scan is probably broken`);
  for (const { html } of Object.values(PROJECT_PAGES)) {
    const ids = idsOf(read(html));
    const missing = needed.filter((id) => !ids.has(id));
    assert.deepEqual(missing, [], `${html} lacks gate ids`);
  }
});

test("new Fahrzeugcheck files have no middle dot, no J.A.R. and no repo link", () => {
  for (const f of ["projects/fahrzeugcheck/index.html", "js/fahrzeugcheck/page.js", "js/access/gate.js", "js/access/adapters.js", "js/access/admin.js"]) {
    const src = read(f);
    assert.ok(!src.includes("·"), `${f}: middle dot`);
    assert.ok(!src.includes("J.A.R."), `${f}: J.A.R.`);
    assert.doesNotMatch(src, /github\.com/i, `${f}: the source repo is private; do not link it`);
  }
});

/* ---------- BB(6) token burner ---------- */

test("the token burner module exists and is wired from the dashboard", () => {
  assert.ok(existsSync(join(ROOT, "js/bb6/burner.js")), "js/bb6/burner.js missing");
  const burner = read("js/bb6/burner.js");
  assert.match(burner, /export function renderBurner\(container, snapshot\)/);
  assert.match(burner, /export function formatTokens\(/);
  assert.match(burner, /setAttribute\("aria-label"/, "the burner SVG states the rate in its aria-label");
  const dash = read("js/bb6/dashboard.js");
  assert.match(dash, /import \{ renderBurner \} from "\.\/burner\.js";/);
  assert.match(dash, /renderBurner\(ui\.burner, d\)/);
  const html = read("projects/bb6/index.html");
  const dashSection = html.slice(html.indexOf('id="dash"'), html.indexOf('id="admin"'));
  const iTotals = dashSection.indexOf('id="totals"');
  const iBurner = dashSection.indexOf('id="burner-figure"');
  const iFlow = dashSection.indexOf('id="flow-figure"');
  assert.ok(iTotals > 0 && iBurner > iTotals && iFlow > iBurner, "burner sits between the totals and the flow figure");
  assert.match(dashSection, /<div class="burner-stage" id="burner"><\/div>/);
  const css = read("css/site.css");
  assert.match(css, /prefers-reduced-motion: no-preference\) \{\s*\.b-flicker/, "burner animation only without reduced motion");
});

test("every Fig. N reference matches a figcaption, numbered in order", () => {
  for (const f of htmlFiles) {
    const html = readFileSync(f, "utf8");
    const caps = [...html.matchAll(/<figcaption[^>]*>\s*<span class="fig-no">Fig\. (\d+)<\/span>/g)].map((m) => Number(m[1]));
    caps.forEach((n, i) => assert.equal(n, i + 1, `${rel(f)}: figure ${i + 1} is labelled Fig. ${n}`));
    const refs = [...html.matchAll(/Fig\. (\d+)/g)].map((m) => Number(m[1]));
    for (const n of refs) assert.ok(caps.includes(n), `${rel(f)}: "Fig. ${n}" has no figcaption`);
    for (const m of html.matchAll(/aria-labelledby="(fig\d+-cap)"/g)) {
      assert.match(html, new RegExp(`id="${m[1]}"`), `${rel(f)}: ${m[1]} missing`);
    }
  }
  const bb6 = read("projects/bb6/index.html");
  assert.match(bb6, /id="fig1-cap"><span class="fig-no">Fig\. 1<\/span><span><span class="burner-state"[^>]*><\/span>Token burner/);
  assert.match(bb6, /id="fig2-cap"><span class="fig-no">Fig\. 2<\/span><span>Live task flow/);
  assert.match(bb6, /Your node shows up in Fig\. 2 /);
});

test("formatTokens and the token stats handle rates and old snapshots", async () => {
  const { formatTokens, heatFor, tokenStats } = await import("../js/bb6/burner.js");
  const cases = [[0, "0"], [950, "950"], [1200, "1.2k"], [340000, "340k"], [1400000, "1.4M"],
    [999950, "1M"], [12345, "12k"], [-5, "0"], [NaN, "0"], [null, "0"], [2.5e9, "2.5B"]];
  for (const [n, want] of cases) assert.equal(formatTokens(n), want, `formatTokens(${n})`);
  assert.equal(heatFor(0), 0);
  assert.ok(heatFor(1000) > 0 && heatFor(1000) < 0.25, "1k is a tiny flame");
  assert.equal(heatFor(5e6), 1);
  assert.ok(heatFor(1e5) < heatFor(3e5));
  const old = tokenStats({ totals: { available: 1 }, nodes: [{ name: "a" }, { name: "b" }] });
  assert.equal(old.lit, false);
  assert.equal(old.heat, 0);
  assert.equal(old.reporters, 0);
  assert.equal(old.agentCount, 2);
  const fixture = readJson("projects/bb6/fixture.json");
  const s = tokenStats(fixture);
  assert.equal(s.lit, true);
  assert.equal(s.reporters, fixture.totals.token_reporters);
  assert.ok(s.reporters >= 1 && s.reporters < fixture.nodes.length, "fixture: some but not all nodes report");
  assert.equal(s.rate, fixture.totals.tokens_per_minute);
  assert.deepEqual(s.agents.map((a) => a.rate), [...s.agents.map((a) => a.rate)].sort((x, y) => y - x), "sorted desc");
  assert.equal(s.agents.length, s.reporters);
  // Totals missing but nodes report: fall back to the node sums.
  const partial = tokenStats({ nodes: [{ name: "x", tokens_per_minute: 1000, tokens_total: 5000 }, { name: "y", tokens_per_minute: null }] });
  assert.deepEqual([partial.lit, partial.reporters, partial.rate, partial.total], [true, 1, 1000, 5000]);
});

test("queue address: only shown from the access-gated snapshot, validated, never hard-coded", async () => {
  const { queueUrl } = await import(new URL("../js/bb6/queue-url.js", import.meta.url));
  assert.equal(queueUrl("http://muse-task-queue.example.test:8765"), "http://muse-task-queue.example.test:8765");
  for (const bad of ["", null, 5, "javascript:alert(1)", "http://a b", "http://x.test/path", "ftp://x.test"]) assert.equal(queueUrl(bad), "");
  const html = readFileSync(join(ROOT, "projects/bb6/index.html"), "utf8");
  const spots = html.match(/<span class="queue-url">&lt;queue-url&gt;<\/span>/g) || [];
  assert.ok(spots.length >= 2, "join step and prompt carry the placeholder span");
  assert.ok(!/tail[0-9]+\.ts\.net/.test(html), "no real tailnet address in the public HTML");
  for (const f of ownJs) assert.ok(!/tail[0-9]+\.ts\.net/.test(readFileSync(f, "utf8")), `no tailnet address in ${rel(f)}`);
});
