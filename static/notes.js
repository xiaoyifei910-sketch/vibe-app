// Notes hub: every highlight and note across the user's library, searchable and filterable.
import { api, bindThemeToggle, esc, flattenFolders, folderAndBelow, folderPath, icon, relTime } from "./common.js";

const $ = (id) => document.getElementById(id);
const COLORS = ["yellow", "green", "blue", "pink"];
let data = { notes: [], folders: [], docs: [] };
const f = { q: "", folder: "", color: "", type: "all", sort: "doc" };
try { Object.assign(f, JSON.parse(localStorage.getItem("fr-notes-filter") || "{}"), { q: "" }); } catch {}

bindThemeToggle($("themeBtn"));
$("searchIcon").innerHTML = icon("search");
$("libBtn").innerHTML = `${icon("library")}<span>Library</span>`;

function save() { try { localStorage.setItem("fr-notes-filter", JSON.stringify({ ...f, q: "" })); } catch {} }

function renderFilters() {
  $("folderSel").innerHTML = `<option value="">All folders</option>` + flattenFolders(data.folders)
    .map(({ folder, depth }) => `<option value="${folder.id}">${"\u2002\u2002".repeat(depth)}${esc(folder.name)}</option>`).join("");
  if (f.folder && !data.folders.some((x) => x.id === f.folder)) f.folder = "";
  $("folderSel").value = f.folder;
  $("colorRow").innerHTML = `<button class="cdot all ${!f.color ? "on" : ""}" data-c="" title="All colours">All</button>` +
    COLORS.map((c) => `<button class="cdot c-${c} ${f.color === c ? "on" : ""}" data-c="${c}" title="${c}"></button>`).join("");
  $("colorRow").querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => { f.color = b.dataset.c; save(); renderFilters(); renderList(); }));
  document.querySelectorAll("#typeSeg [data-type]").forEach((b) => b.classList.toggle("on", b.dataset.type === f.type));
  document.querySelectorAll("#sortSeg [data-sort]").forEach((b) => b.classList.toggle("on", b.dataset.sort === f.sort));
}

$("folderSel").onchange = (e) => { f.folder = e.target.value; save(); renderList(); };
document.querySelectorAll("#typeSeg [data-type]").forEach((b) => (b.onclick = () => { f.type = b.dataset.type; save(); renderFilters(); renderList(); }));
document.querySelectorAll("#sortSeg [data-sort]").forEach((b) => (b.onclick = () => { f.sort = b.dataset.sort; save(); renderFilters(); renderList(); }));
$("searchInput").addEventListener("input", (e) => { f.q = e.target.value.trim(); renderList(); });

function mark(text, q) {
  const safe = esc(text);
  if (!q) return safe;
  const re = new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  return safe.replace(re, (m) => `<mark>${m}</mark>`);
}

function filtered() {
  const inFolder = f.folder ? folderAndBelow(data.folders, f.folder) : null;
  const q = f.q.toLowerCase();
  return data.notes.filter((n) =>
    (!inFolder || inFolder.has(n.folderId)) &&
    (!f.color || n.color === f.color) &&
    (f.type === "all" || (f.type === "notes" && n.note) || (f.type === "claude" && n.by === "claude")) &&
    (!q || n.text.toLowerCase().includes(q) || (n.note || "").toLowerCase().includes(q) || n.docTitle.toLowerCase().includes(q)));
}

const kind = (n) => n.by === "claude" ? "Claude's note" : n.note ? "Note" : n.type === "underline" ? "Underline" : "Highlight";

function rowHtml(n, showDoc) {
  return `<a class="note-row c-${n.color} ${n.type}" href="reader.html?id=${n.docId}#ann=${encodeURIComponent(n.id)}">
    <div class="txt">${mark(n.text, f.q)}</div>
    ${n.note ? `<div class="nt">${mark(n.note, f.q)}</div>` : ""}
    <div class="meta">${showDoc ? `<span class="src">${esc(n.docTitle)}</span>` : ""}<span>p. ${n.page ?? "?"}</span><span>${kind(n)}</span>${n.createdAt ? `<span>${relTime(n.createdAt)}</span>` : ""}</div>
  </a>`;
}

function renderList() {
  const list = $("list");
  const notes = filtered();
  const docsWith = new Set(notes.map((n) => n.docId));
  $("summary").textContent = data.notes.length
    ? `${notes.length} of ${data.notes.length} · ${docsWith.size} reading${docsWith.size === 1 ? "" : "s"}`
    : "";
  if (!data.notes.length) {
    list.innerHTML = `<div class="empty quiet"><strong>No highlights yet</strong>Open a reading, select some text and press H to highlight or N to add a note. Everything you mark shows up here.</div>`;
    return;
  }
  if (!notes.length) { list.innerHTML = `<div class="empty quiet">Nothing matches these filters.</div>`; return; }

  if (f.sort === "new") {
    list.innerHTML = `<div class="notes">${[...notes].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map((n) => rowHtml(n, true)).join("")}</div>`;
    return;
  }
  const groups = new Map();
  for (const n of notes) { if (!groups.has(n.docId)) groups.set(n.docId, []); groups.get(n.docId).push(n); }
  list.innerHTML = [...groups].map(([docId, items]) => {
    items.sort((a, b) => (a.page || 0) - (b.page || 0) || (a.y || 0) - (b.y || 0));
    const doc = data.docs.find((d) => d.id === docId);
    const path = doc?.folderId ? folderPath(data.folders, doc.folderId).map((x) => x.name).join(" / ") : "";
    return `<section class="doc-group">
      <div class="doc-head"><a href="reader.html?id=${docId}">${esc(items[0].docTitle)}</a><span class="n">${items.length}</span>${path ? `<span class="where">${esc(path)}</span>` : ""}</div>
      <div class="notes">${items.map((n) => rowHtml(n, false)).join("")}</div>
    </section>`;
  }).join("");
}

data = await api("/api/notes");
renderFilters();
renderList();
$("searchInput").focus();
