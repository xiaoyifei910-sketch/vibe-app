# Roadmap

Status of features and what's next. Move items to CHANGELOG.md when they ship.

## Done
- Browser-only app on GitHub Pages: no accounts, library in the browser, backup / restore
- AI from the user's own source: Claude Code (local launcher), Claude API key, Chrome built-in AI, or key sentences with no AI
- Nested folders; link several local folders at once (names only), merge on re-link, "Update from computer"
- English home page, Harvard crimson palette; notes hub
- Reader: focus ruler, read aloud, paper card, 划重点

## Open decisions for the owner
1. **Reader UI language.** Home and notes are English; the reader is still Chinese. Switch the reader to English too, or add an EN/中文 toggle?

## Next candidates (owner picked from these before; not built yet)
- **Reading sessions:** Pomodoro-style timer with a page goal, break nudges and a per-paper time log.
- **Recall check:** after a section, Claude asks 2–3 quick questions and gives feedback.
- **Export notes:** Markdown export (with page cites) per paper or per folder, Zotero-friendly. `/api/notes` in store.js already has the data.
- **Ask a folder:** ask Claude to compare / synthesize all papers in a folder (paper cards are a cheap input).

## Smaller follow-ups
- Backups: a zip/streaming format for very large libraries; optional automatic reminder to back up.
- Built-in AI: use it for 划重点 and paper cards too (needs chunking for its small context window).
- Chrome only: remember linked folders' handles (IndexedDB) so "Update from computer" can re-scan without picking the folder again.
- Ruler: an option for the dim strength; remember the last ruler line per document.
- Read aloud: start from a section heading (outline button); skip running headers/footers.
- Paper card: show the one-line claim on the home card; include the card in the PDF export.
- Vendor `pdf_viewer` `images/loading-icon.gif` to silence its 404.
