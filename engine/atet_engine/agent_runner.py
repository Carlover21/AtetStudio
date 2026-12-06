"""Headless Claude through the Agent SDK: the `sdk` runner (the default).

Same request as claude_runner.one_run_cli, but the Claude Code runtime comes bundled inside the SDK package (no
install on the machine) and the credential is the Anthropic API key from Settings (sealed with DPAPI). This is the
runner a shipped Atet Studio uses: Anthropic does not allow claude.ai logins inside third-party products.

    mcp_servers={"atet": <the connector>}          SketchUp, DXF, layers, machine folder
    permission_mode="acceptEdits" + can_use_tool -> deny   edits in the project folder, nothing that would ask
    allowed_tools                                   mcp__atet + Read / Edit / Write / Glob
    resume / session_id                             one session per project
"""
import asyncio

from claude_agent_sdk import (AssistantMessage, ClaudeAgentOptions, ClaudeSDKClient, PermissionResultDeny,
                              ResultMessage, SystemMessage, TextBlock, ToolResultBlock, ToolUseBlock, UserMessage)

from . import config, projects, settings
from .jobs import JobFailed

USAGE_KEYS = ("input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")


def one_run(ctx, slug, prompt, sid, resume):
    from .claude_runner import ALLOWED, BUILTIN, SYSTEM, mcp_config, one_line, result_text, tool_line

    key = settings.api_key()
    if not key:
        raise JobFailed("aucune clé API Anthropic : ajoutez-en une dans Réglages › Claude, ou choisissez la connexion "
                        "Claude Code de ce PC")
    cfg = config.settings()["claude"]

    async def deny(tool, inp, context):
        return PermissionResultDeny(message=f"{tool} n'est pas autorisé dans Atet Studio", interrupt=False)

    env = config.child_env({"ANTHROPIC_API_KEY": key, "CLAUDE_AGENT_SDK_CLIENT_APP": "atet-studio"})
    opts = ClaudeAgentOptions(
        cwd=str(projects.path(slug)),
        tools=BUILTIN.split(","), allowed_tools=list(ALLOWED),
        mcp_servers=mcp_config(slug)["mcpServers"], strict_mcp_config=True,
        permission_mode="acceptEdits", can_use_tool=deny,
        system_prompt={"type": "preset", "preset": "claude_code", "append": SYSTEM},
        setting_sources=[],
        model=cfg.get("model") or None, effort=cfg.get("effort") or None,
        max_turns=settings.get("max_turns"), max_budget_usd=settings.get("max_budget_usd"),
        env={"ANTHROPIC_API_KEY": key, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1",
             "CLAUDE_AGENT_SDK_CLIENT_APP": "atet-studio", "PATH": env["PATH"]},
        stderr=lambda line: ctx.log("out", line.rstrip()) if line.strip() else None,
        **({"resume": sid} if resume else {"session_id": sid}),
    )
    state = {"result": None, "model": None}

    def handle(m):
        if isinstance(m, SystemMessage):
            if m.subtype == "init":
                state["model"] = m.data.get("model")
                ctx.log("sys", f"session {m.data.get('session_id')}  modèle {m.data.get('model')}")
        elif isinstance(m, AssistantMessage):
            state["model"] = m.model or state["model"]
            if m.error:
                ctx.log("error", f"erreur : {m.error}")
            for b in m.content:
                if isinstance(b, TextBlock) and b.text.strip():
                    ctx.log("claude", b.text.strip())
                elif isinstance(b, ToolUseBlock):
                    ctx.log("tool", tool_line(b.name, b.input or {}))
        elif isinstance(m, UserMessage):
            for b in m.content if isinstance(m.content, list) else []:
                if isinstance(b, ToolResultBlock):
                    ctx.log("error" if b.is_error else "result", one_line(result_text(b.content)))
        elif isinstance(m, ResultMessage):
            state["result"] = m

    async def go():
        client = ClaudeSDKClient(options=opts)
        loop = asyncio.get_running_loop()
        ctx.cancel_hook = lambda: asyncio.run_coroutine_threadsafe(client.disconnect(), loop)
        try:
            await client.connect()
            await client.query(prompt)
            async for m in client.receive_response():
                handle(m)
        finally:
            ctx.cancel_hook = None
            try:
                await client.disconnect()
            except Exception:
                pass

    try:
        asyncio.run(go())
    except JobFailed:
        raise
    except Exception as e:
        if ctx.cancelled:
            raise JobFailed("cancelled")
        msg = str(e)
        if resume and "No conversation found" in msg:
            return None
        raise JobFailed(f"la requête Claude a échoué : {type(e).__name__}: {one_line(msg, 600)}")
    if ctx.cancelled:
        raise JobFailed("cancelled")
    r = state["result"]
    if r is None:
        raise JobFailed("la requête Claude s'est terminée sans résultat")
    if resume and r.is_error and "No conversation found" in (r.result or ""):
        return None
    usage = r.usage or {}
    run = {"job": ctx.id, "session_id": r.session_id or sid, "turns": r.num_turns, "duration_ms": r.duration_ms,
           "cost_usd": r.total_cost_usd, "model": state["model"], "is_error": bool(r.is_error), "runner": "sdk",
           "usage": {k: usage.get(k) for k in USAGE_KEYS}}
    if r.subtype in ("error_max_turns", "error_max_budget_usd"):
        ctx.log("error", f"arrêt anticipé : {r.subtype} (augmentez la limite dans Réglages si besoin)")
    return run, {"is_error": r.is_error, "result": r.result, "subtype": r.subtype}
