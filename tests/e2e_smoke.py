"""Browser smoke test: sign-up + legacy migration, folders, folder-name import, reader features, notes hub.

    pip install playwright && python -m playwright install chromium   # once
    python3 tests/e2e_smoke.py            # from the focus-reader folder; screenshots go to /tmp/fr-shots

Starts its own server on a temporary data folder with fake Claude replies (READER_FAKE_CLAUDE=1),
so it never touches ./data. Speech is stubbed, so no audio plays.
"""

import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PDF = os.path.join(ROOT, "tests", "fixtures", "industrial_policy.pdf")
PORT = 5197
B = f"http://localhost:{PORT}"
SHOTS = "/tmp/fr-shots"


def start_server():
    data = tempfile.mkdtemp(prefix="fr-e2e-")
    # old single-user layout with one folder, so the first sign-up has something to adopt
    with open(os.path.join(data, "library.json"), "w") as f:
        json.dump({"folders": [{"id": "f0", "name": "Power & Inequality", "createdAt": 1}], "docs": []}, f)
    env = dict(os.environ, READER_DATA=data, READER_FAKE_CLAUDE="1", READER_NO_BROWSER="1", READER_PORT=str(PORT))
    proc = subprocess.Popen([sys.executable, os.path.join(ROOT, "server.py")], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            urllib.request.urlopen(B + "/login")
            return proc, data
        except Exception:
            time.sleep(0.2)
    raise RuntimeError("server did not start")


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print("  ok  " + msg)


async def run():
    os.makedirs(SHOTS, exist_ok=True)
    async with async_playwright() as p:
        br = await p.chromium.launch()
        ctx = await br.new_context(viewport={"width": 1400, "height": 880})
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))

        # sign up; the old library is adopted
        await page.goto(B + "/")
        await page.wait_for_selector("#authForm")
        check(await page.is_visible("#authNote"), "first sign-up explains the old library moves in")
        await page.fill("input[name=name]", "Test Reader")
        await page.fill("input[name=email]", "reader@example.edu")
        await page.fill("input[name=password]", "password123")
        await page.click("#submitBtn")
        await page.wait_for_url(B + "/")
        await page.wait_for_selector(".folder-item:has-text('Power & Inequality')")
        check(True, "home shows the adopted folder")

        # upload the fixture into the folder
        await page.click(".folder-item:has-text('Power & Inequality')")
        await page.set_input_files("#fileInput", PDF)
        await page.wait_for_selector(".card", timeout=20000)
        check(await page.locator(".card").count() == 1, "upload into a folder")

        # link several local folders (Chrome picker mocked; files must never be opened)
        await page.evaluate("""() => {
          const dir = (name, kids) => ({ kind: 'directory', name, async *values() { for (const k of kids) yield k; } });
          const file = (name) => ({ kind: 'file', name, getFile() { window.__opened = true; } });
          const picks = [
            dir('Courses', [file('a.pdf'), dir('Gov 1000', [dir('Week 1', [])]), dir('.git', [])]),
            dir('Thesis', [dir('Sources', [])]),
          ];
          window.__picks = picks;
          window.showDirectoryPicker = async () => window.__picks.shift();
          // a Finder drag of two folders at once (webkitGetAsEntry API)
          const entry = (name, kids) => ({ isDirectory: true, name, createReader() { let sent = false;
            return { readEntries(ok) { ok(sent ? [] : (sent = true, kids)); } }; } });
          window.__dropFolders = (el, entries) => {
            const ev = new Event('drop', { bubbles: true, cancelable: true });
            Object.defineProperty(ev, 'dataTransfer', { value: { items: entries.map((en) => ({ webkitGetAsEntry: () => en })) } });
            el.dispatchEvent(ev);
          };
          window.__entry = entry;
        }""")
        await page.click(".folder-item.lib >> text=All readings")
        await page.click("#linkBtn")
        await page.click("[data-add]")
        await page.wait_for_selector(".lk-item")
        await page.click("[data-add]")
        await page.wait_for_function("document.querySelectorAll('.lk-item').length === 2")
        await page.evaluate("""() => window.__dropFolders(document.getElementById('linkDrop'), [
          window.__entry('Reading group', [window.__entry('Spring', [])]),
          window.__entry('Archive', [])])""")
        await page.wait_for_function("document.querySelectorAll('.lk-item').length === 4")
        check(True, "pick two folders and drag in two more: four in the list")
        await page.screenshot(path=f"{SHOTS}/link-multi.png")
        await page.click(".lk-item:has-text('Archive') [data-rm]")
        await page.wait_for_function("document.querySelectorAll('.lk-item').length === 3")
        check(True, "remove a folder from the list")
        await page.click("[data-go]")
        await page.wait_for_selector(".folder-item:has-text('Reading group')")
        names = await page.evaluate("fetch('/api/library').then(r => r.json()).then(l => l.folders.map(f => f.name))")
        check(all(n in names for n in ["Courses", "Gov 1000", "Week 1", "Thesis", "Sources", "Reading group", "Spring"]), "all three trees created")
        check("Archive" not in names and ".git" not in names, "removed and hidden folders not created")
        check(not await page.evaluate("window.__opened || false"), "only folder names read, no files")
        check(await page.locator(".folder-sep:has-text('Linked from computer')").count() == 1, "linked folders get their own sidebar group")

        # re-link Courses with a new subfolder: merged, not duplicated
        await page.evaluate("""() => { const dir = (name, kids) => ({ kind: 'directory', name, async *values() { for (const k of kids) yield k; } });
          window.__picks = [dir('Courses', [dir('Gov 1000', [dir('Week 1', [])]), dir('Econ 10', [])])]; }""")
        await page.click("#linkBtn")
        await page.click("[data-add]")
        await page.wait_for_selector(".lk-tag")
        check(True, "an already-linked folder is flagged in the list")
        await page.click("[data-go]")
        await page.wait_for_timeout(500)
        names = await page.evaluate("fetch('/api/library').then(r => r.json()).then(l => l.folders.map(f => f.name))")
        check(names.count("Courses") == 1 and "Econ 10" in names and names.count("Week 1") == 1, "re-linking adds only the new subfolder")

        # update one linked folder from its menu
        await page.evaluate("""() => { const dir = (name, kids) => ({ kind: 'directory', name, async *values() { for (const k of kids) yield k; } });
          window.__picks = [dir('Thesis', [dir('Sources', []), dir('Drafts', [])])]; }""")
        await page.hover(".folder-item:has-text('Thesis')")
        await page.click(".folder-item:has-text('Thesis') .more")
        await page.click(".menu button:has-text('Update from computer')")
        await page.click("[data-add]")
        await page.wait_for_selector(".lk-item")
        await page.click("[data-go]")
        await page.wait_for_selector(".folder-item:has-text('Drafts')")
        check(True, "Update from computer adds new subfolders to that linked folder")
        await page.screenshot(path=f"{SHOTS}/home.png")

        # with a folder open, "Linked from computer" + still links at the top level
        await page.evaluate("""() => { const dir = (name, kids) => ({ kind: 'directory', name, async *values() { for (const k of kids) yield k; } });
          window.__picks = [dir('Lab', []), dir('Seminar', [])]; }""")
        await page.click(".folder-item:has-text('Power & Inequality')")
        await page.click("#linkAdd")
        check(await page.eval_on_selector("#linkDest", "s => s.value") == "", "the + defaults to the top level even inside a folder")
        await page.click("[data-add]")
        await page.wait_for_selector(".lk-item")
        await page.click("[data-go]")
        await page.wait_for_selector(".folder-item:has-text('Lab')")
        lib = await page.evaluate("fetch('/api/library').then(r => r.json())")
        lab = [f for f in lib["folders"] if f["name"] == "Lab"][0]
        check(lab["parentId"] is None, "linked folder landed at the top level, not in the open folder")
        # choosing a folder in "Put them in" puts them there
        thesis = [f for f in lib["folders"] if f["name"] == "Thesis"][0]
        await page.click("#linkBtn")
        await page.select_option("#linkDest", thesis["id"])
        await page.click("[data-add]")
        await page.wait_for_selector(".lk-item")
        await page.click("[data-go]")
        await page.wait_for_timeout(600)
        lib = await page.evaluate("fetch('/api/library').then(r => r.json())")
        sem = [f for f in lib["folders"] if f["name"] == "Seminar"][0]
        check(sem["parentId"] == thesis["id"], "“Put them in” places linked folders inside the chosen folder")

        # reader
        await page.click(".folder-item:has-text('Power & Inequality')")
        await page.click(".card")
        await page.wait_for_function("document.querySelectorAll('.sec').length > 2", timeout=30000)
        await page.wait_for_timeout(600)
        await page.evaluate("""() => {
          const sp = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].filter(s => !s.children.length && s.textContent.trim().length > 3);
          const r = document.createRange(); r.setStart(sp[4].firstChild, 0); r.setEnd(sp[6].firstChild, sp[6].firstChild.length);
          getSelection().removeAllRanges(); getSelection().addRange(r);
        }""")
        await page.keyboard.press("h")
        await page.wait_for_timeout(300)
        check(await page.locator(".mk-highlight").count() > 0, "H highlights the selection")

        await page.mouse.move(700, 480)
        await page.keyboard.press("f")
        await page.mouse.move(710, 500)
        await page.wait_for_timeout(200)
        check(await page.is_visible("#ruler"), "F shows the focus ruler")
        top0 = await page.evaluate("parseFloat(document.getElementById('ruler').style.top)")
        await page.keyboard.press("ArrowDown")
        await page.wait_for_timeout(200)
        check(await page.evaluate("parseFloat(document.getElementById('ruler').style.top)") != top0, "↓ moves the ruler")
        await page.screenshot(path=f"{SHOTS}/ruler.png")

        await page.evaluate("""() => { window.__spoken = []; const S = speechSynthesis;
          S.speak = (u) => { window.__spoken.push(u.text); window.__last = u; }; S.cancel = () => {}; }""")
        await page.click("#speakBtn")
        await page.wait_for_timeout(300)
        check(await page.is_visible("#player") and await page.evaluate("window.__spoken.length") == 1, "read aloud starts")
        check(await page.locator(".mk-speak").count() > 0, "spoken sentence is marked")
        await page.evaluate("window.__last.onend()")
        await page.wait_for_timeout(200)
        check(await page.evaluate("window.__spoken.length") == 2, "moves on to the next sentence")
        await page.keyboard.press("Escape")
        await page.keyboard.press("f")

        await page.click("#tabCardBtn")
        await page.click("[data-gen]")
        await page.wait_for_selector(".card-foot", timeout=20000)
        await page.wait_for_timeout(700)
        check("READER_FAKE_CLAUDE" in await page.inner_text("#cardBody"), "paper card generated and shown")
        await page.screenshot(path=f"{SHOTS}/card.png")

        # notes hub + deep link back
        await page.goto(B + "/notes")
        await page.wait_for_selector(".note-row")
        check(await page.locator(".note-row").count() == 1, "notes hub lists the highlight")
        await page.click(".note-row")
        await page.wait_for_function("document.querySelectorAll('.mk-flash').length > 0", timeout=30000)
        check(True, "clicking a note opens the reader at that highlight")

        check(not errors, "no page errors" + (": " + "; ".join(errors) if errors else ""))
        await br.close()


if __name__ == "__main__":
    proc, data = start_server()
    try:
        asyncio.run(run())
        print(f"\nE2E smoke test passed. Screenshots: {SHOTS}")
    finally:
        proc.terminate()
        shutil.rmtree(data, ignore_errors=True)
