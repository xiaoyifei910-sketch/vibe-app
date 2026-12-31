// "No AI" summaries: pick the most important sentences of a text, entirely in the browser.
// Used when there's no Claude and no built-in browser AI. It can't explain anything; it only selects.
// Score = how many of the text's frequent words a sentence carries (length-normalised), boosted for
// academic signal phrases ("we argue", "this paper", "we find", 本文…) and for opening sentences.

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
const STOP = new Set(`a about above after again against all also although am an and any are as at be because been before being
below between both but by can could did do does doing down during each few for from further had has have having he her here
hers him his how however i if in into is it its itself just let me more most much must my no nor not now of off on once only
or other our ours out over own same she should so some such than that the their theirs them then there these they this those
through thus to too under until up upon us very was we were what when where which while who whom why will with within without
would you your yours et al fig figure table see e.g i.e etc per via may might one two three first second new use used using`.split(/\s+/));

const CUES = [
  /\b(this|the present) (paper|article|study|chapter|report)\b/i, /\bwe (argue|show|find|found|propose|demonstrate|conclude|suggest|examine|test)\b/i,
  /\b(our|the) (results?|findings?|analysis|evidence) (show|suggest|indicate|reveal)/i, /\bin (sum|conclusion|short)\b/i,
  /\b(main|central|key|core) (argument|claim|finding|contribution|question)\b/i, /\b(therefore|thus|consequently|crucially|importantly)\b/i,
  /本文|本研究|我们(认为|发现|提出|证明)|研究(表明|发现)|结果(表明|显示)|总之|综上/,
];

export function splitSentences(text, lang = "en") {
  const clean = text.replace(/([A-Za-z])-\n([a-z])/g, "$1$2").replace(/\[Page \d+\]\n?/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (window.Intl?.Segmenter) {
    const seg = new Intl.Segmenter(lang === "zh" ? "zh" : "en", { granularity: "sentence" });
    return [...seg.segment(clean)].map((s) => s.segment.trim()).filter(Boolean);
  }
  return clean.match(/[^.!?。！？]+[.!?。！？]*["”’)]*/g)?.map((s) => s.trim()).filter(Boolean) || [];
}

function tokens(s) {
  if (CJK.test(s)) {
    const chars = [...s].filter((c) => CJK.test(c));
    const out = [];
    for (let i = 0; i < chars.length - 1; i++) out.push(chars[i] + chars[i + 1]);
    return out;
  }
  return (s.toLowerCase().match(/[a-z][a-z'-]{2,}/g) || []).filter((w) => !STOP.has(w));
}

const wordCount = (s) => (CJK.test(s) ? [...s].filter((c) => CJK.test(c)).length / 2 : s.split(/\s+/).length);

/** Score each sentence; returns [{text, index, score}]. */
export function rankSentences(sents) {
  const tf = new Map();
  const toks = sents.map(tokens);
  for (const t of toks) for (const w of new Set(t)) tf.set(w, (tf.get(w) || 0) + 1);
  const max = Math.max(1, ...tf.values());
  return sents.map((text, index) => {
    const n = wordCount(text);
    const uniq = new Set(toks[index]);
    let score = 0;
    for (const w of uniq) { const f = tf.get(w) / max; if (tf.get(w) > 1) score += f; }
    score /= Math.sqrt(Math.max(uniq.size, 1));
    if (CUES.some((re) => re.test(text))) score *= 1.6;
    if (index < 2) score *= 1.15;
    if (n < 7 || n > 70) score *= 0.4;                         // fragments, headings, run-on table text
    if ((text.match(/\d/g) || []).length > text.length * 0.15) score *= 0.5;  // mostly numbers
    if (/\(\s*[A-Z][a-z]+.*\d{4}[a-z]?\s*\)\s*\.?$/.test(text) && n < 15) score *= 0.6;  // a bare citation
    return { text, index, score };
  });
}

/** The top `count` sentences, in reading order. */
export function topSentences(text, lang, count = 4) {
  const ranked = rankSentences(splitSentences(text, lang));
  const seen = new Set();
  return ranked.filter((s) => s.score > 0).sort((a, b) => b.score - a.score)
    .filter((s) => { const k = s.text.toLowerCase().replace(/\W+/g, ""); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, count).sort((a, b) => a.index - b.index);
}

/** Frequent content words, as a hint of the section's vocabulary. */
export function frequentTerms(text, count = 5) {
  const tf = new Map();
  for (const w of tokens(text)) tf.set(w, (tf.get(w) || 0) + 1);
  return [...tf].filter(([w, n]) => n > 2 && w.length > 3).sort((a, b) => b[1] - a[1]).slice(0, count).map(([w]) => w);
}

/** A Markdown "summary" made of the section's key sentences. */
export function extractiveSummary(text, lang = "zh") {
  const docLang = CJK.test(text.slice(0, 2000)) ? "zh" : "en";
  const n = Math.min(5, Math.max(2, Math.round(text.length / 2500)));
  const picks = topSentences(text, docLang, n);
  const zh = lang === "zh";
  if (!picks.length) return zh ? "这一节没有找到可以挑选的句子。" : "No sentences to pick from in this section.";
  const terms = frequentTerms(text);
  return `**${zh ? "关键句" : "Key sentences"}**（${zh ? "自动挑选，未使用 AI" : "picked automatically, no AI"}）\n\n` +
    picks.map((s) => `- ${s.text}`).join("\n") +
    (terms.length ? `\n\n*${zh ? "高频词" : "Frequent terms"}：* ${terms.join(", ")}` : "");
}

/** 划重点 without AI: for each page, the sentences that score well against the whole paper. pages: [{page, text}] */
export function keySentencesByPage(pages) {
  const all = [];
  for (const { page, text } of pages) {
    const lang = CJK.test(text.slice(0, 500)) ? "zh" : "en";
    splitSentences(text, lang).forEach((s) => all.push({ page, text: s }));
  }
  const ranked = rankSentences(all.map((s) => s.text));
  const scores = ranked.map((r) => r.score).filter((x) => x > 0).sort((a, b) => a - b);
  const cut = scores[Math.floor(scores.length * 0.85)] ?? Infinity;   // roughly the top 15%
  const perPage = new Map();
  ranked.forEach((r, i) => {
    if (r.score < cut) return;
    const p = all[i].page;
    if (!perPage.has(p)) perPage.set(p, []);
    perPage.get(p).push({ page: p, quote: all[i].text, score: r.score });
  });
  return [...perPage.values()].flatMap((list) => list.sort((a, b) => b.score - a.score).slice(0, 3));
}
