import { api, bindThemeToggle, closeMenu, esc, icon, showMenu, toast } from "./common.js";
import { extractDocument, findQuote, sectionText } from "./sections.js";
import { buildAnnotatedPdf, saveBytes } from "./export.js";
import { createRuler } from "./ruler.js";
import { createReadAloud } from "./tts.js";
import { createPaperCard } from "./card.js";
import { getFile } from "./store.js";
import { activeProvider, builtinStatus, builtinSummarize, capabilities, isClaude, openAiSettings, PROVIDER_NAMES, streamChat, translateText } from "./ai.js";
import { extractiveSummary, keySentencesByPage } from "./extract.js";
import * as pdfjsLib from "./lib/pdfjs/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./lib/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
globalThis.pdfjsLib = pdfjsLib; // pdf_viewer.mjs reads the library from here
const { EventBus, PDFLinkService, PDFViewer } = await import("./lib/pdfjs/pdf_viewer.mjs");

const $ = (id) => document.getElementById(id);
const docId = new URLSearchParams(location.search).get("id") || "";
const container = $("viewerContainer");
const viewerEl = $("viewer");
const COLORS = ["yellow", "green", "blue", "pink"];
const COLOR_NAMES = { yellow: "Yellow", green: "Green", blue: "Blue", pink: "Pink" };

let meta = null;          // library entry
let state = null;         // { annotations, chat, summaries, scale, lang, ui }
let pdf = null;           // pdf.js document
let doc = null;           // { lines, sections } from sections.js
let viewer = null;
let quote = null;         // { text, annId, page } attached to the next question
let busy = false;
let caps = { provider: "none", claude: false, ask: false, card: false, aiSummary: false, aiKeypoints: false };

// ---------- toolbar ----------

$("backBtn").innerHTML = icon("back");
$("outlineBtn").innerHTML = icon("list");
$("zoomOut").innerHTML = icon("minus");
$("zoomIn").innerHTML = icon("plus");
$("exportBtn").innerHTML = `${icon("download")}<span>Save as</span>`;
$("keyBtn").innerHTML = `${icon("marker")}<span>Key points</span>`;
$("sideBtn").innerHTML = `${icon("sparkle")}<span>Ask Claude</span>`;
$("rulerBtn").innerHTML = icon("ruler");
$("speakBtn").innerHTML = icon("speaker");
$("tabCardBtn").innerHTML = `${icon("card")}Card`;
$("aiBtn").innerHTML = icon("gear");
$("aiBtn").onclick = () => openAiSettings({ lang: "en" });
$("sideClose").innerHTML = icon("x");
$("quoteClear").innerHTML = icon("x");
$("askSend").innerHTML = icon("send");
bindThemeToggle($("themeBtn"));

// ---------- load ----------

async function init() {
  const lib = await api("/api/library");
  meta = lib.docs.find((d) => d.id === docId);
  if (!meta) { location.href = "./"; return; }
  document.title = `${meta.title} · Focus Reader`;
  $("docTitle").textContent = meta.title;
  $("docTitle").title = meta.title;

  state = await api(`/api/docs/${docId}/state`);
  state.annotations ||= [];
  state.chat ||= [];
  state.summaries ||= {};
  state.lang = answerLang(); // one setting for every reading: English, or Chinese answers
  state.ui ||= { outline: innerWidth > 1100, side: innerWidth > 900, tab: "claude" };
  applyUi();
  renderLang();
  renderChat();
  renderAnnList();

  const eventBus = new EventBus();
  const linkService = new PDFLinkService({ eventBus });
  viewer = new PDFViewer({ container, viewer: viewerEl, eventBus, linkService, removePageBorders: true });
  linkService.setViewer(viewer);

  const file = await getFile(docId);
  if (!file) throw new Error("This reading's PDF is no longer stored in this browser");
  pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  viewer.setDocument(pdf);
  linkService.setDocument(pdf);
  $("pageCount").textContent = pdf.numPages;

  eventBus.on("pagesinit", () => {
    viewer.currentScaleValue = state.scale || "page-width";
    if (meta.lastPage > 1) viewer.currentPageNumber = Math.min(meta.lastPage, pdf.numPages);
    $("loading").hidden = true;
  });
  eventBus.on("pagerendered", (e) => {
    drawPage(e.pageNumber);
    ruler.render();
    if (e.pageNumber === 1) thumbFromPage1().catch(() => { meta.hasThumb = false; });
  });
  eventBus.on("textlayerrendered", (e) => drawPage(e.pageNumber));
  eventBus.on("pagechanging", (e) => onPageChange(e.pageNumber));
  eventBus.on("scalechanging", (e) => {
    $("zoomLabel").textContent = Math.round(e.scale * 100) + "%";
    requestAnimationFrame(() => ruler.render());
    state.scale = viewer.currentScaleValue;
    saveState();
  });

  api(`/api/docs/${docId}`, { method: "PATCH", json: { lastOpenedAt: Date.now(), pageCount: pdf.numPages } });

  doc = await extractDocument(pdf);
  renderKeyBtn();
  renderOutline();
  redrawAll();
  ruler.reset();
  ruler.render();
  await refreshCaps();
  openFromUrl();
}

// What the active AI can do decides whether Ask is shown, how summaries/划重点 are made, and whether cards can be made.
async function refreshCaps() {
  caps = await capabilities(await activeProvider());
  const off = $("askOff");
  off.hidden = caps.ask;
  $("composerRow").hidden = !caps.ask;
  if (!caps.ask) {
    off.innerHTML = `<div>${caps.provider === "builtin" ? "This browser's built-in AI can summarize but can't answer questions." : "Asking questions needs Claude, or the built-in AI in desktop Chrome."}<br>Summaries and key points still work${caps.provider === "none" ? " (they pick key sentences automatically)" : ""}.</div>
      <button class="btn" data-ai-settings>${icon("sparkle")}<span>AI settings</span></button>`;
  }
  $("aiBtn").title = `AI settings · now using ${PROVIDER_NAMES.en[caps.provider]}`;
  const askName = caps.claude ? "Ask Claude" : caps.provider === "builtin" ? "Ask AI" : "Ask";
  $("sideBtn").innerHTML = `${icon("sparkle")}<span>${askName}</span>`;
  $("tabClaudeBtn").innerHTML = `${icon("sparkle")}${askName}`;
  $("aiBtn").classList.toggle("warn", caps.provider === "none");
  renderChips();
  card.render();
}
addEventListener("fr-ai-changed", () => refreshCaps());
document.addEventListener("click", (e) => { if (e.target.closest("[data-ai-settings]")) openAiSettings({ lang: "en" }); });

// Links from other pages: /read/<id>?tab=card opens the paper card, #ann=<id> jumps to a highlight (from the notes hub).
function openFromUrl() {
  const annId = new URLSearchParams(location.hash.slice(1)).get("ann");
  const tab = new URLSearchParams(location.search).get("tab");
  if (annId || tab) history.replaceState(null, "", location.pathname);
  if (annId) {
    const a = findAnn(annId);
    if (a) {
      setUi({ side: true, tab: "notes" });
      setTimeout(() => jumpTo(a.rects[0].p, a.rects[0].y, a), 300);
    }
  }
  if (tab === "card") {
    setUi({ side: true, tab: "card" });
    if (!state.card?.content) card.generate();
  }
}

