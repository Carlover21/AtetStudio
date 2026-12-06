"""End-to-end check of the engine without SketchUp: a fake SketchUp plugin (same line protocol as main.rb), a real
engine on a free port (no auth, temp workspace and data), and every route the screens use.

    python engine/tests/smoke_test.py
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1]
TMP = Path(tempfile.mkdtemp(prefix="atet-smoke-"))
for d in ("ws", "data", "cfg", "machine", "cam"):
    (TMP / d).mkdir()

# ---------------------------------------------------------------- fake SketchUp
model = []


def serve(sock):
    buf = b""
    with sock:
        while True:
            chunk = sock.recv(65536)
            if not chunk:
                return
            buf += chunk
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                req = json.loads(line)
                p = req.get("params") or {}
                c = req["command"]
                if c == "ping":
                    res = {"ok": True, "result": {"plugin": "fake", "sketchup": "24", "model": "test", "is_pro": True}}
                elif c == "create_cabinet":
                    assert all(x["dx"] > 0 and x["dy"] > 0 and x["dz"] > 0 for x in p["parts"])
                    model.append(p)
                    res = {"ok": True, "result": {"name": p["name"], "persistent_id": len(model), "parts": len(p["parts"])}}
                elif c == "list_cabinets":
                    res = {"ok": True, "result": [{"name": m["name"], "spec": m["spec"]} for m in model]}
                else:
                    res = {"ok": False, "error": f"commande inconnue : {c}"}
                sock.sendall((json.dumps({"id": req["id"], **res}) + "\n").encode())


fake = socket.socket()
fake.bind(("127.0.0.1", 0))
fake.listen()
SU_PORT = fake.getsockname()[1]
threading.Thread(target=lambda: [threading.Thread(target=serve, args=(fake.accept()[0],), daemon=True).start() for _ in iter(int, 1)], daemon=True).start()

# ---------------------------------------------------------------- engine
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    PORT = s.getsockname()[1]
env = {**os.environ, "ATET_CONFIG_DIR": str(TMP / "cfg"), "PYTHONUTF8": "1"}
eng = subprocess.Popen([sys.executable, str(ENGINE / "run.py"), "--no-auth", "--port", str(PORT), "--workspace",
                        str(TMP / "ws"), "--data", str(TMP / "data")], env=env, stdout=subprocess.PIPE,
                       stderr=subprocess.STDOUT, text=True, encoding="utf-8")
ready = eng.stdout.readline()
assert ready.startswith("ATET_READY"), ready
BASE = f"http://127.0.0.1:{PORT}"


def call(method, path, body=None, expect=200):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=120) as resp:
            code, out = resp.status, resp.read()
    except urllib.error.HTTPError as e:
        code, out = e.code, e.read()
    try:
        out = json.loads(out)
    except ValueError:
        out = out.decode("utf-8", "replace")
    if code != expect:
        raise AssertionError(f"{method} {path} -> {code} (expected {expect}): {out}")
    return out


passed = 0


def ok(name, cond, detail=""):
    global passed
    if not cond:
        raise AssertionError(f"FAIL {name}: {detail}")
    passed += 1
    print(f"ok   {name}")


try:
    for _ in range(50):
        try:
            call("GET", "/api/ping")
            break
        except Exception:
            time.sleep(0.2)
    info = call("GET", "/api/app")
    ok("app info", info["app"] == "Atet Studio" and "license" not in info and "auth" not in info, info)

    s = call("PUT", "/api/settings", {"sketchup_port": SU_PORT, "machine_folder": str(TMP / "machine"), "cam_folder": str(TMP / "cam")})
    ok("settings saved, runner defaults to Claude Desktop", s["runner"] == "desktop" and s["machine_folder"].endswith("machine"), s)
    call("PUT", "/api/settings", {"auto_update_check": True}, expect=400)
    ok("update setting is gone", True)
    call("PUT", "/api/settings", {"machine_folder": "relative\\path"}, expect=422)
    ok("relative folder refused", True)

    env_check = call("GET", "/api/environment")
    ids = {i["id"]: i for i in env_check["items"]}
    ok("environment: node + connector ready, link to SketchUp seen", ids["node"]["ok"] and ids["connector"]["ok"] and ids["link"]["ok"], ids)
    ok("environment: Claude Desktop mode needs no key", ids["claude"]["ok"] and env_check["ok"], ids["claude"])
    k = call("POST", "/api/kitchen", {"name": "Via Desktop", "prompt": "Mur 3 m"})
    ok("kitchen in Desktop mode: project made, no Claude job", k["slug"] == "via-desktop" and k["jobs"] == [], k)
    call("PUT", "/api/settings", {"runner": "sdk"})
    env_check = call("GET", "/api/environment")
    ok("environment: API key mode needs a key", not {i["id"]: i for i in env_check["items"]}["claude"]["ok"] and not env_check["ok"])

    at = call("GET", "/api/atelier")
    ok("atelier defaults", at["cadLayers"]["contour"] == "CONTOUR" and "CONTOUR" in at["allowedCadLayers"], at)
    at = call("PUT", "/api/atelier", {"cadLayers": {"contour": "DECOUPE", "label": "TEXTE"}})
    ok("atelier: contour layer renamed and allowed automatically", at["cadLayers"]["contour"] == "DECOUPE" and "DECOUPE" in at["allowedCadLayers"], at)
    call("PUT", "/api/atelier", {"cadLayers": {"contour": "bad/name"}}, expect=422)
    ok("atelier: bad layer name refused", True)

    st = call("GET", "/api/status")
    ok("connector status sees fake SketchUp", isinstance(st, dict) and st["sketchup"]["plugin"] == "fake", st)

    d = call("POST", "/api/projects", {"name": "Cuisine Benali", "client": "M. Benali", "notes": "mur 3,2 m"})
    slug = d["slug"]
    ok("project created", slug == "cuisine-benali" and d["project"]["cabinets"] == [], d)
    ok("second project gets its own slug", call("POST", "/api/projects", {"name": "Cuisine Benali"})["slug"] == "cuisine-benali-2")
    call("POST", "/api/projects", {"name": "  "}, expect=422)
    ok("empty name refused", True)

    cabs = [{"spec": {"name": "Évier 800", "type": "base", "width": 800, "front_count": 2}, "position": {"x": 0, "y": 0, "z": 0}},
            {"spec": {"name": "Tiroirs 600", "type": "base", "width": 600, "fronts": "drawers", "front_count": 3}, "position": {"x": 800, "y": 0, "z": 0}}]
    d = call("PATCH", f"/api/projects/{slug}", {"cabinets": cabs})
    ok("cabinets saved", len(d["project"]["cabinets"]) == 2 and d["project"]["cabinets"][0]["drawn"] is False, d)
    call("PATCH", f"/api/projects/{slug}", {"cabinets": [cabs[0], cabs[0]]}, expect=422)
    ok("duplicate cabinet names refused", True)
    call("PATCH", f"/api/projects/{slug}", {"cabinets": [{"spec": {"name": "x", "type": "sofa"}}]}, expect=422)
    ok("unknown cabinet type refused", True)

    pv = call("POST", f"/api/projects/{slug}/preview", {"cabinet": cabs[0]["spec"]})
    ok("preview cut list (Atet sink unit: 560 deep, 22 mm doors)", "756 x 397.5 x 22" in pv["text"] and "Dessous: 764 x 510 x 18" in pv["text"], pv)
    call("POST", f"/api/projects/{slug}/preview", {"cabinet": {"name": "big", "type": "base", "width": 5000}}, expect=409)
    ok("preview refuses 5 m wide cabinet", True)

    r = call("POST", f"/api/projects/{slug}/cabinets/0/draw")
    ok("draw in SketchUp marks it drawn", model and model[-1]["name"] == "Évier 800" and r["project"]["project"]["cabinets"][0]["drawn"], r)
    ok("parts tagged", all(p["tag"].startswith("ATET_") for p in model[-1]["parts"]))
    call("POST", f"/api/projects/{slug}/cabinets/9/draw", expect=404)
    ok("unknown cabinet index 404", True)

    r = call("POST", f"/api/projects/{slug}/cabinets/0/dxf", {})
    files = r["project"]["files"]
    ok("DXF written in the project's DXF folder", len(files) == 1 and files[0]["name"] == "Evier_800.dxf" and "\\DXF\\" in files[0]["path"], r)
    ok("DXF uses renamed contour layer", "DECOUPE" in Path(files[0]["path"]).read_text(encoding="latin-1"))
    chk = call("POST", "/api/layers/check", {"path": files[0]["path"]})
    ok("layer check passes", chk["ok"] is True, chk)
    bad = TMP / "bad.dxf"
    bad.write_bytes(Path(files[0]["path"]).read_bytes().replace(b"\r\nDECOUPE\r\n", b"\r\nDecoupe\r\n"))
    chk = call("POST", "/api/layers/check", {"path": str(bad)})
    ok("layer check finds typo", chk["ok"] is False and chk["probable_typos"][0]["expected"] == "DECOUPE", chk)

    lst = call("GET", "/api/sketchup/cabinets")
    ok("SketchUp cabinet list", isinstance(lst, list) and lst[0]["name"] == "Évier 800", lst)

    pgm = TMP / "cam" / "EVIER800.pgm"
    pgm.write_text("G0 X0 Y0\n")
    progs = call("GET", f"/api/machine/programs?folder={urllib.request.quote(str(TMP / 'cam'))}")
    ok("list CAM programs", [p["name"] for p in progs] == ["EVIER800.pgm"], progs)
    ok("machine folder empty", call("GET", "/api/machine/programs") == [])
    r = call("POST", "/api/machine/send", {"path": str(pgm)})
    ok("send copies to machine", (TMP / "machine" / "EVIER800.pgm").is_file(), r)
    call("POST", "/api/machine/send", {"path": str(pgm)}, expect=409)
    ok("second send refused without overwrite", True)
    call("POST", "/api/machine/send", {"path": str(pgm), "overwrite": True})
    ok("overwrite when asked", True)
    other = TMP / "elsewhere.pgm"
    other.write_text("x")
    call("POST", "/api/machine/send", {"path": str(other)}, expect=409)
    ok("program outside the 2020 CAM folder refused", True)

    j = call("POST", f"/api/projects/{slug}/ask", {"prompt": "Ajoute un haut 600"})["jobs"][0]
    for _ in range(100):
        j = call("GET", f"/api/jobs/{j['id']}")
        if j["status"] not in ("queued", "running"):
            break
        time.sleep(0.2)
    ok("Claude request without a key fails clearly", j["status"] == "failed" and "clé API" in (j["error"] or ""), j)
    ok("projet.json untouched after the failed request", len(call("GET", f"/api/projects/{slug}")["project"]["cabinets"]) == 2)
    ok("project list", {"cuisine-benali", "cuisine-benali-2", "via-desktop"} <= {p["slug"] for p in call("GET", "/api/projects")})

    html = call("GET", "/")
    ok("UI served", isinstance(html, str) and "Atet Studio" in html, str(html)[:200])
    print(f"\n{passed} checks passed")
finally:
    eng.terminate()
