# AGENTS.md — working on Focus Reader

Read this first if you're an agent (or a person) picking up this project. It covers what exists, how it fits together, and the rules for changing it. Keep it up to date when you change something structural. Log every change in `CHANGELOG.md` and keep `ROADMAP.md` current.

## What this is

Focus Reader is a PDF reader for focused, low-friction reading of academic papers (the owner is a policy student). **It runs entirely in the browser.** There's no backend, no accounts and no shared data: each visitor's library lives in their own browser's storage. The owner doesn't run a service or pay for anyone's usage. The same files are:

- **published as a static site on GitHub Pages**, where anyone can use it, and
- **run locally** with `启动阅读器.command` / `server.py`. That tiny launcher serves the files and lets the app use the **visitor's own Claude Code** login on their own computer.

Features:
- PDF shown as-is (pdf.js), with section summaries, Q&A, highlights written by Claude, and the user's own highlights, underlines and notes
- 划重点 (marks the sentences a close reading depends on)
- export to an annotated PDF
- focus ruler, read aloud, paper cards
- nested folders and folder-name import from the computer
- notes hub
- backup and restore

There's no build step and no framework: plain HTML/CSS and ES modules. The vendored libraries live in `static/lib/` (pdf.js, pdf-lib, marked, DOMPurify).

## Run it

```bash
python3 server.py                          # local launcher: http://localhost:5178, uses this computer's Claude Code if present
READER_FAKE_CLAUDE=1 python3 server.py     # dev: canned Claude Code replies
python3 -m http.server 8000                # exactly what GitHub Pages does: static files, no Claude Code
```

ES modules and the pdf.js worker need http(s). Opening `index.html` as a `file://` page won't work.

| env var (launcher) | default | meaning |
|---|---|---|
| `READER_PORT` | 5178 | port (the launcher only listens on 127.0.0.1) |
| `READER_FAKE_CLAUDE` | — | `1` = canned streaming replies, no CLI needed |
| `READER_NO_BROWSER` | — | `1` = don't open a browser tab |
| `CLAUDE_BIN`, `CLAUDE_MODEL` | `claude`, `opus` | Claude Code CLI binary and model |

## Tests (run all three before you hand off)

```bash
python3 tests/test_server.py   # launcher: serves only the app, refuses other hosts/origins/non-JSON, passes the system prompt to the CLI
python3 tests/test_store.py    # browser storage, in a real browser: folders, linking/merge rules, delete rules, notes, backup/restore
python3 tests/e2e_smoke.py     # full flow on the launcher AND on a static host, with every AI provider (Claude Code, API key, built-in, none)
```

`test_store.py` and `e2e_smoke.py` need `pip install playwright && python -m playwright install chromium`. Everything runs locally: the Anthropic API and Chrome's built-in AI are mocked, and speech is stubbed. `tests/fixtures/industrial_policy.pdf` is a small two-column paper with real headings; use it to test reader features.

## File map

```
index.html, reader.html, notes.html   the three pages (repo root, so GitHub Pages serves them; all paths relative)
static/
  store.js          browser storage (IndexedDB) + localApi(): the "/api/..." routes the old server had, answered locally; backup/restore
  ai.js             AI providers (Claude Code bridge / Claude API key / built-in browser AI / none), system prompt, settings dialog
  extract.js        "no AI" key-sentence summaries and 划重点
  common.js / .css  shared: icons, api() → store.js, menus, modals, toasts, theme, folder-tree helpers, palette, AI dialog styles
  home.js / .css    library: folder tree, breadcrumbs, tiles, upload, link local folders, search, settings menu (AI, backup, restore)
  notes.js / .css   notes hub
  reader.js / .css  the reader (pdf.js viewer + our layers, outline, chat, annotations, 划重点, export)
  sections.js       text extraction, section detection, findQuote() (quote → rectangles on the page)
  export.js         writes annotations into a new PDF with pdf-lib
  ruler.js, tts.js, card.js   focus ruler, read aloud, paper card (reader modules)
server.py           local launcher: serves the files + POST /api/claude → Claude Code CLI. No accounts, no storage.
启动阅读器.command    macOS double-click launcher for server.py
tools/convert_old_data.py   turns the old server version's data/ folder into a backup file to restore
tests/              test_server.py, test_store.py, e2e_smoke.py, fixtures/
README.md, README.zh-CN.md  user guide in English / Chinese; keep both in sync when features change
.nojekyll           tells GitHub Pages to serve files as they are
```

## Data model (browser storage)

IndexedDB database `focus-reader` (version 1), one object store per kind:

```
meta    "library" → {folders: [...], docs: [...]}
files   docId → Blob (original PDF)
thumbs  docId → Blob (PNG cover)
states  docId → state object
```

Storage is per browser and per site address. The GitHub Pages site and `localhost:5178` are separate libraries. Backup/restore moves a library between them. `requestPersistence()` asks the browser not to evict the data. Library writes go through a queue (`withLibrary`) so quick edits can't overwrite each other.