// Cover image for the home page, copied from page 1 once the viewer has drawn it.
async function thumbFromPage1() {
  const src = pageDiv(1)?.querySelector("canvas");
  if (!src || !src.width || meta.hasThumb) return;
  meta.hasThumb = true;
  const canvas = document.createElement("canvas");
  canvas.width = 400;
  canvas.height = Math.round((400 * src.height) / src.width);
  canvas.getContext("2d").drawImage(src, 0, 0, canvas.width, canvas.height);
  const blob = await (await fetch(canvas.toDataURL("image/png"))).blob();
  await api(`/api/docs/${docId}/thumb`, { method: "PUT", body: blob });
  await api(`/api/docs/${docId}`, { method: "PATCH", json: { hasThumb: true } });
}

// ---------- persistence ----------

let saveTimer = null;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  return api(`/api/docs/${docId}/state`, { method: "PUT", json: state }).catch((e) => toast("Couldn't save: " + e.message));
}
// leaving the page: write right away (IndexedDB finishes the write even as the page closes)
addEventListener("pagehide", () => { if (saveTimer) saveNow(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && saveTimer) saveNow(); });

let pageTimer = null;
function onPageChange(n) {
  if (document.activeElement !== $("pageInput")) $("pageInput").value = n;
  $("readProgress").style.width = `${(n / pdf.numPages) * 100}%`;
  clearTimeout(pageTimer);
  pageTimer = setTimeout(() => api(`/api/docs/${docId}`, { method: "PATCH", json: { lastPage: n } }), 800);
}

// ---------- panels ----------

function applyUi() {
  document.body.classList.toggle("no-outline", !state.ui.outline);
  document.body.classList.toggle("no-side", !state.ui.side);
  $("outlineBtn").classList.toggle("active", state.ui.outline);
  $("sideBtn").classList.toggle("active", state.ui.side);
  for (const b of document.querySelectorAll(".tab-btn")) b.classList.toggle("active", b.dataset.tab === state.ui.tab);
  $("tab-claude").hidden = state.ui.tab !== "claude";
  $("tab-notes").hidden = state.ui.tab !== "notes";
  $("tab-card").hidden = state.ui.tab !== "card";
  // the viewer keeps "page-width" in sync when its container resizes
  if (viewer?.pdfDocument && typeof viewer.currentScaleValue === "string") {
    requestAnimationFrame(() => { viewer.currentScaleValue = viewer.currentScaleValue; });
  }
}

// ---------- resizable side panels ----------

const PANEL = {
  side: { el: () => $("side"), def: 392, min: 300, key: "fr-side-w" },
  outline: { el: () => $("outline"), def: 268, min: 200, key: "fr-outline-w" },
};
const maxPanel = () => Math.max(320, Math.round(innerWidth * 0.6));

function setPanelWidth(name, w, save = true) {
  const cfg = PANEL[name];
  const width = Math.round(Math.min(Math.max(w, cfg.min), maxPanel()));
  cfg.el().style.width = width + "px";
  if (save) try { localStorage.setItem(cfg.key, String(width)); } catch {}
  return width;
}

function refitPages() {
  // a fit-to-width zoom follows the new space; a fixed zoom (e.g. 130%) stays as it is
  if (viewer?.pdfDocument && typeof viewer.currentScaleValue === "string") viewer.currentScaleValue = viewer.currentScaleValue;
}

for (const name of Object.keys(PANEL)) {
  try { const w = Number(localStorage.getItem(PANEL[name].key)); if (w) setPanelWidth(name, w, false); } catch {}
}

document.querySelectorAll(".resizer").forEach((handle) => {
  const name = handle.dataset.resize;
  const panel = PANEL[name].el();
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    handle.classList.add("dragging");
    document.body.classList.add("resizing");
    const startX = e.clientX, startW = panel.getBoundingClientRect().width;
    const move = (ev) => {
      const dx = ev.clientX - startX;
      setPanelWidth(name, name === "side" ? startW - dx : startW + dx, false);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      handle.classList.remove("dragging");
      document.body.classList.remove("resizing");
      setPanelWidth(name, panel.getBoundingClientRect().width);
      refitPages();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
  // double-click: the side panel flips between normal and wide; the outline goes back to normal
  handle.addEventListener("dblclick", () => {
    const cfg = PANEL[name];
    const wide = Math.round(innerWidth * 0.45);
    const now = panel.getBoundingClientRect().width;
    setPanelWidth(name, name === "side" && Math.abs(now - cfg.def) < 20 ? wide : cfg.def);
    refitPages();
  });
});

function setUi(patch) {
  Object.assign(state.ui, patch);
  applyUi();
  saveState();
}

$("outlineBtn").onclick = () => setUi({ outline: !state.ui.outline });
$("sideBtn").onclick = () => setUi({ side: !state.ui.side });
$("sideClose").onclick = () => setUi({ side: false });
for (const b of document.querySelectorAll(".tab-btn")) b.onclick = () => setUi({ tab: b.dataset.tab });
$("tabClaudeBtn").innerHTML = `${icon("sparkle")}Ask Claude`;

// Answer language is a reader-wide choice (localStorage "fr-lang"): English by default, Chinese as an option.
// It sets the language of summaries, answers and paper cards; translation (T) is the other half of the Chinese feature.
function answerLang() {
  try { return localStorage.getItem("fr-lang") === "zh" ? "zh" : "en"; } catch { return "en"; }
}
function renderLang() {
  $("langBtn").textContent = state.lang === "zh" ? "Answers: 中文" : "Answers: English";
}
$("langBtn").onclick = () => {
  state.lang = state.lang === "zh" ? "en" : "zh";
  try { localStorage.setItem("fr-lang", state.lang); } catch {}
  renderLang();
  renderChips();
  saveState();
  toast(state.lang === "zh" ? "Summaries and answers will now be in Chinese (中文)" : "Summaries and answers will now be in English");
};

// ---------- zoom & paging ----------

$("zoomIn").onclick = () => viewer.increaseScale();
$("zoomOut").onclick = () => viewer.decreaseScale();
$("zoomLabel").onclick = () => { viewer.currentScaleValue = "page-width"; };
$("pageInput").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const n = parseInt(e.target.value, 10);
  if (n >= 1 && n <= pdf.numPages) viewer.currentPageNumber = n;
  e.target.blur();
});
container.addEventListener("wheel", (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  e.deltaY < 0 ? viewer.increaseScale() : viewer.decreaseScale();
}, { passive: false });

// ---------- drawing our layers on each page ----------

function pageDiv(n) {
  return viewer?.getPageView(n - 1)?.div || null;
}

function layers(n) {
  const div = pageDiv(n);
  if (!div) return null;
  let marks = div.querySelector(":scope > .fr-marks");
  let ui = div.querySelector(":scope > .fr-ui");
  if (!marks) { marks = document.createElement("div"); marks.className = "fr-marks"; div.appendChild(marks); }
  if (!ui) { ui = document.createElement("div"); ui.className = "fr-ui"; div.appendChild(ui); }
  return { marks, ui };
}

const pct = (v) => `${(v * 100).toFixed(3)}%`;
const boxStyle = (r) => `left:${pct(r.x)};top:${pct(r.y)};width:${pct(r.w)};height:${pct(r.h)}`;

