#!/bin/zsh
# Double-click to start Focus Reader. Close this window to stop it.
cd "$(dirname "$0")"
URL="http://localhost:5178"

# Already running (e.g. double-clicked twice)? Just open it.
if curl -s -o /dev/null -f "$URL/api/claude/status"; then
  open "$URL"
  exit 0
fi

PY=/usr/local/bin/python3.14
if [ ! -x "$PY" ]; then
  echo "\n  找不到 Python 3.14（$PY）。请从 https://www.python.org/downloads/macos/ 安装后再试。\n"
  read -k1 "?按任意键关闭…"
  exit 1
fi
$PY -c "import flask" 2>/dev/null || $PY -m pip install --quiet flask
$PY server.py
