"""Start the engine.

    python -m atet_engine                        dev: http://127.0.0.1:8767
    python -m atet_engine --open                 ... and open the UI (through its boot link) in the browser
    python -m atet_engine --resources <dir> --port 0
                                                 installed: what AtetStudio.exe runs; it reads the first stdout line,
                                                 `ATET_READY {json}`, for the port and the boot token
"""
import argparse
import json
import socket
import webbrowser


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def watch_parent(pid):
    """Exit with the launcher that started us, so no engine outlives the app window."""
    import os
    import threading
    if os.name != "nt":
        return
    import ctypes
    k32 = ctypes.windll.kernel32
    handle = k32.OpenProcess(0x00100000, False, int(pid))              # SYNCHRONIZE
    if not handle:
        return

    def wait():
        k32.WaitForSingleObject(handle, 0xFFFFFFFF)                       # returns when the parent ends
        os._exit(0)

    threading.Thread(target=wait, name="parent-watchdog", daemon=True).start()


def main():
    ap = argparse.ArgumentParser(prog="atet_engine", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--workspace", help="projects folder (default: Documents\\Atet Studio)")
    ap.add_argument("--resources", help="the installed app's folder (switches to installed mode)")
    ap.add_argument("--data", help="where the engine keeps its database (default: %%LOCALAPPDATA%%\\Atet Studio\\engine)")
    ap.add_argument("--port", type=int, default=None, help="0 = any free port (default 8767)")
    ap.add_argument("--no-auth", action="store_true", help="dev only: no boot token on /api and /media")
    ap.add_argument("--open", action="store_true", help="open the UI in the default browser")
    a = ap.parse_args()

    import os
    if os.environ.get("ATET_PARENT_PID", "").isdigit():
        watch_parent(os.environ["ATET_PARENT_PID"])
    from . import config
    config.init(workspace=a.workspace, resources=a.resources, port=a.port, auth=not a.no_auth, data=a.data)
    from . import environment
    environment.init_workspace()
    if config.PORT == 0:
        config.PORT = free_port()
    from . import security
    from .app import app
    import uvicorn

    print("ATET_READY " + json.dumps({"port": config.PORT, "token": security.TOKEN, "mode": config.MODE,
                                      "workspace": str(config.ROOT), "version": config.VERSION}), flush=True)
    if a.open:
        webbrowser.open(security.boot_url())
    uvicorn.run(app, host=config.HOST, port=config.PORT, log_level="warning")


if __name__ == "__main__":
    main()
