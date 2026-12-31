# AGENTS.md — working on Focus Reader

Read this first if you're an agent (or a person) picking up this project. It covers what exists, how it fits together, and the rules for changing it. Keep it up to date when you change something structural. Log every change in `CHANGELOG.md` and keep `ROADMAP.md` current.

## What this is

Focus Reader is a PDF reader built for focused, low-friction reading of academic papers (the owner is a policy student). The PDF is shown as-is (pdf.js), and on top of it the app offers:

- section summaries, Q&A and highlights written by Claude
- the user's own highlights, underlines and notes
- 划重点 (Claude marks the sentences a close reading depends on)
- export to an annotated PDF
- **focus ruler**, **read aloud** and **paper card** (added 2026-12-30)
- a library with nested folders, folder-name import from the user's computer, accounts, and a cross-library **notes hub** (added 2026-12-30)

There is no build step and no framework: Flask serves plain HTML/CSS and ES modules. The vendored libraries live in `static/lib/` (pdf.js, pdf-lib, marked, DOMPurify).

## Run it

```bash
python3 server.py                                    # http://localhost:5178, opens the browser
READER_FAKE_CLAUDE=1 READER_DATA=/tmp/frdata python3 server.py   # dev: canned Claude replies, throwaway data
```

The owner starts it by double-clicking `启动阅读器.command`, which uses `/usr/local/bin/python3.14` and installs Flask if it's missing. Flask (plus Werkzeug, which comes with it) is the only Python dependency.

| env var | default | meaning |
|---|---|---|
| `READER_PORT` | 5178 | port |
| `READER_HOST` | 127.0.0.1 | `0.0.0.0` lets other computers on the network reach it |
| `READER_DATA` | `./data` | data folder |
| `READER_ALLOW_SIGNUP` | 1 | `0` = only the first account can be created |
| `READER_SECRET` | `data/secret.key` | cookie-signing key (generated on first run) |
| `READER_FAKE_CLAUDE` | — | `1` = canned streaming replies, no CLI needed |
| `READER_NO_BROWSER` | — | `1` = don't open a browser tab |
| `CLAUDE_BIN`, `CLAUDE_MODEL` | `claude`, `opus` | Claude Code CLI binary and model |

## Tests (run both before you hand off)

```bash
python3 tests/test_api.py        # Flask test client: auth, isolation, migration, folders, import, notes, Claude gate
python3 tests/e2e_smoke.py       # Playwright: sign-up → upload → import → highlight → ruler → read aloud → card → notes hub
```

Both use a temp data folder and fake Claude replies; they never touch `./data`. The e2e test needs `pip install playwright && python -m playwright install chromium`. `tests/fixtures/industrial_policy.pdf` is a small two-column paper with real headings; use it to test reader features.

## File map

```
server.py                Flask app: accounts, per-user storage, library/folders/docs API, notes API, Claude proxy
启动阅读器.command         macOS double-click launcher
static/
  common.js / .css       shared: icons, api() (401 → /login), menus, modals, toasts, theme, folder-tree helpers, palette
  login.html/.js/.css    sign in / create account
  index.html, home.js/.css   library: folder tree, breadcrumbs, folder tiles, upload, link local folder, search
  notes.html, notes.js/.css  notes hub: all highlights/notes, filters, deep links into the reader
  reader.html, reader.js/.css  the reader (pdf.js viewer + our layers, outline, chat, annotations, 划重点, export)
  sections.js            text extraction, section detection, findQuote() (quote → rectangles on the page)
  export.js              writes annotations into a new PDF with pdf-lib
  ruler.js               focus ruler module
  tts.js                 read-aloud module (speechSynthesis)
  card.js                paper-card module
tests/                   test_api.py, e2e_smoke.py, fixtures/
README.md, README.zh-CN.md   user guide in English / Chinese; keep both in sync when features change
data/                    user data (never commit or ship this)
```

## Data model

Everything is JSON on disk, written atomically (`write_json` = tmp + `os.replace`) under one global `threading.Lock`.

```
data/users.json                    [{id, email, name, createdAt, pw}]   pw = werkzeug scrypt hash
data/secret.key                    signs the session cookie
data/users/<uid>/library.json      {folders: [...], docs: [...]}
data/users/<uid>/docs/<docId>/     original.pdf, thumb.png, state.json
```