**Folder:** `{id, name, parentId|null, createdAt, source?: "local", localName?, linkedFrom?, linkedAt?}`. Folders form a tree through `parentId`.
- Folders made by "Link local folders" have `source: "local"` and `localName` (the name on the computer, kept even when the user renames the folder).
- The root of each linked folder also has `linkedFrom` and `linkedAt`. Top-level linked roots get their own sidebar group, "Linked from computer".
- Nesting is capped at 8 levels, and one import at 1000 folders.

**Doc:** `{id, title, fileName, folderId|null, addedAt, lastOpenedAt, pageCount, lastPage, hasThumb, hasCard?}`.

**State (per doc):**
- `annotations`: `[{id, type: "highlight"|"underline", color: yellow|green|blue|pink, text, rects: [{p, x, y, w, h}], note, createdAt, by?: "claude", asked?: true}]`. Rect coordinates are **fractions of the page (0–1, top-left origin)**, so they survive zoom.
- `chat`: `[{id, role, content, kind?: "summary" | "translate", key?, source?, quote?, prompt?, withDoc?, added?, missed?, undone?, error?}]` (summaries and translations are left out of the Q&A history sent to the model)
- `summaries`: `{sectionKey: markdown}` and `summarySources: {sectionKey: provider}`. Only AI summaries are cached; key-sentence summaries are recomputed.
- `keypoints`: `{items: [{id, text, rects}], doneChunks, visible, source?: "extract"}` (划重点)
- `card`: `{content: markdown, lang, createdAt}`
- `lang` (`"zh"` | `"en"`, the answer language), `ui` (`{outline, side, tab}`), `scale`

**Backup file** (`exportLibrary` / `importLibrary`): `{format: "focus-reader-library", version: 1, exportedAt, library, docs: {id: {state, pdf: base64, thumb: base64}}}`. Restoring merges by id: readings and folders already present are kept.

localStorage holds:
- small preferences: `fr-theme`, `fr-folder`, `fr-open`, `fr-side-w`, `fr-outline-w`, `fr-ruler`, `fr-tts`, `fr-notes-filter`, `fr-lang` (answer language), `fr-ai-banner` (home "Set up AI" banner dismissed)
- `fr-ai` (`{provider, apiKey, model}`): **the API key stays in this browser and is sent only to api.anthropic.com**

### Local routes (store.js `localApi`)

The pages call `api(path, opts)` exactly as they did when there was a server:

| route | notes |
|---|---|
| `GET /api/library` | `{folders, docs}` |
| `POST /api/folders` | `{name, parentId}` |
| `POST /api/folders/import` | `{trees, parentId}` (or `tree`) → `{roots, merged, created}`. A tree whose name matches an existing `linkedFrom` at the same level is merged (only missing subfolders added, matched by `localName`); `mergeInto: <folderId>` updates that linked folder |
| `PATCH /api/folders/<id>` | `{name}` and/or `{parentId}` (refuses cycles) |
| `DELETE /api/folders/<id>` | deletes it and its subfolders; their docs move up to its parent |
| `POST /api/docs` | `body` = PDF bytes/Blob; `headers["X-Filename"]` (URI-encoded), `headers["X-Folder"]` |
| `PATCH/DELETE /api/docs/<id>` | PATCH whitelist: title, folderId, pageCount, lastPage, lastOpenedAt, hasThumb, hasCard |
| `GET/PUT /api/docs/<id>/state`, `PUT /api/docs/<id>/thumb` | |
| `GET /api/notes` | flattened annotations with docId/docTitle/folderId/page/y, plus folders and docs |

Errors throw `Error` with `.status` (400/404). PDFs are read with `getFile(id)` and covers with `thumbUrl(id)`.

## AI (ai.js)

Nobody's Claude is shared. The active provider is resolved by `activeProvider()` from the `fr-ai` setting. In "auto" mode the order is:

1. **`claude-code`**: present only when the page is served by the local launcher (`GET api/claude/status` → `{claudeCode: true}`). `POST api/claude {messages, lang, system}` streams plain text, with errors inline as `[[ERROR]] …`.
2. **`claude-api`**: the user's own key, sent with `fetch` straight to `https://api.anthropic.com/v1/messages` with `anthropic-dangerous-direct-browser-access: true`, streamed by SSE. Model choices are in `MODELS` (default Sonnet 5.6).
3. **`builtin`**: Chrome/Edge on-device model. The Summarizer API handles summaries (Chrome 138+) and the Prompt API (`LanguageModel`, Chrome 148+) handles Ask. Desktop only, strong hardware, English/Spanish/Japanese output only.
   - Auto picks it only when `availability()` is `"available"`. A multi-GB download starts only if the user picks it in settings.
   - If `create()` fails, `markBuiltinBroken()` turns it off for the session, and summaries fall back to key sentences.
4. **`none`**: `extract.js` key sentences for summaries and 划重点. Ask and paper cards are off, with a note pointing to settings.

`capabilities(provider)` → `{claude, ask, card, aiSummary, aiKeypoints}` drives the reader: `refreshCaps()` runs at load and on the `fr-ai-changed` event, and also renames the Ask tab ("Ask Claude" / "Ask AI" / "Ask"). On the home page, the top-bar **AI pill** always shows the active provider and opens the settings; with no AI, a dismissible **Set up AI** banner appears above the library.

