"""Claude requests on a kitchen project ("Demander à Claude").

Claude gets the Atet connector as MCP tools (mcp__atet__*: SketchUp, DXF for 2020, layer check, machine folder)
plus Read / Edit / Write inside the project folder, so it can keep projet.json in step with what it drew.
One Claude session per project, resumed for each new request.

Two runners (Settings):
  sdk  the Claude Agent SDK with the Anthropic API key from Settings (default; what a shipped copy uses)
  cli  the claude CLI installed on this PC and its own login:
       claude -p --output-format stream-json --verbose --permission-mode acceptEdits
              --tools Read,Edit,Write,Glob --allowedTools ... --mcp-config <json> --strict-mcp-config
              --session-id <uuid> | --resume <uuid>
"""
import json
import uuid

from . import config, projects
from .jobs import JobFailed

BUILTIN = "Read,Edit,Write,Glob"
ALLOWED = ["mcp__atet", "Read", "Edit", "Write", "Glob"]

SYSTEM = (
    "You are running headless inside Atet Studio, the design assistant of Atet Design, a kitchen-furniture "
    "workshop. Nobody can answer a question during this run: decide, and say what you were unsure of at the end. "
    "Answer in French. All sizes are millimetres.\n"
    "Your tools: mcp__atet__* (SketchUp, DXF files for 2020 CAD / 2020 CAM, layer check, machine folder) and "
    "Read / Edit / Write in the project folder (the working directory).\n"
    "Rules:\n"
    "- projet.json is the project's list of cabinets. Every time you draw, change or delete a cabinet in SketchUp, "
    "update projet.json the same way: cabinets[] = {\"spec\": {name, type, width, height, depth, ...}, "
    "\"position\": {\"x\", \"y\", \"z\"}, \"drawn\": true|false}. Keep every other key as it is. Cabinet names are unique.\n"
    "- Place cabinets side by side: x of the next one = x + width of the previous one in the same run. Wall "
    "cabinets (type wall) usually sit at z = 1400.\n"
    "- DXF files go in the project's DXF folder (the connector does that by itself).\n"
    "- 2020 CAM stays manual: never say a machining program was checked. Copy a .pgm to the machine only when "
    "this request asks for it by name, and never replace an existing program unless this request says so.\n"
    "- Never delete a cabinet the request did not name."
)


def one_line(s, n=400):
    s = " ".join(str(s).split())
    return s if len(s) <= n else s[:n] + " ..."


def tool_line(name, inp):
    if name in ("Read", "Write", "Edit"):
        return f"{name}  {inp.get('file_path', '')}"
    if name == "Glob":
        return f"Glob  {inp.get('pattern', '')}"
    short = name.removeprefix("mcp__atet__")
    return f"{short}  {one_line(json.dumps(inp, ensure_ascii=False), 300)}"


def result_text(content):
    if isinstance(content, list):
        return " ".join(c.get("text", f"[{c.get('type')}]") if isinstance(c, dict) else str(c) for c in content)
    return str(content)


def mcp_config(slug):
    return {"mcpServers": {"atet": config.mcp_server(projects.dxf_dir(slug))}}


# ------------------------------------------------------------------ cli runner

def command(slug, sid, resume):
    exe = config.claude_bin()
    if not exe:
        raise JobFailed("Claude Code est introuvable sur ce PC. Choisissez « Clé API Anthropic » dans Réglages, ou "
                        "installez Claude Code et connectez-vous.")
    cfg = config.settings()["claude"]
    cmd = [exe, "-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits",
           "--tools", BUILTIN, "--allowedTools", *ALLOWED,
           "--mcp-config", json.dumps(mcp_config(slug), ensure_ascii=False), "--strict-mcp-config",
           "--append-system-prompt", SYSTEM]
    if cfg.get("model"):
        cmd += ["--model", cfg["model"]]
    if cfg.get("effort"):
        cmd += ["--effort", cfg["effort"]]
    return cmd + (["--resume", sid] if resume else ["--session-id", sid])