**Folder:** `{id, name, parentId|null, createdAt, source?: "local", localName?, linkedFrom?, linkedAt?}`. Folders form a tree through `parentId`. Folders from before nesting have no `parentId`; `load_library()` sets it to `null`. Folders made by "Link local folders" have `source: "local"` and `localName` (the folder's name on the computer, kept when the user renames it on the site). The root of each linked folder also has `linkedFrom` (its local name) and `linkedAt`. Top-level linked roots appear in their own sidebar group, "Linked from computer". Nesting is capped at 8 levels and an import at 1000 folders.

**Doc:** `{id, title, fileName, folderId|null, addedAt, lastOpenedAt, pageCount, lastPage, hasThumb, hasCard?}`.

**state.json (per doc):**
- `annotations`: `[{id, type: "highlight"|"underline", color: yellow|green|blue|pink, text, rects: [{p, x, y, w, h}], note, createdAt, by?: "claude", asked?: true}]`. Rect coordinates are **fractions of the page (0–1, top-left origin)**, so they survive zoom.
- `chat`: `[{id, role, content, kind?: "summary", key?, quote?, prompt?, withDoc?, added?, missed?, undone?, error?}]`
- `summaries`: `{sectionKey: markdown}`
- `keypoints`: `{items: [{id, text, rects}], doneChunks: ["1-4", ...], visible}` (划重点)
- `card`: `{content: markdown, lang, createdAt}` (paper card)
- `lang` (`"zh"` | `"en"`, the answer language), `ui` (`{outline, side, tab}`), `scale`

The browser keeps small preferences in localStorage: `fr-theme`, `fr-folder`, `fr-open` (expanded tree nodes), `fr-side-w`, `fr-outline-w`, `fr-ruler` (`{on, lines}`), `fr-tts` (`{rate, voices}`) and `fr-notes-filter`.

### Migration rule

Before accounts existed, data sat at `data/library.json` and `data/docs/`. **The first account created adopts that data**: `adopt_legacy_data()` moves it with `os.replace` and doesn't copy it. `/api/auth/status` reports `legacyLibrary: true` until then, and the sign-up page says so. Any future change to the data layout needs the same kind of lazy, non-destructive migration, plus a test in `test_api.py`.

## API

All `/api/*` routes need a session except `/api/auth/*`. They return 401 JSON when signed out, and pages redirect to `/login?next=…`.

| route | notes |
|---|---|
| `GET /api/auth/status` | `{user, signupAllowed, firstAccount, legacyLibrary}` |
| `POST /api/auth/signup` / `login` / `logout` | JSON `{email, password, name}`; email lower-cased; password ≥ 8 |
| `GET /api/library` | `{folders, docs}` for the signed-in user |
| `POST /api/folders` | `{name, parentId}` |
| `POST /api/folders/import` | `{trees: [{name, children}], parentId}` (or legacy `tree`) → `{roots, merged, created}`; **names only**. A tree whose name matches an existing `linkedFrom` at the same level is **merged** (only missing subfolders are added, matched by `localName`). `mergeInto: <folderId>` updates that linked folder from one fresh scan. |
| `PATCH /api/folders/<id>` | `{name}` and/or `{parentId}` (refuses cycles) |
| `DELETE /api/folders/<id>` | deletes it and its subfolders; their docs move up to its parent |
| `POST /api/docs` | raw PDF body; headers `X-Filename` (URI-encoded), `X-Folder` |
| `PATCH/DELETE /api/docs/<id>` | PATCH whitelist: title, folderId, pageCount, lastPage, lastOpenedAt, hasThumb, hasCard |
| `GET /api/docs/<id>/file`, `GET/PUT …/thumb`, `GET/PUT/POST …/state` | POST = `navigator.sendBeacon` on page close |
| `GET /api/notes` | `{notes: [...flattened annotations with docId/docTitle/folderId/page/y], folders, docs}` |
| `POST /api/claude` | `{messages, lang}` → streamed plain text; errors arrive inline as `[[ERROR]] …` |

Use `request.get_json(silent=True)` in routes, never `request.json`: Flask 3 raises 415 on bodiless DELETEs.

## Claude integration

`claude_stream()` runs the local Claude Code CLI (`claude -p --output-format stream-json …`) with tools, settings and MCP turned off and a fixed `SYSTEM_PROMPT` (short, skimmable answers in the chosen language). Multi-turn chats are folded into one transcript prompt. It uses **the Claude login of the computer running the server**, for every account.

Prompts are built in the browser:
- section summary: `summaryPrompt` in `reader.js`
- Q&A: `buildUserPrompt` (the first free question includes the whole paper)
- 划重点: `keyPrompt` (JSON array)
- paper card: `card.js` `prompt()`

When Claude highlights passages from chat, it ends its reply with an ```` ```annotations ```` JSON block. `applyClaudeAnnotations` parses it and places each quote with `findQuote()`. Keep that protocol if you touch the system prompt.

## Front-end conventions

- **Reader modules get a context object.** `ruler.js`, `tts.js` and `card.js` each export `createX(ctx)`, where `ctx` holds the reader functions they need (`doc()`, `pageDiv`, `pageAt`, `redrawPages`, `jumpTo`, `saveState`, `streamClaude`, …). They are wired up near the bottom of `reader.js`. Build new reader features the same way, not by growing `reader.js`.
- **Our page layers:** each pdf.js `.page` gets `.fr-marks` (highlights, `mix-blend-mode: multiply`) and `.fr-ui` (buttons and badges), redrawn by `drawPage(n)`. Modules add marks through hooks like `tts.marksFor(n, boxStyle)`.
- **Text model:** `sections.js` → `doc = {lines, sections, pages}`. A line is `{page, text, size, box, index}` with fractional boxes. `findQuote(doc, quote, pageHint, nearPoint?)` matches ignoring spaces and hyphens. `nearPoint` picks the right occurrence when the same text appears twice on a page.
- **Language:** the home, sign-in and notes hub pages are in **English** (the owner's request). The reader UI is still **Chinese**, and the new reader features follow it (阅读尺, 朗读, 卡片). Claude's answer language is the per-document `state.lang` toggle. Switching the reader UI to English is in `ROADMAP.md`. Don't mix languages within one page.
- **Palette:** Harvard-inspired crimson / black / white / beige, defined only as CSS variables in `common.css` (`--accent`, `--accent-hover`, `--accent-soft`, `--accent-text`, `--surface` = beige, `--serif` for headings). Use the variables, never hard-coded hex values (the annotation colours yellow/green/blue/pink are the exception). Dark mode overrides the same variables.
- **Keyboard (reader):**
  - with a selection: H highlight, U underline, N note, A ask Claude, R read aloud
  - without a selection: F ruler, Shift+F 1↔3 lines, ↑/↓ or k/j to move the ruler; Esc stops read aloud

## Feature notes

**Accounts / multi-user.** Sessions are Flask signed cookies (30 days, HttpOnly, SameSite=Lax). Each user sees only `data/users/<uid>/`, and `doc_dir()` checks that ids are alphanumeric. There's no password reset, admin UI or rate limiting yet beyond a 0.4 s delay on a failed login (see ROADMAP).

**Link local folders** (`home.js`, `linkLocalFolders()`):
- The dialog collects **several folders**: "Add another folder…" opens the picker again, and one or more folders can be dragged in from Finder at once (`webkitGetAsEntry` → `scanEntry`, works in every browser). Each entry can be removed or expanded to preview its tree. Folders that are already linked are flagged "new subfolders only".
- Destination: always the top level by default (never "the folder that happens to be open"). The dialog's "Put them in" menu changes it, and a folder's ⋯ menu offers "Link local folders here…" (`linkLocalFolders({ parentId })`).
- "Update from computer…" in a linked folder's ⋯ menu calls `linkLocalFolders({ update })`, which re-scans one local folder and posts it with `mergeInto`.
- Chrome/Edge use `showDirectoryPicker` and walk only `kind === "directory"` entries. Files are skipped without being opened.
- Safari/Firefox fall back to `<input webkitdirectory>`. Only the folder part of each `webkitRelativePath` is used, nothing is uploaded, but **empty folders are invisible** this way, and the browser may say it's "uploading".
- `showDirectoryPicker` only works in a secure context (https or localhost). Over plain-http LAN access the fallback is used.
- Hidden folders, `node_modules` and `__MACOSX` are skipped.
- Nothing stays connected: each link or update is a one-time copy of names. Linking the same folder again merges instead of duplicating. Nothing is ever removed or renamed by an update. The user then uploads PDFs into those folders as usual.

**Focus ruler** (`ruler.js`): an absolutely positioned band inside `.stage` whose huge `box-shadow` dims everything else. It snaps to `doc.lines` and stays within the line's column, so it works on two-column papers. It doesn't work on scanned PDFs, which have no text layer.

**Read aloud** (`tts.js`): browser `speechSynthesis`, one utterance per sentence (`Intl.Segmenter`, with a regex fallback). It starts at the beginning of the sentence at the ruler line or reading position and skips reference sections. Pause is implemented as cancel-and-replay, because native pause is unreliable in Chrome. Voice quality depends on the OS voices; macOS "Premium/Enhanced" voices are ranked first.

**Paper card** (`card.js`): a single Claude call over the full text (capped at 150k chars) with a fixed heading structure. `(p. N)` references become links. It's stored in `state.card`, and `/read/<id>?tab=card` opens it (and generates it if missing).

**Notes hub** (`/notes`): reads every `state.json` for the user on each load, which is fine for hundreds of docs. Each result links to `/read/<docId>#ann=<id>`, and `openFromUrl()` in `reader.js` jumps there and flashes the highlight.

## Known issues / gotchas

- `pdf_viewer.css` asks for `images/loading-icon.gif`, which isn't vendored. The harmless 404 has always been there.
- Some designed PDFs (e.g. the CEPR report) split text into single-character spans. Selection still works, but test helpers that pick "spans longer than 3 characters" don't.
- The Claude CLI runs as the server's OS user, so all accounts share the host's Claude usage. That's an open decision for the owner (ROADMAP).
- `data/` holds personal reading data. Never commit it, upload it or include it in screenshots you share.