Prompts are built in the browser:
- summaries: `summaryPrompt` in `reader.js`
- Q&A: `buildUserPrompt` (the first free question includes the whole paper)
- 划重点: `keyPrompt` (JSON array)
- paper card: `card.js` `prompt()`

The system prompt is `systemPrompt(lang)` in `ai.js`. It's the only copy: the launcher receives it from the browser. When Claude highlights passages from chat, it ends its reply with an ```` ```annotations ```` JSON block, which `applyClaudeAnnotations` places with `findQuote()`. Keep that protocol if you touch the system prompt.

**Launcher security** (`server.py`): it binds 127.0.0.1 only. It rejects Host headers other than `localhost:PORT`/`127.0.0.1:PORT` (DNS rebinding), any `/api/` request whose `Origin` is another site, and non-JSON posts. That way no website can spend the user's Claude.

## Front-end conventions

- **Pages and paths:** the pages sit at the repo root and every path is relative (`static/...`, `reader.html?id=<docId>`, `notes.html`), because GitHub Pages serves the site under `/vibe-app/`. Never use absolute `/…` URLs. Deep links: `reader.html?id=<id>&tab=card` opens the paper card; `reader.html?id=<id>#ann=<annId>` jumps to a highlight.
- **Reader modules get a context object.** `ruler.js`, `tts.js` and `card.js` export `createX(ctx)` and are wired up near the bottom of `reader.js`. Build new reader features the same way.
- **Page layers:** each pdf.js `.page` gets `.fr-marks` (highlights, `mix-blend-mode: multiply`) and `.fr-ui` (buttons, badges), redrawn by `drawPage(n)`. Modules add marks through hooks like `tts.marksFor(n, boxStyle)`.
- **Text model:** `sections.js` → `doc = {lines, sections, pages}`. `findQuote(doc, quote, pageHint, nearPoint?)` matches ignoring spaces and hyphens.
- **Language:** the whole interface is **English**. Chinese is a feature, not the UI. **Answers: English / 中文** (localStorage `fr-lang`, default English) sets the language of summaries, answers and paper cards for every reading; `state.lang` mirrors it per document. **Translate** (selection menu or `T`) turns a passage into Chinese, or into English if it's Chinese, via Claude, else Chrome's on-device Translator API (`translateText` in `ai.js`). Key-sentence summaries label themselves in the answer language.
- **Palette:** crimson / black / white / beige as CSS variables in `common.css` (`--accent*`, `--surface`, `--serif`). Use the variables; only the annotation colours are hard-coded.
- **Keyboard (reader):**
  - with a selection: H highlight, U underline, N note, A ask, T translate, R read aloud
  - without a selection: F ruler, Shift+F 1↔3 lines, ↑/↓ or k/j move the ruler; Esc stops read aloud
- **Saving:** reader state saves 400 ms after a change, and immediately on `pagehide` / when the tab is hidden.

## Feature notes

**Link local folders** (`home.js`, `linkLocalFolders()`):
- The dialog collects several folders, either through the picker again or by dragging folders in from Finder (`webkitGetAsEntry`).
- New folders go to the top level unless "Put them in" says otherwise. "Update from computer…" re-scans one linked folder.
- Only directory names are read: `showDirectoryPicker` in Chrome/Edge, `webkitdirectory` fallback elsewhere, which can't see empty folders. Hidden folders, `node_modules` and `__MACOSX` are skipped.
- It's a one-time copy of names; nothing stays connected.

**Focus ruler** (`ruler.js`): a band inside `.stage` whose huge `box-shadow` dims the rest. It snaps to `doc.lines` within the column. It doesn't work on scanned PDFs (no text layer).

**Read aloud** (`tts.js`): `speechSynthesis`, one utterance per sentence, starting at the sentence that contains the ruler line or reading position, and skipping reference sections. Pause is cancel-and-replay.

**Paper card** (`card.js`): Claude only, one call over the full text (≤150k chars). `(p. N)` references become links.

**Notes hub** (`notes.html`): reads every state on load; each result links to `reader.html?id=…#ann=…`.

## Known issues / gotchas

- `pdf_viewer.css` asks for `images/loading-icon.gif`, which isn't vendored (a harmless 404).
- Browser storage can be wiped by the user ("clear site data") or, rarely, by the browser under disk pressure. Backups are the safety net; the home menu shows how much is stored.
- The backup format holds PDFs as base64 in one JSON file. That's fine for dozens of papers, but very large libraries would need a streaming/zip format (ROADMAP).
- Headless Chromium reports the built-in AI as "downloadable" but can't run it. Tests mock it, and the app falls back to key sentences.
- Some designed PDFs split text into single-character spans. Selection still works; test helpers that pick "spans longer than 3 characters" don't.
- `data/` (the old server version's storage) may still exist on the owner's computer. It's git-ignored and no longer read by anything; `tools/convert_old_data.py` turns it into a backup file.
