# Atet Studio

A Windows desktop app for Atet Design's kitchen-furniture workshop. You design the cabinets with Claude, draw
them in SketchUp, prepare the DXF files for 2020 CAD / 2020 CAM with the workshop's layers, check those layers, and
copy the checked machine programs to the CNC.

It is built on the CreativeStudio (BluxTech Studio) code base, with these changes:

- **Removed:**
  - accounts and licences: the Supabase backend, the sign-in and activation screens, licence tokens and the
    admin site
  - online updates: the Tauri updater, the release manifest and the update screen
  - the whole video-ad pipeline
- **Kept:**
  - the local engine (FastAPI on 127.0.0.1 with a boot token)
  - the job queue with live logs
  - the two Claude runners (Anthropic API key, or the Claude Code login on this PC)
  - the settings and the UI kit
- **Window:** a small launcher (`AtetStudio.exe`) opens the UI in its own Microsoft Edge app window, so there is no
  Rust or Tauri build.

```
engine/            Python 3.12: API, job queue, Claude runners, projects        (engine/atet_engine)
desktop/           React + TypeScript UI (Vite, Tailwind), French               (desktop/src)
connector/         the Atet connector: an MCP server in Node.js, no packages    (cabinets, DXF, layers, machine)
sketchup-plugin/   the SketchUp extension: draws what the connector sends, one Ctrl+Z per cabinet
installer/         AtetStudio.exe launcher, installer / uninstaller, icon
build.ps1          builds dist\AtetStudio-Setup-<version>.exe
```

## How it works

```
Atet Studio window ──► engine (127.0.0.1) ──┬─► buttons ──────────────► Atet connector (MCP) ─┬─► SketchUp plugin (port 9876)
                                            └─► "Demander à Claude" ─► Claude + connector ────┼─► DXF with the workshop's layers
                                                                                              ├─► layer check before 2020 CAM
                                                                                              └─► copy a checked .pgm to the CNC folder
```

- **Projets:** one folder per kitchen in `Documents\Atet Studio\Projets\<projet>`. It holds `projet.json` (the
  cabinets), the `DXF\` folder and `.atet\` (Claude's runs and a backup of `projet.json`).
- **Buttons and Claude use the same tools.** "Dessiner", "DXF" and "Vérifier les calques" call the connector
  directly. "Demander à Claude" runs Claude with the same connector as its tools, and Claude keeps `projet.json` up to
  date. Each project has one Claude session that continues from one request to the next.
- **Machine:** this screen lists the `.pgm` files that 2020 CAM produced and copies a checked one to the CNC's
  folder.
  - A program is never edited, and never replaced without asking.
  - Only files from the 2020 CAM folder can be sent.
  - Every copy is logged.
  - 2020 CAM stays manual, and the operator starts the machine at its control panel.
- **Calques:** checks any DXF against the workshop's allowed layer names and points out likely typos.
- **Réglages:**
  - Claude: account, API key, model, spending limit per request
  - the 2020 CAM and CNC folders
  - the layer names and SketchUp tags, stored in `%APPDATA%\AtetConnect\config.json`, the same file the Claude
    Desktop connector reads

## Claude account

| Runner | Used for |
|---|---|
| **Anthropic API key** (default) | The shipped app. Atet's own Anthropic account, billed per use, with a spending limit per request. Anthropic does not allow claude.ai logins inside third-party products. |
| Claude Code login | The developer's own PC, for testing. |

## Run from source

Needs Python 3.12 and Node.js.

```powershell
py -3.12 -m venv "$env:LOCALAPPDATA\Atet Studio\devenv"
& "$env:LOCALAPPDATA\Atet Studio\devenv\Scripts\python" -m pip install -r engine\requirements.txt
cd desktop; npm install; npm run build; cd ..
& "$env:LOCALAPPDATA\Atet Studio\devenv\Scripts\python" engine\run.py --open
```

For UI work, run `engine\run.py --no-auth` in one terminal and `npm run dev` in `desktop\` in another
(http://localhost:5173).

The venv lives outside the repo because some packages have paths too long for a deep project folder.

## Tests

```powershell
node connector\test\run-tests.js                                      # 20 checks, fake SketchUp
& "$env:LOCALAPPDATA\Atet Studio\devenv\Scripts\python" engine\tests\smoke_test.py   # 36 checks, real engine + fake SketchUp
cd desktop; npm run build                                             # type-checks the UI
```

## Build the installer

```powershell
powershell -ExecutionPolicy Bypass -File build.ps1
```

This produces `dist\AtetStudio-Setup-0.1.0.exe`. The installer bundles Python 3.12 and Node.js from this PC, plus the
Claude runtime that comes with the Agent SDK, so the workshop PCs need nothing else.

It installs for the current Windows user, with no admin rights, and:

- creates Start menu and Desktop shortcuts
- installs the SketchUp plugin into every SketchUp version it finds
- adds an uninstall entry in Settings › Apps

Projects and settings are kept on uninstall.

The installer and the launcher are **not code-signed**, so Windows SmartScreen or Smart App Control may warn about
them or block them. A code-signing certificate is needed before the app goes to clients.

## Not done yet

- Not yet tested with real SketchUp, 2020 CAD or 2020 CAM. The SketchUp plugin and the DXF files need a check on a
  workshop PC.
- The DXF files hold flat panel outlines and labels only: no drilling, grooves or edge banding until Atet's real
  layer names are known.
- Drawers are fronts only (no drawer boxes), and there are no corner cabinets.
- The Claude Code login runner has not been tested end to end on this PC, because there is no login here.
