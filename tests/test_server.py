"""Tests for the local launcher (server.py). Run from the focus-reader folder:

    python3 tests/test_server.py

The launcher only serves the app's files and passes Claude requests to Claude Code on this computer.
These checks use Flask's test client and fake Claude replies; nothing is started or sent anywhere.
"""

import importlib
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.environ["READER_FAKE_CLAUDE"] = "1"
os.environ["READER_PORT"] = "5178"
server = importlib.import_module("server")
H = {"Host": "localhost:5178"}


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print("  ok  " + msg)


def run():
    c = server.app.test_client()
    for path in ["/", "/index.html", "/reader.html", "/notes.html", "/static/store.js"]:
        check(c.get(path, headers=H).status_code == 200, f"serves {path}")
    check(c.get("/static/lib/pdfjs/pdf.min.mjs", headers=H).headers["Content-Type"].startswith("text/javascript"), ".mjs served as JavaScript")
    for path in ["/server.py", "/data/users.json", "/login", "/api/library", "/README.md"]:
        check(c.get(path, headers=H).status_code == 404, f"doesn't serve {path}")
    check(c.get("/", headers={"Host": "evil.example:5178"}).status_code == 403, "refuses other host names (DNS rebinding)")
    check(c.get("/api/claude/status", headers=H).get_json() == {"claudeCode": True}, "reports Claude Code availability")

    msgs = {"messages": [{"role": "user", "content": "hi"}], "system": "SYS", "lang": "zh"}
    r = c.post("/api/claude", json=msgs, headers=H)
    check(r.status_code == 200 and "READER_FAKE_CLAUDE" in r.get_data(as_text=True), "streams a Claude reply")
    r = c.post("/api/claude", json=msgs, headers={**H, "Origin": "https://evil.example"})
    check(r.status_code == 403, "refuses Claude requests from other websites")
    r = c.post("/api/claude", json=msgs, headers={**H, "Origin": "http://localhost:5178"})
    check(r.status_code == 200, "accepts requests from the app's own page")
    r = c.post("/api/claude", data="x", headers={**H, "Content-Type": "text/plain"})
    check(r.status_code == 415, "refuses non-JSON posts (plain forms can't reach Claude)")
    r = c.post("/api/claude", json={"messages": [{"role": "assistant", "content": "x"}]}, headers=H)
    check(r.status_code == 400, "messages must end with the user's turn")

    # the system prompt comes from the browser and is passed to the CLI as-is
    seen = {}

    class FakeProc:
        def __init__(self, cmd, **kw):
            seen["cmd"] = cmd
            self.stdin = type("W", (), {"write": lambda s, t: seen.setdefault("prompt", t), "close": lambda s: None})()
            self.stdout = iter(['{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"hello"}}}\n',
                                '{"type":"result","is_error":false}\n'])
            self.stderr = type("R", (), {"read": lambda s: ""})()
            self.returncode = 0

        def poll(self):
            return 0

        def wait(self):
            return 0

    server.FAKE_CLAUDE = False
    server.CLAUDE_BIN = sys.executable  # any existing file
    real = server.subprocess.Popen
    server.subprocess.Popen = FakeProc
    try:
        out = "".join(server.claude_stream([{"role": "user", "content": "a"}, {"role": "assistant", "content": "b"},
                                            {"role": "user", "content": "c"}], "MY SYSTEM PROMPT"))
    finally:
        server.subprocess.Popen = real
        server.FAKE_CLAUDE = True
    cmd = seen["cmd"]
    check(out == "hello", "parses Claude Code's stream")
    check(cmd[cmd.index("--system-prompt") + 1] == "MY SYSTEM PROMPT", "passes the app's system prompt to Claude Code")
    check("--tools" in cmd and cmd[cmd.index("--tools") + 1] == "", "Claude Code runs with no tools")
    check("<conversation_so_far>" in seen["prompt"], "earlier turns are folded into one prompt")


if __name__ == "__main__":
    run()
    print("\nAll launcher tests passed.")
