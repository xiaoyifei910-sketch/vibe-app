# Roadmap

Status of features and what's next. Move items to CHANGELOG.md when they ship.

## Done (2026-12-30)
- Accounts + per-user libraries, legacy-library migration
- Nested folders; link several local folders at once (names only), merge on re-link, "Update from computer"; Drive-style rename / move / delete
- English home page, Harvard crimson palette
- Notes hub
- Reader: focus ruler, read aloud, paper card

## Open decisions for the owner
1. **Hosting for other users.** Right now the server listens only on this computer. Options:
   (a) same Wi-Fi: `READER_HOST=0.0.0.0` and share `http://<IP>:5178`; the computer must stay on, and "Link a local folder" falls back to the Safari-style picker because it isn't https;
   (b) a small cloud host behind HTTPS (e.g. Fly.io / Render / a VPS + Caddy); needs persistent disk for `data/` and a decision on (2).
2. **Whose Claude do other users use?** Every account currently uses the host computer's Claude Code login. Options: keep it for a few trusted friends; per-user Anthropic API keys stored per account; or turn Claude features off for accounts other than the owner's.
3. **Reader UI language.** Home / sign-in / notes are English; the reader is still Chinese. Switch the reader to English too, or add an EN/中文 UI toggle?

## Next candidates (owner picked from these before; not built yet)
- **Reading sessions:** Pomodoro-style timer with a page goal, break nudges and a per-paper time log.
- **Recall check:** after a section, Claude asks 2–3 quick questions and gives feedback.
- **Export notes:** Markdown export (with page cites) per paper or per folder, Zotero-friendly. The notes hub already has the data (`/api/notes`).
- **Ask a folder:** ask Claude to compare / synthesize all papers in a folder (needs per-paper text extraction on the server or cached cards as input; paper cards are a good cheap input).

## Smaller follow-ups
- Accounts: password change / reset, admin page to remove users, login rate limiting, optional invite code.
- Chrome only: remember linked folders' handles (IndexedDB) so "Update from computer" can re-scan without picking the folder again.
- Ruler: an option for the dim strength; remember the last ruler line per document.
- Read aloud: start from a section heading (outline button); skip running headers/footers.
- Paper card: show the one-line claim on the home card; include the card in the PDF export.
- Vendor `pdf_viewer` `images/loading-icon.gif` to silence its 404.
