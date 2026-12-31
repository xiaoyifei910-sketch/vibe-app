// Pulls the text out of every page and finds the document's major section headings.
// Coordinates are fractions of the page (0–1, top-left origin) so they survive zooming.

const NUMBERED = /^(\d{1,2}(\.\d{1,2})*\.?|[IVXLC]{1,6}\.|[A-H]\.|第[一二三四五六七八九十百\d]+[章节部分篇])\s*\S/;
const SUB_NUMBERED = /^\d{1,2}\.\d{1,2}/;
const ALL_CAPS = /^[A-Z0-9][A-Z0-9 \-–—:&,'’()/]{3,70}$/;
const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export async function extractDocument(pdf) {
  const lines = [];
  const pages = {}; // page number -> text items with their boxes, used to find quotes
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    let cur = null;
    pages[n] = [];
    const flush = () => { if (cur && cur.text.trim()) lines.push(finishLine(cur, vp)); cur = null; };
    for (const it of content.items) {
      if (typeof it.str !== "string") continue;
      if (!it.str.trim()) { if (it.hasEOL) flush(); continue; }
      const [, , c, d, e, f] = it.transform;
      const size = Math.hypot(c, d) || it.height || 10;
      const [x, y] = vp.convertToViewportPoint(e, f);
      const w = it.width || it.str.length * size * 0.5;
      pages[n].push({ str: it.str, x: x / vp.width, w: w / vp.width, top: (y - size * 0.85) / vp.height, h: (size * 1.12) / vp.height });
      const sameLine = cur && Math.abs(y - cur.y) < Math.max(size, cur.size) * 0.5 && x > cur.x1 - size;
      if (!sameLine) {
        flush();
        cur = { page: n, text: "", size, x0: x, x1: x, y, top: y - size, bottom: y + size * 0.25, chars: 0, sizes: [] };
      } else if (x - cur.x1 > size * 0.15 && !/\s$/.test(cur.text) && !/^\s/.test(it.str)) {
        cur.text += " ";
      }
      cur.text += it.str;
      cur.x1 = Math.max(cur.x1, x + w);
      cur.size = Math.max(cur.size, size);
      cur.top = Math.min(cur.top, y - size);
      cur.bottom = Math.max(cur.bottom, y + size * 0.25);
      cur.sizes.push([size, it.str.length]);
      if (it.hasEOL) flush();
    }
    flush();
    page.cleanup();
  }
  lines.forEach((l, i) => (l.index = i));

  let sections = await sectionsFromOutline(pdf, lines);
  if (sections.length < 2) sections = sectionsFromFonts(lines);
  if (sections.length < 2) sections = sectionsFromPages(pdf, lines);

  // Text before the first heading (title, abstract…) gets its own entry.
  if (sections.length && sections[0].start > 6) {
    sections.unshift({ title: "Opening / Abstract", page: 1, start: 0, box: null });
  }
  sections.forEach((s, i) => {
    s.end = i + 1 < sections.length ? sections[i + 1].start : lines.length;
    s.key = `${s.page}:${s.start}:${norm(s.title).slice(0, 24)}`;
  });
  return { lines, sections, pages };
}

function finishLine(l, vp) {
  const text = l.text.replace(/\s+/g, " ").trim();
  // the line's typical size, weighted by characters (ignores a stray big glyph)
  const weighted = l.sizes.reduce((a, [s, n]) => a + s * n, 0) / Math.max(1, l.sizes.reduce((a, [, n]) => a + n, 0));
  return {
    page: l.page, text, size: weighted,
    box: { x: l.x0 / vp.width, y: l.top / vp.height, w: (l.x1 - l.x0) / vp.width, h: (l.bottom - l.top) / vp.height },
  };
}

export function sectionText(doc, section) {
  let page = 0;
  return doc.lines.slice(section.start, section.end).map((l) => {
    const mark = l.page !== page ? `[Page ${l.page}]\n` : "";
    page = l.page;
    return mark + l.text;
  }).join("\n");
}

// ---------- finding a quoted passage on the page ----------

// Spaces, hyphens and typographic quotes differ between the PDF and a copied quote, so match without them.
function compact(s) {
  return s.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[\s\-\u00ad\u2010\u2011]+/g, "");
}

