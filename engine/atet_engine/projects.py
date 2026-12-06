"""Kitchen projects: one folder per project in the workspace (Documents\\Atet Studio\\Projets\\<slug>).

    projet.json   {name, client, notes, created, updated, session_id, cabinets: [{spec, position, drawn}]}
    DXF\\          the flat panel files for 2020 CAD / 2020 CAM (written by the connector)
    .atet\\        Claude runs (runs.jsonl) and the last good projet.json (projet.backup.json)
"""
import json
import os
import re
import subprocess
import time
import unicodedata
from pathlib import Path

from . import config

TYPES = ("base", "wall", "tall")
FRONTS = ("doors", "drawers", "none")
SPEC_KEYS = {"name", "type", "width", "height", "depth", "thickness", "back_thickness", "plinth", "shelves",
             "fronts", "front_count", "gap"}


class NotFound(Exception):
    pass


class Invalid(ValueError):
    pass


def root():
    p = config.ROOT / "Projets"
    p.mkdir(parents=True, exist_ok=True)
    return p


def slugify(name):
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    s = re.sub(r"[^A-Za-z0-9]+", "-", s).strip("-").lower()
    return s[:48] or "projet"


def path(slug):
    if not re.fullmatch(r"[a-z0-9-]{1,60}", slug or ""):
        raise NotFound(slug)
    d = root() / slug
    if not (d / "projet.json").is_file():
        raise NotFound(slug)
    return d


def jload(p):
    return json.loads(Path(p).read_text(encoding="utf-8-sig"))


def jsave(p, obj):
    p = Path(p)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, p)


def dxf_dir(slug):
    d = path(slug) / "DXF"
    d.mkdir(exist_ok=True)
    return d


# ------------------------------------------------------------------ validation

def _num(v, what):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise Invalid(f"{what} : un nombre est attendu")
    return v


def clean_cabinet(c, i):
    """One cabinet as stored: the spec the connector understands, a position in mm, and whether it is drawn."""
    if not isinstance(c, dict) or not isinstance(c.get("spec"), dict):
        raise Invalid(f"meuble {i + 1} : 'spec' manquant")
    spec = {k: v for k, v in c["spec"].items() if k in SPEC_KEYS and v is not None}
    if spec.get("type", "base") not in TYPES:
        raise Invalid(f"meuble {i + 1} : type inconnu {spec.get('type')}")
    if spec.get("fronts", "doors") not in FRONTS:
        raise Invalid(f"meuble {i + 1} : façades inconnues {spec.get('fronts')}")
    for k in SPEC_KEYS - {"name", "type", "fronts"}:
        if k in spec:
            _num(spec[k], f"meuble {i + 1}, {k}")
    spec["name"] = str(spec.get("name") or f"Meuble {i + 1}")[:80]
    pos = c.get("position") or {}
    pos = {k: _num(pos.get(k, 0), f"meuble {i + 1}, position {k}") for k in ("x", "y", "z")}
    return {"spec": spec, "position": pos, "drawn": bool(c.get("drawn"))}


def clean(P):
    if not isinstance(P, dict):
        raise Invalid("projet.json doit contenir un objet")
    cabs = P.get("cabinets") or []
    if not isinstance(cabs, list):
        raise Invalid("'cabinets' doit être une liste")
    out = dict(P)
    out["cabinets"] = [clean_cabinet(c, i) for i, c in enumerate(cabs)]
    names = [c["spec"]["name"] for c in out["cabinets"]]
    dup = {n for n in names if names.count(n) > 1}
    if dup:
        raise Invalid(f"deux meubles portent le même nom : {', '.join(sorted(dup))}")
    out["name"] = str(P.get("name") or "Projet")[:120]
    return out


# ------------------------------------------------------------------ projects

def create(name, client="", notes=""):
    name = (name or "").strip()
    if not name:
        raise Invalid("donnez un nom au projet")
    base = slugify(name)
    slug, n = base, 2
    while (root() / slug).exists():
        slug, n = f"{base}-{n}", n + 1
    now = time.time()
    P = {"name": name, "client": (client or "").strip(), "notes": (notes or "").strip(), "created": now,
         "updated": now, "session_id": None, "cabinets": []}
    jsave(root() / slug / "projet.json", P)
    (root() / slug / "DXF").mkdir(exist_ok=True)
    return slug


def load(slug):
    return jload(path(slug) / "projet.json")


def save(slug, P):
    P = clean(P)
    P["updated"] = time.time()
    jsave(path(slug) / "projet.json", P)
    return P


