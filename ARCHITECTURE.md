# Atet Studio: architecture

```
┌──────────────────────────── Windows ───────────────────────────────────────────┐
│ AtetStudio.exe (installer/Launcher.cs)                                         │
│   starts runtime\python\python.exe engine\run.py --resources <dir> --port 0    │
│   reads "ATET_READY {port, token}", opens Edge --app=http://127.0.0.1:<port>/boot/<token>  │
│   own Edge profile (%LOCALAPPDATA%\Atet Studio\window); window closed → engine stopped     │
│                                                                                │
│ UI (desktop/src, React, French) served by the engine                           │
│   Projets · Projet (meubles, DXF, Demander à Claude) · Machine · Calques ·     │
│   Tâches · Réglages · Setup                                                    │
├──────────────────────────── engine (engine/atet_engine) ───────────────────────┤
│   security.py      boot token → HttpOnly cookie; /api needs it (no accounts)   │
│   app.py           routes                                                      │
│   projects.py      Documents\Atet Studio\Projets\<slug>\projet.json, DXF\       │
│   mcp_client.py    one connector tool call over MCP stdio (the buttons)        │
│   jobs.py          SQLite job queue + live logs (SSE)                          │
│   claude_runner.py "Demander à Claude": cli runner (claude.exe login)          │
│   agent_runner.py  sdk runner (Claude Agent SDK + API key, DPAPI)              │
│   settings.py      engine.db: runner, model, limits, folders, sealed API key   │
│   environment.py   Setup checks; installs the SketchUp plugin                  │
├──────────────────────────── connector (connector/server, Node) ────────────────┤
│   MCP server, no npm packages: atet_status, cabinet_preview,                   │
│   sketchup_create/list/delete_cabinet, sketchup_export_cad, cad_generate_dxf,  │
│   cad_check_layers, machine_list_programs, machine_send_program                │
│   cabinet.js geometry (mm) · dxf.js R12 writer + layer reader · machine.js copy│
├──────────────────────────── SketchUp (sketchup-plugin) ────────────────────────┤
│   atet_connect/main.rb: 127.0.0.1:9876, one JSON line per command, draws the   │
│   panels the connector computed, one undo step per cabinet                     │
└────────────────────────────────────────────────────────────────────────────────┘
                     │ HTTPS (requests only)
             ┌───────┴────────┐
             │ Anthropic API  │  (or the Claude Code login on a developer PC)
             └────────────────┘
```

## Rules the code keeps

- **One copy of each piece of logic.** The connector computes the geometry, writes the DXF files and checks the
  layers. The SketchUp plugin only draws. The UI buttons and Claude call the same connector tools.
- **The machine side stays under people's control.**
  - Only `.pgm` files are copied, only from the 2020 CAM folder, and they are never edited.
  - A program is replaced only when someone confirms it, and every copy is logged.
  - The machine starts only from its control panel.
- **Claude's edits are checked.** After a Claude request, `projet.json` is validated. If it is invalid, the copy
  saved before the request is put back.
- **Nothing calls home.** There are no accounts, licences or update checks. The only network traffic is Claude's
  requests.
