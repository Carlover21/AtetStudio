"""Where things are, for the two ways the engine runs.

dev        from this source tree: the UI is desktop/dist, the connector is connector/, python and node come from PATH.
installed  started by AtetStudio.exe with --resources <install dir>: the UI, connector, SketchUp plugin and the
           runtimes (python, node) are in that folder.

In both modes the projects live in Documents\\Atet Studio (the workspace) and the engine keeps its database
(settings, job queue, logs) in %LOCALAPPDATA%\\Atet Studio\\engine. Every result is a file in the workspace.
"""
import os
import shutil
import sys
from pathlib import Path

APP_NAME = "Atet Studio"

PKG = Path(__file__).resolve().parent                # atet_engine/
ENGINE = PKG.parent                                  # engine/   (or <resources>/engine)
STUDIO = ENGINE.parent                               # repo root (or <resources>)


def _version() -> str:
    """The one version number of the app: the VERSION file at the repo root, copied into the install by build.ps1."""
    try:
        return (STUDIO / "VERSION").read_text(encoding="utf-8").strip() or "0.0.0"
    except OSError:
        return "0.0.0"


VERSION = _version()

MODE = "dev"
RESOURCES = None
ROOT = Path.home() / "Documents" / "Atet Studio"     # the workspace
DATA = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local")) / "Atet Studio" / "engine"
DIST = STUDIO / "desktop" / "dist"
CONNECTOR = STUDIO / "connector" / "server" / "index.js"
PLUGIN = STUDIO / "sketchup-plugin"
HOST, PORT, AUTH = "127.0.0.1", 8767, True


def _plain(p: Path) -> Path:
    """Without Windows' \\\\?\\ verbatim prefix, which some tools do not understand."""
    s = str(p)
    if s.startswith("\\\\?\\") and not s.startswith("\\\\?\\UNC\\"):
        return Path(s[4:])
    return p


def init(workspace=None, resources=None, port=None, auth=True, data=None):
    global MODE, ROOT, RESOURCES, DIST, CONNECTOR, PLUGIN, DATA, PORT, AUTH
    if resources:
        MODE = "installed"
        RESOURCES = _plain(Path(resources).resolve())
        DIST = RESOURCES / "ui"
        CONNECTOR = RESOURCES / "connector" / "server" / "index.js"
        PLUGIN = RESOURCES / "sketchup-plugin"
    if workspace:
        ROOT = Path(workspace).resolve()
    if data:
        DATA = Path(data).resolve()
    if port is not None:
        PORT = port
    AUTH = auth
    DATA.mkdir(parents=True, exist_ok=True)


def settings():
    """The shape the runners and the job queue read."""
    from . import settings as S
    return {"claude": {"model": S.get("model"), "effort": S.get("effort")},
            "limits": S.get("limits") or {"claude": 1, "light": 2}}


def tool_dirs():
    """Folders put first on PATH for every child process (the installed runtimes)."""
    if not RESOURCES:
        return []
    return [p for p in (RESOURCES / "runtime" / "node", RESOURCES / "runtime" / "python") if p.is_dir()]


def node_bin():
    if RESOURCES:
        p = RESOURCES / "runtime" / "node" / "node.exe"
        if p.is_file():
            return str(p)
    return shutil.which("node") or shutil.which("node.exe")


def bundled_claude():
    """claude.exe shipped inside the Agent SDK package (no Claude Code install needed on the machine)."""
    try:
        import claude_agent_sdk
        p = Path(claude_agent_sdk.__file__).parent / "_bundled" / ("claude.exe" if os.name == "nt" else "claude")
        return str(p) if p.is_file() else None
    except ImportError:
        return None


def claude_bin():
    """The local claude CLI for the `cli` runner: the user's own Claude Code install, then the SDK's bundled copy."""
    home = Path.home()
    cands = [os.environ.get("ATET_CLAUDE"), shutil.which("claude"), shutil.which("claude.exe"),
             home / ".local" / "bin" / "claude.exe", home / ".local" / "bin" / "claude",
             Path(os.environ.get("APPDATA", "")) / "npm" / "claude.cmd",
             home / ".claude" / "local" / "claude.exe", bundled_claude()]
    for c in cands:
        if c and Path(c).is_file():
            return str(c)
    return None


def child_env(extra=None):
    env = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1", "PYTHONUTF8": "1"}
    dirs = tool_dirs()
    if dirs:
        env["PATH"] = os.pathsep.join([str(d) for d in dirs] + [env.get("PATH", "")])
    if extra:
        env.update(extra)
    return env


def connector_env(output_folder=None):
    """What the Atet connector reads from its environment (it also reads %APPDATA%\\AtetConnect\\config.json)."""
    from . import settings as S
    env = {"ATET_SKETCHUP_PORT": str(S.get("sketchup_port") or 9876)}
    if S.get("machine_folder"):
        env["ATET_MACHINE_FOLDER"] = S.get("machine_folder")
    if S.get("cam_folder"):
        env["ATET_PROGRAM_SOURCE"] = S.get("cam_folder")
    if S.get("cad_export_folder"):
        env["ATET_CAD_EXPORT"] = S.get("cad_export_folder")
    if S.get("cam2020_folder"):
        env["ATET_2020_CAM"] = S.get("cam2020_folder")
    if S.get("basecad_folder"):
        env["ATET_BASE_CAD"] = S.get("basecad_folder")
    env["ATET_OUTPUT_FOLDER"] = str(output_folder or (ROOT / "Sorties"))
    env["ATET_WORKSPACE"] = str(ROOT)          # the connector's project tools use the same projects
    return env


def mcp_server(output_folder=None):
    """The connector as an MCP server definition (stdio), for both Claude runners."""
    node = node_bin()
    if not node:
        raise RuntimeError("Node.js is missing: reinstall Atet Studio")
    return {"type": "stdio", "command": node, "args": [str(CONNECTOR)], "env": connector_env(output_folder)}
