"""Updates from GitHub Releases.

A new version is published as a Release of the repo in the "update_repo" setting, tagged atet-v<version>, with the
installer AtetStudio-Setup-<version>.exe attached (publish-update.ps1 does both). The repo may carry other apps'
releases (CreativeStudio's v0.1.x, whose own updater reads the "latest" release): only atet-v tags count here, and
Atet releases are never marked "latest". Every installed copy, on any PC:
  check()     lists the repo's releases, keeps the newest atet-v one, compares it with VERSION (cached for an hour)
  start()     downloads the installer in the background (status() reports progress), checks its size and SHA-256,
              then starts it with /update: it waits for Atet Studio to close, installs over it and reopens it.
Projects (Documents\\Atet Studio) and settings are not touched by an update.
"""
import hashlib
import json
import os
import re
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from . import config, settings

_lock = threading.Lock()
_cache = {"at": 0.0, "repo": None, "result": None}
_state = {"state": "idle", "done": 0, "total": 0, "version": None, "error": None}
ASSET = re.compile(r"^AtetStudio-Setup-[\w.\-]+\.exe$", re.I)
TAG = re.compile(r"^atet-v(\d+\.\d+\.\d+)$", re.I)
ALLOWED_HOSTS = ("github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com")


def _vt(v: str):
    """'v0.1.10' -> (0, 1, 10); anything unreadable sorts lowest."""
    nums = re.findall(r"\d+", v or "")
    return tuple(int(n) for n in nums[:4]) or (0,)


def _repo() -> str:
    r = (settings.get("update_repo") or "").strip()
    if not re.match(r"^[\w.\-]+/[\w.\-]+$", r):
        raise ValueError("dépôt de mises à jour invalide (attendu : propriétaire/dépôt)")
    return r


def _get_json(url: str):
    req = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json", "User-Agent": f"AtetStudio/{config.VERSION}"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read().decode("utf-8"))


def check(force: bool = False) -> dict:
    repo = _repo()
    with _lock:
        if not force and _cache["result"] and _cache["repo"] == repo and time.time() - _cache["at"] < 3600:
            return _cache["result"]
    base = {"current": config.VERSION, "repo": repo, "can_install": config.MODE == "installed",
            "latest": None, "newer": False, "notes": "", "published": None, "page": None, "asset": None, "message": None}
    try:
        rels = _get_json(f"https://api.github.com/repos/{repo}/releases?per_page=100")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise RuntimeError(f"dépôt {repo} introuvable") from e
        raise RuntimeError(f"GitHub a répondu {e.code}") from e
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise RuntimeError("pas de connexion à GitHub (Internet ?)") from e
    best = None
    for rel in rels if isinstance(rels, list) else []:
        m = TAG.match(rel.get("tag_name") or "")
        if not m or rel.get("draft") or rel.get("prerelease"):
            continue
        asset = next(({"name": a["name"], "size": a.get("size") or 0, "url": a["browser_download_url"], "digest": a.get("digest")}
                      for a in rel.get("assets") or [] if ASSET.match(a.get("name") or "")), None)
        if asset and (best is None or _vt(m.group(1)) > _vt(best[0])):
            best = (m.group(1), rel, asset)
    if not best:
        res = {**base, "message": "Aucune version d'Atet Studio publiée pour l'instant."}
    else:
        latest, rel, asset = best
        res = {**base, "latest": latest, "newer": _vt(latest) > _vt(config.VERSION), "notes": rel.get("body") or "",
               "published": rel.get("published_at"), "page": rel.get("html_url"), "asset": asset}
    with _lock:
        _cache.update(at=time.time(), repo=repo, result=res)
    return res


def status() -> dict:
    with _lock:
        return dict(_state)


def _set(**kw):
    with _lock:
        _state.update(kw)


def start() -> dict:
    """Download the newer installer in the background, then hand over to it."""
    if config.MODE != "installed":
        raise ValueError("mode développement : la mise à jour ne s'installe que dans l'application installée")
    with _lock:
        if _state["state"] in ("downloading", "ready"):
            return dict(_state)
    info = check(force=True)
    if not info["newer"] or not info["asset"]:
        raise ValueError(info.get("message") or "Atet Studio est déjà à jour.")
    _set(state="downloading", done=0, total=info["asset"]["size"], version=info["latest"], error=None)
    threading.Thread(target=_download_and_launch, args=(info,), daemon=True).start()
    return status()


def _download_and_launch(info: dict):
    a = info["asset"]
    folder = config.DATA / "updates"
    try:
        folder.mkdir(parents=True, exist_ok=True)
        for old in folder.glob("AtetStudio-Setup-*"):
            try:
                old.unlink()
            except OSError:
                pass
        target = folder / a["name"]
        part = target.with_suffix(".part")
        req = urllib.request.Request(a["url"], headers={"User-Agent": f"AtetStudio/{config.VERSION}", "Accept": "application/octet-stream"})
        h = hashlib.sha256()
        with urllib.request.urlopen(req, timeout=60) as r:
            host = urllib.parse.urlparse(r.geturl()).hostname or ""
            if not any(host == x or host.endswith("." + x) for x in ALLOWED_HOSTS):
                raise RuntimeError(f"téléchargement redirigé vers un hôte inattendu : {host}")
            with open(part, "wb") as f:
                while True:
                    chunk = r.read(1 << 20)
                    if not chunk:
                        break
                    f.write(chunk)
                    h.update(chunk)
                    _set(done=f.tell())
        size = part.stat().st_size
        if a["size"] and size != a["size"]:
            raise RuntimeError(f"téléchargement incomplet ({size} sur {a['size']} octets)")
        want = (a.get("digest") or "").lower()
        if want.startswith("sha256:") and want[7:] != h.hexdigest():
            raise RuntimeError("l'installateur téléchargé ne correspond pas à celui publié (SHA-256)")
        os.replace(part, target)
        flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        subprocess.Popen([str(target), "/update"], creationflags=flags, close_fds=True, cwd=str(folder),
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        _set(state="ready")
    except Exception as e:  # noqa: BLE001 - reported to the UI
        _set(state="error", error=str(e))
