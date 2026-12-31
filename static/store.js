// Browser storage for Focus Reader. Everything lives in this browser's IndexedDB; there is no server and no account.
//
//   meta    "library" -> { folders: [...], docs: [...] }      (same shape the old server's library.json had)
//   files   docId -> Blob (the original PDF)
//   thumbs  docId -> Blob (PNG cover)
//   states  docId -> state object (annotations, chat, summaries, keypoints, card, lang, ui, scale)
//
// localApi(path, opts) answers the same "/api/..." routes the Flask server used to, so the pages call
// api("/api/library") etc. exactly as before (common.js routes them here). See AGENTS.md for the data model.

const DB_NAME = "focus-reader";
const DB_VERSION = 1;
const MAX_FOLDERS_PER_IMPORT = 1000;
const MAX_FOLDER_DEPTH = 8;

let dbPromise = null;

function openDb() {
  dbPromise ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ["meta", "files", "thumbs", "states"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("Focus Reader is open in another tab that needs to be reloaded."));
  });
  return dbPromise;
}

async function tx(stores, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    Promise.resolve(fn(...[].concat(stores).map((s) => t.objectStore(s)))).then((r) => { result = r; }, reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error("Storage transaction aborted"));
  });
}

const req2p = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export const get = (store, key) => tx(store, "readonly", (s) => req2p(s.get(key)));
export const put = (store, key, value) => tx(store, "readwrite", (s) => req2p(s.put(value, key)));
export const del = (store, key) => tx(store, "readwrite", (s) => req2p(s.delete(key)));

// ---------- library ----------

const newId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 12);
const now = () => Date.now();
const cleanName = (name, fallback) => (String(name ?? "").split(/\s+/).join(" ").trim().slice(0, 120)) || fallback;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

async function loadLibrary() {
  const lib = (await get("meta", "library")) || { folders: [], docs: [] };
  for (const f of lib.folders) if (f.parentId === undefined) f.parentId = null;
  return lib;
}
const saveLibrary = (lib) => put("meta", "library", lib);

// one write at a time, so two quick edits can't overwrite each other
let queue = Promise.resolve();
function withLibrary(fn) {
  const run = queue.then(async () => {
    const lib = await loadLibrary();
    const out = await fn(lib);
    await saveLibrary(lib);
    return out;
  });
  queue = run.catch(() => {});
  return run;
}

const findIn = (items, id) => items.find((x) => x.id === id) || fail(404, "Not found");

function descendants(folders, id) {
  const out = new Set();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop();
    for (const f of folders) if (f.parentId === cur && !out.has(f.id)) { out.add(f.id); stack.push(f.id); }
  }
  return out;
}

function depthOf(folders, id) {
  let d = 0, cur = id;
  while (cur && d <= MAX_FOLDER_DEPTH + 1) { const f = folders.find((x) => x.id === cur); if (!f) break; d++; cur = f.parentId; }
  return d;
}

function validParent(lib, parentId) {
  if (parentId == null) return null;
  findIn(lib.folders, parentId);
  return parentId;
}

/** Create folder trees from local folder names; an already-linked folder (same name, same level) is merged. */
function importFolders(lib, body) {
  let trees = body.trees ?? (body.tree ? [body.tree] : []);
  trees = trees.filter((t) => t && String(t.name || "").trim());
  if (!trees.length) fail(400, "Missing folder tree.");
  const folders = lib.folders;
  const created = [], roots = [], merged = [];
  let parent = validParent(lib, body.parentId ?? null);
  const mergeInto = body.mergeInto ? findIn(folders, body.mergeInto) : null;
  if (mergeInto) { trees = trees.slice(0, 1); parent = mergeInto.parentId; }
  const localName = (f) => f.localName || f.name;
  const make = (name, parentId) => {
    const n = cleanName(name, "Untitled");
    const f = { id: newId(), name: n, parentId, createdAt: now(), source: "local", localName: n };
    created.push(f);
    folders.push(f);
    return f;
  };
  const mergeChildren = (node, folder, depth) => {
    for (const child of node.children || []) {
      if (!child || created.length >= MAX_FOLDERS_PER_IMPORT || depth >= MAX_FOLDER_DEPTH) continue;
      const name = cleanName(child.name, "Untitled");
      const existing = folders.find((f) => f.parentId === folder.id && localName(f) === name);
      mergeChildren(child, existing || make(name, folder.id), depth + 1);
    }
  };
  const baseDepth = parent ? depthOf(folders, parent) : 0;
  for (const tree of trees) {
    if (created.length >= MAX_FOLDERS_PER_IMPORT) break;
    const name = cleanName(tree.name, "Untitled");
    let root = mergeInto || folders.find((f) => f.parentId === parent && f.linkedFrom === name);
    if (root) merged.push(root.id);
    else { root = make(name, parent); root.linkedFrom = name; }
    root.linkedAt = now();
    roots.push(root);
    mergeChildren(tree, root, baseDepth + 1);
  }
  return { roots, root: roots[0] || null, merged, created: created.length, count: created.length };
}

