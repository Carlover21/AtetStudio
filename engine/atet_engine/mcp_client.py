"""Calls one tool of the Atet connector (connector/server/index.js) over MCP stdio, the same way Claude does.
The UI's buttons use this, so a button and a Claude request run exactly the same code."""
import json
import subprocess

from . import config


class ToolError(Exception):
    pass


def call(name, arguments=None, output_folder=None, timeout=90):
    """Run `name` with `arguments`. Returns the tool's text; raises ToolError with the tool's message on failure."""
    node = config.node_bin()
    if not node:
        raise ToolError("Node.js est introuvable : réinstallez Atet Studio.")
    msgs = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize",
         "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "atet-studio", "version": config.VERSION}}},
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}},
    ]
    stdin = "".join(json.dumps(m, ensure_ascii=False) + "\n" for m in msgs)
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        p = subprocess.run([node, str(config.CONNECTOR)], input=stdin, capture_output=True, text=True, encoding="utf-8",
                           errors="replace", timeout=timeout, env=config.child_env(config.connector_env(output_folder)),
                           creationflags=flags)
    except subprocess.TimeoutExpired:
        raise ToolError(f"{name} n'a pas répondu en {timeout} s (une boîte de dialogue est-elle ouverte dans SketchUp ?)")
    for line in p.stdout.splitlines():
        try:
            m = json.loads(line)
        except ValueError:
            continue
        if m.get("id") != 2:
            continue
        if "error" in m:
            raise ToolError(m["error"].get("message", "erreur du connecteur"))
        r = m["result"]
        text = "\n".join(c.get("text", "") for c in r.get("content", []) if c.get("type") == "text")
        if r.get("isError"):
            raise ToolError(text.removeprefix("Error: "))
        return text
    raise ToolError(f"le connecteur n'a pas répondu (code {p.returncode}). {p.stderr.strip()[-500:]}")


def call_json(name, arguments=None, output_folder=None, timeout=90):
    """For the tools that answer with JSON text."""
    text = call(name, arguments, output_folder, timeout)
    try:
        return json.loads(text)
    except ValueError:
        return text
