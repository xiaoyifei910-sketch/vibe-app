// Paper card: a one-page brief of the whole reading (question, argument, method, evidence, limits, use).
// Generated once by Claude from the full text, saved in state.card, shown in the side panel's 卡片 tab.
// Page references written as "(p. 12)" become links that jump to that page.
//
// ctx (from reader.js): { el, doc(), state(), meta(), docId, canGenerate(), saveState(), streamClaude(messages, onText),
//                         wholeDocText(limit), md(text), jumpTo(page), icon(name), toast(msg), api }

const HEADINGS = {
  zh: ["一句话", "研究问题", "核心论点", "方法与材料", "关键证据", "局限", "怎么用它", "关键概念"],
  en: ["In one line", "Question", "Argument", "Method & data", "Key evidence", "Limits", "How to use it", "Key terms"],
};

export function createPaperCard(ctx) {
  let running = false;

  function prompt() {
    const lang = ctx.state().lang === "zh" ? "zh" : "en";
    const h = HEADINGS[lang];
    return `I'm reading "${ctx.meta().title}". Write a one-page "paper card" I can review in two minutes before class or while writing.
This card is the exception to the usual length rule: up to about 400 words.

<document>
${ctx.wholeDocText(150000)}
</document>

Use exactly this structure and these headings (Markdown):
**${h[0]}:** the paper's main claim and why it matters, in one sentence.
**Citation:** authors, year, title, venue — only what the text shows; write "?" for anything missing.

### ${h[1]}
One or two sentences.

### ${h[2]}
2–4 bullets: the thesis and the main steps of the argument.

### ${h[3]}
1–3 bullets: research design, cases, data, time period.

### ${h[4]}
3–5 bullets, each ending with its page as (p. N), using the [Page N] markers in the document.

### ${h[5]}
1–3 bullets: caveats the authors admit and obvious gaps.

### ${h[6]}
2–3 bullets: how this reading could be used in a policy memo or essay; what debate it speaks to.

### ${h[7]}
Up to 4 terms, each "**term** — plain one-line explanation".

Always write page references as (p. N). Don't invent facts that aren't in the text.`;
  }

  // "(p. 12)" / "(pp. 12–14)" → a link that jumps to the first page
  function linkPages(html) {
    return html.replace(/\((pp?\.)\s?(\d{1,4})([–-]\d{1,4})?\)/g, (m, pp, a, b) => `<a class="pref" data-page="${a}">(${pp} ${a}${b || ""})</a>`);
  }

  function render(streaming = "") {
    const card = ctx.state()?.card;
    const el = ctx.el;
    if (running) {
      el.innerHTML = streaming
        ? `<div class="md typing">${linkPages(ctx.md(streaming))}</div>`
        : `<div class="card-wait thinking typing">Reading the whole paper to write the card</div>`;
      return;
    }
    if (!card?.content && !ctx.canGenerate()) {
      el.innerHTML = `<div class="card-empty">
        <h4>Paper card</h4>
        <p>A paper card needs Claude to read the whole paper: your own Claude API key, or Focus Reader started with the launcher on your own computer (it uses your Claude Code).</p>
        <p class="muted">Without Claude, section summaries and key points still work.</p>
        <button class="btn" data-ai-settings>${ctx.icon("sparkle")}<span>AI settings</span></button>
      </div>`;
      return;
    }
    if (!card?.content) {
      el.innerHTML = `<div class="card-empty">
        <h4>Paper card</h4>
        <p>Claude reads the whole paper and writes a one-page brief: research question, argument, method, key evidence (with page numbers), limits, and how you could use it in your writing.</p>
        <p class="muted">It's made once and saved, so next time it's already here.</p>
        <button class="btn primary" data-gen>${ctx.icon("card")}<span>Make paper card</span></button>
      </div>`;
      return;
    }
    el.innerHTML = `<div class="md">${linkPages(ctx.md(card.content))}</div>
      <div class="card-foot">
        <span class="muted">${new Date(card.createdAt).toLocaleDateString()} · ${card.lang === "zh" ? "中文" : "English"}</span>
        <span class="spacer"></span>
        <button class="btn ghost" data-copy>${ctx.icon("copy")}<span>Copy</span></button>
        ${ctx.canGenerate() ? `<button class="btn ghost" data-gen>${ctx.icon("refresh")}<span>Make again</span></button>` : ""}
      </div>`;
  }

  async function generate() {
    if (running || !ctx.canGenerate()) return;
    if (!ctx.doc()) { ctx.toast("Still loading the document…"); return; }
    running = true;
    render();
    let text = "";
    try {
      text = await ctx.streamClaude([{ role: "user", content: prompt() }], (t) => render(t));
      const state = ctx.state();
      state.card = { content: text.trim(), lang: state.lang, createdAt: Date.now() };
      ctx.saveState();
      ctx.api(`/api/docs/${ctx.docId}`, { method: "PATCH", json: { hasCard: true } }).catch(() => {});
    } catch (e) {
      ctx.toast("Couldn't make the card: " + e.message, 5000);
    } finally {
      running = false;
      render();
    }
  }

  ctx.el.addEventListener("click", (e) => {
    if (e.target.closest("[data-gen]")) { generate(); return; }
    if (e.target.closest("[data-copy]")) {
      navigator.clipboard.writeText(`# ${ctx.meta().title}\n\n${ctx.state().card.content}`).then(() => ctx.toast("Copied as Markdown"));
      return;
    }
    const p = e.target.closest("[data-page]");
    if (p) ctx.jumpTo(Number(p.dataset.page));
  });

  return { render, generate, get running() { return running; } };
}
