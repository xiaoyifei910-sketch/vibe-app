# Changelog

Newest first. Each entry: what changed, which files, and anything the next person must know.

## 2026-12-31 — English reader, Chinese as a feature, AI setting on the home page

- **Reader is fully English** (`reader.html`, `reader.js`, `card.js`, `tts.js`, `sections.js`): toolbar, menus, tabs (Ask / Notes / Card), notes list, toasts, empty states, section names ("Opening / Abstract", "Page N").
- **Chinese is a feature:** **Answers: English / 中文** (global, localStorage `fr-lang`, default English) sets the language of summaries, answers and paper cards; **Translate to Chinese** in the selection menu, on annotations and as a quote chip (shortcut `T`) translates via Claude, else Chrome's Translator API (`translateText` in `ai.js`). Suggested questions are always English.
- **AI setting on the home page** (`index.html`, `home.js`, `home.css`): an AI pill in the top bar always shows the active AI ("AI: Claude Code", "Set up AI") and opens the settings; with no AI, a dismissible "Get AI summaries and answers" banner. The reader's Ask tab is named after the provider (Ask Claude / Ask AI / Ask).
- Section "Summary" buttons now sit after the heading text, so they no longer cover the neighbouring column; icon-only when a heading runs to the page edge.
- e2e tests: English UI check, AI pill and banner, answer-language switch, translation.

## 2026-12-30 — Browser-only Focus Reader (no accounts, no server needed)

The app now runs entirely in the browser, so anyone can use it from a public GitHub Pages link with no sign-up, and nobody uses or pays for anyone else's AI.

- **Storage in the browser** (`static/store.js`): library, PDFs, covers and reader state live in IndexedDB. `localApi()` answers the same `/api/...` routes the server had, so `home.js`, `reader.js` and `notes.js` barely changed. Folder rules (nesting, linking/merging, delete cascade) were ported 1:1.
- **No accounts:** sign-in pages, users, sessions and `data/` storage removed. The home page's account button is now a ⋯ menu: Claude & AI settings, **Back up library** (one JSON file with everything) and **Restore from backup**.
- **Pages moved to the repo root** with relative paths (`reader.html?id=…`, `notes.html`) so GitHub Pages can serve them; `.nojekyll` added.
- **AI providers** (`static/ai.js`), each user's own: Claude Code via the local launcher, their own Claude API key (called straight from the browser), Chrome/Edge built-in AI (Summarizer and Prompt APIs), or none. A settings dialog on the home page and in the reader (⚙). The system prompt moved here from `server.py`.
- **Without AI** (`static/extract.js`): section summaries and 划重点 pick key sentences automatically; Ask and paper cards show a note pointing to the settings. If the browser's built-in AI fails to start, summaries fall back to key sentences.
- **`server.py` is now just the local launcher:** it serves the files and passes Claude requests to this computer's Claude Code. It listens on 127.0.0.1 only and refuses other host names, other websites' requests and non-JSON posts.
- `tools/convert_old_data.py` turns the old `data/` folder into a backup file to restore.
- Tests: `test_server.py` (launcher), `test_store.py` (storage, in a browser), `e2e_smoke.py` (launcher + static host, all four AI providers, backup/restore). `test_api.py` removed with the server API it tested.

## 2026-12-30 — English README

- `README.md` is now the English user guide (what GitHub shows on the repo page); the Chinese guide moved to `README.zh-CN.md`. Each links to the other at the top. Both keep the repo's "vibe-app" header.
- Both guides now describe 划重点 (key sentences), which wasn't documented before.

## 2026-12-30 — Renamed to Focus Reader everywhere

- The project folder is now `focus-reader/`; the backup is `focus-reader-backup-2026-12-30/`.
- Docs, README, test instructions and the Claude system prompt now describe the app simply as Focus Reader. The answer-style rules in the prompt are unchanged (short, lead with the answer, bullets, plain words).
- Reader page layers renamed to `.fr-marks` / `.fr-ui` (`reader.js`, `reader.css`).

## 2026-12-30 (fix) — Linked folders no longer land in the open folder

- Bug: the link dialog put new folders inside whichever folder was open, even from the sidebar's "Linked from computer" +.
- Now every link defaults to the top level (the "Linked from computer" group). A "Put them in" menu in the dialog shows the destination and lets you choose any folder instead; a folder's ⋯ menu has "Link local folders here…" to start with that folder chosen. (`static/home.js`, `home.css`)
- 3 new browser checks (25 total).

