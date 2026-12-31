// Read aloud with the browser's built-in voices (speechSynthesis): free, offline, no Claude call.
// Speaks one sentence at a time, marks that sentence on the page and keeps it in view.
// If the focus ruler is on, the ruler follows the spoken line.
//
// ctx (from reader.js): { container, doc(), pageDiv(n), redrawPages(pages), findQuote(doc, quote, page),
//                         sectionAtLine(i), lineAtReadingPosition(), ruler, toast(msg), button, el }

const PREF_KEY = "fr-tts";
const RATES = [0.8, 1, 1.2, 1.4, 1.7, 2];
const SKIP_SECTIONS = /^(references?|bibliography|works cited|acknowledg|contributors|table of contents|参考文献|致谢|目录)/i;
const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;

export function createReadAloud(ctx) {
  const synth = window.speechSynthesis;
  const pref = { rate: 1, voices: {} }; // voices: lang ("zh" | "en") -> voiceURI
  try { Object.assign(pref, JSON.parse(localStorage.getItem(PREF_KEY) || "{}")); } catch {}
  const save = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(pref)); } catch {} };

  let sentences = [];     // [{ text, page, line }]
  let i = 0;
  let active = false;
  let paused = false;
  let current = null;     // the SpeechSynthesisUtterance being spoken
  let marked = null;      // { page, rects } of the sentence on screen
  let lang = "en";

  const $ = (id) => document.getElementById(id);

  // ---------- turning lines into sentences ----------

  function docLang() {
    const doc = ctx.doc();
    const sample = doc.lines.slice(0, 400).map((l) => l.text).join("");
    const cjk = [...sample].filter((c) => CJK.test(c)).length;
    return cjk > sample.length * 0.15 ? "zh" : "en";
  }

  // Lines → one string (re-joining words hyphenated across lines), then split into sentences.
  function sentencesFrom(lines) {
    let text = "";
    const starts = []; // [offset, line]
    for (const l of lines) {
      let t = l.text;
      if (!t || /^\d{1,4}$/.test(t)) continue; // bare page numbers
      if (text) {
        if (/[A-Za-z]-$/.test(text) && /^[a-z]/.test(t)) text = text.slice(0, -1);
        else if (!(CJK.test(text.slice(-1)) && CJK.test(t[0]))) text += " ";
      }
      starts.push([text.length, l]);
      text += t;
    }
    const lineAt = (off) => {
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid][0] <= off) lo = mid; else hi = mid - 1; }
      return starts[lo]?.[1];
    };
    const out = [];
    const push = (s, off) => {
      const clean = s.replace(/\s+/g, " ").trim();
      if (clean.length < 2 || !/[\p{L}\p{N}]/u.test(clean)) return;
      const l = lineAt(off + (s.length - s.trimStart().length));
      out.push({ text: clean, page: l?.page, line: l?.index });
    };
    if (window.Intl?.Segmenter) {
      const seg = new Intl.Segmenter(lang === "zh" ? "zh" : "en", { granularity: "sentence" });
      for (const { segment, index } of seg.segment(text)) push(segment, index);
    } else {
      const re = /[^.!?。！？]+[.!?。！？]*["”’)]*\s*/g;
      let m;
      while ((m = re.exec(text))) push(m[0], m.index);
    }
    // very long "sentences" (tables, lists) are split so each utterance stays short
    return out.flatMap((s) => s.text.length <= 400 ? [s] : s.text.match(/.{1,300}(\s|$)/gs).map((t) => ({ ...s, text: t.trim() })));
  }

  // ---------- voices ----------

  function voicesFor(l) {
    const want = l === "zh" ? /^zh|^cmn/i : /^en/i;
    return synth.getVoices().filter((v) => want.test(v.lang));
  }

  function pickVoice() {
    const list = voicesFor(lang);
    const saved = list.find((v) => v.voiceURI === pref.voices[lang]);
    if (saved) return saved;
    // nicer voices first when the system has them
    const score = (v) => (/premium|enhanced|natural|neural/i.test(v.name) ? 4 : 0) + (v.localService ? 2 : 0) +
      (/en-US|zh-CN/i.test(v.lang) ? 1 : 0) + (v.default ? 1 : 0);
    return [...list].sort((a, b) => score(b) - score(a))[0] || null;
  }

  function renderVoices() {
    const sel = $("ttsVoice");
    const list = voicesFor(lang);
    const v = pickVoice();
    sel.innerHTML = list.map((x) => `<option value="${x.voiceURI.replace(/"/g, "&quot;")}">${x.name.replace(/</g, "&lt;")}</option>`).join("");
    sel.hidden = list.length < 2;
    if (v) sel.value = v.voiceURI;
  }
  synth?.addEventListener?.("voiceschanged", () => { if (active) renderVoices(); });

  // ---------- playback ----------

  function speak() {
    synth.cancel();
    const s = sentences[i];
    if (!s) { stop(); ctx.toast("Finished reading"); return; }
    const u = new SpeechSynthesisUtterance(s.text);
    const v = pickVoice();
    if (v) u.voice = v;
    u.lang = v?.lang || (lang === "zh" ? "zh-CN" : "en-US");
    u.rate = pref.rate;
    u.onend = () => { if (current === u && active && !paused) { i++; speak(); } };
    u.onerror = (e) => {
      if (current !== u || e.error === "interrupted" || e.error === "canceled") return;
      ctx.toast("Read-aloud error: " + e.error);
      stop();
    };
    current = u;
    synth.speak(u);
    mark(s);
    renderPlayer();
  }

  function mark(s) {
    const old = marked?.page;
    const l = s.line != null ? ctx.doc().lines[s.line] : null;
    const hit = ctx.findQuote(ctx.doc(), s.text, s.page, l ? { x: l.box.x, y: l.box.y } : null);
    marked = hit ? { page: hit.page, rects: hit.rects } : null;
    ctx.redrawPages([old, marked?.page].filter(Boolean));
    if (ctx.ruler.on && s.line != null) ctx.ruler.setLine(s.line);
    if (marked) keepInView(marked);
  }

  function keepInView(m) {
    const div = ctx.pageDiv(m.page);
    if (!div) return;
    const c = ctx.container;
    const pr = div.getBoundingClientRect();
    const cr = c.getBoundingClientRect();
    const y = pr.top - cr.top + m.rects[0].y * pr.height;
    if (y < c.clientHeight * 0.15 || y > c.clientHeight * 0.7) c.scrollTo({ top: c.scrollTop + y - c.clientHeight * 0.35, behavior: "smooth" });
  }

  function start(list, from = 0) {
    if (!synth) { ctx.toast("This browser can't read aloud"); return; }
    sentences = list;
    i = from;
    if (!sentences.length) { ctx.toast("There's no text to read here"); return; }
    active = true;
    paused = false;
    ctx.el.hidden = false;
    document.body.classList.add("tts-on");
    renderVoices();
    speak();
  }

  /** Read from the ruler line, or from the reading position, to the end of the paper (reference lists skipped). */
  function startFromPosition() {
    const doc = ctx.doc();
    if (!doc) { ctx.toast("Still loading the document…"); return; }
    lang = docLang();
    const from = ctx.ruler.on && ctx.ruler.line != null ? ctx.ruler.line : (ctx.lineAtReadingPosition()?.index ?? 0);
    // begin a few lines earlier so the first sentence is read from its start, not from the middle of a line
    const back = Math.max(0, from - 12);
    const lines = doc.lines.slice(back).filter((l) => !SKIP_SECTIONS.test(ctx.sectionAtLine(l.index)?.title.trim() || ""));
    const list = sentencesFrom(lines);
    const first = list.findLastIndex((s) => s.line != null && s.line <= from);
    start(list, Math.max(0, first));
  }

  /** Read just a selected passage. */
  function startFromSelection(sel) {
    const doc = ctx.doc();
    if (!doc) return;
    lang = CJK.test(sel.text) ? "zh" : "en";
    const page = sel.rects[0].p;
    const fake = [{ text: sel.text, page, index: doc.lines.find((l) => l.page === page && l.box.y + l.box.h >= sel.rects[0].y)?.index }];
    start(sentencesFrom(fake));
  }

  function pause() { paused = true; current = null; synth.cancel(); renderPlayer(); }
  function resume() { paused = false; speak(); }

  function stop() {
    active = false;
    paused = false;
    current = null;
    synth?.cancel();
    const old = marked?.page;
    marked = null;
    if (old) ctx.redrawPages([old]);
    ctx.el.hidden = true;
    document.body.classList.remove("tts-on");
    renderPlayer();
  }

  function step(d) {
    i = Math.max(0, Math.min(sentences.length - 1, i + d));
    paused = false;
    speak();
  }

  function renderPlayer() {
    ctx.button.classList.toggle("active", active);
    if (!active) return;
    $("ttsPlay").innerHTML = ctx.icon(paused ? "play" : "pause");
    $("ttsCount").textContent = `${Math.min(i + 1, sentences.length)} / ${sentences.length}`;
    $("ttsRate").textContent = `${pref.rate}×`;
  }

  // ---------- controls ----------

  $("ttsPrev").innerHTML = ctx.icon("prev");
  $("ttsNext").innerHTML = ctx.icon("next");
  $("ttsStop").innerHTML = ctx.icon("x");
  $("ttsPrev").onclick = () => step(-1);
  $("ttsNext").onclick = () => step(1);
  $("ttsPlay").onclick = () => (paused ? resume() : pause());
  $("ttsStop").onclick = stop;
  $("ttsRate").onclick = () => {
    pref.rate = RATES[(RATES.indexOf(pref.rate) + 1) % RATES.length] || 1;
    save();
    if (active && !paused) speak(); else renderPlayer();
  };
  $("ttsVoice").onchange = (e) => {
    pref.voices[lang] = e.target.value;
    save();
    if (active && !paused) speak();
  };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && active && !document.querySelector(".menu, .modal-backdrop, .note-pop")) stop();
  });
  addEventListener("beforeunload", () => synth?.cancel());

  return {
    startFromPosition,
    startFromSelection,
    toggle() { if (!active) startFromPosition(); else if (paused) resume(); else pause(); },
    stop,
    get active() { return active; },
    /** Marks for reader.js drawPage(): the sentence being spoken. */
    marksFor(n, boxStyle) {
      if (!marked || marked.page !== n) return "";
      return marked.rects.map((r) => `<div class="mk-speak" style="${boxStyle(r)}"></div>`).join("");
    },
  };
}
