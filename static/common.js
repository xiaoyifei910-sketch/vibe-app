import { localApi } from "./store.js";

// Shared helpers for the home page and the reader.

const ICONS = {
  upload: '<path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  folderPlus: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5m-2.5-2.5h5"/>',
  library: '<path d="M4 5h4v14H4zM10 5h4v14h-4z"/><path d="m16 6 3.5-1 2 13.5-3.5 1z"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.7 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  download: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  trash: '<path d="M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  highlight: '<path d="m9 11-5 5v4h4l5-5"/><path d="m13 7 4 4"/><path d="M9 11l6-6a2.1 2.1 0 0 1 3 0l1 1a2.1 2.1 0 0 1 0 3l-6 6"/>',
  underline: '<path d="M7 4v6a5 5 0 0 0 10 0V4M5 20h14"/>',
  note: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
  send: '<path d="M5 12h14m0 0-6-6m6 6-6 6"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  move: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 13h6m-2-2 2 2-2 2"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
  fit: '<path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  marker: '<path d="M4 20h7"/><path d="M14.5 4.5l5 5L11 18H6v-5z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  translate: '<path d="M4 5h8M8 3v2m2.5 0c-.8 3.5-3 6.3-6.5 8M6 9c1 2 2.6 3.4 4.5 4"/><path d="m13 20 4-9 4 9m-6.8-3h5.6"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5M5 12h11"/>',
  card: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h10M7 17h6"/>',
  ruler: '<rect x="2" y="9" width="20" height="6" rx="1.5"/><path d="M2 5h20M2 19h20" opacity=".45"/>',
  speaker: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  play: '<path d="M7 5v14l12-7z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  prev: '<path d="M18 6 10 12l8 6zM6 6v12"/>',
  next: '<path d="M6 6l8 6-8 6zM18 6v12"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20v-4h-4"/>',
};

export function icon(name, cls = "") {
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ""}</svg>`;
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------- theme ----------

export function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("fr-theme", theme); } catch {}
  document.querySelectorAll("[data-theme-toggle]").forEach(renderThemeButton);
}

function renderThemeButton(btn) {
  const dark = currentTheme() === "dark";
  btn.innerHTML = icon(dark ? "sun" : "moon");
  btn.title = dark ? "Light mode" : "Dark mode";
}

export function bindThemeToggle(btn) {
  btn.dataset.themeToggle = "";
  renderThemeButton(btn);
  btn.addEventListener("click", () => setTheme(currentTheme() === "dark" ? "light" : "dark"));
}

// ---------- api ----------
// The library lives in this browser (store.js). api("/api/...") is answered locally, the same routes the old
// server had, so pages don't need to know where data is kept. Throws Error(message) like a failed request would.

export async function api(path, opts = {}) {
  return localApi(path, opts);
}

// ---------- small UI pieces ----------

let openMenuEl = null;

export function closeMenu() {
  openMenuEl?.remove();
  openMenuEl = null;
}

/** items: [{icon, label, kbd, danger, onClick} | "hr" | {label: "...", heading: true} | {html, onMount}] */
export function showMenu(x, y, items) {
  closeMenu();
  const el = document.createElement("div");
  el.className = "menu";
  el.setAttribute("role", "menu");
  for (const item of items) {
    if (item === "hr") { el.appendChild(document.createElement("hr")); continue; }
    if (item.heading) {
      const h = document.createElement("div");
      h.className = "label";
      h.textContent = item.label;
      el.appendChild(h);
      continue;
    }
    if (item.html) {
      const wrap = document.createElement("div");
      wrap.innerHTML = item.html;
      el.appendChild(wrap);
      item.onMount?.(wrap);
      continue;
    }
    const b = document.createElement("button");
    b.setAttribute("role", "menuitem");
    if (item.danger) b.classList.add("danger");
    b.innerHTML = `${item.icon ? icon(item.icon) : ""}<span>${esc(item.label)}</span>${item.kbd ? `<span class="kbd">${esc(item.kbd)}</span>` : ""}`;
    b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the text selection alive
    b.addEventListener("click", () => { closeMenu(); item.onClick?.(); });
    el.appendChild(b);
  }
  document.body.appendChild(el);
  const r = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px";
  el.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + "px";
  openMenuEl = el;
  return el;
}

document.addEventListener("mousedown", (e) => {
  if (openMenuEl && !openMenuEl.contains(e.target)) closeMenu();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });

export function toast(msg, ms = 2200) {
  document.querySelectorAll(".toast").forEach((x) => x.remove()); // newest message only
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

export function modal(inner, onReady, cls = "") {
  return new Promise((resolve) => {
    const back = document.createElement("div");
    back.className = "modal-backdrop";
    back.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true">${inner}</div>`;
    document.body.appendChild(back);
    const done = (v) => { back.remove(); resolve(v); };
    back.addEventListener("mousedown", (e) => { if (e.target === back) done(null); });
    back.addEventListener("keydown", (e) => { if (e.key === "Escape") done(null); });
    onReady(back, done);
  });
}

export function promptText(title, value = "", okLabel = "OK") {
  return modal(
    `<h3>${esc(title)}</h3><input type="text" value="${esc(value)}" />
     <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>${esc(okLabel)}</button></div>`,
    (root, done) => {
      const input = root.querySelector("input");
      input.focus();
      input.select();
      root.querySelector("[data-x]").onclick = () => done(null);
      root.querySelector("[data-ok]").onclick = () => done(input.value.trim() || null);
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") done(input.value.trim() || null); });
    }
  );
}

export function confirmDialog(title, text, okLabel = "Delete") {
  return modal(
    `<h3>${esc(title)}</h3><p>${esc(text)}</p>
     <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary danger" data-ok>${esc(okLabel)}</button></div>`,
    (root, done) => {
      root.querySelector("[data-ok]").focus();
      root.querySelector("[data-x]").onclick = () => done(false);
      root.querySelector("[data-ok]").onclick = () => done(true);
    }
  );
}

export function relTime(ms) {
  if (!ms) return "Not opened yet";
  const d = (Date.now() - ms) / 1000;
  if (d < 60) return "Just now";
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} h ago`;
  if (d < 86400 * 30) { const n = Math.floor(d / 86400); return `${n} day${n > 1 ? "s" : ""} ago`; }
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

// ---------- folders (a tree via parentId) ----------

/** Folders in display order with their depth: [{folder, depth}], children right after their parent. */
export function flattenFolders(folders, parentId = null, depth = 0, out = []) {
  folders
    .filter((f) => (f.parentId ?? null) === parentId)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }))
    .forEach((f) => { out.push({ folder: f, depth }); flattenFolders(folders, f.id, depth + 1, out); });
  return out;
}

/** Ids of folderId and every folder below it. */
export function folderAndBelow(folders, folderId) {
  const out = new Set([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; }
  }
  return out;
}

/** [root, …, folder] for a breadcrumb. */
export function folderPath(folders, folderId) {
  const path = [];
  let cur = folders.find((f) => f.id === folderId);
  while (cur && path.length < 20) { path.unshift(cur); cur = folders.find((f) => f.id === cur.parentId); }
  return path;
}