const pageIndexCache = new WeakMap();
function pageIndex(items) {
  if (pageIndexCache.has(items)) return pageIndexCache.get(items);
  let str = "";
  const map = []; // for every character of str: [item index, char offset in item]
  items.forEach((it, i) => {
    [...it.str].forEach((ch, j) => {
      for (const c of compact(ch)) { str += c; map.push([i, j]); }
    });
  });
  const idx = { str, map };
  pageIndexCache.set(items, idx);
  return idx;
}

/** Find `quote` in the document, trying `pageHint` and its neighbours first. Returns {page, rects} or null.
 *  `nearPoint` ({x, y} page fractions, optional): when the quote occurs more than once on a page, take the occurrence closest to it. */
export function findQuote(doc, quote, pageHint, nearPoint = null) {
  const want = compact(quote || "");
  if (want.length < 4) return null;
  const all = Object.keys(doc.pages).map(Number);
  const near = pageHint ? [pageHint, pageHint + 1, pageHint - 1] : [];
  const order = [...new Set([...near, ...all])].filter((p) => doc.pages[p]);
  // exact match first; then tolerate a garbled ending by matching the first 40 characters
  for (const tries of [[want, want.length], [want.slice(0, 40), want.length]]) {
    for (const p of order) {
      const idx = pageIndex(doc.pages[p]);
      let at = idx.str.indexOf(tries[0]);
      if (at < 0) continue;
      if (nearPoint && p === pageHint) {
        const dist = (i) => { const it = doc.pages[p][idx.map[i][0]]; return Math.abs(it.top - nearPoint.y) + Math.abs(it.x - nearPoint.x) * 0.5; };
        for (let next = idx.str.indexOf(tries[0], at + 1); next >= 0; next = idx.str.indexOf(tries[0], next + 1)) {
          if (dist(next) < dist(at)) at = next;
        }
      }
      const span = idx.map.slice(at, Math.min(idx.map.length, at + tries[1]));
      return { page: p, rects: rectsFor(doc.pages[p], span, p) };
    }
    if (want.length <= 40) break;
  }
  return null;
}

function rectsFor(items, span, p) {
  const ranges = new Map(); // item index -> [first char, last char]
  for (const [i, j] of span) {
    const r = ranges.get(i);
    ranges.set(i, r ? [Math.min(r[0], j), Math.max(r[1], j)] : [j, j]);
  }
  return [...ranges].map(([i, [a, b]]) => {
    const it = items[i];
    const n = Math.max(1, [...it.str].length);
    return { p, x: it.x + (it.w * a) / n, y: it.top, w: (it.w * (b + 1 - a)) / n, h: it.h };
  });
}

// ---------- 1. the PDF's own bookmarks ----------

async function sectionsFromOutline(pdf, lines) {
  let outline;
  try { outline = await pdf.getOutline(); } catch { return []; }
  if (!outline?.length) return [];
  // Word / Google Docs / InDesign exports often add hidden anchors as bookmarks ("_8c7649l2powu", "_Toc123")
  let items = outline.filter((i) => !isAnchorId(i.title));
  if (items.length === 1 && items[0].items?.length >= 2) items = items[0].items; // a single "title" bookmark wrapping the rest
  if (items.length < 2) return [];

  const out = [];
  for (const item of items) {
    try {
      let dest = item.dest;
      if (typeof dest === "string") dest = await pdf.getDestination(dest);
      if (!Array.isArray(dest)) continue;
      const pageIndex = typeof dest[0] === "object" ? await pdf.getPageIndex(dest[0]) : dest[0];
      const page = pageIndex + 1;
      const pageLines = lines.filter((l) => l.page === page);
      if (!pageLines.length) continue;
      const want = norm(item.title);
      let best = null;
      if (want) {
        best = pageLines.find((l) => { const t = norm(l.text); return t && (t.startsWith(want.slice(0, 20)) || want.startsWith(t) && t.length >= 4); });
      }
      if (!best) {
        let y = 0;
        const kind = dest[1]?.name;
        const top = kind === "XYZ" ? dest[3] : kind === "FitH" || kind === "FitBH" ? dest[2] : null;
        if (typeof top === "number") {
          const vp = (await pdf.getPage(page)).getViewport({ scale: 1 });
          y = vp.convertToViewportPoint(0, top)[1] / vp.height;
        }
        best = pageLines.find((l) => l.box.y >= y - 0.01) || pageLines[0];
      }
      out.push({ title: item.title.trim(), page, start: best.index, box: norm(best.text).startsWith(want.slice(0, 12)) ? best.box : null });
    } catch { /* skip broken bookmark */ }
  }
  out.sort((a, b) => a.start - b.start);
  return out.filter((s, i) => i === 0 || s.start !== out[i - 1].start);
}

