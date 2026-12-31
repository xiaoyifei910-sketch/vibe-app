"""API smoke tests. Run from the focus-reader folder:

    python3 tests/test_api.py

Uses a throwaway data folder and fake Claude replies, so it never touches ./data
and needs no network or Claude login. Exits non-zero on the first failure.
"""

import importlib
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"


def fresh_app(legacy=False):
    data = tempfile.mkdtemp(prefix="fr-test-")
    if legacy:  # the single-user layout from before accounts
        os.makedirs(os.path.join(data, "docs", "abc123abc123"))
        with open(os.path.join(data, "docs", "abc123abc123", "original.pdf"), "wb") as f:
            f.write(PDF)
        with open(os.path.join(data, "docs", "abc123abc123", "state.json"), "w") as f:
            json.dump({"annotations": [{"id": "a1", "type": "highlight", "color": "pink", "text": "old note",
                                        "note": "kept", "rects": [{"p": 2, "x": 0, "y": 0.1, "w": 1, "h": 0.01}]}]}, f)
        with open(os.path.join(data, "library.json"), "w") as f:
            json.dump({"folders": [{"id": "f0", "name": "Old folder", "createdAt": 1}],
                       "docs": [{"id": "abc123abc123", "title": "Old paper", "folderId": "f0"}]}, f)
    os.environ["READER_DATA"] = data
    os.environ["READER_FAKE_CLAUDE"] = "1"
    if "server" in sys.modules:
        del sys.modules["server"]
    server = importlib.import_module("server")
    return server.app.test_client(), data


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print("  ok  " + msg)


def test_auth_and_isolation():
    c, data = fresh_app()
    check(c.get("/api/library").status_code == 401, "library needs sign-in")
    check(c.get("/").status_code == 302, "home page redirects to /login")
    st = c.get("/api/auth/status").get_json()
    check(st["firstAccount"] and not st["legacyLibrary"], "status reports first account, no legacy data")
    check(c.post("/api/auth/signup", json={"email": "bad", "password": "12345678"}).status_code == 400, "rejects bad email")
    check(c.post("/api/auth/signup", json={"email": "a@x.edu", "password": "short"}).status_code == 400, "rejects short password")
    r = c.post("/api/auth/signup", json={"email": "A@x.edu", "name": "Ann", "password": "password1"})
    check(r.status_code == 200 and r.get_json()["user"]["email"] == "a@x.edu", "sign-up works, email lower-cased")
    check(c.post("/api/auth/signup", json={"email": "a@x.edu", "password": "password1"}).status_code == 409, "duplicate email refused")
    users = json.load(open(os.path.join(data, "users.json")))
    check("password1" not in json.dumps(users), "password stored only as a hash")

    doc = c.post("/api/docs", data=PDF, headers={"Content-Type": "application/pdf", "X-Filename": "Paper%20A.pdf"}).get_json()
    check(doc["title"] == "Paper A", "upload works")

    c2 = c.application.test_client()
    c2.post("/api/auth/signup", json={"email": "b@x.edu", "password": "password2"})
    check(c2.get("/api/library").get_json()["docs"] == [], "second user sees an empty library")
    check(c2.get(f"/api/docs/{doc['id']}/file").status_code == 404, "second user can't open the first user's PDF")

    c.post("/api/auth/logout")
    check(c.get("/api/library").status_code == 401, "logout ends the session")
    check(c.post("/api/auth/login", json={"email": "a@x.edu", "password": "nope"}).status_code == 401, "wrong password refused")
    check(c.post("/api/auth/login", json={"email": "a@x.edu", "password": "password1"}).status_code == 200, "login works")
    check(len(c.get("/api/library").get_json()["docs"]) == 1, "library is back after login")
    shutil.rmtree(data)


def test_legacy_migration():
    c, data = fresh_app(legacy=True)
    check(c.get("/api/auth/status").get_json()["legacyLibrary"], "status reports the old library")
    c.post("/api/auth/signup", json={"email": "me@x.edu", "password": "password1"})
    lib = c.get("/api/library").get_json()
    check(lib["docs"][0]["title"] == "Old paper", "first account adopts the old library")
    check(lib["folders"][0]["parentId"] is None, "old folders get parentId = null")
    check(c.get("/api/docs/abc123abc123/file").status_code == 200, "old PDF still opens")
    check(not os.path.exists(os.path.join(data, "library.json")), "old library.json moved, not copied")
    notes = c.get("/api/notes").get_json()["notes"]
    check(notes[0]["note"] == "kept" and notes[0]["page"] == 2, "old notes show up in the notes hub")
    shutil.rmtree(data)