function drawPage(n) {
  if (!state) return;
  const l = layers(n);
  if (!l) return;
  let marks = "";
  let ui = "";
  if (state.keypoints?.visible) {
    for (const k of state.keypoints.items) {
      for (const r of k.rects) if (r.p === n) marks += `<div class="mk-key" data-key="${k.id}" style="${boxStyle(r)}"></div>`;
    }
  }
  for (const a of state.annotations) {
    const rects = a.rects.filter((r) => r.p === n);
    if (!rects.length) continue;
    for (const r of rects) marks += `<div class="mk-${a.type} c-${a.color}" data-ann="${a.id}" style="${boxStyle(r)}"></div>`;
    if (a.note && a.rects[0].p === n) {
      const right = Math.max(...rects.map((r) => r.x + r.w)); // past the widest line, so it covers no text
      ui += `<button class="note-badge ${a.by === "claude" ? "by-claude" : ""}" data-note="${a.id}" title="${esc(a.note)}" style="left:${pct(Math.min(right, 0.96))};top:${pct(rects[0].y)}">${icon("note")}</button>`;
    }
  }
  marks += tts.marksFor(n, boxStyle);
  for (const s of doc?.sections || []) {
    if (!s.box || s.page !== n) continue;
    ui += `<div class="hd-box" data-sec="${s.key}" style="${boxStyle(pad(s.box, 0.006))}"></div>`;
    // just after the heading text, so it never covers the neighbouring column; icon only when the heading runs to the edge
    const end = s.box.x + s.box.w;
    const roomy = end < 0.82;
    ui += `<button class="hd-pill after ${roomy ? "" : "icon"}" data-sum="${s.key}" title="Summarize this section" style="left:calc(${pct(Math.min(end, 0.95))} + 8px);top:${pct(s.box.y + s.box.h / 2)}">${icon("sparkle")}${roomy ? "Summary" : ""}</button>`;
  }
  l.marks.innerHTML = marks;
  l.ui.innerHTML = ui;
}

function pad(b, d) {
  return { x: b.x - d, y: b.y - d / 2, w: b.w + 2 * d, h: b.h + d };
}

function redrawAll() {
  if (!pdf) return;
  // pages drawn earlier keep their marks even before pdf.js renders them, so refresh every page
  for (let n = 1; n <= pdf.numPages; n++) if (pageDiv(n)?.querySelector(".canvasWrapper, .textLayer, .fr-marks")) drawPage(n);
}

function redrawPages(pages) {
  for (const n of new Set(pages)) drawPage(n);
}

// ---------- hit testing: which page / annotation / heading is under the mouse ----------

function pageAt(x, y) {
  for (const div of viewerEl.querySelectorAll(".page")) {
    const r = div.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      return { n: Number(div.dataset.pageNumber), rect: r, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height };
    }
  }
  return null;
}

function hitTest(x, y) {
  const p = pageAt(x, y);
  if (!p) return null;
  const inside = (b, slop = 0) => p.fx >= b.x - slop && p.fx <= b.x + b.w + slop && p.fy >= b.y - slop && p.fy <= b.y + b.h + slop;
  for (let i = state.annotations.length - 1; i >= 0; i--) {
    const a = state.annotations[i];
    if (a.rects.some((r) => r.p === p.n && inside(r, 0.002))) return { ann: a };
  }
  if (state.keypoints?.visible) {
    const k = state.keypoints.items.find((k) => k.rects.some((r) => r.p === p.n && inside(r, 0.002)));
    if (k) return { key: k };
  }
  const s = doc?.sections.find((s) => s.box && s.page === p.n && inside(pad(s.box, 0.006)));
  if (s) return { section: s };
  return null;
}

let hoverFrame = 0;
container.addEventListener("mousemove", (e) => {
  if (hoverFrame) return;
  hoverFrame = requestAnimationFrame(() => {
    hoverFrame = 0;
    if (e.buttons) return;
    const hit = hitTest(e.clientX, e.clientY);
    container.style.cursor = hit ? "pointer" : "";
    for (const el of viewerEl.querySelectorAll(".hd-box.hover")) el.classList.remove("hover");
    if (hit?.section) viewerEl.querySelector(`.hd-box[data-sec="${CSS.escape(hit.section.key)}"]`)?.classList.add("hover");
  });
});

container.addEventListener("click", (e) => {
  const pill = e.target.closest("[data-sum]");
  if (pill) { summarize(doc.sections.find((s) => s.key === pill.dataset.sum)); return; }
  const badge = e.target.closest("[data-note]");
  if (badge) { const a = findAnn(badge.dataset.note); openNoteEditor(a, badge.getBoundingClientRect()); return; }
  if (e.target.closest("a, .annotationLayer section")) return;
  if (!getSelection().isCollapsed) return;
  const hit = hitTest(e.clientX, e.clientY);
  if (hit?.ann) annotationMenu(hit.ann, e.clientX, e.clientY);
  else if (hit?.key) keyPointMenu(hit.key, e.clientX, e.clientY);
  else if (hit?.section) summarize(hit.section);
});

// ---------- selection → rectangles ----------

function readSelection() {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!viewerEl.contains(range.commonAncestorContainer)) return null;
  const text = sel.toString().replace(/\s+/g, " ").trim();
  if (!text) return null;

  const pageBoxes = [...viewerEl.querySelectorAll(".page")].map((div) => ({ n: Number(div.dataset.pageNumber), r: div.getBoundingClientRect() }));
  const rects = [];
  for (const cr of range.getClientRects()) {
    if (cr.width < 1 || cr.height < 1) continue;
    const cx = cr.left + cr.width / 2, cy = cr.top + cr.height / 2;
    const pb = pageBoxes.find(({ r }) => cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom);
    if (!pb) continue;
    const r = { p: pb.n, x: (cr.left - pb.r.left) / pb.r.width, y: (cr.top - pb.r.top) / pb.r.height, w: cr.width / pb.r.width, h: cr.height / pb.r.height };
    if (r.h > 0.08 || (r.w > 0.85 && r.h > 0.03)) continue; // pdf.js helper elements, not text
    rects.push(r);
  }
  if (!rects.length) return null;
  return { text, rects: mergeRects(rects) };
}

function mergeRects(rects) {
  rects.sort((a, b) => a.p - b.p || a.y - b.y || a.x - b.x);
  const out = [];
  for (const r of rects) {
    const prev = out.find((o) => {
      if (o.p !== r.p) return false;
      const overlap = Math.min(o.y + o.h, r.y + r.h) - Math.max(o.y, r.y);
      return overlap > Math.min(o.h, r.h) * 0.6 && r.x <= o.x + o.w + 0.015 && r.x + r.w >= o.x - 0.015;
    });
    if (prev) {
      const x = Math.min(prev.x, r.x), y = Math.min(prev.y, r.y);
      prev.w = Math.max(prev.x + prev.w, r.x + r.w) - x;
      prev.h = Math.max(prev.y + prev.h, r.y + r.h) - y;
      prev.x = x; prev.y = y;
    } else out.push({ ...r });
  }
  return out;
}

// ---------- annotations ----------

const findAnn = (id) => state.annotations.find((a) => a.id === id);

function addAnnotation(sel, type, color, extra = {}) {
  const a = { id: crypto.randomUUID().slice(0, 12), type, color, text: sel.text, rects: sel.rects, note: "", createdAt: Date.now(), ...extra };
  state.annotations.push(a);
  getSelection().removeAllRanges();
  redrawPages(a.rects.map((r) => r.p));
  renderAnnList();
  saveState();
  return a;
}

function updateAnnotation(a, patch) {
  Object.assign(a, patch);
  redrawPages(a.rects.map((r) => r.p));
  renderAnnList();
  saveState();
}

function deleteAnnotation(a) {
  state.annotations = state.annotations.filter((x) => x !== a);
  redrawPages(a.rects.map((r) => r.p));
  renderAnnList();
  saveState();
  toast("Annotation deleted");
}

function swatchRow(current, onPick) {
  return {
    html: `<div class="swatches">${COLORS.map((c) => `<button class="sw c-${c} ${c === current ? "on" : ""}" data-c="${c}" title="${COLOR_NAMES[c]} highlight"></button>`).join("")}</div>`,
    onMount: (el) => el.querySelectorAll(".sw").forEach((b) => {
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => { closeMenu(); onPick(b.dataset.c); });
    }),
  };
}

