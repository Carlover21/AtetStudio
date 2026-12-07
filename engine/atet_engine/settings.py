"""Settings and secrets in SQLite under %LOCALAPPDATA%\\Atet Studio\\engine\\engine.db.
Secrets (the Anthropic API key) are sealed with Windows DPAPI for the current user; elsewhere they are only
base64 (dev machines)."""
import base64
import json
import os
import sqlite3
import threading

from . import config

_lock = threading.RLock()
_db = None

DEFAULTS = {
    "runner": "desktop",            # "desktop" = chat in Claude Desktop with the Atet Connect extension (default),
                                    # "sdk" = Anthropic API key, "cli" = the Claude Code login on this PC
    "model": None,                  # None = the runner's default
    "effort": None,
    "max_budget_usd": 2.0,          # per Claude request (sdk runner)
    "max_turns": 60,
    "limits": {"claude": 1, "light": 2},
    "sketchup_port": 9876,
    "machine_folder": "",           # the CNC PC's shared folder (where .pgm files are copied)
    "cam_folder": "",               # where 2020 CAM saves the .pgm files
    "cad_export_folder": "",        # where Base CAD exports for 2020 CAM ("" = Desktop\Base CAD V7\Exports)
    "cam2020_folder": "",           # the 2020 CAM folder (2020Cam.exe, Backup\ jobs); filled by the auto-detect
    "basecad_folder": "",           # the Base CAD folder (Bibliothèque, Exports); filled by the auto-detect
    "detected": None,               # last auto-detect scan (software found on this PC)
    "update_repo": "mathew-endreson/CreativeStudio",  # GitHub repo whose Releases carry AtetStudio-Setup-<version>.exe
}


def db():
    global _db
    with _lock:
        if _db is None:
            config.DATA.mkdir(parents=True, exist_ok=True)
            _db = sqlite3.connect(str(config.DATA / "engine.db"), check_same_thread=False)
            _db.execute("CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT)")
            _db.execute("PRAGMA journal_mode=WAL")
            _db.commit()
        return _db


def get(key, default=None):
    with _lock:
        row = db().execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    if row is None:
        return DEFAULTS.get(key) if default is None else default
    return json.loads(row[0])


def set(key, value):
    with _lock:
        db().execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",
                     (key, json.dumps(value, ensure_ascii=False)))
        db().commit()


def delete(key):
    with _lock:
        db().execute("DELETE FROM settings WHERE key=?", (key,))
        db().commit()


def public():
    """What the UI may see: every default, the stored values, never a secret."""
    out = dict(DEFAULTS)
    with _lock:
        rows = db().execute("SELECT key,value FROM settings WHERE key NOT LIKE 'secret:%'").fetchall()
    for k, v in rows:
        if k in DEFAULTS:
            out[k] = json.loads(v)
    out["runner"] = runner()
    out["has_api_key"] = bool(api_key())
    out["api_key_source"] = "settings" if get_secret("anthropic_api_key") else ("env" if os.environ.get("ANTHROPIC_API_KEY") else None)
    return out


def runner():
    return get("runner") or "desktop"


# ------------------------------------------------------------------ secrets (DPAPI on Windows)

def _dpapi(data: bytes, encrypt: bool) -> bytes:
    import ctypes
    import ctypes.wintypes as wt

    class BLOB(ctypes.Structure):
        _fields_ = [("cbData", wt.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

    buf = ctypes.create_string_buffer(data, len(data))
    inp = BLOB(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
    out = BLOB()
    fn = ctypes.windll.crypt32.CryptProtectData if encrypt else ctypes.windll.crypt32.CryptUnprotectData
    if not fn(ctypes.byref(inp), None, None, None, None, 1, ctypes.byref(out)):      # 1 = CRYPTPROTECT_UI_FORBIDDEN
        raise OSError(f"DPAPI failed ({ctypes.GetLastError()})")
    res = ctypes.string_at(out.pbData, out.cbData)
    ctypes.windll.kernel32.LocalFree(out.pbData)
    return res


def set_secret(name, plaintext):
    if not plaintext:
        delete(f"secret:{name}")
        return
    raw = plaintext.encode("utf-8")
    sealed = _dpapi(raw, True) if os.name == "nt" else raw
    set(f"secret:{name}", {"dpapi": os.name == "nt", "b64": base64.b64encode(sealed).decode("ascii")})


def get_secret(name):
    rec = get(f"secret:{name}", default={})
    if not rec:
        return None
    raw = base64.b64decode(rec["b64"])
    try:
        return (_dpapi(raw, False) if rec.get("dpapi") else raw).decode("utf-8")
    except OSError:
        return None


def api_key():
    """The Anthropic key the sdk runner uses: stored by the user in Settings, else the environment."""
    return get_secret("anthropic_api_key") or os.environ.get("ANTHROPIC_API_KEY")
