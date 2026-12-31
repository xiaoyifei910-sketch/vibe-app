"""Browser smoke test for the browser-only Focus Reader.

    pip install playwright && python -m playwright install chromium   # once
    python3 tests/e2e_smoke.py            # from the focus-reader folder; screenshots go to /tmp/fr-shots

Runs two servers on temporary ports:
  * the local launcher (server.py) with fake Claude Code replies (READER_FAKE_CLAUDE=1), and
  * a plain static file server, like GitHub Pages (no Claude Code bridge).
Each browser context starts with empty storage. Speech, the Anthropic API and Chrome's built-in AI are mocked,
so no audio plays and nothing leaves the machine.
"""

import asyncio
import json
import os
import subprocess
import sys
import time
import urllib.request

from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PDF = os.path.join(ROOT, "tests", "fixtures", "industrial_policy.pdf")
LAUNCHER, STATIC = 5197, 5196
B = f"http://localhost:{LAUNCHER}"
S = f"http://localhost:{STATIC}"
SHOTS = "/tmp/fr-shots"


def start_servers():
    env = dict(os.environ, READER_FAKE_CLAUDE="1", READER_NO_BROWSER="1", READER_PORT=str(LAUNCHER))
    procs = [
        subprocess.Popen([sys.executable, os.path.join(ROOT, "server.py")], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL),
        subprocess.Popen([sys.executable, "-m", "http.server", str(STATIC), "--bind", "127.0.0.1"], cwd=ROOT,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL),
    ]
    for url in (B + "/", S + "/index.html"):
        for _ in range(50):
            try:
                urllib.request.urlopen(url)
                break
            except Exception:
                time.sleep(0.2)
        else:
            raise RuntimeError(f"{url} did not start")
    return procs


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print("  ok  " + msg)


SPEECH_STUB = """() => { window.__spoken = []; const S = speechSynthesis;
  S.speak = (u) => { window.__spoken.push(u.text); window.__last = u; }; S.cancel = () => {}; }"""


async def open_reader(page):
    await page.click(".card")
    await page.wait_for_function("document.querySelectorAll('.sec').length > 2", timeout=30000)
    await page.wait_for_timeout(500)


async def summary_of_first_section(page, nth=1):
    await page.click(f".sec >> nth={nth} >> .sum")
    await page.wait_for_function("(() => { const m = [...document.querySelectorAll('.msg.summary')].pop(); return m && !m.querySelector('.typing') && m.innerText.length > 40; })()", timeout=20000)
    return await page.evaluate("[...document.querySelectorAll('.msg.summary')].pop().innerText")