function selectionMenu(x, y, sel) {
  showMenu(x, y, [
    swatchRow(null, (c) => addAnnotation(sel, "highlight", c)),
    { icon: "highlight", label: "Highlight", kbd: "H", onClick: () => addAnnotation(sel, "highlight", "yellow") },
    { icon: "underline", label: "Underline", kbd: "U", onClick: () => addAnnotation(sel, "underline", "blue") },
    { icon: "note", label: "Add note", kbd: "N", onClick: () => noteFromSelection(sel) },
    { icon: "sparkle", label: "Ask about this", kbd: "A", onClick: () => askAbout(sel) },
    { icon: "translate", label: "Translate to Chinese", kbd: "T", onClick: () => translateSelection(sel) },
    { icon: "speaker", label: "Read aloud", kbd: "R", onClick: () => { getSelection().removeAllRanges(); tts.startFromSelection(sel); } },
    "hr",
    { icon: "copy", label: "Copy", kbd: "⌘C", onClick: () => navigator.clipboard.writeText(sel.text).then(() => toast("Copied")) },
  ]);
}

function annotationMenu(a, x, y) {
  const r = annRect(a);
  showMenu(x, y, [
    swatchRow(a.color, (c) => updateAnnotation(a, { color: c })),
    a.type === "highlight"
      ? { icon: "underline", label: "Change to underline", onClick: () => updateAnnotation(a, { type: "underline" }) }
      : { icon: "highlight", label: "Change to highlight", onClick: () => updateAnnotation(a, { type: "highlight" }) },
    { icon: "note", label: a.note ? "Edit note" : "Add note", onClick: () => openNoteEditor(a, r) },
    { icon: "sparkle", label: "Ask about this", onClick: () => askAbout(null, a) },
    { icon: "translate", label: "Translate to Chinese", onClick: () => translateSelection({ text: a.text, rects: a.rects }, a) },
    { icon: "copy", label: "Copy text", onClick: () => navigator.clipboard.writeText(a.text).then(() => toast("Copied")) },
    "hr",
    { icon: "trash", label: "Delete annotation", danger: true, onClick: () => deleteAnnotation(a) },
  ]);
}

function annRect(a) {
  const div = pageDiv(a.rects[0].p);
  if (!div) return null;
  const pr = div.getBoundingClientRect();
  const r = a.rects[a.rects.length - 1];
  return { left: pr.left + r.x * pr.width, top: pr.top + r.y * pr.height, bottom: pr.top + (r.y + r.h) * pr.height, right: pr.left + (r.x + r.w) * pr.width };
}

container.addEventListener("contextmenu", (e) => {
  const sel = readSelection();
  if (sel) { e.preventDefault(); selectionMenu(e.clientX, e.clientY, sel); return; }
  const hit = hitTest(e.clientX, e.clientY);
  if (hit?.ann) { e.preventDefault(); annotationMenu(hit.ann, e.clientX, e.clientY); }
  else if (hit?.key) { e.preventDefault(); keyPointMenu(hit.key, e.clientX, e.clientY); }
});

document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.("input, textarea")) return;
  const key = e.key.toLowerCase();
  if (!"hunart".includes(key) || key.length !== 1) return;
  const sel = readSelection();
  if (!sel) return;
  e.preventDefault();
  if (key === "h") addAnnotation(sel, "highlight", "yellow");
  if (key === "u") addAnnotation(sel, "underline", "blue");
  if (key === "n") noteFromSelection(sel);
  if (key === "a") askAbout(sel);
  if (key === "r") { getSelection().removeAllRanges(); tts.startFromSelection(sel); }
  if (key === "t") translateSelection(sel);
});

// ---------- notes ----------

function noteFromSelection(sel) {
  const rangeRect = getSelection().getRangeAt(0).getBoundingClientRect();
  const a = addAnnotation(sel, "highlight", "yellow");
  openNoteEditor(a, rangeRect, true);
}

function openNoteEditor(a, anchor, isNew = false) {
  document.querySelector(".note-pop")?.remove();
  const pop = document.createElement("div");
  pop.className = "note-pop";
  pop.innerHTML = `<div class="q">${esc(a.text)}</div>
    <textarea placeholder="Write your thoughts… (⌘ + Enter to save)">${esc(a.note || "")}</textarea>
    <div class="actions"><button class="btn ghost" data-x>Cancel</button><button class="btn primary" data-ok>Save</button></div>`;
  document.body.appendChild(pop);
  const left = Math.min(Math.max(8, (anchor?.left ?? innerWidth / 2) - 20), innerWidth - 316);
  let top = (anchor?.bottom ?? innerHeight / 3) + 8;
  if (top + pop.offsetHeight > innerHeight - 8) top = Math.max(8, (anchor?.top ?? 0) - pop.offsetHeight - 8);
  pop.style.left = left + "px";
  pop.style.top = top + "px";
  const ta = pop.querySelector("textarea");
  ta.focus();
  const close = (save) => {
    pop.remove();
    document.removeEventListener("mousedown", outside, true);
    if (save) updateAnnotation(a, { note: ta.value.trim() });
    else if (isNew && !a.note) deleteAnnotationQuiet(a);
  };
  const outside = (e) => { if (!pop.contains(e.target)) close(ta.value.trim() !== (a.note || "")); };
  setTimeout(() => document.addEventListener("mousedown", outside, true), 0);
  pop.querySelector("[data-x]").onclick = () => close(false);
  pop.querySelector("[data-ok]").onclick = () => close(true);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) close(true);
    if (e.key === "Escape") close(false);
  });
}

function deleteAnnotationQuiet(a) {
  state.annotations = state.annotations.filter((x) => x !== a);
  redrawPages(a.rects.map((r) => r.p));
  renderAnnList();
  saveState();
}

// ---------- annotation list (side panel) ----------

function renderAnnList() {
  const list = $("annList");
  const anns = [...state.annotations].sort((a, b) => a.rects[0].p - b.rects[0].p || a.rects[0].y - b.rects[0].y);
  $("tabNotesBtn").innerHTML = `${icon("note")}Notes ${anns.length ? `<span class="badge">${anns.length}</span>` : ""}`;
  if (!anns.length) {
    list.innerHTML = `<div class="chat-empty"><h4>No annotations yet</h4>Select text and right-click to highlight, underline, add a note, ask or translate.<br><br>Shortcuts after selecting: <b>H</b> highlight · <b>U</b> underline · <b>N</b> note · <b>A</b> ask · <b>T</b> translate · <b>R</b> read aloud</div>`;
    return;
  }
  let lastPage = 0;
  list.innerHTML = anns.map((a) => {
    const p = a.rects[0].p;
    const head = p !== lastPage ? `<div class="ann-page">Page ${p}</div>` : "";
    lastPage = p;
    return `${head}<div class="ann c-${a.color} ${a.type}" data-id="${a.id}">
      <div class="meta">${a.by === "claude" ? "Claude's note" : a.type === "underline" ? "Underline" : a.note ? "Note" : "Highlight"}</div>
      <div class="txt">${esc(a.text)}</div>
      ${a.note ? `<div class="nt">${esc(a.note)}</div>` : ""}
      <button class="del" title="Delete">${icon("trash")}</button>
    </div>`;
  }).join("");
  list.querySelectorAll(".ann").forEach((el) => {
    const a = findAnn(el.dataset.id);
    el.addEventListener("click", (e) => {
      if (e.target.closest(".del")) { deleteAnnotation(a); return; }
      jumpTo(a.rects[0].p, a.rects[0].y, a);
    });
  });
}