## 2026-12-30 (later) — Link multiple local folders

- The link dialog (now "Link local folders") collects any number of folders before creating them: pick them one after another with "Add another folder…", or drag several folders in from Finder at once. Each one shows its folder count, can be expanded to preview its tree, and can be removed. (`static/home.js`, `home.css`)
- Linked folders get their own sidebar group, "Linked from computer", with a + to link more.
- Re-linking a folder that's already linked merges into it: only new subfolders are added, matched by their original local name (`localName`), so subfolders renamed on the site aren't duplicated. The dialog flags these as "Already linked · new subfolders only".
- New "Update from computer…" item in a linked folder's ⋯ menu re-scans that one folder and adds its new subfolders.
- API: `POST /api/folders/import` takes `trees: [...]` (`tree` still works), merges matching linked roots, accepts `mergeInto`, and returns `{roots, merged, created}`. (`server.py`)
- The page-wide "drop PDFs" overlay no longer appears while a dialog is open.
- Tests: 5 new API checks (38 total), 8 new browser checks (22 total).

## 2026-12-30 — Accounts, folder linking, English home page, notes hub, ruler, read aloud, paper card

The previous version is backed up in full next to this folder as `focus-reader-backup-2026-12-30/`.

**Accounts and per-user data** (`server.py`, `static/login.*`, `static/common.js`)
- Sign up / sign in / sign out with email and password (Werkzeug hashes, Flask signed-cookie sessions, 30 days).
- Each account has its own library under `data/users/<uid>/`. All API routes and pages need a session.
- The first account created adopts the existing single-user library (`data/library.json` + `data/docs/` are moved, not copied).
- `READER_HOST=0.0.0.0` lets other computers reach the server; `READER_ALLOW_SIGNUP=0` closes sign-ups.

**Nested folders and folder-name import** (`server.py`, `static/home.js`)
- Folders now nest (`parentId`), up to 8 levels. Rename, move (menu or drag and drop), new subfolder. Deleting a folder deletes its subfolders and moves their readings up.
- "Link a local folder" reads only the names of a chosen folder and its subfolders (Chrome/Edge: `showDirectoryPicker`; Safari/Firefox: `webkitdirectory` fallback) and recreates the tree. No files are read or uploaded.

**English home page in a Harvard crimson palette** (`static/index.html`, `home.js`, `home.css`, `common.css`)
- The home page, sign-in and notes hub are in English. Palette: crimson / black / white / beige as CSS variables (`--accent*`, `--surface`, `--serif`); the reader picks up the new colours too.
- Folder tree with expand/collapse, breadcrumbs, Drive-style folder tiles, title search, account menu.

**Notes hub** (`/notes`, `static/notes.*`, `GET /api/notes`)
- Every highlight and note across the library: search, filter by folder (including subfolders), colour and type (all / with notes / Claude's), sort by reading or newest. Clicking a note opens the reader at that highlight (`#ann=<id>`).

**Reader: focus ruler, read aloud, paper card** (`static/ruler.js`, `tts.js`, `card.js`, wired up in `reader.js`)
- 阅读尺 (F): dims everything except the current line (or 3 lines with Shift+F); follows the mouse or ↑/↓; column-aware.
- 朗读 (toolbar button, or R on a selection): browser text-to-speech, sentence by sentence, marks the spoken sentence, keeps it in view, moves the ruler with it; speed and voice controls; Esc stops.
- 卡片 tab: a Claude-generated one-page brief (question, argument, method, evidence with page links, limits, how to use it, key terms), saved per document; "Paper card" in the home page's reading menu opens it.
- `findQuote()` takes an optional `nearPoint` to pick the right occurrence when a sentence appears twice on a page.

**Tests and docs**
- `tests/test_api.py` (33 checks) and `tests/e2e_smoke.py` (Playwright, 15 checks) with `tests/fixtures/industrial_policy.pdf`.
- `AGENTS.md` (architecture and conventions), `ROADMAP.md`, this changelog.

**Fixes along the way**
- Toasts no longer stack on top of each other.
- Routes use `request.get_json(silent=True)` (Flask 3 returned 415 on DELETE without a body).