def update(slug, patch):
    P = load(slug)
    for k in ("name", "client", "notes", "cabinets"):
        if k in patch:
            P[k] = patch[k]
    return save(slug, P)


def files(slug):
    d = dxf_dir(slug)
    return [{"name": f.name, "path": str(f), "size": f.stat().st_size, "modified": f.stat().st_mtime}
            for f in sorted(d.iterdir(), key=lambda f: f.stat().st_mtime, reverse=True)
            if f.is_file() and f.suffix.lower() in (".dxf", ".dwg")]


def card(d):
    P = jload(d / "projet.json")
    cabs = P.get("cabinets") or []
    return {"slug": d.name, "name": P.get("name") or d.name, "client": P.get("client") or "",
            "cabinets": len(cabs), "drawn": sum(1 for c in cabs if c.get("drawn")),
            "updated": P.get("updated") or d.stat().st_mtime}


def all_projects():
    out = []
    for d in root().iterdir():
        if (d / "projet.json").is_file():
            try:
                out.append(card(d))
            except (OSError, ValueError) as e:
                out.append({"slug": d.name, "name": d.name, "error": str(e), "cabinets": 0, "drawn": 0, "updated": 0})
    return sorted(out, key=lambda p: p["updated"], reverse=True)


def detail(slug):
    P = load(slug)
    return {"slug": slug, "dir": str(path(slug)), "project": P, "files": files(slug), "usage": usage(slug)}


# ------------------------------------------------------------------ Claude runs and backups

def backup(slug):
    d = path(slug)
    jsave(d / ".atet" / "projet.backup.json", load(slug))


def restore(slug):
    d = path(slug)
    b = d / ".atet" / "projet.backup.json"
    if b.is_file():
        os.replace(b, d / "projet.json")


def record_run(slug, run):
    d = path(slug) / ".atet"
    d.mkdir(exist_ok=True)
    with open(d / "runs.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps({**run, "at": time.time()}, ensure_ascii=False) + "\n")


def usage(slug):
    p = path(slug) / ".atet" / "runs.jsonl"
    runs = []
    if p.is_file():
        for line in p.read_text(encoding="utf-8").splitlines():
            try:
                runs.append(json.loads(line))
            except ValueError:
                pass
    return {"runs": len(runs), "cost_usd": round(sum(r.get("cost_usd") or 0 for r in runs), 4),
            "last": runs[-1] if runs else None}


# ------------------------------------------------------------------ Windows helpers

def reveal(p):
    p = Path(p)
    if not p.exists():
        raise NotFound(str(p))
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    if p.is_dir():
        subprocess.Popen(["explorer", str(p)], creationflags=flags)
    else:
        subprocess.Popen(["explorer", "/select,", str(p)], creationflags=flags)


PICKERS = {
    "folder": None,
    "dxf": "Fichiers DXF (*.dxf)|*.dxf",
    "pgm": "Programmes machine (*.pgm)|*.pgm|Tous les fichiers (*.*)|*.*",
}


def pick(kind, start=""):
    """A native Windows file or folder dialog, opened by the engine (the app window is a plain web view)."""
    if kind not in PICKERS:
        raise Invalid("type de sélection inconnu")
    # only an existing path without quotes goes into the PowerShell string
    start = start if start and "'" not in start and Path(start).exists() else ""
    if kind == "folder":
        ps = ("Add-Type -AssemblyName System.Windows.Forms;$d=New-Object System.Windows.Forms.FolderBrowserDialog;"
              "$d.ShowNewFolderButton=$true;" + (f"$d.SelectedPath='{start}';" if start else "") +
              "$f=New-Object System.Windows.Forms.Form -Property @{TopMost=$true};"
              "if($d.ShowDialog($f) -eq 'OK'){[Console]::Out.Write($d.SelectedPath)}")
    else:
        ps = ("Add-Type -AssemblyName System.Windows.Forms;$d=New-Object System.Windows.Forms.OpenFileDialog;"
              f"$d.Filter='{PICKERS[kind]}';" + (f"$d.InitialDirectory='{start}';" if start else "") +
              "$f=New-Object System.Windows.Forms.Form -Property @{TopMost=$true};"
              "if($d.ShowDialog($f) -eq 'OK'){[Console]::Out.Write($d.FileName)}")
    r = subprocess.run(["powershell", "-NoProfile", "-STA", "-Command",
                        "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + ps],
                       capture_output=True, text=True, encoding="utf-8", errors="replace",
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return r.stdout.strip() or None