function jumpTo(page, y = 0, flashAnn = null) {
  const div = pageDiv(page);
  if (!div) return;
  const top = div.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
  container.scrollTo({ top: top + y * div.clientHeight - 80, behavior: "smooth" });
  if (flashAnn) {
    setTimeout(() => {
      drawPage(page);
      viewerEl.querySelectorAll(`[data-ann="${flashAnn.id}"]`).forEach((el) => el.classList.add("mk-flash"));
    }, 450);
  }
}

// ---------- outline ----------

function renderOutline() {
  const list = $("outlineList");
  if (!doc.sections.length) {
    list.innerHTML = `<div class="muted pad">No text found (this may be a scanned PDF).</div>`;
    return;
  }
  list.innerHTML = doc.sections.map((s) => `
    <div class="sec ${state.summaries[s.key] ? "done" : ""}" data-key="${esc(s.key)}">
      <div class="t">${esc(s.title)}<div class="p">p.${s.page}</div></div>
      <button class="sum" title="Summarize this section">${icon("sparkle")}</button>
    </div>`).join("");
  list.querySelectorAll(".sec").forEach((el) => {
    const s = doc.sections.find((x) => x.key === el.dataset.key);
    el.addEventListener("click", (e) => {
      if (e.target.closest(".sum")) summarize(s);
      else jumpTo(s.page, s.box?.y ?? 0);
    });
  });
  markCurrentSection();
}

function sectionAtLine(index) {
  let cur = doc.sections[0];
  for (const s of doc.sections) if (s.start <= index) cur = s;
  return cur;
}

let scrollFrame = 0;
container.addEventListener("scroll", () => {
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; markCurrentSection(); ruler.render(); });
});

// The page and section at the reading position (a third of the way down the view).
function readingPosition() {
  if (!doc?.sections.length) return null;
  const cr = container.getBoundingClientRect();
  const p = pageAt(cr.left + cr.width / 2, cr.top + cr.height * 0.3);
  if (!p) return null;
  let section = doc.sections[0];
  for (const s of doc.sections) {
    const sy = s.box?.y ?? doc.lines[s.start]?.box.y ?? 0;
    if (s.page < p.n || (s.page === p.n && sy <= p.fy)) section = s;
  }
  return { page: p.n, section };
}

function markCurrentSection() {
  const pos = readingPosition();
  if (!pos) return;
  const cur = pos.section;
  $("outlineList").querySelectorAll(".sec").forEach((el) => {
    const on = el.dataset.key === cur.key;
    if (on && !el.classList.contains("current")) el.scrollIntoView({ block: "nearest" });
    el.classList.toggle("current", on);
  });
}

// ---------- Claude ----------

const T = {
  zh: { one: "一句话：", points: "要点", terms: "关键概念：" },
  en: { one: "In one line:", points: "Key points", terms: "Key terms:" },
};

function summaryPrompt(s) {
  const t = T[state.lang];
  let text = sectionText(doc, s);
  if (text.length > 60000) text = text.slice(0, 60000) + "\n[…]";
  return `I'm reading "${meta.title}". Summarize the section "${s.title}" (starts on page ${s.page}) so I can grasp it in 30 seconds.

<document>
${text}
</document>

Use exactly this format:
**${t.one}** what this section says and why it matters, in one sentence.

**${t.points}**
- 3 to 5 bullets, one idea each, short

**${t.terms}** up to 3 important terms or concepts from this section, each with a plain one-line explanation. Leave this part out if there are none.`;
}

async function summarize(s) {
  if (!s) return;
  setUi({ side: true, tab: "claude" });
  const last = state.chat[state.chat.length - 1];
  if (last?.kind === "summary" && last.key === s.key && !last.error) { scrollToMsg(last); return; }
  const cached = state.summaries[s.key];
  const provider = caps.provider;
  const msg = { id: newId(), role: "assistant", kind: "summary", key: s.key, title: s.title, page: s.page, content: cached || "", source: cached ? state.summarySources?.[s.key] || "claude" : provider };
  state.chat.push(msg);
  renderChat();
  scrollToMsg(msg);
  if (cached) { saveState(); return; }

  // no AI: the section's key sentences, picked on this computer (instant, not cached: it's cheap to redo)
  if (provider === "none") {
    msg.source = "extract";
    msg.content = extractiveSummary(sectionText(doc, s), state.lang);
    renderMsg(msg);
    saveState();
    return;
  }
  // the browser's own Summarizer when it has one; otherwise the active chat model
  if (provider === "builtin" && (await builtinStatus("summarizer")) !== "unavailable") {
    busy = true;
    msg.pending = true;
    renderMsg(msg);
    try {
      msg.content = await builtinSummarize(sectionText(doc, s), {
        lang: state.lang, context: `A section titled "${s.title}" from the paper "${meta.title}".`,
        onText: (t) => { msg.content = t; renderMsg(msg); },
      });
    } catch (e) {
      // the browser's model didn't run: fall back to key sentences rather than leaving an error
      msg.source = "extract";
      msg.content = `*(The browser's built-in AI couldn't run, so these are automatically picked key sentences.)*\n\n${extractiveSummary(sectionText(doc, s), state.lang)}`;
    }
    msg.pending = false;
    busy = false;
    renderMsg(msg);
    if (msg.source === "extract") { saveState(); return; }
  } else {
    await stream(msg, [{ role: "user", content: summaryPrompt(s) }], { provider });
  }
  if (!msg.error && msg.content) {
    state.summaries[s.key] = msg.content;
    (state.summarySources ||= {})[s.key] = msg.source;
    renderOutline();
  }
  saveState();
}

function askAbout(sel, existing = null) {
  const a = existing || addAnnotation(sel, "highlight", "blue", { asked: true });
  quote = { text: a.text, annId: a.id, page: a.rects[0].p };
  setUi({ side: true, tab: "claude" });
  renderQuote();
  $("askInput").focus();
}

function renderQuote() {
  $("quoteBox").hidden = !quote;
  if (quote) $("quoteText").textContent = quote.text;
  renderChips();
}
$("quoteClear").onclick = () => { quote = null; renderQuote(); };

function renderChips() {
  let chips = quote
    ? ["Explain this concept", "Give an everyday example", "Say it in one sentence", "Why does it matter here"]
    : ["Highlight key concepts in this section", "Summarize the whole paper", "What is the core argument"];
  if (!caps.claude) chips = chips.slice(quote ? 0 : 1); // only Claude can write highlights into the PDF
  if (!caps.ask) chips = [];
  const all = [...chips.map((c) => ({ label: c })), ...(quote ? [{ label: "Translate to Chinese", translate: true }] : [])];
  $("chips").innerHTML = all.map((c, i) => `<button class="chip ${c.translate ? "zh" : ""}" data-i="${i}">${esc(c.label)}</button>`).join("");
  $("chips").querySelectorAll(".chip").forEach((b) => (b.onclick = () => {
    const c = all[Number(b.dataset.i)];
    if (c.translate) { const q = quote; quote = null; renderQuote(); translateSelection({ text: q.text, rects: [{ p: q.page }] }, findAnn(q.annId)); }
    else send(c.label);
  }));
}