function isAnchorId(title) {
  const t = (title || "").trim();
  if (!t) return true;
  if (/^_\S+$/.test(t)) return true; // _8c7649l2powu, _Toc123456, _Ref98765
  return /^[a-z0-9]{10,}$/i.test(t) && /\d/.test(t) && /[a-z]/i.test(t); // bare random ids
}

// ---------- 2. typography: bigger-than-body lines ----------

function sectionsFromFonts(lines) {
  if (!lines.length) return [];
  const pages = new Set(lines.map((l) => l.page)).size;

  // body text size = the size most characters are set in
  const hist = new Map();
  for (const l of lines) {
    const k = Math.round(l.size * 2) / 2;
    hist.set(k, (hist.get(k) || 0) + l.text.length);
  }
  const body = [...hist.entries()].sort((a, b) => b[1] - a[1])[0][0];

  // running headers / footers repeat on many pages
  const repeats = new Map();
  for (const l of lines) {
    const k = norm(l.text.replace(/\d+/g, ""));
    if (!k) continue;
    if (!repeats.has(k)) repeats.set(k, new Set());
    repeats.get(k).add(l.page);
  }
  const isRepeated = (l) => {
    const s = repeats.get(norm(l.text.replace(/\d+/g, "")));
    return s && s.size >= 3 && s.size >= pages * 0.3;
  };

  const candidates = [];
  for (const l of lines) {
    const t = l.text;
    if (t.length < 2 || t.length > 160 || !/\p{L}/u.test(t) || isRepeated(l)) continue;
    if (/^(figure|fig\.|table|图|表)\s*\d/i.test(t)) continue;
    const sentenceLike = t.length > 70 && /[.。,:;，；]$/.test(t);
    if (sentenceLike) continue;
    const big = l.size >= body * 1.18;
    const numbered = NUMBERED.test(t) && l.size >= body * 1.04 && t.length <= 90;
    const caps = ALL_CAPS.test(t) && /[A-Z].*[A-Z]/.test(t) && l.size >= body * 0.98 && t.length <= 70;
    if (big || numbered || caps) candidates.push({ line: l, level: Math.round(l.size) });
  }

  // merge headings that wrap onto two lines
  const merged = [];
  for (const c of candidates) {
    const prev = merged[merged.length - 1];
    if (prev && c.line.index === prev.last + 1 && c.line.page === prev.page && Math.abs(c.level - prev.level) <= 0.5) {
      prev.title += " " + c.line.text;
      prev.box = union(prev.box, c.line.box);
      prev.last = c.line.index;
      continue;
    }
    merged.push({ title: c.line.text, page: c.line.page, start: c.line.index, last: c.line.index, level: c.level, box: { ...c.line.box } });
  }
  if (!merged.length) return [];

  // pick the top level(s): the biggest sizes until there are a few sections
  const bySize = new Map();
  for (const m of merged) bySize.set(m.level, [...(bySize.get(m.level) || []), m]);
  const sizes = [...bySize.keys()].sort((a, b) => b - a);
  // the document title: biggest size, only on page 1, at most two lines
  if (sizes.length > 1 && bySize.get(sizes[0]).every((m) => m.page === 1) && bySize.get(sizes[0]).length <= 2) sizes.shift();

  let chosen = [];
  for (const s of sizes) {
    if (chosen.length >= 3) break;
    const next = chosen.concat(bySize.get(s));
    if (chosen.length && next.length > 60) break;
    chosen = next;
  }
  // with numbered headings, keep "2" and drop "2.1" if there are enough top-level ones
  const top = chosen.filter((m) => !SUB_NUMBERED.test(m.title));
  if (top.length >= 3 && top.length < chosen.length && chosen.some((m) => SUB_NUMBERED.test(m.title))) chosen = top;
  return chosen.sort((a, b) => a.start - b.start).slice(0, 80);
}

function union(a, b) {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

// ---------- 3. fallback: one section per page ----------

function sectionsFromPages(pdf, lines) {
  const out = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const first = lines.find((l) => l.page === n);
    if (first) out.push({ title: `Page ${n}`, page: n, start: first.index, box: null });
  }
  return out;
}
