import {
  api, bindThemeToggle, confirmDialog, esc, flattenFolders, folderAndBelow, folderPath, icon, modal,
  promptText, relTime, showMenu, toast,
} from "./common.js";
import { exportLibrary, importLibrary, storageEstimate, thumbUrl } from "./store.js";
import { activeProvider, openAiSettings } from "./ai.js";
import * as pdfjsLib from "./lib/pdfjs/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./lib/pdfjs/pdf.worker.min.mjs", import.meta.url).href;

const ALL = "__all__";
let lib = { folders: [], docs: [] };
let current = ALL;
let query = "";
let open = new Set(); // folder ids expanded in the sidebar tree
try { current = localStorage.getItem("fr-folder") || ALL; } catch {}
try { open = new Set(JSON.parse(localStorage.getItem("fr-open") || "[]")); } catch {}

const $ = (id) => document.getElementById(id);
const fileInput = $("fileInput");
const folderById = (id) => lib.folders.find((f) => f.id === id);
const childrenOf = (id) => lib.folders.filter((f) => (f.parentId ?? null) === id)
  .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
// readings in a folder and all of its subfolders
const countBelow = (id) => { const ids = folderAndBelow(lib.folders, id); return lib.docs.filter((d) => ids.has(d.folderId)).length; };

bindThemeToggle($("themeBtn"));
$("searchIcon").innerHTML = icon("search");
$("uploadBtn").innerHTML = `${icon("upload")}<span>Upload PDF</span>`;
$("uploadBtn").onclick = () => fileInput.click();
fileInput.onchange = () => { uploadFiles([...fileInput.files]); fileInput.value = ""; };
$("searchInput").addEventListener("input", (e) => { query = e.target.value.trim().toLowerCase(); renderMain(); });

async function refresh() {
  lib = await api("/api/library");
  if (current !== ALL && !folderById(current)) current = ALL;
  render();
}

function saveOpen() { try { localStorage.setItem("fr-open", JSON.stringify([...open])); } catch {} }

function setFolder(id) {
  current = id;
  query = "";
  $("searchInput").value = "";
  try { localStorage.setItem("fr-folder", id); } catch {}
  // reveal the folder in the tree
  for (const f of folderPath(lib.folders, id)) if (childrenOf(f.id).length) open.add(f.id);
  saveOpen();
  render();
}

function render() {
  renderFolders();
  renderMain();
}

// ---------- AI status: always visible in the top bar, plus a one-time nudge when no AI is set up ----------

const AI_LABELS = {
  "claude-code": ["Claude Code", "Using Claude Code on this computer"],
  "claude-api": ["Claude", "Using your Claude API key"],
  builtin: ["Built-in AI", "Using the browser's built-in AI"],
  none: ["Set up AI", "No AI yet: summaries pick key sentences. Click to add Claude or use Chrome's built-in AI"],
};

async function renderAi() {
  const p = await activeProvider();
  const [label, title] = AI_LABELS[p];
  const pill = $("aiPill");
  pill.className = `ai-pill ${p === "none" ? "off" : "on"}`;
  pill.innerHTML = `${icon("sparkle")}<span>${p === "none" ? label : `AI: ${label}`}</span>`;
  pill.title = title;
  let dismissed = false;
  try { dismissed = localStorage.getItem("fr-ai-banner") === "dismissed"; } catch {}
  const banner = $("aiBanner");
  banner.hidden = p !== "none" || dismissed;
  if (!banner.hidden) {
    banner.innerHTML = `${icon("sparkle")}
      <div class="ai-banner-text"><b>Get AI summaries and answers.</b>
        Focus Reader works without AI (summaries pick key sentences), but with your own Claude, or the built-in AI in desktop Chrome, you get real summaries, can ask questions and make paper cards.</div>
      <button class="btn primary" data-ai-open>Set up AI</button>
      <button class="btn ghost" data-ai-dismiss>Not now</button>`;
    banner.querySelector("[data-ai-open]").onclick = () => openAiSettings();
    banner.querySelector("[data-ai-dismiss]").onclick = () => { try { localStorage.setItem("fr-ai-banner", "dismissed"); } catch {} banner.hidden = true; };
  }
}
$("aiPill").onclick = () => openAiSettings();
addEventListener("fr-ai-changed", renderAi);
renderAi();

