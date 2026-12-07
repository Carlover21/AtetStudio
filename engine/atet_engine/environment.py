"""What this PC needs, checked for the Setup screen, and the setup job (installs the SketchUp plugin)."""
import os
import re
import shutil
import socket
from pathlib import Path

from . import config, mcp_client, settings
from .jobs import JobFailed


def sketchup_plugin_dirs():
    """Plugins folder of every SketchUp version: those already opened (they have %APPDATA%\\SketchUp\\SketchUp 20xx)
    and those installed but never opened (Program Files), whose folder SketchUp will read on its first start."""
    root = Path(os.environ.get("APPDATA", "")) / "SketchUp"
    names = set()
    for base in (root, *(Path(os.environ[v]) / "SketchUp" for v in ("ProgramFiles", "ProgramW6432") if os.environ.get(v))):
        if base.is_dir():
            names.update(d.name for d in base.iterdir() if d.is_dir() and re.fullmatch(r"SketchUp 20\d\d", d.name))
    if not os.environ.get("APPDATA"):
        return []
    return [root / n / "SketchUp" / "Plugins" for n in sorted(names)]


def plugin_installed():
    return [d.parent.parent.name for d in sketchup_plugin_dirs() if (d / "atet_connect" / "main.rb").is_file()]


def sketchup_listening(port, timeout=0.4):
    try:
        with socket.create_connection(("127.0.0.1", int(port)), timeout=timeout):
            return True
    except OSError:
        return False


def folder_state(p):
    if not p:
        return False, "non réglé"
    try:
        return (True, p) if Path(p).is_dir() else (False, f"introuvable : {p}")
    except OSError as e:
        return False, f"inaccessible : {e}"


def detect(apply=True):
    """Scan this PC for SketchUp, AutoCAD, 2020 CAM, Base CAD and the .pgm folder (connector tool detect_software).
    Fills the folder settings that are empty or point at a folder that no longer exists; never replaces a valid choice."""
    r = mcp_client.call_json("detect_software", timeout=60)
    if not isinstance(r, dict):
        raise mcp_client.ToolError(f"détection : réponse inattendue {str(r)[:200]}")
    first = lambda k: (r.get(k) or [{}])[0]
    found = {"cam2020_folder": first("cam2020").get("folder"), "basecad_folder": first("basecad").get("folder"),
             "cad_export_folder": first("basecad").get("exports"), "cam_folder": (r.get("programs") or {}).get("folder")}
    applied = {}
    if apply:
        for k, v in found.items():
            cur = settings.get(k)
            if v and (not cur or not Path(cur).is_dir()):
                settings.set(k, v)
                applied[k] = v
    settings.set("detected", {k: r.get(k) for k in ("scanned", "sketchup", "autocad", "cam2020", "basecad", "programs")})
    return {**r, "applied": applied}


def check():
    items = []

    def add(id_, label, ok, detail, required, fix=None):
        items.append({"id": id_, "label": label, "ok": bool(ok), "detail": detail, "required": required, "fix": fix})

    node = config.node_bin()
    add("node", "Node.js (connecteur)", node, node or "introuvable", True, "Réinstallez Atet Studio.")
    add("connector", "Connecteur Atet", config.CONNECTOR.is_file(), str(config.CONNECTOR), True, "Réinstallez Atet Studio.")

    runner = settings.runner()
    if runner == "desktop":
        add("claude", "Claude (Claude Desktop + Atet Connect)", True, "conversation dans Claude Desktop", False,
            "Installez l'extension Atet Connect dans Claude Desktop.")
    elif runner == "sdk":
        ok = bool(settings.api_key())
        add("claude", "Claude (clé API)", ok, "clé enregistrée" if ok else "aucune clé", True,
            "Ajoutez une clé API Anthropic dans Réglages › Claude.")
    else:
        exe = config.claude_bin()
        add("claude", "Claude (connexion Claude Code)", exe, exe or "introuvable", True,
            "Installez Claude Code et connectez-vous, ou passez à la clé API.")

    versions = [d.parent.parent.name for d in sketchup_plugin_dirs()]
    installed = plugin_installed()
    add("sketchup", "SketchUp", versions, ", ".join(versions) or "aucune version trouvée", False,
        "Installez SketchUp Pro, ouvrez-le une fois, puis relancez la configuration.")
    add("plugin", "Plugin SketchUp Atet", installed, ", ".join(installed) or "pas installé", False,
        "Lancez la configuration (bouton ci-dessous).")
    port = settings.get("sketchup_port") or 9876
    live = sketchup_listening(port)
    add("link", "Liaison SketchUp", live, f"port {port} : {'connecté' if live else 'SketchUp fermé ou plugin arrêté'}", False,
        "Ouvrez SketchUp ; menu Extensions › Atet Connect › Démarrer la liaison Claude.")

    det = settings.get("detected") or {}
    ok, detail = folder_state(settings.get("cam2020_folder"))
    add("cam2020", "2020 CAM", ok, detail, False, "Cliquez sur « Détecter les logiciels » dans Réglages › Atelier, ou choisissez le dossier.")
    ok, detail = folder_state(settings.get("basecad_folder"))
    add("basecad", "Base CAD (2020)", ok, detail, False, "Cliquez sur « Détecter les logiciels » dans Réglages › Atelier, ou choisissez le dossier.")
    acad = [a["name"] for a in det.get("autocad") or []]
    add("autocad", "AutoCAD", acad, ", ".join(acad) or "pas installé sur ce PC (les plans DXF s'ouvrent sur un autre poste)", False,
        "Facultatif : installez AutoCAD puis relancez la détection.")

    ok, detail = folder_state(settings.get("machine_folder"))
    add("machine", "Dossier machine CNC", ok, detail, False, "Choisissez-le dans Réglages › Atelier.")
    ok, detail = folder_state(settings.get("cam_folder"))
    add("cam", "Dossier des programmes 2020 CAM", ok, detail, False, "Choisissez-le dans Réglages › Atelier.")

    try:
        config.ROOT.mkdir(parents=True, exist_ok=True)
        probe = config.ROOT / ".write-test"
        probe.write_text("ok")
        probe.unlink()
        add("workspace", "Dossier des projets", True, str(config.ROOT), True)
    except OSError as e:
        add("workspace", "Dossier des projets", False, f"{config.ROOT}: {e}", True, "Vérifiez le dossier Documents.")

    return {"ok": all(i["ok"] for i in items if i["required"]), "items": items, "mode": config.MODE,
            "workspace": str(config.ROOT), "runner": runner, "resources": str(config.RESOURCES or "")}


def init_workspace():
    (config.ROOT / "Projets").mkdir(parents=True, exist_ok=True)


def install_plugin(log=print):
    dirs = sketchup_plugin_dirs()
    if not dirs:
        raise JobFailed("aucune version de SketchUp trouvée pour cet utilisateur : installez SketchUp, ouvrez-le une "
                        "fois, puis relancez la configuration")
    src = config.PLUGIN
    for d in dirs:
        d.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src / "atet_connect.rb", d / "atet_connect.rb")
        (d / "atet_connect").mkdir(exist_ok=True)
        shutil.copy2(src / "atet_connect" / "main.rb", d / "atet_connect" / "main.rb")
        log(f"plugin installé : {d.parent.parent.name}")
    return [d.parent.parent.name for d in dirs]


def setup_job(ctx, job, spec):
    ctx.log("sys", "installation du plugin SketchUp")
    versions = install_plugin(lambda s: ctx.log("out", s))
    ctx.log("sys", "redémarrez SketchUp s'il était ouvert")
    return {"sketchup": versions}
