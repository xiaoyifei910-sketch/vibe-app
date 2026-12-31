"""Turn the old server version's data/ folder into a Focus Reader backup file you can restore in the browser.

Before Focus Reader moved into the browser, the Flask server kept everything in data/:
    data/users/<uid>/library.json + data/users/<uid>/docs/<id>/{original.pdf, thumb.png, state.json}
    (or, before accounts, data/library.json + data/docs/<id>/...)

Run from the focus-reader folder:
    python3 tools/convert_old_data.py            # writes "Focus Reader backup (old data).json" next to this folder
    python3 tools/convert_old_data.py data out.json

Then open Focus Reader → ⋯ menu → Restore from backup… and choose the file. data/ is only read, never changed.
"""

import base64
import json
import os
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def b64(path):
    if not os.path.exists(path):
        return None
    with open(path, "rb") as f:
        return base64.b64encode(f.read()).decode("ascii")


def libraries(data):
    """(label, library.json path, docs folder) for every library found in an old data folder."""
    found = []
    if os.path.exists(os.path.join(data, "library.json")):
        found.append(("library", os.path.join(data, "library.json"), os.path.join(data, "docs")))
    users_dir = os.path.join(data, "users")
    names = {}
    try:
        with open(os.path.join(data, "users.json"), encoding="utf-8") as f:
            names = {u["id"]: u.get("email", u["id"]) for u in json.load(f)}
    except (OSError, ValueError):
        pass
    if os.path.isdir(users_dir):
        for uid in sorted(os.listdir(users_dir)):
            lib = os.path.join(users_dir, uid, "library.json")
            if os.path.exists(lib):
                found.append((names.get(uid, uid), lib, os.path.join(users_dir, uid, "docs")))
    return found


def convert(lib_path, docs_dir, out_path):
    with open(lib_path, encoding="utf-8") as f:
        lib = json.load(f)
    for folder in lib.get("folders", []):
        folder.setdefault("parentId", None)
    docs, kept = {}, []
    for d in lib.get("docs", []):
        folder = os.path.join(docs_dir, d["id"])
        pdf = b64(os.path.join(folder, "original.pdf"))
        if not pdf:
            print(f"  skipped (no PDF): {d.get('title')}")
            continue
        state = None
        try:
            with open(os.path.join(folder, "state.json"), encoding="utf-8") as f:
                state = json.load(f)
        except (OSError, ValueError):
            pass
        thumb = b64(os.path.join(folder, "thumb.png"))
        d["hasThumb"] = bool(thumb)
        docs[d["id"]] = {"state": state, "pdf": pdf, "thumb": thumb}
        kept.append(d)
    lib["docs"] = kept
    backup = {"format": "focus-reader-library", "version": 1, "exportedAt": 0, "library": lib, "docs": docs}
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(backup, f, ensure_ascii=False)
    print(f"  {len(kept)} readings, {len(lib.get('folders', []))} folders → {out_path}")


def main():
    data = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "data")
    found = libraries(data)
    if not found:
        sys.exit(f"No old Focus Reader library found in {data}")
    for i, (label, lib_path, docs_dir) in enumerate(found):
        if len(sys.argv) > 2 and len(found) == 1:
            out = sys.argv[2]
        else:
            suffix = "" if len(found) == 1 else f" - {label.replace('@', ' at ').replace('/', '_')}"
            out = os.path.join(os.path.dirname(HERE), f"Focus Reader backup (old data){suffix}.json")
        print(f"{label}:")
        convert(lib_path, docs_dir, out)


if __name__ == "__main__":
    main()