// ---------- the "/api" routes ----------

const DOC_KEYS = ["title", "folderId", "pageCount", "lastPage", "lastOpenedAt", "hasThumb", "hasCard"];

export async function localApi(path, opts = {}) {
  const method = (opts.method || "GET").toUpperCase();
  const body = opts.json ?? {};
  const url = new URL(path, location.href);
  const parts = url.pathname.replace(/^.*\/api\//, "").split("/").filter(Boolean);

  if (parts[0] === "library" && method === "GET") return loadLibrary();

  if (parts[0] === "folders") {
    if (parts[1] === "import" && method === "POST") return withLibrary((lib) => importFolders(lib, body));
    if (!parts[1] && method === "POST") {
      return withLibrary((lib) => {
        const parent = validParent(lib, body.parentId ?? null);
        if (parent && depthOf(lib.folders, parent) >= MAX_FOLDER_DEPTH) fail(400, "Folders can only be nested 8 levels deep.");
        const f = { id: newId(), name: cleanName(body.name, "New folder"), parentId: parent, createdAt: now() };
        lib.folders.push(f);
        return f;
      });
    }
    if (parts[1]) {
      return withLibrary((lib) => {
        const folder = findIn(lib.folders, parts[1]);
        if (method === "DELETE") {
          // the folder and its subfolders go; their readings move up to the folder's parent
          const gone = new Set([folder.id, ...descendants(lib.folders, folder.id)]);
          lib.folders = lib.folders.filter((f) => !gone.has(f.id));
          for (const d of lib.docs) if (gone.has(d.folderId)) d.folderId = folder.parentId;
        } else {
          if ("name" in body) folder.name = cleanName(body.name, folder.name);
          if ("parentId" in body) {
            const parent = validParent(lib, body.parentId);
            if (parent === folder.id || descendants(lib.folders, folder.id).has(parent)) fail(400, "A folder can't go inside itself.");
            folder.parentId = parent;
          }
        }
        return { ok: true };
      });
    }
  }

  if (parts[0] === "docs") {
    const id = parts[1];
    if (!id && method === "POST") {
      const blob = opts.body instanceof Blob ? opts.body : new Blob([opts.body], { type: "application/pdf" });
      const head = new TextDecoder().decode(await blob.slice(0, 5).arrayBuffer());
      if (!head.startsWith("%PDF")) fail(400, "This isn't a valid PDF file.");
      const fileName = decodeURIComponent(opts.headers?.["X-Filename"] || "document.pdf");
      const docId = newId();
      await put("files", docId, blob);
      requestPersistence();
      return withLibrary((lib) => {
        const folderId = opts.headers?.["X-Folder"] || null;
        const doc = {
          id: docId, title: fileName.toLowerCase().endsWith(".pdf") ? fileName.slice(0, -4) : fileName, fileName,
          folderId: lib.folders.some((f) => f.id === folderId) ? folderId : null,
          addedAt: now(), lastOpenedAt: null, pageCount: null, lastPage: 1, hasThumb: false,
        };
        lib.docs.push(doc);
        return doc;
      });
    }
    if (id && !parts[2]) {
      if (method === "DELETE") {
        await Promise.all([del("files", id), del("thumbs", id), del("states", id)]);
        return withLibrary((lib) => { lib.docs = lib.docs.filter((d) => d.id !== id); return { ok: true }; });
      }
      return withLibrary((lib) => {
        const doc = findIn(lib.docs, id);
        for (const k of DOC_KEYS) if (k in body) doc[k] = body[k];
        return doc;
      });
    }
    if (id && parts[2] === "state") {
      if (method === "GET") return (await get("states", id)) || { annotations: [], chat: [], summaries: {} };
      await put("states", id, body);
      return { ok: true };
    }
    if (id && parts[2] === "thumb" && method === "PUT") {
      await put("thumbs", id, opts.body instanceof Blob ? opts.body : new Blob([opts.body], { type: "image/png" }));
      return { ok: true };
    }
  }

  if (parts[0] === "notes" && method === "GET") {
    const lib = await loadLibrary();
    const notes = [];
    for (const d of lib.docs) {
      const state = (await get("states", d.id)) || {};
      for (const a of state.annotations || []) {
        const r = (a.rects || [{}])[0] || {};
        notes.push({
          docId: d.id, docTitle: d.title, folderId: d.folderId, id: a.id, type: a.type, color: a.color, by: a.by,
          text: a.text || "", note: a.note || "", page: r.p, y: r.y || 0, createdAt: a.createdAt,
        });
      }
    }
    return { notes, folders: lib.folders, docs: lib.docs.map((d) => ({ id: d.id, title: d.title, folderId: d.folderId })) };
  }

  fail(404, `No such route: ${method} ${url.pathname}`);
}

// ---------- files ----------

export const getFile = (id) => get("files", id);
export const getThumb = (id) => get("thumbs", id);

const thumbUrls = new Map();
/** An object URL for a doc's cover image (cached for the page's lifetime), or null. */
export async function thumbUrl(id) {
  if (thumbUrls.has(id)) return thumbUrls.get(id);
  const blob = await getThumb(id);
  const url = blob ? URL.createObjectURL(blob) : null;
  thumbUrls.set(id, url);
  return url;
}

// Ask the browser not to clear this site's storage when the disk gets full (it may still ask the user).
let askedPersist = false;
export function requestPersistence() {
  if (askedPersist || !navigator.storage?.persist) return;
  askedPersist = true;
  navigator.storage.persist().catch(() => {});
}

export async function storageEstimate() {
  try { return await navigator.storage.estimate(); } catch { return null; }
}

// ---------- backup / restore ----------
// One JSON file: { format, version, exportedAt, library, docs: { id: { state, pdf, thumb } } }, files as base64.

const FORMAT = "focus-reader-library";

async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
}
function base64ToBlob(b64, type) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return new Blob([out], { type });
}

