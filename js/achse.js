// Chapter axis on the left: a vertical line from the table of contents to the
// footer, with one numbered circle per chapter at the height of its heading.
// The line fills in the accent colour up to the reading position, and the
// current chapter's circle is highlighted. Ported from the main site
// (jar-medical.tech, assets/mittel.js, section 2) without dependencies.
//
// The chapters come from the table of contents (#contents .toc__link), so
// every page lists its chapters exactly once. CSS shows the axis only on
// wide screens (min-width: 1300px) and drops transitions for reduced motion.

const toc = document.getElementById("contents");
const footer = document.querySelector(".site-footer");
const links = toc ? [...toc.querySelectorAll(".toc__link")] : [];

const EDGE = 70;        // minimum distance of a circle from the axis ends and section edges
const RADIUS = 13;      // half the circle diameter: the line is masked out inside the circle
const READ_AT = 0.36;   // reading line, as a share of the viewport height

const docTop = (el) => el.getBoundingClientRect().top + window.scrollY;

function build() {
  const nav = document.createElement("nav");
  nav.className = "step";
  nav.id = "step";
  nav.setAttribute("aria-label", "Chapters");

  const track = document.createElement("div");
  track.className = "step__track";
  track.setAttribute("aria-hidden", "true");
  const fill = document.createElement("span");
  fill.className = "step__fill";
  track.appendChild(fill);

  const list = document.createElement("ol");
  list.className = "step__list";

  const chapters = [];
  for (const link of links) {
    const id = (link.getAttribute("href") || "").replace(/^#/, "");
    const target = id && document.getElementById(id);
    if (!target) continue;
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.className = "step__a";
    a.href = `#${id}`;
    const dot = document.createElement("span");
    dot.className = "step__dot";
    dot.textContent = link.querySelector(".toc__num")?.textContent.trim() || String(chapters.length + 1).padStart(2, "0");
    const word = document.createElement("span");
    word.className = "step__wort";
    word.textContent = link.querySelector(".toc__name")?.textContent.trim() || id;
    a.append(dot, word);
    li.appendChild(a);
    list.appendChild(li);
    chapters.push({ a, li, word, el: target, y: 0 });
  }
  nav.append(track, list);
  return { nav, track, fill, chapters };
}

function init() {
  if (!toc || !links.length) return;
  const { nav, track, fill, chapters } = build();
  if (!chapters.length) return;
  document.body.appendChild(nav);
  let end = 0;

  function layout() {
    // Hidden by CSS on narrow screens: skip measuring then.
    if (getComputedStyle(nav).display === "none") return;
    const top = docTop(toc);
    const bottom = footer ? docTop(footer) : document.documentElement.scrollHeight;
    const height = Math.max(0, bottom - top);
    nav.style.top = `${top}px`;
    nav.style.height = `${height}px`;
    // Place the axis left of the text edge, far enough out that the chapter
    // name next to the current circle fits before the text starts. If the
    // margin is too narrow for that, the name only shows on hover/focus.
    const wrap = toc.querySelector(".wrap");
    const textLeft = wrap ? wrap.getBoundingClientRect().left + parseFloat(getComputedStyle(wrap).paddingLeft || "0") : 0;
    const wordWidth = Math.max(0, ...chapters.map((c) => c.word.getBoundingClientRect().width));
    const left = Math.max(8, Math.min(textLeft - 86, textLeft - 38 - wordWidth - 16));
    nav.style.left = `${left}px`;
    nav.classList.toggle("is-tight", left + 38 + wordWidth + 8 > textLeft);

    // Each circle sits at the middle of its chapter heading, kept clear of the section edges.
    for (const c of chapters) {
      const ref = c.el.querySelector("h2");
      let y = ref ? docTop(ref) + ref.getBoundingClientRect().height / 2 - top : docTop(c.el) - top + 120;
      const secTop = docTop(c.el) - top;
      const secBottom = secTop + c.el.getBoundingClientRect().height;
      y = Math.max(secTop + EDGE, Math.min(secBottom - EDGE, y));
      y = Math.max(EDGE, Math.min(height - EDGE, y));
      c.li.style.top = `${y}px`;
      c.y = y;
    }

    // The line ends at the last circle; a mask punches a hole in it at every circle.
    end = Math.max(0, ...chapters.map((c) => c.y));
    track.style.bottom = "auto";
    track.style.height = `${end}px`;
    const stops = [];
    let prev = 0;
    for (const mid of chapters.map((c) => c.y).sort((a, b) => a - b)) {
      const a = Math.max(0, mid - RADIUS);
      const b = Math.min(end, mid + RADIUS);
      if (b <= prev) continue;
      if (a > prev) stops.push(`#000 ${prev}px`, `#000 ${a}px`);
      stops.push(`transparent ${a}px`, `transparent ${b}px`);
      prev = b;
    }
    if (prev < end) stops.push(`#000 ${prev}px`, `#000 ${end}px`);
    const mask = stops.length ? `linear-gradient(to bottom, ${stops.join(", ")})` : "none";
    track.style.webkitMaskImage = mask;
    track.style.maskImage = mask;
  }

  // Reading line: normally at 36 % of the viewport; within the last screen of
  // scrolling it moves to the bottom so the fill reaches the last circle.
  function readingLine() {
    const y = window.scrollY;
    const vh = window.innerHeight;
    const rest = Math.max(0, document.documentElement.scrollHeight - vh) - y;
    const share = rest < vh ? READ_AT + (1 - READ_AT) * (1 - Math.max(0, rest) / vh) : READ_AT;
    return y + vh * share;
  }

  function update() {
    if (getComputedStyle(nav).display === "none") return;
    const y = window.scrollY;
    const top = docTop(toc);
    const bottom = footer ? docTop(footer) : document.documentElement.scrollHeight;
    nav.classList.toggle("is-visible", y + window.innerHeight * 0.72 > top && y + 120 < bottom);
    const pos = Math.max(0, Math.min(end, readingLine() - top));
    let here = -1;
    chapters.forEach((c, i) => { if (c.y <= pos + 1) here = i; });
    chapters.forEach((c, i) => {
      c.a.classList.toggle("is-here", i === here);
      if (i === here) c.a.setAttribute("aria-current", "location"); else c.a.removeAttribute("aria-current");
    });
    fill.style.height = `${pos}px`;
  }

  const refresh = () => { layout(); update(); };
  let scrollQueued = false;
  let resizeQueued = false;
  window.addEventListener("scroll", () => {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(() => { update(); scrollQueued = false; });
  }, { passive: true });
  window.addEventListener("resize", () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => { refresh(); resizeQueued = false; });
  }, { passive: true });
  window.addEventListener("load", refresh);
  document.fonts?.ready.then(refresh);
  // Content rendered later (project list, dashboard, results) changes section heights.
  if ("ResizeObserver" in window) {
    let queued = false;
    new ResizeObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { refresh(); queued = false; });
    }).observe(document.body);
  }
  refresh();
}

init();