// Translate a passage (Chinese ↔ English) into the chat. Claude when available, else the browser's own translator.
async function translateSelection(sel, existing = null) {
  if (!sel?.text || busy) return;
  const toZh = !/[\u3400-\u9fff]/.test(sel.text);
  getSelection().removeAllRanges();
  setUi({ side: true, tab: "claude" });
  const user = { id: newId(), role: "user", kind: "translate", content: toZh ? "Translate to Chinese" : "Translate to English",
    quote: { text: sel.text, annId: existing?.id || null, page: sel.rects?.[0]?.p } };
  const reply = { id: newId(), role: "assistant", kind: "translate", content: "", pending: true };
  state.chat.push(user, reply);
  renderChat();
  busy = true;
  try {
    reply.content = await translateText(sel.text, toZh ? "zh" : "en", { onText: (t) => { reply.content = t; renderMsg(reply); } });
  } catch (e) {
    reply.error = true;
    reply.content = e.message;
  }
  reply.pending = false;
  busy = false;
  renderMsg(reply);
  saveState();
}

function contextFor(q) {
  const a = findAnn(q.annId);
  const lineIdx = doc.lines.findIndex((l) => l.page === q.page && a && l.box.y + l.box.h >= a.rects[0].y);
  const s = sectionAtLine(Math.max(0, lineIdx));
  let text = s ? sectionText(doc, s) : "";
  const at = text.indexOf(q.text.slice(0, 40));
  if (text.length > 8000) text = at >= 0 ? text.slice(Math.max(0, at - 4000), at + 4000) : text.slice(0, 8000);
  return { section: s?.title || "", text };
}

function wholeDocText(limit = 200000) {
  const t = sectionText(doc, { start: 0, end: doc.lines.length });
  return t.length > limit ? t.slice(0, limit) + "\n[…]" : t;
}

function buildUserPrompt(question, q) {
  if (q) {
    const ctx = contextFor(q);
    return `I'm reading "${meta.title}". I highlighted this passage on page ${q.page}${ctx.section ? ` (section "${ctx.section}")` : ""}:

<highlight>
${q.text}
</highlight>

Surrounding text from the same section, for context:
<document>
${ctx.text}
</document>

My question about the highlighted passage: ${question}`;
  }
  // the section on screen, in full, so Claude can quote it even when the whole paper was cut short
  const pos = readingPosition();
  let where = "";
  if (pos) {
    let text = sectionText(doc, pos.section);
    if (text.length > 30000) text = text.slice(0, 30000) + "\n[…]";
    where = `\n\nI'm currently reading page ${pos.page}, section "${pos.section.title}". Its text:\n<document>\n${text}\n</document>`;
  }
  // first free question in this conversation: include the whole paper once
  const hasDoc = state.chat.some((m) => m.role === "user" && m.withDoc);
  if (!hasDoc) {
    return { content: `I'm reading "${meta.title}". Here is its full text:

<document>
${wholeDocText()}
</document>

${question}${where}`, withDoc: true };
  }
  return question + where;
}

async function send(text) {
  text = (text ?? $("askInput").value).trim();
  if (!text || busy || !doc || !caps.ask) return;
  $("askInput").value = "";
  autoGrow();
  const built = buildUserPrompt(text, quote);
  const prompt = typeof built === "string" ? built : built.content;
  const user = { id: newId(), role: "user", content: text, prompt, quote: quote ? { ...quote } : null, withDoc: typeof built !== "string" };
  quote = null;
  renderQuote();
  state.chat.push(user);
  const reply = { id: newId(), role: "assistant", content: "" };
  state.chat.push(reply);
  renderChat();
  await stream(reply, historyForApi(user));
  saveState();
}

// Earlier turns go in short form; the newest question carries its full context.
function historyForApi(latest) {
  const turns = state.chat.filter((m) => !m.error && m.content && m.kind !== "summary" && m.kind !== "translate" && m !== latest).slice(-8);
  const msgs = turns.map((m) => ({ role: m.role, content: m.role === "user" ? (m.withDoc ? m.prompt : m.quote ? `About the passage "${m.quote.text.slice(0, 300)}": ${m.content}` : m.content) : m.content }));
  msgs.push({ role: "user", content: latest.prompt });
  // the paper's full text is sent with the first free question; keep it if that question scrolled out
  const docMsg = state.chat.find((m) => m.role === "user" && m.withDoc);
  if (docMsg && docMsg !== latest && !turns.includes(docMsg)) msgs.unshift({ role: "user", content: docMsg.prompt }, { role: "assistant", content: "OK, I have the document." });
  return msgs;
}

async function stream(msg, messages, { provider } = {}) {
  busy = true;
  msg.content = "";
  msg.error = false;
  msg.pending = true;
  renderMsg(msg);
  try {
    msg.content = await streamChat(messages, {
      lang: state.lang, provider,
      onText: (t) => { msg.content = t; renderMsg(msg); },
    });
    if (msg.kind !== "summary") applyClaudeAnnotations(msg);
  } catch (e) {
    msg.error = true;
    msg.content = e.message;
  } finally {
    msg.pending = false;
    busy = false;
    renderMsg(msg);
  }
}

// ---------- highlights and notes written by Claude ----------

const ANN_BLOCK = /```annotations\s*([\s\S]*?)(```|$)/;

function applyClaudeAnnotations(msg) {
  const m = msg.content.match(ANN_BLOCK);
  if (!m) return;
  msg.content = msg.content.replace(ANN_BLOCK, "").trim();
  let items;
  try { items = JSON.parse(m[1].trim()); } catch { msg.missed = -1; return; }
  if (!Array.isArray(items)) return;
  const added = [];
  let missed = 0;
  for (const it of items) {
    if (!it || typeof it.quote !== "string") continue;
    const hit = findQuote(doc, it.quote, Number(it.page) || null);
    if (!hit) { missed++; continue; }
    const dup = state.annotations.some((a) => a.by === "claude" && a.text === it.quote && a.rects[0].p === hit.page);
    if (dup) continue;
    const a = {
      id: newId(), type: "highlight", color: COLORS.includes(it.color) ? it.color : "yellow",
      text: it.quote, rects: mergeRects(hit.rects), note: String(it.note || "").trim(), createdAt: Date.now(), by: "claude",
    };
    state.annotations.push(a);
    added.push(a.id);
  }
  msg.added = added;
  msg.missed = missed;
  redrawAll();
  renderAnnList();
  const first = findAnn(added[0]);
  if (first) jumpTo(first.rects[0].p, first.rects[0].y, first);
}

function undoClaudeAnnotations(msg) {
  const ids = new Set(msg.added || []);
  const pages = state.annotations.filter((a) => ids.has(a.id)).flatMap((a) => a.rects.map((r) => r.p));
  state.annotations = state.annotations.filter((a) => !ids.has(a.id));
  msg.added = [];
  msg.undone = true;
  redrawPages(pages);
  renderAnnList();
  renderMsg(msg);
  saveState();
}