// ---------- settings menu: AI, backup, restore ----------
// There are no accounts: the library lives in this browser. Backups are how people move or keep it.

$("menuBtn").innerHTML = icon("more");
$("menuBtn").onclick = async () => {
  const r = $("menuBtn").getBoundingClientRect();
  const est = await storageEstimate();
  const used = est?.usage ? `${(est.usage / 1048576).toFixed(est.usage > 104857600 ? 0 : 1)} MB used in this browser` : "Stored in this browser";
  showMenu(r.right - 250, r.bottom + 6, [
    { heading: true, label: used },
    { icon: "sparkle", label: "Claude & AI settings", onClick: () => openAiSettings() },
    "hr",
    { icon: "download", label: "Back up library…", onClick: backupLibrary },
    { icon: "upload", label: "Restore from backup…", onClick: () => $("restoreInput").click() },
    "hr",
    { icon: "note", label: "Notes & highlights", onClick: () => { location.href = "notes.html"; } },
  ]);
};

async function backupLibrary() {
  if (!lib.docs.length && !lib.folders.length) { toast("Your library is empty: nothing to back up yet"); return; }
  toast("Preparing backup…", 60000);
  try {
    const blob = await exportLibrary((i, n) => toast(`Preparing backup… ${i} of ${n}`, 60000));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `Focus Reader backup ${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast("Backup saved. Keep the file somewhere safe; Restore brings it back on any browser.", 5000);
  } catch (e) {
    toast("Backup failed: " + e.message, 5000);
  }
}

$("restoreInput").onchange = async () => {
  const file = $("restoreInput").files[0];
  $("restoreInput").value = "";
  if (!file) return;
  toast("Restoring…", 60000);
  try {
    const r = await importLibrary(file);
    toast(`Restored ${r.added} reading${r.added === 1 ? "" : "s"}${r.folders ? ` and ${r.folders} folder${r.folders === 1 ? "" : "s"}` : ""}${r.skipped ? ` (${r.skipped} already here)` : ""}`, 5000);
    refresh();
  } catch (e) {
    toast("Restore failed: " + e.message, 5000);
  }
};

// ---------- sidebar: library links + folder tree ----------

function renderFolders() {
  const el = $("folders");
  const row = (f, depth) => {
    const kids = childrenOf(f.id);
    const isOpen = open.has(f.id);
    const html = `
      <div class="folder-item ${current === f.id ? "active" : ""}" data-folder="${f.id}" draggable="true" role="treeitem"
           aria-expanded="${kids.length ? isOpen : ""}" tabindex="0" style="--depth:${depth}">
        <button class="caret ${kids.length ? "" : "none"} ${isOpen ? "open" : ""}" data-caret="${f.id}" tabindex="-1" aria-label="Expand">${icon("chevron")}</button>
        ${icon(f.linkedFrom ? "link" : "folder")}<span class="name" title="${esc(f.name)}">${esc(f.name)}</span>
        <span class="n">${countBelow(f.id) || ""}</span>
        <button class="more" data-folder-menu="${f.id}" title="More">${icon("more")}</button>
      </div>`;
    return html + (isOpen ? kids.map((k) => row(k, depth + 1)).join("") : "");
  };
  // top-level folders linked from the computer get their own group; everything else is "Folders"
  const linked = childrenOf(null).filter((f) => f.linkedFrom);
  const own = childrenOf(null).filter((f) => !f.linkedFrom);
  el.innerHTML = `
    <button class="folder-item lib ${current === ALL ? "active" : ""}" data-folder="${ALL}">
      ${icon("library")}<span class="name">All readings</span><span class="n">${lib.docs.length}</span>
    </button>
    <a class="folder-item lib" href="notes.html">${icon("note")}<span class="name">Notes & highlights</span></a>
    ${linked.length ? `<div class="folder-sep"><span>Linked from computer</span><button class="sep-add" id="linkAdd" title="Link more folders">${icon("plus")}</button></div>
    <div class="tree" role="tree">${linked.map((f) => row(f, 0)).join("")}</div>` : ""}
    <div class="folder-sep"><span>Folders</span><button class="sep-add" id="newFolder" title="New folder">${icon("plus")}</button></div>
    <div class="tree" role="tree">${own.map((f) => row(f, 0)).join("") || `<div class="tree-empty">No folders yet</div>`}</div>
    <div class="side-foot">
      <button class="btn link-btn" id="linkBtn">${icon("link")}<span>Link local folders</span></button>
      <div class="foot-hint">Copies folder names only. No files are read.</div>
    </div>`;

  el.querySelectorAll("[data-folder]").forEach((item) => {
    const id = item.dataset.folder;
    item.addEventListener("click", (e) => {
      if (e.target.closest(".more")) return;
      if (e.target.closest("[data-caret]")) { toggleOpen(id); return; }
      setFolder(id);
    });
    item.addEventListener("keydown", (e) => {
      if (e.key === "Enter") setFolder(id);
      if (e.key === "ArrowRight" && !open.has(id)) toggleOpen(id);
      if (e.key === "ArrowLeft" && open.has(id)) toggleOpen(id);
    });
    makeDropTarget(item, id === ALL ? null : id);
    if (id !== ALL) makeFolderDraggable(item, id);
  });
  el.querySelectorAll("[data-folder-menu]").forEach((b) => {
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      const r = b.getBoundingClientRect();
      folderMenu(folderById(b.dataset.folderMenu), r.left, r.bottom + 4);
    });
  });
  $("newFolder").onclick = () => createFolder(null);
  $("linkBtn").onclick = () => linkLocalFolders();
  $("linkAdd")?.addEventListener("click", () => linkLocalFolders());
}

function toggleOpen(id) {
  open.has(id) ? open.delete(id) : open.add(id);
  saveOpen();
  renderFolders();
}

// ---------- drag & drop: readings and folders onto folders ----------

function makeFolderDraggable(el, id) {
  el.addEventListener("dragstart", (e) => {
    e.stopPropagation();
    e.dataTransfer.setData("text/folder-id", id);
    e.dataTransfer.effectAllowed = "move";
    el.classList.add("dragging");
  });
  el.addEventListener("dragend", () => el.classList.remove("dragging"));
}

function makeDropTarget(el, folderId) {
  const accepts = (e) => e.dataTransfer.types.includes("text/doc-id") || e.dataTransfer.types.includes("text/folder-id");
  el.addEventListener("dragover", (e) => {
    if (!accepts(e)) return;
    e.preventDefault();
    el.classList.add("drop-target");
  });
  el.addEventListener("dragleave", () => el.classList.remove("drop-target"));
  el.addEventListener("drop", async (e) => {
    el.classList.remove("drop-target");
    const docId = e.dataTransfer.getData("text/doc-id");
    const dragFolder = e.dataTransfer.getData("text/folder-id");
    if (!docId && !dragFolder) return;
    e.preventDefault();
    e.stopPropagation();
    if (docId) await moveDoc(docId, folderId);
    else if (dragFolder !== folderId) await moveFolder(folderById(dragFolder), folderId);
  });
}

// ---------- main area ----------

function renderMain() {
  const folder = folderById(current);
  const searching = !!query;

  // breadcrumb + title
  const path = folder ? folderPath(lib.folders, folder.id) : [];
  $("crumbs").innerHTML = searching || !folder ? "" : [
    `<button data-crumb="${ALL}">All readings</button>`,
    ...path.slice(0, -1).map((f) => `<button data-crumb="${f.id}">${esc(f.name)}</button>`),
  ].join(`<span class="sep">${icon("chevron")}</span>`) + `<span class="sep">${icon("chevron")}</span>`;
  $("crumbs").querySelectorAll("[data-crumb]").forEach((b) => (b.onclick = () => setFolder(b.dataset.crumb)));
  $("folderTitle").textContent = searching ? `Results for “${query}”` : folder ? folder.name : "All readings";

  // subfolder tiles (Drive-style), only inside a folder and not while searching
  const subs = !searching && folder ? childrenOf(folder.id) : !searching ? childrenOf(null) : [];
  $("subfolders").innerHTML = subs.length ? `<div class="section-label">Folders</div><div class="tiles">${subs.map((f) => `
      <div class="tile" data-tile="${f.id}" draggable="true" tabindex="0" title="${esc(f.name)}">
        ${icon(f.linkedFrom ? "link" : "folder")}<span class="name">${esc(f.name)}</span>
        <span class="n">${countBelow(f.id) || ""}</span>
        <button class="more" data-tile-menu="${f.id}" title="More">${icon("more")}</button>
      </div>`).join("")}</div>` : "";
  $("subfolders").querySelectorAll("[data-tile]").forEach((t) => {
    const id = t.dataset.tile;
    t.addEventListener("click", (e) => { if (!e.target.closest(".more")) setFolder(id); });
    t.addEventListener("keydown", (e) => { if (e.key === "Enter") setFolder(id); });
    makeDropTarget(t, id);
    makeFolderDraggable(t, id);
  });
  $("subfolders").querySelectorAll("[data-tile-menu]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const r = b.getBoundingClientRect();
    folderMenu(folderById(b.dataset.tileMenu), r.left - 140, r.bottom + 4);
  }));

  // readings: the folder's own (not its subfolders'), everything at the top, or search hits from anywhere
  const docs = lib.docs
    .filter((d) => searching ? d.title.toLowerCase().includes(query) : current === ALL || d.folderId === current)
    .sort((a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt));
  $("docCount").textContent = docs.length ? `${docs.length} reading${docs.length > 1 ? "s" : ""}` : "";
  $("readingsLabel").hidden = !subs.length || !docs.length;
  renderGrid(docs, folder, searching);
}

function renderGrid(docs, folder, searching) {
  const grid = $("grid");
  if (!docs.length) {
    grid.innerHTML = searching
      ? `<div class="empty quiet">No readings match “${esc(query)}”.</div>`
      : `<div class="empty" id="emptyDrop">${icon("upload")}
          <strong>Drop PDFs here or click to upload</strong>${folder ? `They'll go into “${esc(folder.name)}”.` : "You can upload several at once."}</div>`;
    $("emptyDrop")?.addEventListener("click", () => fileInput.click());
    return;
  }

  grid.innerHTML = docs.map((d) => {
    const pct = d.pageCount ? Math.round((d.lastPage / d.pageCount) * 100) : 0;
    const f = (current === ALL || searching) && d.folderId ? folderById(d.folderId) : null;
    return `
      <article class="card" data-doc="${d.id}" draggable="true" tabindex="0">
        <div class="thumb">${d.hasThumb ? `<img data-thumb="${d.id}" alt="" />` : icon("file")}</div>
        <div class="card-body">
          <div class="card-title" title="${esc(d.title)}">${esc(d.title)}</div>
          ${f ? `<span class="tag">${esc(f.name)}</span>` : ""}
          <div class="card-meta"><span>${d.pageCount ? `p. ${d.lastPage} of ${d.pageCount}` : ""}</span><span>${relTime(d.lastOpenedAt)}</span></div>
          <div class="progress"><div style="width:${pct}%"></div></div>
        </div>
        <button class="more" title="More" data-doc-menu="${d.id}">${icon("more")}</button>
      </article>`;
  }).join("");

  grid.querySelectorAll("img[data-thumb]").forEach(async (img) => {
    const url = await thumbUrl(img.dataset.thumb);
    if (url) img.src = url; else img.replaceWith(Object.assign(document.createElement("span"), { innerHTML: icon("file") }));
  });
  grid.querySelectorAll(".card").forEach((card) => {
    const id = card.dataset.doc;
    const openDoc = () => { location.href = `reader.html?id=${id}`; };
    card.addEventListener("click", (e) => { if (!e.target.closest(".more")) openDoc(); });
    card.addEventListener("keydown", (e) => { if (e.key === "Enter") openDoc(); });
    card.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData("text/doc-id", id);
      e.dataTransfer.effectAllowed = "move";
      card.classList.add("dragging");
    });
    card.addEventListener("dragend", () => card.classList.remove("dragging"));
  });
  grid.querySelectorAll("[data-doc-menu]").forEach((b) => {
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      const d = lib.docs.find((x) => x.id === b.dataset.docMenu);
      const r = b.getBoundingClientRect();
      showMenu(r.right - 220, r.bottom + 4, [
        { icon: "card", label: "Paper card", onClick: () => { location.href = `reader.html?id=${d.id}&tab=card`; } },
        { icon: "edit", label: "Rename", onClick: () => renameDoc(d) },
        { icon: "move", label: "Move to…", onClick: () => pickFolder(`Move “${d.title}” to`, d.folderId, null, (fid) => moveDoc(d.id, fid)) },
        "hr",
        { icon: "trash", label: "Delete", danger: true, onClick: () => deleteDoc(d) },
      ]);
    });
  });
}

// ---------- menus & pickers ----------

function folderMenu(f, x, y) {
  showMenu(x, y, [
    { icon: "edit", label: "Rename", onClick: () => renameFolder(f) },
    { icon: "folderPlus", label: "New subfolder", onClick: () => createFolder(f.id) },
    { icon: "link", label: "Link local folders here…", onClick: () => linkLocalFolders({ parentId: f.id }) },
    ...(f.linkedFrom ? [{ icon: "refresh", label: "Update from computer…", onClick: () => linkLocalFolders({ update: f }) }] : []),
    { icon: "move", label: "Move to…", onClick: () => pickFolder(`Move “${f.name}” to`, f.parentId ?? null, folderAndBelow(lib.folders, f.id), (pid) => moveFolder(f, pid)) },
    "hr",
    { icon: "trash", label: "Delete folder", danger: true, onClick: () => deleteFolder(f) },
  ]);
}

/** A modal listing every folder as an indented tree. `exclude` = ids that can't be picked. */
function pickFolder(title, currentId, exclude, onPick) {
  const rows = flattenFolders(lib.folders).filter(({ folder }) => !exclude?.has(folder.id));
  modal(`<h3>${esc(title)}</h3>
    <div class="pick-list">
      <button class="pick ${currentId == null ? "here" : ""}" data-pick="">${icon("library")}<span>Top level (no folder)</span></button>
      ${rows.map(({ folder, depth }) => `<button class="pick ${folder.id === currentId ? "here" : ""}" data-pick="${folder.id}" style="--depth:${depth}">
        ${icon("folder")}<span>${esc(folder.name)}</span></button>`).join("")}
    </div>
    <div class="actions"><button class="btn" data-x>Cancel</button></div>`, (root, done) => {
    root.querySelector("[data-x]").onclick = () => done(null);
    root.querySelectorAll("[data-pick]").forEach((b) => (b.onclick = () => { done(null); onPick(b.dataset.pick || null); }));
  }, "wide");
}

// ---------- actions ----------

async function createFolder(parentId) {
  const name = await promptText(parentId ? `New folder in “${folderById(parentId).name}”` : "New folder", "", "Create");
  if (!name) return null;
  const f = await api("/api/folders", { method: "POST", json: { name, parentId } });
  if (parentId) { open.add(parentId); saveOpen(); }
  await refresh();
  return f;
}

async function renameFolder(f) {
  const name = await promptText("Rename folder", f.name, "Save");
  if (!name) return;
  await api(`/api/folders/${f.id}`, { method: "PATCH", json: { name } });
  refresh();
}

async function moveFolder(f, parentId) {
  if (!f || (f.parentId ?? null) === parentId) return;
  try {
    await api(`/api/folders/${f.id}`, { method: "PATCH", json: { parentId } });
    if (parentId) { open.add(parentId); saveOpen(); }
    toast(parentId ? `Moved into “${folderById(parentId).name}”` : "Moved to the top level");
  } catch (e) { toast(e.message); }
  refresh();
}

async function deleteFolder(f) {
  const subs = folderAndBelow(lib.folders, f.id).size - 1;
  const where = f.parentId ? `“${folderById(f.parentId)?.name}”` : "All readings";
  const msg = `${subs ? `Its ${subs} subfolder${subs > 1 ? "s" : ""} will be deleted too. ` : ""}Readings inside won't be deleted; they move to ${where}.`;
  if (!(await confirmDialog(`Delete “${f.name}”?`, msg))) return;
  await api(`/api/folders/${f.id}`, { method: "DELETE" });
  if (folderAndBelow(lib.folders, f.id).has(current)) current = f.parentId || ALL;
  refresh();
}

async function moveDoc(docId, folderId) {
  await api(`/api/docs/${docId}`, { method: "PATCH", json: { folderId } });
  const f = folderById(folderId);
  toast(f ? `Moved to “${f.name}”` : "Removed from folder");
  refresh();
}

async function renameDoc(d) {
  const title = await promptText("Rename reading", d.title, "Save");
  if (!title) return;
  await api(`/api/docs/${d.id}`, { method: "PATCH", json: { title } });
  refresh();
}

async function deleteDoc(d) {
  if (!(await confirmDialog(`Delete “${d.title}”?`, "The PDF and its highlights, notes and chats will be deleted. This can't be undone."))) return;
  await api(`/api/docs/${d.id}`, { method: "DELETE" });
  refresh();
}

async function uploadFiles(files) {
  const pdfs = files.filter((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
  if (!pdfs.length) { toast("Only PDF files can be uploaded"); return; }
  document.body.classList.add("uploading");
  const target = current !== ALL && !query ? current : null;
  try {
    for (const [i, file] of pdfs.entries()) {
      if (pdfs.length > 1) toast(`Uploading ${i + 1} of ${pdfs.length}…`, 1500);
      const bytes = await file.arrayBuffer();
      const doc = await api("/api/docs", {
        method: "POST",
        body: bytes,
        headers: {
          "Content-Type": "application/pdf",
          "X-Filename": encodeURIComponent(file.name),
          ...(target ? { "X-Folder": target } : {}),
        },
      });
      await makeThumb(doc.id, bytes).catch(() => {});
    }
    toast(pdfs.length > 1 ? `Uploaded ${pdfs.length} readings` : "Upload complete");
  } catch (e) {
    toast("Upload failed: " + e.message);
  } finally {
    document.body.classList.remove("uploading");
    refresh();
  }
}

async function makeThumb(id, bytes) {
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise;
  const page = await pdf.getPage(1);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: 400 / base.width });
  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
  const blob = await (await fetch(canvas.toDataURL("image/png"))).blob();
  await api(`/api/docs/${id}/thumb`, { method: "PUT", body: blob });
  await api(`/api/docs/${id}`, { method: "PATCH", json: { hasThumb: true, pageCount: pdf.numPages } });
  pdf.destroy();
}

// ---------- link local folders: copy their folder names (never their files) ----------
// Several folders can be linked in one go: pick them one after another, or drag them in from Finder.
// The server merges a folder that is already linked (same name, same level), so re-linking only adds new subfolders.

const MAX_SCAN = 1000;
const MAX_DEPTH = 8;
const skipName = (n) => n.startsWith(".") || n === "node_modules" || n === "__MACOSX";
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

// Chrome / Edge picker: read directory entries only. File entries are skipped without being opened.
async function scanHandle(handle, depth = 1, count = { n: 0 }) {
  const node = { name: handle.name, children: [] };
  if (depth >= MAX_DEPTH) return node;
  for await (const entry of handle.values()) {
    if (entry.kind !== "directory" || skipName(entry.name) || count.n >= MAX_SCAN) continue;
    count.n++;
    node.children.push(await scanHandle(entry, depth + 1, count));
  }
  node.children.sort(byName);
  return node;
}

// Folders dragged in from Finder (all browsers): walk directory entries, names only.
async function scanEntry(entry, depth = 1, count = { n: 0 }) {
  const node = { name: entry.name, children: [] };
  if (depth >= MAX_DEPTH) return node;
  const reader = entry.createReader();
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    for (const e of batch) {
      if (!e.isDirectory || skipName(e.name) || count.n >= MAX_SCAN) continue;
      count.n++;
      node.children.push(await scanEntry(e, depth + 1, count));
    }
  }
  node.children.sort(byName);
  return node;
}

