# vibe-app
Vibe-coding app by Ella

**English** | [中文](README.zh-CN.md)

## Focus Reader

A PDF reader that helps you stay focused while reading papers. PDFs are shown exactly as they are. Click a section heading for a quick summary, or select text to highlight, underline, take a note or ask Claude.
It also has accounts (each person sees only their own library), nested folders, folder structures imported from your computer, a notes overview across all your papers, a focus ruler, read aloud and paper cards.

> For the next agent or developer: start with [AGENTS.md](AGENTS.md) (architecture, data model, conventions, tests). Log changes in [CHANGELOG.md](CHANGELOG.md); plans are in [ROADMAP.md](ROADMAP.md).

### Getting started

Double-click `启动阅读器.command` ("start reader"). The first time, macOS may ask you to allow it in System Settings → Privacy & Security. Or run it from a terminal:

```bash
python3.14 server.py
```

Your browser opens http://localhost:5178 automatically. Close the terminal window to stop it.

The first time you open it, **create an account**. The first account automatically takes over any papers, highlights and chats that were already in Focus Reader.

#### Letting other people use it

By default only this computer can open it. To let other people on the same network sign up and sign in:

```bash
READER_HOST=0.0.0.0 python3.14 server.py
```

Then send them `http://<this computer's IP>:5178`. Note that when they use Claude features, they're using the Claude account signed in on this computer. Set `READER_ALLOW_SIGNUP=0` to turn off new sign-ups.

### Claude features

Summaries and Q&A run through Claude Code (the `claude` command) on your computer, so no API key is needed.
If the side panel says sign-in failed, run `claude` in a terminal and type `/login` once.

Optional environment variables: `CLAUDE_MODEL` (default `opus`), `READER_PORT` (default 5178).

### How to use it

**Library**
- **Folders:** folders can be nested. Drag a paper or a folder onto another folder to move it. The ⋯ menu has rename, new subfolder, move and delete.
- **Link local folders:** link **several** folders at once (pick them one by one, or drag a few in from Finder). Focus Reader reads only the **names** of those folders and their subfolders and builds the same structure here. It never reads or uploads any files. Linked folders appear under "Linked from computer" in the sidebar. Linking the same folder again only adds new subfolders, and "Update from computer" in a folder's menu updates just that one. Rename folders however you like, then upload the PDFs you need.
- **Notes & highlights:** every highlight and note from all your papers on one page. Search, filter by folder, colour or type, and click any item to jump back to it in the paper.

**Reader** (the reader's buttons are labelled in Chinese; the English meaning is in brackets)
- **Section summaries:** click a section heading in the PDF, or the ✦ next to it or in the outline on the left.
- **Annotations:** select text, then right-click. Shortcuts after selecting: `H` highlight, `U` underline, `N` note, `A` ask Claude, `R` read aloud.
- **Focus ruler** (阅读尺): press `F` or use the toolbar button. Only the line you're reading stays bright; the rest dims. `↑` `↓` move it line by line; `Shift+F` switches between 1 and 3 lines.
- **Read aloud** (朗读): the 🔊 toolbar button reads sentence by sentence from where you are, marking the sentence being read. Change the speed or voice; `Esc` stops.
- **Paper card** (卡片, "card"): this side-panel tab has Claude read the whole paper and write a one-page brief: research question, argument, method, key evidence with page numbers, limits, and how to use it.
- **Key sentences** (划重点, "mark key points"): Claude marks the sentences a close reading depends on; show, hide or clear them from the same button.
- **Click an existing annotation** to change its colour, add a note or delete it.
- **Save as** (另存为): writes your highlights and notes into a new PDF (shown as normal annotations in Acrobat or Preview). The original file is unchanged.

### Data

All accounts, PDFs, annotations and chats are stored in the `data/` folder (each account in `data/users/<id>/`). Back up that folder to back up everything. It's excluded from git, so it never goes to GitHub.