def one_run_cli(ctx, slug, prompt, sid, resume):
    state = {"result": None, "init": None, "noise": []}

    def on_line(line):
        try:
            e = json.loads(line)
        except ValueError:
            state["noise"].append(line)
            ctx.log("out", line)
            return
        t = e.get("type")
        if t == "system" and e.get("subtype") == "init":
            state["init"] = e
            ctx.log("sys", f"session {e.get('session_id')}  modèle {e.get('model')}")
        elif t == "assistant":
            for c in e["message"].get("content", []):
                if c.get("type") == "text" and c.get("text", "").strip():
                    ctx.log("claude", c["text"].strip())
                elif c.get("type") == "tool_use":
                    ctx.log("tool", tool_line(c.get("name"), c.get("input") or {}))
        elif t == "user":
            content = e["message"].get("content")
            for c in content if isinstance(content, list) else []:
                if c.get("type") == "tool_result":
                    ctx.log("error" if c.get("is_error") else "result", one_line(result_text(c.get("content"))))
        elif t == "result":
            state["result"] = e

    code = ctx.spawn(command(slug, sid, resume), cwd=projects.path(slug), stdin_text=prompt, on_line=on_line)
    r = state["result"]
    if r is None:
        tail = " | ".join(state["noise"][-3:])
        if resume and "No conversation found" in tail:
            return None
        raise JobFailed(f"claude s'est arrêté (code {code}) sans résultat. {tail}")
    u = r.get("usage") or {}
    run = {"job": ctx.id, "session_id": r.get("session_id") or sid, "turns": r.get("num_turns"),
           "duration_ms": r.get("duration_ms"), "cost_usd": r.get("total_cost_usd"),
           "model": (state["init"] or {}).get("model"), "is_error": bool(r.get("is_error")), "runner": "cli",
           "usage": {k: u.get(k) for k in ("input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")}}
    return run, {"is_error": r.get("is_error"), "result": r.get("result"), "subtype": r.get("subtype")}


def one_run(ctx, slug, prompt, sid, resume):
    from . import settings
    if settings.runner() == "desktop":
        raise JobFailed("Claude est réglé sur Claude Desktop : la conversation se fait dans Claude Desktop "
                        "(extension Atet Connect), ou ajoutez une clé API dans Réglages › Claude.")
    if settings.runner() == "sdk":
        from . import agent_runner
        return agent_runner.one_run(ctx, slug, prompt, sid, resume)
    return one_run_cli(ctx, slug, prompt, sid, resume)


# ------------------------------------------------------------------ the job

def run_ask(ctx, job, spec):
    slug, request = job["slug"], spec["prompt"]
    P = projects.load(slug)
    prompt = (f"Projet : {P.get('name')} (client : {P.get('client') or '—'})\n"
              f"Notes : {P.get('notes') or '—'}\n"
              f"Meubles enregistrés dans projet.json : {len(P.get('cabinets') or [])}\n\n"
              f"Demande :\n{request}")
    photos = spec.get("photos") or []
    if photos:
        prompt += ("\n\nPhotos jointes (ouvrez chacune avec Read et relevez les dimensions visibles : cotes, "
                   "mètre, plans ; dites lesquelles sont estimées) :\n" + "\n".join(f"- {p}" for p in photos))
    projects.backup(slug)
    sid = P.get("session_id")
    resume = bool(sid)
    sid = sid or str(uuid.uuid4())
    ctx.log("sys", f"{'reprise de la' if resume else 'nouvelle'} session {sid}")
    ctx.log("prompt", request)
    got = one_run(ctx, slug, prompt, sid, resume)
    if got is None:                                   # the old session is gone: start a new one, once
        sid, resume = str(uuid.uuid4()), False
        ctx.log("sys", f"l'ancienne session est introuvable : nouvelle session {sid}")
        got = one_run(ctx, slug, prompt, sid, resume)
        if got is None:
            raise JobFailed("Claude n'a pas pu ouvrir de session")
    run, result = got
    run["prompt"] = request
    projects.record_run(slug, run)
    ctx.log("usage", f"{run['turns']} étapes, {round((run['duration_ms'] or 0) / 1000)} s, "
                     f"coût {run['cost_usd'] or 0:.2f} $ ({'clé API' if run['runner'] == 'sdk' else 'connexion Claude Code'})")

    # projet.json must still be valid: otherwise put the last good copy back
    try:
        P2 = projects.load(slug)
        P2["session_id"] = run["session_id"]
        projects.save(slug, P2)
    except (ValueError, projects.Invalid) as e:
        projects.restore(slug)
        P3 = projects.load(slug)
        P3["session_id"] = run["session_id"]
        projects.save(slug, P3)
        ctx.log("error", f"projet.json modifié par Claude était invalide ({e}) : la version précédente est remise.")
    if result.get("is_error") and "not logged in" in str(result.get("result") or "").lower():
        raise JobFailed("Claude Code n'est pas connecté sur ce PC : ouvrez Claude Code une fois pour vous connecter, "
                        "ou choisissez « Clé API Anthropic » dans Réglages › Claude.")
    if result.get("is_error"):
        raise JobFailed(f"Claude s'est arrêté sur une erreur : {one_line(result.get('result') or result.get('subtype'), 600)}")
    return {"answer": result.get("result"), "cost_usd": run.get("cost_usd"), "session_id": run["session_id"]}
