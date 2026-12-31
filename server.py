"""Focus Reader local launcher: serves the app and, optionally, lends it *your own* Claude Code.

Focus Reader itself runs entirely in the browser: the library, PDFs and notes live in the browser's storage
(static/store.js), and the same files are published as a static site on GitHub Pages. This small server is
only for running it on your own computer:

  1. it serves the app files at http://localhost:5178, and
  2. POST /api/claude passes the app's Claude requests to the Claude Code CLI (`claude`) logged in on this
     computer, so you can use Claude with your own Claude plan instead of an API key.

It has no accounts and stores nothing. It only listens on this computer (127.0.0.1) and refuses requests
from other websites, so nobody else can use your Claude through it.

Run:  python3.14 server.py   (or double-click 启动阅读器.command)
"""

import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
import webbrowser

from flask import Flask, Response, abort, jsonify, request, send_from_directory, stream_with_context

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("READER_PORT", "5178"))
CLAUDE_BIN = os.environ.get("CLAUDE_BIN") or shutil.which("claude") or os.path.expanduser("~/.local/bin/claude")
# "opus" = the newest Opus model your installed Claude Code knows about
CLAUDE_MODEL = os.environ.get("CLAUDE_MODEL", "opus")
FAKE_CLAUDE = os.environ.get("READER_FAKE_CLAUDE") == "1"
PAGES = {"index.html", "reader.html", "notes.html"}
ALLOWED_HOSTS = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}

app = Flask(__name__, static_folder=None)
app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 0  # always serve the latest JS/CSS


def claude_available():
    return FAKE_CLAUDE or bool(CLAUDE_BIN and os.path.exists(CLAUDE_BIN))


@app.before_request
def only_this_computer():
    # Host check stops DNS-rebinding tricks; the Origin check stops other websites from using your Claude.
    if request.host not in ALLOWED_HOSTS:
        abort(403)
    origin = request.headers.get("Origin")
    if request.path.startswith("/api/") and origin and origin.split("://", 1)[-1] not in ALLOWED_HOSTS:
        abort(403)


# ---------- the app's files ----------

@app.route("/")
def index():
    return send_from_directory(ROOT, "index.html")


@app.route("/<page>")
def page(page):
    if page not in PAGES:
        abort(404)
    return send_from_directory(ROOT, page)


@app.route("/static/<path:path>")
def static_files(path):
    resp = send_from_directory(os.path.join(ROOT, "static"), path)
    if path.endswith(".mjs"):
        resp.headers["Content-Type"] = "text/javascript"
    return resp


# ---------- Claude Code on this computer ----------

@app.route("/api/claude/status")
def claude_status():
    return jsonify({"claudeCode": claude_available()})


def build_prompt(messages):
    """The CLI takes one prompt, so earlier turns are folded into a transcript."""
    if len(messages) == 1:
        return messages[0]["content"]
    history = "\n\n".join(
        f"<{m['role']}>\n{m['content']}\n</{m['role']}>" for m in messages[:-1]
    )
    return (f"<conversation_so_far>\n{history}\n</conversation_so_far>\n\n"
            f"Now reply to the user's latest message:\n\n{messages[-1]['content']}")


def fake_stream(messages):
    text = ("**一句话：** 这是一个演示回答（READER_FAKE_CLAUDE=1）。\n\n"
            "- **要点一**：真实环境里这里会是 Claude 的回答\n"
            "- **要点二**：回答会一段一段地流式出现\n"
            "- **要点三**：问题是：" + messages[-1]["content"][:60].replace("\n", " ") + "…")
    for i in range(0, len(text), 6):
        time.sleep(0.02)
        yield text[i:i + 6]


def claude_stream(messages, system):
    if FAKE_CLAUDE:
        yield from fake_stream(messages)
        return
    if not CLAUDE_BIN or not os.path.exists(CLAUDE_BIN):
        yield "[[ERROR]] 没有找到 claude 命令。请先安装 Claude Code（https://claude.com/claude-code）。"
        return
    workdir = os.path.join(tempfile.gettempdir(), "focus-reader-claude")
    os.makedirs(workdir, exist_ok=True)
    cmd = [CLAUDE_BIN, "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
           "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--model", CLAUDE_MODEL,
           "--no-session-persistence",  # don't save each request as a chat in Claude Code's history
           "--system-prompt", system]
    proc = subprocess.Popen(cmd, cwd=workdir, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, encoding="utf-8")
    proc.stdin.write(build_prompt(messages))
    proc.stdin.close()
    got_text = False
    reported = False
    try:
        for line in proc.stdout:
            try:
                event = json.loads(line)
            except json.JSONDecodeError:
                continue
            if event.get("type") == "stream_event":
                inner = event.get("event", {})
                delta = inner.get("delta", {})
                if inner.get("type") == "content_block_delta" and delta.get("type") == "text_delta":
                    got_text = True
                    yield delta["text"]
            elif event.get("type") == "result":
                if event.get("is_error") or not got_text:
                    msg = event.get("result") or "Claude 没有返回内容。"
                    if "authenticat" in msg.lower() or "login" in msg.lower():
                        msg += "\n\n请在终端运行 `claude`，然后输入 `/login` 重新登录，再回来重试。"
                    reported = True
                    yield "[[ERROR]] " + msg
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.wait()
    if proc.returncode not in (0, None) and not got_text and not reported:
        err = proc.stderr.read().strip()[-500:]
        if err:
            yield "[[ERROR]] " + err


@app.route("/api/claude", methods=["POST"])
def ask_claude():
    if not request.is_json:
        abort(415)  # JSON only: a plain form or text post from another page can't get here
    body = request.get_json(silent=True) or {}
    messages = [m for m in body.get("messages", []) if isinstance(m, dict) and m.get("content")]
    if not messages or messages[-1].get("role") != "user":
        return jsonify({"error": "messages must end with a user message"}), 400
    system = str(body.get("system") or "")[:20000]
    gen = claude_stream(messages, system)
    return Response(stream_with_context(gen), mimetype="text/plain; charset=utf-8",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


if __name__ == "__main__":
    url = f"http://localhost:{PORT}"
    print(f"\n  Focus Reader 已启动 → {url}\n  （关闭这个窗口即可停止）\n")
    if not claude_available():
        print("  没有找到 Claude Code：Claude 功能可以在 AI 设置里用你自己的 API key。\n")
    if os.environ.get("READER_NO_BROWSER") != "1":
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    app.run(host="127.0.0.1", port=PORT, threaded=True, debug=False)