async def run():
    os.makedirs(SHOTS, exist_ok=True)
    async with async_playwright() as p:
        br = await p.chromium.launch()
        errors = []

        # ---------- launcher, Claude Code bridge ----------
        ctx = await br.new_context(viewport={"width": 1400, "height": 880}, accept_downloads=True)
        page = await ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(B + "/")
        await page.wait_for_selector(".folder-item.lib")
        check(await page.locator("#authForm").count() == 0, "no sign-in: the library opens straight away")
        await page.wait_for_function("document.getElementById('aiPill').innerText.includes('Claude Code')")
        check(True, "the top bar shows which AI is in use (Claude Code here)")

        # a folder, then upload into it
        await page.click("#newFolder")
        await page.fill(".modal input", "Power & Inequality")
        await page.keyboard.press("Enter")
        await page.wait_for_selector(".folder-item:has-text('Power & Inequality')")
        await page.click(".folder-item:has-text('Power & Inequality')")
        await page.set_input_files("#fileInput", PDF)
        await page.wait_for_selector(".card img[src^='blob:']", timeout=20000)
        check(True, "upload stores the PDF in the browser and shows its cover")
        await page.reload()
        await page.wait_for_selector(".card")
        check(await page.locator(".card").count() == 1, "the library is still there after a reload")

        # link several local folders (Chrome picker mocked; files must never be opened)
        await page.evaluate("""() => {
          const dir = (name, kids) => ({ kind: 'directory', name, async *values() { for (const k of kids) yield k; } });
          const file = (name) => ({ kind: 'file', name, getFile() { window.__opened = true; } });
          window.__picks = [dir('Courses', [file('a.pdf'), dir('Gov 1000', [dir('Week 1', [])]), dir('.git', [])]), dir('Thesis', [dir('Sources', [])])];
          window.showDirectoryPicker = async () => window.__picks.shift();
        }""")
        await page.click(".folder-item.lib >> text=All readings")
        await page.click("#linkBtn")
        await page.click("[data-add]")
        await page.wait_for_selector(".lk-item")
        await page.click("[data-add]")
        await page.wait_for_function("document.querySelectorAll('.lk-item').length === 2")
        await page.click("[data-go]")
        await page.wait_for_selector(".folder-item:has-text('Courses')")
        lib = await page.evaluate("import('./static/store.js').then(m => m.localApi('/api/library'))")
        names = [f["name"] for f in lib["folders"]]
        check(all(n in names for n in ["Courses", "Gov 1000", "Week 1", "Thesis", "Sources"]) and ".git" not in names,
              "link several local folders (names only, hidden ones skipped)")
        check(not await page.evaluate("window.__opened || false"), "no local file was opened")
        await page.screenshot(path=f"{SHOTS}/home.png")

        # reader with Claude Code (fake)
        await page.click(".folder-item:has-text('Power & Inequality')")
        await open_reader(page)
        text = await summary_of_first_section(page)
        check("READER_FAKE_CLAUDE" in text, "section summary comes from Claude Code on this computer")
        ui = await page.evaluate("[...document.querySelectorAll('.rbar, .side-tabs, .panel-head, .composer')].map(e => e.innerText).join(' ')")
        cjk = [c for c in ui if '\u4e00' <= c <= '\u9fff' and c not in "中文"]
        check(not cjk and "Key points" in ui and "Answers: English" in ui, "reader interface is in English (answers default to English)")
        check(await page.is_visible("#askInput"), "Ask is available with Claude")
        await page.fill("#askInput", "What is state capacity?")
        await page.keyboard.press("Enter")
        await page.wait_for_function("document.querySelectorAll('.msg.assistant:not(.summary)').length > 0 && !document.querySelector('.typing')", timeout=20000)
        check(True, "Ask Claude answers")

        await page.evaluate("document.activeElement.blur()")  # a mouse selection takes focus off the question box
        await page.evaluate("""() => {
          const sp = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].filter(s => !s.children.length && s.textContent.trim().length > 3);
          const r = document.createRange(); r.setStart(sp[4].firstChild, 0); r.setEnd(sp[6].firstChild, sp[6].firstChild.length);
          getSelection().removeAllRanges(); getSelection().addRange(r);
        }""")
        await page.keyboard.press("h")
        await page.wait_for_timeout(300)
        check(await page.locator(".mk-highlight").count() > 0, "H highlights the selection")

        await page.evaluate("document.activeElement.blur()")
        await page.evaluate("""() => {
          const sp = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].filter(s => !s.children.length && s.textContent.trim().length > 3);
          const r = document.createRange(); r.setStart(sp[8].firstChild, 0); r.setEnd(sp[9].firstChild, sp[9].firstChild.length);
          getSelection().removeAllRanges(); getSelection().addRange(r);
        }""")
        await page.keyboard.press("t")
        await page.wait_for_function("[...document.querySelectorAll('.msg.translate.assistant')].some(m => m.innerText.includes('READER_FAKE_CLAUDE') && !m.querySelector('.typing'))", timeout=20000)
        check(True, "T translates the selection to Chinese with Claude")
        await page.click("#langBtn")
        check(await page.inner_text("#langBtn") == "Answers: 中文", "answer language switches to Chinese")
        await page.click("#langBtn")

        await page.mouse.move(700, 480)
        await page.keyboard.press("f")
        await page.mouse.move(710, 500)
        await page.wait_for_timeout(200)
        check(await page.is_visible("#ruler"), "F shows the focus ruler")
        await page.keyboard.press("f")

        await page.evaluate(SPEECH_STUB)
        await page.click("#speakBtn")
        await page.wait_for_timeout(300)
        check(await page.is_visible("#player") and await page.locator(".mk-speak").count() > 0, "read aloud starts and marks the sentence")
        await page.keyboard.press("Escape")

        await page.click("#tabCardBtn")
        await page.click("[data-gen]")
        await page.wait_for_selector(".card-foot", timeout=20000)
        check("READER_FAKE_CLAUDE" in await page.inner_text("#cardBody"), "paper card generated with Claude Code")
        await page.wait_for_timeout(600)

        # notes hub + deep link back
        await page.goto(B + "/notes.html")
        await page.wait_for_selector(".note-row")
        check(await page.locator(".note-row").count() == 1, "notes hub lists the highlight")
        await page.click(".note-row")
        await page.wait_for_function("document.querySelectorAll('.mk-flash').length > 0", timeout=30000)
        check(True, "a note opens the reader at that highlight")

        # backup
        await page.goto(B + "/")
        await page.wait_for_selector(".folder-item.lib")
        await page.click("#menuBtn")
        async with page.expect_download() as dl:
            await page.click(".menu button:has-text('Back up library')")
        backup = await (await dl.value).path()
        data = json.load(open(backup))
        check(data["format"] == "focus-reader-library" and len(data["docs"]) == 1, "backup file holds the library and the PDF")

        # ---------- a GitHub Pages-like static host: no bridge ----------
        ctx2 = await br.new_context(viewport={"width": 1400, "height": 880})
        p2 = await ctx2.new_page()
        p2.on("pageerror", lambda e: errors.append("static: " + str(e)))
        await p2.goto(S + "/index.html")
        await p2.wait_for_selector(".folder-item.lib")
        check(await p2.locator(".card").count() == 0, "a new browser starts with an empty library (nothing shared)")
        await p2.wait_for_function("document.getElementById('aiPill').innerText.includes('Set up AI')")
        check(await p2.is_visible("#aiBanner"), "with no AI, the home page shows a Set up AI button and banner")
        await p2.set_input_files("#restoreInput", backup)
        await p2.wait_for_selector(".card", timeout=20000)
        check(True, "restore from the backup file")
        check(await p2.locator(".folder-item:has-text('Courses')").count() == 1, "restored folders too")

        # no AI at all: key sentences
        await open_reader(p2)
        check(await p2.locator(".mk-highlight").count() > 0, "restored highlights show in the reader")
        text = await summary_of_first_section(p2, nth=3)  # a section with no summary saved in the backup
        check("Key sentences" in text and "READER_FAKE_CLAUDE" not in text, "without any AI the summary is key sentences")
        check(not await p2.is_visible("#askInput") and await p2.is_visible("#askOff"), "Ask is replaced by a note pointing to AI settings")
        await p2.click("#keyBtn")
        await p2.wait_for_function("document.querySelectorAll('.mk-key').length > 0", timeout=10000)
        check(True, "划重点 without AI marks key sentences")
        await p2.click("#tabCardBtn")
        check("needs Claude" in await p2.inner_text("#cardBody") or await p2.locator(".card-foot").count() == 1, "paper card explains it needs Claude (or shows the restored card)")
        await p2.screenshot(path=f"{SHOTS}/no-ai.png")

        # own API key (Anthropic mocked)
        seen = {}

        async def fake_anthropic(route):
            seen["headers"] = route.request.headers
            seen["body"] = json.loads(route.request.post_data)
            events = [{"type": "message_start"}, {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "**一句话：** API key reply "}},
                      {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "streamed from Claude."}}, {"type": "message_stop"}]
            body = "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events)
            await route.fulfill(status=200, headers={"content-type": "text/event-stream", "access-control-allow-origin": "*"}, body=body)

        await ctx2.route("https://api.anthropic.com/**", fake_anthropic)
        await p2.click("#aiBtn")
        await p2.wait_for_selector(".ai-modal")
        await p2.screenshot(path=f"{SHOTS}/ai-settings.png")
        await p2.fill("#aiKey", "sk-ant-test-123")
        await p2.click(".ai-modal [data-ok]")
        await p2.wait_for_function("!document.getElementById('askOff') || document.getElementById('askOff').hidden", timeout=5000)
        await p2.click("#tabClaudeBtn")
        text = await summary_of_first_section(p2, nth=4)
        check("API key reply streamed from Claude" in text, "with an API key the summary comes from Claude")
        h = seen["headers"]
        check(h.get("x-api-key") == "sk-ant-test-123" and h.get("anthropic-dangerous-direct-browser-access") == "true",
              "the key goes straight to Anthropic from the browser")
        check(seen["body"]["model"].startswith("claude-") and seen["body"]["stream"] is True and "Focus Reader" in seen["body"]["system"], "request uses the chosen model and the reader's system prompt")

        # Chrome's built-in AI (mocked): key removed, provider = builtin
        ctx3 = await br.new_context(viewport={"width": 1400, "height": 880})
        await ctx3.add_init_script("""
          window.Summarizer = { availability: async () => 'available', create: async () => ({
            inputQuota: 100000, measureInputUsage: async (t) => t.length / 4,
            summarize: async () => '- built-in point',
            summarizeStreaming: async function* () { yield '- **Built-in summary** from the browser model'; }, destroy() {} }) };
          window.LanguageModel = { availability: async () => 'available', create: async () => ({
            inputQuota: 100000, measureInputUsage: async (t) => t.length / 4,
            promptStreaming: async function* () { yield 'Built-in answer'; }, destroy() {} }) };
        """)
        p3 = await ctx3.new_page()
        p3.on("pageerror", lambda e: errors.append("builtin: " + str(e)))
        await p3.goto(S + "/index.html")
        await p3.set_input_files("#fileInput", PDF)
        await p3.wait_for_selector(".card", timeout=20000)
        await open_reader(p3)
        text = await summary_of_first_section(p3)
        check("Built-in summary" in text and "Built-in AI" in text, "with Chrome's built-in AI the summary comes from the browser model")
        await p3.fill("#askInput", "Explain this")
        await p3.keyboard.press("Enter")
        await p3.wait_for_function("[...document.querySelectorAll('.msg.assistant:not(.summary)')].some(m => m.innerText.includes('Built-in answer'))", timeout=10000)
        check(True, "Ask works with the built-in model")

        check(not errors, "no page errors" + (": " + "; ".join(errors) if errors else ""))
        await br.close()


if __name__ == "__main__":
    procs = start_servers()
    try:
        asyncio.run(run())
        print(f"\nE2E smoke test passed. Screenshots: {SHOTS}")
    finally:
        for proc in procs:
            proc.terminate()
