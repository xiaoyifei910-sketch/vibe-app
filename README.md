# vibe-app
Vibe-coding app by Ella

**English** | [中文](README.zh-CN.md)

## Focus Reader

A PDF reader that helps you stay focused while reading papers. PDFs are shown exactly as they are. Click a section heading for a quick summary, or select text to highlight, underline, take a note or ask Claude. It also has nested folders, folder structures copied from your computer, a notes overview across all your papers, a focus ruler, read aloud and paper cards.

**Use it in your browser: https://xiaoyifei910-sketch.github.io/vibe-app/** (no sign-up, free)

> For the next agent or developer: start with [AGENTS.md](AGENTS.md) (architecture, data model, conventions, tests). Log changes in [CHANGELOG.md](CHANGELOG.md); plans are in [ROADMAP.md](ROADMAP.md).

### Your library stays in your browser

There are no accounts. Your PDFs, highlights, notes and folders are saved **in the browser you use** and never uploaded anywhere. Nobody else, including the person who made Focus Reader, can see them.

- **Back up** from the ⋯ menu (top right of the library) to download one file with everything. **Restore from backup** brings it back on any computer or browser.
- Clearing your browser's site data erases the library, so keep a backup of anything important.
- The online site and a copy running on your own computer keep separate libraries. Use backup and restore to move between them.

### Claude and AI

Summaries and the other AI features use **your own** AI. Nothing is shared, and nobody pays for anyone else. Choose with the **AI button at the top of the library** (or the ⚙ in the reader's side panel):

| Option | What you get | Cost |
|---|---|---|
| **Claude Code on your computer** | Everything: summaries, Ask, key points, translation, paper cards. Only when you run Focus Reader on your own computer (below). | Included in your Claude plan |
| **Your own Claude API key** | Everything. Create a key at console.anthropic.com → API keys. The key is saved only in your browser and sent only to Anthropic. | You pay Anthropic per use (a summary is usually a few cents) |
| **Built-in AI in Chrome / Edge** | Summaries and short questions, answered by the browser's own model on your computer (desktop Chrome/Edge, recent version, strong computer, English answers). | Free |
| **No AI** | Summaries and key points still work: they pick the key sentences automatically. Ask and paper cards are off. | Free |

"Automatic" uses the best one available.

### Run it on your own computer (optional)

Running it locally lets Focus Reader use the Claude Code you're already signed into, with no API key needed. You need a Mac with Python and [Claude Code](https://claude.com/claude-code).

1. Download this repository (Code → Download ZIP) and unzip it.
2. Double-click `启动阅读器.command` ("start reader"). The first time, macOS may ask you to allow it in System Settings → Privacy & Security. Or run `python3 server.py` in a terminal.
3. Your browser opens http://localhost:5178. Close the terminal window to stop.

If Claude features say sign-in failed, run `claude` in a terminal and type `/login` once.

The local launcher only listens on your own computer and refuses requests from other websites, so nothing else can use your Claude.

### How to use it

**Library**
- **Folders:** folders can be nested. Drag a paper or a folder onto another folder to move it. The ⋯ menu has rename, new subfolder, move and delete.
- **Link local folders:** link **several** folders at once (pick them one by one, or drag a few in from Finder). Focus Reader reads only the **names** of those folders and their subfolders and builds the same structure here. It never reads or uploads any files. Linked folders appear under "Linked from computer". Linking the same folder again only adds new subfolders, and "Update from computer" in a folder's menu updates just that one.
- **Notes & highlights:** every highlight and note from all your papers on one page. Search, filter by folder, colour or type, and click any item to jump back to it.

**Reader**
- **Section summaries:** click a section heading in the PDF, or the ✦ next to it or in the outline on the left.
- **Annotations:** select text, then right-click. Shortcuts after selecting: `H` highlight, `U` underline, `N` note, `A` ask, `T` translate, `R` read aloud.
- **Focus ruler:** press `F` or use the toolbar button. Only the line you're reading stays bright; the rest dims. `↑` `↓` move it line by line; `Shift+F` switches between 1 and 3 lines.
- **Read aloud:** the 🔊 toolbar button reads sentence by sentence from where you are, marking the sentence being read. Change the speed or voice; `Esc` stops.
- **Paper card:** the Card tab in the side panel has Claude read the whole paper and write a one-page brief: research question, argument, method, key evidence with page numbers, limits, and how to use it.
- **Key points:** marks the sentences a close reading depends on (picked by Claude, or automatically without AI). Show, hide or clear them from the same button.
- **AI settings** (⚙ in the side panel, or the AI button at the top of the library): choose where answers come from.
- **Chinese:** switch **Answers: English / 中文** in the side panel to get summaries, answers and paper cards in Chinese, and select text and press `T` (or right-click → Translate to Chinese) to translate a passage. Translation uses Claude, or Chrome's free built-in translator.
- **Click an existing annotation** to change its colour, add a note or delete it.
- **Save as:** writes your highlights and notes into a new PDF (shown as normal annotations in Acrobat or Preview). The original file is unchanged.

### Coming from the older version

The older version kept its library in a `data/` folder next to the app. To bring it over, run `python3 tools/convert_old_data.py` in the app folder. It creates a backup file next to the folder; then choose ⋯ → **Restore from backup…** in Focus Reader. The `data/` folder is only read, never changed.