// Safari / Firefox picker fallback: the browser hands over a file list; only the folder part of each path is used.
function treeFromPaths(paths) {
  let root = null;
  for (const p of paths) {
    const parts = p.split("/").slice(0, -1); // drop the file name
    if (!parts.length || parts.some(skipName)) continue;
    root ||= { name: parts[0], children: [] };
    let node = root;
    for (const name of parts.slice(1, MAX_DEPTH)) {
      let child = node.children.find((c) => c.name === name);
      if (!child) { child = { name, children: [] }; node.children.push(child); }
      node = child;
    }
  }
  const sort = (n) => { n.children.sort(byName); n.children.forEach(sort); };
  if (root) sort(root);
  return root;
}

const countTree = (n) => 1 + n.children.reduce((s, c) => s + countTree(c), 0);
const treeLines = (n, depth = 0, out = []) => {
  if (out.length < 200) out.push(`<div class="pv" style="--depth:${depth}">${icon("folder")}<span>${esc(n.name)}</span></div>`);
  n.children.forEach((c) => treeLines(c, depth + 1, out));
  return out;
};

/** Ask the browser for one folder and return its name tree (null if it holds no folders). */
function pickFolderTree() {
  if (window.showDirectoryPicker) {
    return window.showDirectoryPicker({ mode: "read", id: "focus-reader-link" }).then((h) => scanHandle(h));
  }
  return new Promise((resolve, reject) => {
    const input = $("dirInput");
    input.value = "";
    input.onchange = () => {
      const paths = [...input.files].map((f) => f.webkitRelativePath).filter(Boolean);
      input.value = "";
      resolve(treeFromPaths(paths));
    };
    input.oncancel = () => reject(Object.assign(new Error("cancelled"), { name: "AbortError" }));
    input.click();
  });
}