def test_folders():
    c, data = fresh_app()
    c.post("/api/auth/signup", json={"email": "f@x.edu", "password": "password1"})
    top = c.post("/api/folders", json={"name": "  Gov  1000 "}).get_json()
    check(top["name"] == "Gov 1000" and top["parentId"] is None, "create top-level folder, name tidied")
    sub = c.post("/api/folders", json={"name": "Week 1", "parentId": top["id"]}).get_json()
    check(sub["parentId"] == top["id"], "create subfolder")
    check(c.patch(f"/api/folders/{top['id']}", json={"parentId": sub["id"]}).status_code == 400, "can't move a folder into its own child")
    check(c.patch(f"/api/folders/{sub['id']}", json={"name": "Week 01"}).status_code == 200, "rename subfolder")

    tree = {"name": "Readings", "children": [{"name": "Power & Inequality", "children": [{"name": "Week 2", "children": []}]},
                                              {"name": "Climate", "children": []}]}
    r = c.post("/api/folders/import", json={"tree": tree, "parentId": None}).get_json()
    check(r["count"] == 4 and r["root"]["linkedFrom"] == "Readings", "import creates the whole name tree")
    lib = c.get("/api/library").get_json()
    by_name = {f["name"]: f for f in lib["folders"]}
    check(by_name["Week 2"]["parentId"] == by_name["Power & Inequality"]["id"], "imported nesting kept")

    doc = c.post("/api/docs", data=PDF, headers={"Content-Type": "application/pdf", "X-Filename": "x.pdf",
                                                 "X-Folder": by_name["Week 2"]["id"]}).get_json()
    check(doc["folderId"] == by_name["Week 2"]["id"], "upload into an imported subfolder")
    c.delete(f"/api/folders/{by_name['Power & Inequality']['id']}")
    lib = c.get("/api/library").get_json()
    names = {f["name"] for f in lib["folders"]}
    check("Week 2" not in names and "Power & Inequality" not in names, "deleting a folder removes its subfolders")
    check(lib["docs"][0]["folderId"] == by_name["Readings"]["id"], "its readings move up to the parent, not deleted")

    # several folders at once; re-linking merges instead of duplicating
    r = c.post("/api/folders/import", json={"trees": [
        {"name": "Courses", "children": [{"name": "Gov 1000", "children": []}]},
        {"name": "Thesis", "children": [{"name": "Sources", "children": []}]}]}).get_json()
    check(len(r["roots"]) == 2 and r["created"] == 4, "import several folders in one request")
    courses = r["roots"][0]
    gov = [f for f in c.get("/api/library").get_json()["folders"] if f["name"] == "Gov 1000" and f["parentId"] == courses["id"]][0]
    c.patch(f"/api/folders/{gov['id']}", json={"name": "GOV 1000 Intro"})
    r = c.post("/api/folders/import", json={"trees": [
        {"name": "Courses", "children": [{"name": "Gov 1000", "children": [{"name": "Week 1", "children": []}]},
                                         {"name": "Econ 10", "children": []}]}]}).get_json()
    check(r["merged"] == [courses["id"]] and r["created"] == 2, "re-linking adds only the new subfolders")
    lib = c.get("/api/library").get_json()
    check(sum(1 for f in lib["folders"] if f.get("linkedFrom") == "Courses") == 1, "no duplicate linked root")
    wk = [f for f in lib["folders"] if f["name"] == "Week 1" and f["parentId"] == gov["id"]]
    check(len(wk) == 1, "a renamed subfolder is still matched by its original name")
    r = c.post("/api/folders/import", json={"mergeInto": courses["id"], "trees": [
        {"name": "Courses (renamed on disk)", "children": [{"name": "Stats", "children": []}]}]}).get_json()
    check(r["merged"] == [courses["id"]] and r["created"] == 1, "update a linked folder from a new scan")

    deep = {"name": "d0", "children": []}
    node = deep
    for i in range(1, 15):
        child = {"name": f"d{i}", "children": []}
        node["children"].append(child)
        node = child
    check(c.post("/api/folders/import", json={"tree": deep}).get_json()["count"] == 8, "import stops at 8 levels")
    shutil.rmtree(data)


def test_claude_fake():
    c, data = fresh_app()
    check(c.post("/api/claude", json={"messages": [{"role": "user", "content": "hi"}]}).status_code == 401, "Claude needs sign-in")
    c.post("/api/auth/signup", json={"email": "c@x.edu", "password": "password1"})
    r = c.post("/api/claude", json={"messages": [{"role": "user", "content": "hi"}]})
    check(r.status_code == 200 and "READER_FAKE_CLAUDE" in r.get_data(as_text=True), "fake Claude streams a reply")
    shutil.rmtree(data)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            print(name)
            fn()
    print("\nAll API tests passed.")