/** The whole library as a Blob (JSON). onProgress(done, total) per reading. */
export async function exportLibrary(onProgress) {
  const lib = await loadLibrary();
  const parts = [`{"format":"${FORMAT}","version":1,"exportedAt":${now()},"library":${JSON.stringify(lib)},"docs":{`];
  let i = 0;
  for (const d of lib.docs) {
    const [file, thumb, state] = await Promise.all([getFile(d.id), getThumb(d.id), get("states", d.id)]);
    const entry = { state: state || null, pdf: file ? await blobToBase64(file) : null, thumb: thumb ? await blobToBase64(thumb) : null };
    parts.push(`${i ? "," : ""}${JSON.stringify(d.id)}:${JSON.stringify(entry)}`);
    onProgress?.(++i, lib.docs.length);
  }
  parts.push("}}");
  return new Blob(parts, { type: "application/json" });
}

/** Merge a backup file into this browser's library. Readings and folders already here (same id) are kept as they are. */
export async function importLibrary(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { fail(400, "That file isn't a Focus Reader backup."); }
  if (data?.format !== FORMAT || !data.library) fail(400, "That file isn't a Focus Reader backup.");
  const lib = await loadLibrary();
  const haveDocs = new Set(lib.docs.map((d) => d.id));
  const haveFolders = new Set(lib.folders.map((f) => f.id));
  let added = 0, skipped = 0;
  for (const d of data.library.docs || []) {
    const entry = data.docs?.[d.id];
    if (haveDocs.has(d.id) || !entry?.pdf) { skipped++; continue; }
    await put("files", d.id, base64ToBlob(entry.pdf, "application/pdf"));
    if (entry.thumb) await put("thumbs", d.id, base64ToBlob(entry.thumb, "image/png"));
    if (entry.state) await put("states", d.id, entry.state);
    added++;
  }
  requestPersistence();
  const folders = (data.library.folders || []).filter((f) => !haveFolders.has(f.id)).map((f) => ({ parentId: null, ...f }));
  await withLibrary((l) => {
    l.folders.push(...folders);
    const ids = new Set(l.docs.map((d) => d.id));
    for (const d of data.library.docs || []) if (!ids.has(d.id) && data.docs?.[d.id]?.pdf) l.docs.push({ ...d, hasThumb: !!data.docs[d.id].thumb });
  });
  return { added, skipped, folders: folders.length };
}