/**
 * The link dialog. linkLocalFolders() links new folders (as many as the user adds). They go to the top level,
 * i.e. the sidebar's "Linked from computer" group, unless the user picks a folder in the dialog's "Put them in" menu,
 * or the dialog was opened with { parentId } (from a folder's ⋯ menu).
 * linkLocalFolders({ update: folder }) re-scans one local folder and adds its new subfolders to an existing linked folder.
 */
function linkLocalFolders({ update = null, parentId = null } = {}) {
  let destId = update ? update.parentId ?? null : parentId;
  const fallback = !window.showDirectoryPicker;
  const chosen = []; // name trees, one per local folder
  const alreadyLinked = (name) => lib.folders.some((f) => (f.parentId ?? null) === destId && f.linkedFrom === name);

  modal(`<h3>${update ? `Update “${esc(update.name)}” from your computer` : "Link folders from your computer"}</h3>
    <p>${update
      ? `Choose the folder on your computer that <b>${esc(update.name)}</b> came from. Subfolders you don't have here yet will be added; nothing is removed or renamed.`
      : `Focus Reader copies <b>only the names</b> of the folders you choose and the folders inside them, so your readings can be organized the same way here.
         It doesn't open, read or upload any of your files. Add as many folders as you like.`}</p>
    ${fallback ? `<p class="small">Your browser may say it's “uploading” files. Nothing is sent: only folder names are used. Empty folders can't be seen through the picker; dragging folders in, or using Chrome or Edge, picks them up too.</p>` : ""}
    ${update ? "" : `<label class="lk-dest"><span>Put them in</span><select id="linkDest">
      <option value="">Linked from computer (top level)</option>
      ${flattenFolders(lib.folders).map(({ folder, depth }) => `<option value="${folder.id}" ${folder.id === destId ? "selected" : ""}>${"\u2002\u2002".repeat(depth + 1)}${esc(folder.name)}</option>`).join("")}
    </select></label>`}
    <div class="link-drop" id="linkDrop">
      <div class="link-list" id="linkList"></div>
      <div class="link-drop-hint">${icon("folder")}<span>${update ? "Choose the folder, or drag it here from Finder" : "Choose folders, or drag one or more here from Finder"}</span></div>
    </div>
    <div class="actions">
      <button class="btn" data-x>Cancel</button>
      <button class="btn" data-add>${icon("folderPlus")}<span>Choose folder…</span></button>
      <button class="btn primary" data-go disabled>${update ? "Add new subfolders" : "Create folders"}</button>
    </div>`,
  (root, done) => {
    const addBtn = root.querySelector("[data-add]");
    const goBtn = root.querySelector("[data-go]");
    const list = root.querySelector("#linkList");
    const drop = root.querySelector("#linkDrop");
    root.querySelector("[data-x]").onclick = () => done(null);
    root.querySelector("#linkDest")?.addEventListener("change", (e) => { destId = e.target.value || null; renderList(); });

    function add(tree) {
      if (!tree) { toast("No folders found there"); return; }
      if (update) chosen.length = 0; // updating takes exactly one folder
      const i = chosen.findIndex((t) => t.name === tree.name);
      if (i >= 0) chosen.splice(i, 1, tree); else chosen.push(tree);
      renderList();
    }

    function renderList() {
      const total = chosen.reduce((s, t) => s + countTree(t), 0);
      list.innerHTML = chosen.map((t, i) => {
        const n = countTree(t);
        const tag = update ? "" : alreadyLinked(t.name) ? `<span class="lk-tag">Already linked · new subfolders only</span>` : "";
        return `<details class="lk-item">
          <summary>${icon("link")}<span class="lk-name">${esc(t.name)}</span>${tag}
            <span class="lk-n">${n} folder${n > 1 ? "s" : ""}</span>
            <button class="lk-x" data-rm="${i}" title="Remove">${icon("x")}</button></summary>
          <div class="lk-tree">${treeLines(t).join("")}${n > 200 ? `<div class="pv muted">…and ${n - 200} more</div>` : ""}</div>
        </details>`;
      }).join("");
      list.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", (e) => {
        e.preventDefault();
        chosen.splice(Number(b.dataset.rm), 1);
        renderList();
      }));
      drop.classList.toggle("has-items", chosen.length > 0);
      addBtn.innerHTML = `${icon("folderPlus")}<span>${chosen.length && !update ? "Add another folder…" : chosen.length ? "Choose a different folder…" : "Choose folder…"}</span>`;
      goBtn.disabled = !chosen.length;
      if (!update) goBtn.textContent = chosen.length > 1 ? `Link ${chosen.length} folders (${total})` : chosen.length ? `Create ${total} folder${total > 1 ? "s" : ""}` : "Create folders";
    }

    addBtn.onclick = async () => {
      try { add(await pickFolderTree()); } catch (e) { if (e.name !== "AbortError") toast("Couldn't open that folder: " + e.message); }
    };

    // drag one or more folders in from Finder
    drop.addEventListener("dragover", (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.add("over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      drop.classList.remove("over");
      hideDropOverlay();
      // entries must be taken from the event right away; they're gone after the first await
      const entries = [...(e.dataTransfer.items || [])].map((it) => it.webkitGetAsEntry?.()).filter((en) => en?.isDirectory);
      if (!entries.length) { toast("Drop folders here (not files)"); return; }
      for (const en of update ? entries.slice(0, 1) : entries) add(await scanEntry(en));
    });

    goBtn.onclick = async () => {
      goBtn.disabled = true;
      try {
        const body = update ? { trees: chosen, mergeInto: update.id } : { trees: chosen, parentId: destId };
        const r = await api("/api/folders/import", { method: "POST", json: body });
        done(null);
        toast(update
          ? (r.created ? `Added ${r.created} new folder${r.created > 1 ? "s" : ""} to “${update.name}”` : `“${update.name}” is already up to date`)
          : `Linked ${r.roots.length} folder${r.roots.length > 1 ? "s" : ""}: ${r.created} new folder${r.created === 1 ? "" : "s"}${r.merged.length ? `, ${r.merged.length} already linked` : ""}`, 3500);
        lib = await api("/api/library");
        r.roots.forEach((f) => open.add(f.id));
        saveOpen();
        if (r.roots.length === 1) setFolder(r.roots[0].id);
        else render();
      } catch (e) { goBtn.disabled = false; toast(e.message); }
    };

    renderList();
  }, "wide");
}

// ---------- drag & drop files ----------

let dragDepth = 0;
const hasFiles = (e) => e.dataTransfer?.types?.includes("Files") && !document.querySelector(".modal-backdrop");
function hideDropOverlay() { dragDepth = 0; $("dropOverlay").classList.remove("show"); }
addEventListener("dragenter", (e) => { if (hasFiles(e)) { dragDepth++; $("dropOverlay").classList.add("show"); } });
addEventListener("dragleave", (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $("dropOverlay").classList.remove("show"); } });
addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $("dropOverlay").classList.remove("show");
  uploadFiles([...e.dataTransfer.files]);
});

refresh();