function addedCardHtml(m) {
  if (m.undone) return `<div class="ann-card muted">These highlights were removed</div>`;
  if (m.missed === -1) return `<div class="ann-card muted">The highlights came back in the wrong format and weren't added. Try asking again.</div>`;
  const anns = (m.added || []).map(findAnn).filter(Boolean);
  if (!anns.length && !m.missed) return "";
  const items = anns.map((a) => `<button class="ann-card-item" data-goto="${a.id}">
      <span class="dot c-${a.color}"></span><span class="qt">${esc(a.text)}</span><small>p.${a.rects[0].p}</small></button>`).join("");
  return `<div class="ann-card">
    <div class="ann-card-head">${icon("highlight")}<span>Added ${anns.length} highlight${anns.length === 1 ? "" : "s"} with notes</span>
      ${anns.length ? `<button class="undo" data-undo="${m.id}">Undo</button>` : ""}</div>
    ${items}
    ${m.missed ? `<div class="miss">${m.missed} couldn't be found in the text and were skipped</div>` : ""}
  </div>`;
}

function md(text) {
  return window.DOMPurify.sanitize(window.marked.parse(text || "", { breaks: true }));
}

function msgHtml(m) {
  if (m.role === "user") {
    return `${m.quote ? `<div class="q" data-ann="${m.quote.annId}">${esc(m.quote.text)}</div>` : ""}<div class="bubble">${esc(m.content)}</div>`;
  }
  // while streaming, hide the raw highlight data and say what's happening instead
  const cut = m.pending ? m.content.indexOf("```annotations") : -1;
  const shown = cut >= 0 ? m.content.slice(0, cut) : m.content;
  const body = m.pending && !shown
    ? `<div class="md thinking typing">${m.kind === "summary" ? "Reading this section" : m.kind === "translate" ? "Translating" : cut >= 0 ? "Marking the text" : "Thinking"}</div>`
    : `<div class="md ${m.pending && cut < 0 ? "typing" : ""}">${md(shown)}</div>${cut >= 0 ? `<div class="md thinking typing">Marking the text</div>` : ""}`;
  if (m.kind === "summary") {
    const tag = m.source === "extract" ? "Key sentences" : m.source === "builtin" ? "Built-in AI" : "";
    return `<div class="sum-head" data-jump="${esc(m.key)}">${icon("sparkle")}<span>${esc(m.title)}</span>${tag ? `<em class="src-tag">${tag}</em>` : ""}<small>p.${m.page} ↗</small></div>${body}`;
  }
  return body + addedCardHtml(m);
}

function renderMsg(m) {
  let el = $("chat").querySelector(`[data-msg="${m.id}"]`);
  if (!el) { renderChat(); return; }
  el.className = msgClass(m);
  el.innerHTML = msgHtml(m);
  // a summary is read from its title down; chat replies follow the newest text
  if (m.kind === "summary") scrollToMsg(m);
  else scrollChatToEnd();
}

const msgClass = (m) => `msg ${m.role} ${m.kind || ""} ${m.error ? "error" : ""}`;

function renderChat() {
  const chat = $("chat");
  if (!state.chat.length) {
    chat.innerHTML = `<div class="chat-empty"><h4>Stuck on something? Ask.</h4>
      <ol><li>Select text → right-click → <b>Ask about this</b> (or press <b>A</b>)</li>
      <li>Click a section heading or the <b>✦</b> on the left for a quick summary</li>
      <li>Or type a question below</li></ol>
      <p class="hint-zh">Prefer Chinese? Switch <b>Answers</b> to 中文 above, or select text and press <b>T</b> to translate it.</p></div>`;
    renderChips();
    return;
  }
  chat.innerHTML = state.chat.map((m) => `<div class="${msgClass(m)}" data-msg="${m.id}">${msgHtml(m)}</div>`).join("");
  renderChips();
  scrollChatToEnd();
}

$("chat").addEventListener("click", (e) => {
  const go = e.target.closest("[data-goto]");
  if (go) { const a = findAnn(go.dataset.goto); if (a) jumpTo(a.rects[0].p, a.rects[0].y, a); return; }
  const undo = e.target.closest("[data-undo]");
  if (undo) { const m = state.chat.find((x) => x.id === undo.dataset.undo); if (m) undoClaudeAnnotations(m); return; }
  const head = e.target.closest("[data-jump]");
  if (head) { const s = doc?.sections.find((x) => x.key === head.dataset.jump); if (s) jumpTo(s.page, s.box?.y ?? 0); return; }
  const q = e.target.closest(".q[data-ann]");
  if (q) { const a = findAnn(q.dataset.ann); if (a) jumpTo(a.rects[0].p, a.rects[0].y, a); }
});

function scrollToMsg(m) {
  const el = $("chat").querySelector(`[data-msg="${m.id}"]`);
  if (el) $("chat").scrollTop += el.getBoundingClientRect().top - $("chat").getBoundingClientRect().top - 8;
}

function scrollChatToEnd() {
  const c = $("chat");
  c.scrollTop = c.scrollHeight;
}

function autoGrow() {
  const ta = $("askInput");
  ta.style.height = "auto";
  ta.style.height = Math.min(ta.scrollHeight, 160) + "px";
}
$("askInput").addEventListener("input", autoGrow);
$("askInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});
$("askSend").onclick = () => send();

const newId = () => crypto.randomUUID().slice(0, 12);

// ---------- 划重点: Claude marks the sentences a close reading depends on ----------
// Kept apart from the reader's own annotations: one colour, one switch, never listed one by one.

const SKIP_SECTIONS = /^(references?|bibliography|works cited|acknowledg|contributors|table of contents|参考文献|致谢|目录)/i;
const CHUNK_CHARS = 36000;
let keyRun = null; // { done, total, errors, lastError } while Claude is working

// The paper split into page ranges small enough for one request each; reference lists are left out.
function keyChunks() {
  const pageText = new Map();
  for (const l of doc.lines) {
    if (SKIP_SECTIONS.test(sectionAtLine(l.index)?.title.trim() || "")) continue;
    pageText.set(l.page, (pageText.get(l.page) || "") + l.text + "\n");
  }
  const chunks = [];
  let cur = null;
  for (const [page, text] of [...pageText].sort((a, b) => a[0] - b[0])) {
    if (!cur || cur.len + text.length > CHUNK_CHARS) { cur = { pages: [], text: "", len: 0 }; chunks.push(cur); }
    cur.pages.push(page);
    cur.text += `[Page ${page}]\n${text}`;
    cur.len += text.length;
  }
  chunks.forEach((c) => (c.key = `${c.pages[0]}-${c.pages[c.pages.length - 1]}`));
  return chunks;
}

function keyPrompt(c) {
  return `I'm reading "${meta.title}" closely. Below are pages ${c.pages[0]}–${c.pages[c.pages.length - 1]} (pages are marked [Page N]).

<document>
${c.text}
</document>

Pick the sentences I must understand to follow this paper: the thesis and main claims, key definitions, central findings or evidence, the core steps of the argument, conclusions and important caveats.
Skip background filler, examples that only illustrate, author lists, captions, citations and boilerplate.
Be selective: about 1–3 per page where the text is dense, none where nothing matters; never more than about 15% of the text.

Reply with ONLY a JSON array, no other text:
[{"page": 12, "quote": "sentence copied exactly from the document"}]
Each quote: copied character for character from the text above, from one page, a full sentence or its key clause (5–40 words). No ellipses.`;
}

async function claudeText(content) {
  return streamChat([{ role: "user", content }], { lang: state.lang });
}

function parseJsonArray(text) {
  const a = text.indexOf("["), b = text.lastIndexOf("]");
  if (a < 0 || b < a) return [];
  try { const v = JSON.parse(text.slice(a, b + 1)); return Array.isArray(v) ? v : []; } catch { return []; }
}

// Without Claude: pick key sentences on this computer (instant), in the same format.
function runExtractKeyPoints() {
  const pageText = new Map();
  for (const l of doc.lines) {
    if (SKIP_SECTIONS.test(sectionAtLine(l.index)?.title.trim() || "")) continue;
    pageText.set(l.page, (pageText.get(l.page) || "") + l.text + "\n");
  }
  const picks = keySentencesByPage([...pageText].map(([page, text]) => ({ page, text })));
  const kp = (state.keypoints = { items: [], doneChunks: keyChunks().map((c) => c.key), visible: true, source: "extract" });
  for (const it of picks) {
    const hit = findQuote(doc, it.quote, it.page);
    if (!hit || hit.page !== it.page || kp.items.some((k) => k.text === it.quote)) continue;
    kp.items.push({ id: newId(), text: it.quote, rects: mergeRects(hit.rects) });
  }
  redrawAll();
  renderKeyBtn();
  saveState();
  toast(`Marked ${kp.items.length} key sentences automatically (no AI; Claude would pick more precisely)`, 4000);
}

async function runKeyPoints(restart = false) {
  if (keyRun || !doc) return;
  if (!caps.aiKeypoints) { runExtractKeyPoints(); return; }
  const chunks = keyChunks();
  if (restart || !state.keypoints) state.keypoints = { items: [], doneChunks: [], visible: true };
  const kp = state.keypoints;
  kp.visible = true;
  redrawAll();
  const todo = chunks.filter((c) => !kp.doneChunks.includes(c.key));
  keyRun = { done: chunks.length - todo.length, total: chunks.length, errors: 0, lastError: "" };
  renderKeyBtn();
  saveState();

  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const c = todo[next++];
      try {
        for (const it of parseJsonArray(await claudeText(keyPrompt(c)))) {
          if (!it || typeof it.quote !== "string") continue;
          const hit = findQuote(doc, it.quote, Number(it.page) || c.pages[0]);
          if (!hit || !c.pages.includes(hit.page) || kp.items.some((k) => k.text === it.quote)) continue;
          kp.items.push({ id: newId(), text: it.quote, rects: mergeRects(hit.rects) });
        }
        kp.doneChunks.push(c.key);
        redrawPages(c.pages);
      } catch (e) {
        keyRun.errors++;
        keyRun.lastError = e.message;
      }
      keyRun.done++;
      renderKeyBtn();
      saveState();
    }
  };
  await Promise.all([worker(), worker(), worker()]); // three page ranges at a time

  const { errors, lastError } = keyRun;
  keyRun = null;
  renderKeyBtn();
  if (errors) toast(`${errors} part${errors === 1 ? "" : "s"} couldn't be finished (${lastError.slice(0, 60)}). Click "Key points" again to continue.`, 6000);
  else toast(`Marked ${kp.items.length} key sentences`);
}

