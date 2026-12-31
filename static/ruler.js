// Focus ruler: a band over the line being read; the rest of the page is dimmed.
// It follows the mouse, or moves line by line with ↑ / ↓ (also k / j). F toggles it, Shift+F switches 1 ↔ 3 lines.
// The band snaps to the text lines found by sections.js (doc.lines), so it works on two-column papers too.
//
// ctx (from reader.js): { container, el, button, doc(), pageDiv(n), pageAt(x, y) }

const PREF_KEY = "fr-ruler";

export function createRuler(ctx) {
  const pref = { on: false, lines: 1 };
  try { Object.assign(pref, JSON.parse(localStorage.getItem(PREF_KEY) || "{}")); } catch {}
  let line = null;        // index into doc.lines of the first line under the band
  let byPage = null;      // page number -> lines on that page, built once the document text is ready

  const save = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(pref)); } catch {} };

  function pageLines(n) {
    const doc = ctx.doc();
    if (!doc) return [];
    if (!byPage) {
      byPage = new Map();
      for (const l of doc.lines) {
        if (!byPage.has(l.page)) byPage.set(l.page, []);
        byPage.get(l.page).push(l);
      }
    }
    return byPage.get(n) || [];
  }

  const overlapsX = (a, b) => Math.min(a.box.x + a.box.w, b.box.x + b.box.w) - Math.max(a.box.x, b.box.x) > -0.01;

  // The line under a point: same column first (x inside the line), then the nearest by height.
  function lineAt(page, fx, fy) {
    let best = null, bestD = Infinity;
    for (const l of pageLines(page)) {
      const inCol = fx >= l.box.x - 0.03 && fx <= l.box.x + l.box.w + 0.03;
      const d = Math.abs(l.box.y + l.box.h / 2 - fy) + (inCol ? 0 : 0.5);
      if (d < bestD) { bestD = d; best = l; }
    }
    return best;
  }

  // The band's lines: the current one plus the next ones in the same column.
  function group(l) {
    const out = [l];
    const doc = ctx.doc();
    for (let i = l.index + 1; out.length < pref.lines && i < doc.lines.length; i++) {
      const n = doc.lines[i];
      if (n.page !== l.page) break;
      if (overlapsX(n, l) && n.box.y > l.box.y) out.push(n);
    }
    return out;
  }

  // Horizontal extent: the widest of the nearby lines in the same column, so short lines still get a full band.
  function columnExtent(l) {
    const near = pageLines(l.page).filter((n) => Math.abs(n.index - l.index) <= 8 && overlapsX(n, l));
    const x0 = Math.min(...near.map((n) => n.box.x));
    const x1 = Math.max(...near.map((n) => n.box.x + n.box.w));
    return { x0, x1 };
  }

  function render() {
    document.body.classList.toggle("ruler-on", pref.on);
    ctx.button.classList.toggle("active", pref.on);
    const doc = ctx.doc();
    const l = doc && line != null ? doc.lines[line] : null;
    const div = l && ctx.pageDiv(l.page);
    if (!pref.on || !div) { ctx.el.hidden = true; return; }
    const g = group(l);
    const { x0, x1 } = columnExtent(l);
    const pr = div.getBoundingClientRect();
    const cr = ctx.container.getBoundingClientRect();
    const top = Math.min(...g.map((n) => n.box.y));
    const bottom = Math.max(...g.map((n) => n.box.y + n.box.h));
    const padY = Math.max(4, (bottom - top) * pr.height * (pref.lines > 1 ? 0.08 : 0.35));
    const padX = 10;
    Object.assign(ctx.el.style, {
      left: `${pr.left - cr.left + x0 * pr.width - padX}px`,
      top: `${pr.top - cr.top + top * pr.height - padY}px`,
      width: `${(x1 - x0) * pr.width + padX * 2}px`,
      height: `${(bottom - top) * pr.height + padY * 2}px`,
    });
    ctx.el.hidden = false;
  }

  function setLine(index, { scroll = false } = {}) {
    const doc = ctx.doc();
    if (!doc || index == null || index < 0 || index >= doc.lines.length) return;
    line = index;
    render();
    if (scroll) keepInView();
  }

  // Keep the band in the middle band of the view so the eyes don't have to travel.
  function keepInView() {
    if (ctx.el.hidden) return;
    const c = ctx.container;
    const h = c.clientHeight;
    const top = parseFloat(ctx.el.style.top);
    if (top < h * 0.2 || top > h * 0.65) {
      c.scrollTo({ top: c.scrollTop + top - h * 0.35, behavior: "smooth" });
    }
  }

  function lineAtReadingPosition() {
    const cr = ctx.container.getBoundingClientRect();
    const p = ctx.pageAt(cr.left + cr.width / 2, cr.top + cr.height * 0.35);
    return p ? lineAt(p.n, 0.5, p.fy) : null;
  }

  function toggle(on = !pref.on) {
    pref.on = on;
    save();
    if (on && line == null) line = lineAtReadingPosition()?.index ?? null;
    render();
  }

  function cycleLines() {
    pref.lines = pref.lines === 1 ? 3 : 1;
    save();
    render();
  }

  // mouse: the band follows the pointer
  let frame = 0;
  ctx.container.addEventListener("mousemove", (e) => {
    if (!pref.on || e.buttons || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const p = ctx.pageAt(e.clientX, e.clientY);
      if (!p) return;
      const l = lineAt(p.n, p.fx, p.fy);
      if (l && l.index !== line) setLine(l.index);
    });
  });

  // keys: F toggles, Shift+F switches size, ↑ ↓ / k j step through lines while it's on
  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.("input, textarea, select, [contenteditable]")) return;
    if (e.key === "f" || e.key === "F") {
      if (!getSelection().isCollapsed) return;
      e.preventDefault();
      if (e.shiftKey) { if (!pref.on) toggle(true); cycleLines(); } else toggle();
      return;
    }
    if (!pref.on || !ctx.doc()) return;
    const down = e.key === "ArrowDown" || e.key === "j";
    const up = e.key === "ArrowUp" || e.key === "k";
    if (!down && !up) return;
    e.preventDefault();
    if (line == null) line = lineAtReadingPosition()?.index ?? 0;
    const doc = ctx.doc();
    const step = down ? group(doc.lines[line]).length : -1;
    setLine(Math.min(doc.lines.length - 1, Math.max(0, line + step)), { scroll: true });
  });

  return {
    render,
    toggle,
    setLine,
    get on() { return pref.on; },
    get line() { return line; },
    lineAtReadingPosition,
    reset() { byPage = null; },
  };
}
