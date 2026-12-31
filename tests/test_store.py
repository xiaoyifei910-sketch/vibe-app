"""Tests for the browser storage layer (static/store.js), run inside a real browser. From the focus-reader folder:

    python3 tests/test_store.py

Starts a plain static server, opens a fresh browser profile and calls store.js directly.
"""

import asyncio
import os
import subprocess
import sys
import time
import urllib.request

from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 5195

CASES = r"""
async () => {
  const S = await import('./static/store.js');
  const api = S.localApi;
  const out = [];
  const check = (cond, msg) => out.push([!!cond, msg]);
  const tryErr = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };
  const PDF = new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' });

  check((await api('/api/library')).docs.length === 0, 'a new browser starts empty');
  const top = await api('/api/folders', { method: 'POST', json: { name: '  Gov  1000 ' } });
  check(top.name === 'Gov 1000' && top.parentId === null, 'create top-level folder, name tidied');
  const sub = await api('/api/folders', { method: 'POST', json: { name: 'Week 1', parentId: top.id } });
  check(sub.parentId === top.id, 'create subfolder');
  const e1 = await tryErr(() => api(`/api/folders/${top.id}`, { method: 'PATCH', json: { parentId: sub.id } }));
  check(e1 && e1.status === 400, "can't move a folder into its own child");
  await api(`/api/folders/${sub.id}`, { method: 'PATCH', json: { name: 'Week 01' } });
  check((await api('/api/library')).folders.find((f) => f.id === sub.id).name === 'Week 01', 'rename');

  const bad = await tryErr(() => api('/api/docs', { method: 'POST', body: new Blob(['hello']) }));
  check(bad && bad.status === 400, 'rejects files that are not PDFs');
  const doc = await api('/api/docs', { method: 'POST', body: PDF, headers: { 'X-Filename': encodeURIComponent('My Paper.pdf'), 'X-Folder': sub.id } });
  check(doc.title === 'My Paper' && doc.folderId === sub.id, 'upload into a folder');
  check((await (await S.getFile(doc.id)).text()).startsWith('%PDF'), 'the PDF is stored in the browser');

  await api(`/api/docs/${doc.id}/state`, { method: 'PUT', json: { annotations: [{ id: 'a1', type: 'highlight', color: 'pink', text: 'key claim', note: 'why', rects: [{ p: 3, x: 0, y: .2, w: .5, h: .01 }] }] } });
  const notes = (await api('/api/notes')).notes;
  check(notes.length === 1 && notes[0].page === 3 && notes[0].note === 'why' && notes[0].docTitle === 'My Paper', 'notes hub collects annotations');

  let r = await api('/api/folders/import', { method: 'POST', json: { trees: [
    { name: 'Courses', children: [{ name: 'Gov 1000', children: [] }] }, { name: 'Thesis', children: [{ name: 'Sources', children: [] }] }] } });
  check(r.roots.length === 2 && r.created === 4, 'link several folders at once');
  const courses = r.roots[0];
  const gov = (await api('/api/library')).folders.find((f) => f.name === 'Gov 1000' && f.parentId === courses.id);
  await api(`/api/folders/${gov.id}`, { method: 'PATCH', json: { name: 'GOV 1000 Intro' } });
  r = await api('/api/folders/import', { method: 'POST', json: { trees: [{ name: 'Courses', children: [
    { name: 'Gov 1000', children: [{ name: 'Week 1', children: [] }] }, { name: 'Econ 10', children: [] }] }] } });
  check(r.merged[0] === courses.id && r.created === 2, 're-linking adds only the new subfolders');
  let lib = await api('/api/library');
  check(lib.folders.filter((f) => f.linkedFrom === 'Courses').length === 1, 'no duplicate linked root');
  check(lib.folders.filter((f) => f.name === 'Week 1' && f.parentId === gov.id).length === 1, 'renamed subfolder still matched by its local name');
  r = await api('/api/folders/import', { method: 'POST', json: { mergeInto: courses.id, trees: [{ name: 'whatever', children: [{ name: 'Stats', children: [] }] }] } });
  check(r.created === 1 && r.merged[0] === courses.id, 'update a linked folder from a new scan');
  let deep = { name: 'd0', children: [] }, node = deep;
  for (let i = 1; i < 15; i++) { const c = { name: 'd' + i, children: [] }; node.children.push(c); node = c; }
  check((await api('/api/folders/import', { method: 'POST', json: { tree: deep } })).created === 8, 'import stops at 8 levels');

  await api(`/api/folders/${top.id}`, { method: 'DELETE' });
  lib = await api('/api/library');
  check(!lib.folders.some((f) => f.id === top.id || f.id === sub.id), 'deleting a folder removes its subfolders');
  check(lib.docs[0].folderId === null, 'its readings move up instead of being deleted');

  const backup = await S.exportLibrary();
  const again = await S.importLibrary(backup);
  check(again.added === 0 && again.skipped === 1, 'restoring the same backup again changes nothing');
  await api(`/api/docs/${doc.id}`, { method: 'DELETE' });
  check(!(await S.getFile(doc.id)) && (await api('/api/library')).docs.length === 0, 'deleting a reading removes its PDF');
  const back = await S.importLibrary(backup);
  check(back.added === 1 && (await api(`/api/docs/${doc.id}/state`)).annotations[0].note === 'why', 'restore brings back the PDF and its notes');
  const notJson = await tryErr(() => S.importLibrary(new Blob(['{"x":1}'])));
  check(notJson && /backup/.test(notJson.message), 'refuses files that are not backups');
  return out;
}
"""


async def main():
    proc = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=ROOT,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen(f"http://localhost:{PORT}/index.html")
                break
            except Exception:
                time.sleep(0.2)
        async with async_playwright() as p:
            br = await p.chromium.launch()
            page = await (await br.new_context()).new_page()
            await page.goto(f"http://localhost:{PORT}/index.html")
            await page.wait_for_selector(".folder-item.lib")
            results = await page.evaluate(CASES)
            await br.close()
        failed = [m for ok, m in results if not ok]
        for ok, m in results:
            print(("  ok  " if ok else "  FAIL ") + m)
        if failed:
            raise SystemExit(f"\n{len(failed)} storage test(s) failed")
        print(f"\nAll {len(results)} storage tests passed.")
    finally:
        proc.terminate()


if __name__ == "__main__":
    asyncio.run(main())