function renderKeyBtn() {
  const b = $("keyBtn");
  const kp = state?.keypoints;
  if (keyRun) {
    b.innerHTML = `${icon("marker")}<span>Marking ${keyRun.done}/${keyRun.total}</span>`;
    b.classList.add("active", "working");
    return;
  }
  b.classList.remove("working");
  b.innerHTML = `${icon("marker")}<span>Key points</span>`;
  b.classList.toggle("active", !!kp?.visible && kp.items.length > 0);
}

function setKeysVisible(v) {
  state.keypoints.visible = v;
  redrawAll();
  renderKeyBtn();
  saveState();
}

$("keyBtn").onclick = () => {
  if (!doc) { toast("Still loading the document…"); return; }
  if (keyRun) { toast("Marking key points: keep reading, they'll appear as they're found"); return; }
  const kp = state.keypoints;
  if (!kp) { runKeyPoints(); return; }
  const incomplete = keyChunks().some((c) => !kp.doneChunks.includes(c.key));
  const r = $("keyBtn").getBoundingClientRect();
  showMenu(r.left, r.bottom + 6, [
    { heading: true, label: `${kp.items.length} key sentences marked${incomplete ? " (not finished)" : ""}` },
    kp.visible
      ? { icon: "eyeOff", label: "Hide key points", onClick: () => setKeysVisible(false) }
      : { icon: "eye", label: "Show key points", onClick: () => setKeysVisible(true) },
    ...(incomplete ? [{ icon: "marker", label: "Finish the rest", onClick: () => runKeyPoints() }] : []),
    { icon: "sparkle", label: "Mark again from scratch", onClick: () => runKeyPoints(true) },
    "hr",
    { icon: "trash", label: "Clear all key points", danger: true, onClick: () => { state.keypoints = null; redrawAll(); renderKeyBtn(); saveState(); } },
  ]);
};

function removeKeyPoint(k) {
  state.keypoints.items = state.keypoints.items.filter((x) => x !== k);
  redrawPages(k.rects.map((r) => r.p));
  saveState();
}

// Turning a key point into a normal annotation lets the reader colour it, add a note or ask about it.
function keyToAnnotation(k, color, extra = {}) {
  removeKeyPoint(k);
  const a = { id: newId(), type: "highlight", color, text: k.text, rects: k.rects, note: "", createdAt: Date.now(), ...extra };
  state.annotations.push(a);
  redrawPages(a.rects.map((r) => r.p));
  renderAnnList();
  saveState();
  return a;
}

function keyPointMenu(k, x, y) {
  showMenu(x, y, [
    { heading: true, label: state.keypoints?.source === "extract" ? "Picked automatically" : "Marked by Claude" },
    { icon: "sparkle", label: "Ask about this", onClick: () => askAbout(null, keyToAnnotation(k, "blue", { asked: true })) },
    { icon: "note", label: "Add note", onClick: () => { const a = keyToAnnotation(k, "yellow"); openNoteEditor(a, annRect(a)); } },
    { icon: "highlight", label: "Make it my highlight", onClick: () => keyToAnnotation(k, "yellow") },
    { icon: "copy", label: "Copy", onClick: () => navigator.clipboard.writeText(k.text).then(() => toast("Copied")) },
    "hr",
    { icon: "x", label: "Not key, remove", onClick: () => removeKeyPoint(k) },
  ]);
}

// ---------- export ----------

$("exportBtn").onclick = async () => {
  if (!pdf) return;
  if (!state.annotations.length && !state.keypoints?.visible) { toast("No annotations yet: highlight something or add a note first"); return; }
  const btn = $("exportBtn");
  btn.disabled = true;
  try {
    const bytes = new Uint8Array(await (await getFile(docId)).arrayBuffer());
    const keys = state.keypoints?.visible
      ? state.keypoints.items.map((k) => ({ type: "highlight", color: "key", rects: k.rects, note: "", createdAt: Date.now() }))
      : [];
    const out = await buildAnnotatedPdf(pdf, bytes, [...keys, ...state.annotations]);
    const result = await saveBytes(out, `${meta.title} (annotated).pdf`);
    if (result === "saved") toast("Saved");
    if (result === "downloaded") toast("Saved to your Downloads folder");
  } catch (e) {
    console.error(e);
    toast("Couldn't save the PDF: " + e.message);
  } finally {
    btn.disabled = false;
  }
};

// ---------- focus ruler, read aloud, paper card (each in its own module; see AGENTS.md) ----------

/** Stream a long reply (the paper card) from the active AI. */
function streamClaude(messages, onText) {
  return streamChat(messages, { lang: state.lang, onText, maxTokens: 3000 });
}

const ruler = createRuler({ container, el: $("ruler"), button: $("rulerBtn"), doc: () => doc, pageDiv, pageAt });
$("rulerBtn").onclick = () => ruler.toggle();
addEventListener("resize", () => ruler.render());

const tts = createReadAloud({
  container, el: $("player"), button: $("speakBtn"), icon, toast, ruler, findQuote,
  doc: () => doc, pageDiv, redrawPages, sectionAtLine,
  lineAtReadingPosition: () => ruler.lineAtReadingPosition(),
});
$("speakBtn").onclick = () => tts.toggle();

const card = createPaperCard({
  el: $("cardBody"), docId, api, icon, toast, md, jumpTo, saveState, streamClaude, wholeDocText,
  canGenerate: () => caps.card,
  doc: () => doc, state: () => state, meta: () => meta,
});

init().catch((e) => {
  console.error(e);
  $("loading").textContent = "Couldn't open: " + e.message;
});
