"""What this PC needs, checked for the Setup screen, and the setup job (installs the SketchUp plugin)."""
import os
import re
import shutil
import socket
from pathlib import Path

from . import config, settings
from .jobs import JobFailed


def sketchup_plugin_dirs():
    root = Path(os.environ.get("APPDATA", "")) / "SketchUp"
    if not root.is_dir():
        return []
    return [d / "SketchUp" / "Plugins" for d in sorted(root.iterdir())
            if d.is_dir() and re.fullmatch(r"SketchUp 20\d\d", d.name)]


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
