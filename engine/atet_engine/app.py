"""Atet Studio engine: the local API + UI server behind the app window (127.0.0.1 only, boot-token cookie).

    python -m atet_engine [--open]                 dev, http://127.0.0.1:8767
    python -m atet_engine --resources <dir> ...    what AtetStudio.exe runs

Buttons call the Atet connector's tools directly (mcp_client); "Demander à Claude" runs Claude as a job with the
same tools (claude_runner). There are no accounts, licences or online updates."""
import asyncio
import json
import os
import re
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Body, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from . import claude_runner, config, environment, mcp_client, projects, security, settings, updates
from .jobs import ACTIVE, Jobs

jobs = Jobs()
jobs.register("claude", claude_runner.run_ask)
jobs.register("setup", environment.setup_job)


def _autodetect():
    try:
        environment.detect()
    except Exception as e:  # noqa: BLE001 - a failed scan must not stop the engine; the button can retry
        print(f"détection des logiciels : {e}", flush=True)


@asynccontextmanager
async def lifespan(_app):
    jobs.start()
    # find SketchUp, AutoCAD, 2020 CAM and Base CAD in the background and fill the empty folder settings
    asyncio.get_running_loop().run_in_executor(None, _autodetect)
    yield
    jobs.shutdown()


app = FastAPI(title=config.APP_NAME, version=config.VERSION, lifespan=lifespan)
app.middleware("http")(security.middleware)


@app.exception_handler(projects.NotFound)
async def not_found(_req: Request, e: projects.NotFound):
    return JSONResponse({"detail": f"introuvable : {e}"}, status_code=404)


@app.exception_handler(projects.Invalid)
async def invalid(_req: Request, e: projects.Invalid):
    return JSONResponse({"detail": str(e)}, status_code=422)


@app.exception_handler(mcp_client.ToolError)
async def tool_error(_req: Request, e: mcp_client.ToolError):
    return JSONResponse({"detail": str(e)}, status_code=409)


def public(j):
    return {k: j[k] for k in ("id", "slug", "queue", "kind", "title", "status", "depends_on", "grp", "created",
                               "started", "finished", "progress", "eta_s", "error", "result")}


# ------------------------------------------------------------------ boot, app, settings, environment

@app.get("/boot/{token}")
def boot(token: str):
    return security.boot_response(token)


@app.get("/api/ping")
def ping():
    return {"ok": True, "app": config.APP_NAME, "version": config.VERSION}


@app.get("/api/app")
def app_info():
    return {"app": config.APP_NAME, "version": config.VERSION, "mode": config.MODE, "workspace": str(config.ROOT),
            "data": str(config.DATA), "runner": settings.runner(), "device_name": os.environ.get("COMPUTERNAME") or "ce PC",
            "tools": {"claude": config.claude_bin(), "node": config.node_bin(), "connector": str(config.CONNECTOR)}}


@app.get("/api/update")
def update_check(force: bool = False):
    """Is a newer version published on GitHub? (cached an hour unless force)"""
    try:
        return updates.check(force)
    except (ValueError, RuntimeError) as e:
        raise HTTPException(502, f"vérification impossible : {e}")


@app.post("/api/update")
def update_start():
    """Download the newer installer; it installs itself once Atet Studio is closed, then reopens it."""
    try:
        return updates.start()
    except (ValueError, RuntimeError) as e:
        raise HTTPException(409, str(e))


@app.get("/api/update/status")
def update_status():
    return updates.status()


@app.get("/api/settings")
def get_settings():
    return settings.public()


def _folder_or_empty(v):
    return isinstance(v, str) and (v == "" or Path(v).is_absolute())


@app.put("/api/settings")
def put_settings(body: dict = Body(...)):
    allowed = {"runner": lambda v: v in ("cli", "sdk", "desktop"), "model": lambda v: v is None or isinstance(v, str),
               "effort": lambda v: v in (None, "low", "medium", "high", "xhigh", "max"),
               "max_budget_usd": lambda v: isinstance(v, (int, float)) and 0.1 <= v <= 50,
               "max_turns": lambda v: isinstance(v, int) and 5 <= v <= 300,
               "limits": lambda v: isinstance(v, dict) and all(k in ("claude", "light") and isinstance(x, int) and 1 <= x <= 4 for k, x in v.items()),
               "sketchup_port": lambda v: isinstance(v, int) and 1024 <= v <= 65535,
               "machine_folder": _folder_or_empty, "cam_folder": _folder_or_empty,
               "cad_export_folder": _folder_or_empty, "cam2020_folder": _folder_or_empty,
               "basecad_folder": _folder_or_empty,
               "update_repo": lambda v: isinstance(v, str) and bool(re.match(r"^[\w.\-]+/[\w.\-]+$", v.strip()))}
    for k, v in body.items():
        if k not in allowed:
            raise HTTPException(400, f"réglage inconnu : {k}")
        if not allowed[k](v):
            raise HTTPException(422, f"valeur invalide pour {k}")
        settings.set(k, v)
    return settings.public()


@app.post("/api/settings/apikey")
def put_api_key(body: dict = Body(...)):
    key = (body.get("key") or "").strip()
    if key and not key.startswith("sk-ant-"):
        raise HTTPException(422, "une clé API Anthropic commence par sk-ant-")
    settings.set_secret("anthropic_api_key", key)
    return settings.public()


# The workshop's layer names and SketchUp tags: %APPDATA%\AtetConnect\config.json, the file the connector reads.
def _atelier_file():
    return Path(os.environ.get("ATET_CONFIG_DIR") or Path(os.environ.get("APPDATA", "")) / "AtetConnect") / "config.json"


def _atelier():
    defaults = json.loads((config.CONNECTOR.parent.parent / "config.default.json").read_text(encoding="utf-8"))
    user = {}
    f = _atelier_file()
    if f.is_file():
        try:
            user = json.loads(f.read_text(encoding="utf-8-sig"))
        except ValueError:
            pass
    out = {k: user.get(k, defaults[k]) for k in ("cadLayers", "allowedCadLayers", "sketchupTags")}
    out["cadLayers"] = {**defaults["cadLayers"], **(out["cadLayers"] or {})}
    out["sketchupTags"] = {**defaults["sketchupTags"], **(out["sketchupTags"] or {})}
    return out, user


@app.get("/api/atelier")
def get_atelier():
    return _atelier()[0]


@app.put("/api/atelier")
def put_atelier(body: dict = Body(...)):
    current, user = _atelier()
    name_ok = lambda s: isinstance(s, str) and 0 < len(s.strip()) <= 64 and not any(c in s for c in '<>/\\":;?*|=`')
    if "cadLayers" in body:
        v = body["cadLayers"]
        if not (isinstance(v, dict) and set(v) <= {"contour", "label", "drill_v", "drill_v_through", "drill_h"} and all(name_ok(x) for x in v.values())):
            raise HTTPException(422, "noms de calques invalides")
        user["cadLayers"] = {k: x.strip() for k, x in v.items()}
    if "allowedCadLayers" in body:
        v = body["allowedCadLayers"]
        if not (isinstance(v, list) and 0 < len(v) <= 200 and all(name_ok(x) for x in v)):
            raise HTTPException(422, "liste de calques invalide")
        user["allowedCadLayers"] = list(dict.fromkeys(x.strip() for x in v))
    if "sketchupTags" in body:
        v = body["sketchupTags"]
        if not (isinstance(v, dict) and set(v) <= set(current["sketchupTags"]) and all(name_ok(x) for x in v.values())):
            raise HTTPException(422, "noms de balises invalides")
        user["sketchupTags"] = {k: x.strip() for k, x in v.items()}
    merged = {**current, **{k: user[k] for k in ("cadLayers", "allowedCadLayers", "sketchupTags") if k in user}}
    for k in merged["cadLayers"]:                           # the layers the app writes must be allowed
        if merged["cadLayers"][k] not in merged["allowedCadLayers"]:
            merged["allowedCadLayers"].append(merged["cadLayers"][k])
            user["allowedCadLayers"] = merged["allowedCadLayers"]
    f = _atelier_file()
    projects.jsave(f, user)
    return _atelier()[0]


@app.get("/api/environment")
def get_environment():
    return environment.check()


@app.post("/api/environment/detect")
def run_detect():
    return environment.detect()


@app.post("/api/environment/setup")
def run_setup():
    if any(j["kind"] == "setup" and j["status"] in ACTIVE for j in jobs.list(None, 20)):
        raise HTTPException(409, "la configuration est déjà en cours")
    jid = jobs.add("-", "light", "setup", "Installer le plugin SketchUp", {"type": "setup"})
    return {"jobs": [public(jobs.get(jid))]}


@app.get("/api/status")
def status():
    return mcp_client.call_json("atet_status", timeout=20)


@app.post("/api/pick")
def pick(body: dict = Body(...)):
    return {"path": projects.pick(body.get("kind") or "", body.get("start") or "")}


@app.post("/api/reveal")
def reveal(body: dict = Body(...)):
    projects.reveal(body.get("path") or "")
    return {"ok": True}


# ------------------------------------------------------------------ projects

@app.get("/api/projects")
def list_projects():
    return projects.all_projects()


@app.post("/api/projects")
def create_project(body: dict = Body(...)):
    slug = projects.create(body.get("name"), body.get("client"), body.get("notes"))
    return projects.detail(slug)


@app.get("/api/projects/{slug}")
def get_project(slug: str):
    return projects.detail(slug)


@app.patch("/api/projects/{slug}")
def patch_project(slug: str, body: dict = Body(...)):
    if any(j["slug"] == slug and j["queue"] == "claude" and j["status"] in ACTIVE for j in jobs.list(slug, 10)):
        raise HTTPException(409, "Claude travaille sur ce projet : attendez la fin de sa demande")
    projects.update(slug, body)
    return projects.detail(slug)


@app.post("/api/projects/{slug}/preview")
def preview(slug: str, body: dict = Body(...)):
    projects.path(slug)
    spec = projects.clean_cabinet({"spec": body.get("cabinet") or {}}, 0)["spec"]
    return {"text": mcp_client.call("cabinet_preview", {"cabinet": spec}, projects.dxf_dir(slug))}


@app.get("/api/projects/{slug}/kitchen")
def get_kitchen(slug: str):
    """What the I/L/U builder starts from: the relevé's walls (if any) and the runs saved last time."""
    d = projects.path(slug)
    rel = projects.jload(d / "releve.json") if (d / "releve.json").exists() else None
    imp = projects.jload(d / "implantation.json") if (d / "implantation.json").exists() else {}
    runs, legacy = imp.get("runs"), False
    if imp and not runs and rel:
        runs, legacy = _runs_from_layout(imp, rel), True
    return {"walls": [{"name": w.get("name"), "length": w.get("length")} for w in rel.get("walls", [])] if rel else None,
            "runs": runs, "room": imp.get("room"), "legacy": legacy}


def _runs_from_layout(imp, rel):
    """A layout made with positions (by Claude, before the builder) as runs: modules in order with gaps, start fixed at 0."""
    names = [w.get("name") for w in rel.get("walls", [])]

    def wall_name(ref):
        return names[ref] if isinstance(ref, int) and 0 <= ref < len(names) else str(ref)

    lines = {}
    for c in imp.get("cabinets") or []:
        s = dict(c.get("spec") or {})
        item = {k: v for k, v in s.items() if k in ("type", "width", "name", "fronts", "front_count", "shelves", "height", "depth")}
        if "z" in c:
            item["z"] = c["z"]
        lines.setdefault((wall_name(c["wall"]), "wall" if s.get("type") == "wall" else "base"), []).append((float(c["from"]), item))
    for a in imp.get("appliances") or []:
        item = {"type": "appliance", "width": a["width"], "label": a.get("label"), "height": a.get("height", 850), "depth": a.get("depth", 600)}
        if a.get("z"):
            item["z"] = a["z"]
        lines.setdefault((wall_name(a["wall"]), "base"), []).append((float(a["from"]), item))
    order = []
    for (w, _) in lines:
        if w not in order:
            order.append(w)
    runs = []
    for w in order:
        run = {"wall": w, "start": 0, "base": [], "wall_units": []}
        for line, key in (("base", "base"), ("wall", "wall_units")):
            x = 0.0
            for frm, item in sorted(lines.get((w, line), []), key=lambda t: t[0]):
                if frm > x + 0.5:
                    run[key].append({"type": "gap", "width": round(frm - x, 1)})
                run[key].append(item)
                x = frm + float(item["width"])
        runs.append(run)
    return runs


@app.post("/api/projects/{slug}/kitchen")
def post_kitchen(slug: str, body: dict = Body(...)):
    """dry_run -> plan geometry + free space; otherwise saves the layout (cabinet list, plan DXF) and with draw, SketchUp."""
    projects.path(slug)
    args = {"project": slug, "runs": body.get("runs") or []}
    if body.get("room"):
        args["room"] = body["room"]
    if body.get("dry_run"):
        args["dry_run"] = True
        return mcp_client.call_json("kitchen_layout", args, timeout=30)
    if any(j["slug"] == slug and j["queue"] == "claude" and j["status"] in ACTIVE for j in jobs.list(slug, 10)):
        raise HTTPException(409, "Claude travaille sur ce projet : attendez la fin de sa demande")
    args["draw"] = bool(body.get("draw"))
    text = mcp_client.call("kitchen_layout", args, projects.dxf_dir(slug), timeout=600 if args["draw"] else 60)
    return {"text": text, "project": projects.detail(slug)}


def _cabinet(slug, i):
    P = projects.load(slug)
    cabs = P.get("cabinets") or []
    if not 0 <= i < len(cabs):
        raise HTTPException(404, "meuble introuvable")
    return P, cabs[i]


@app.post("/api/projects/{slug}/cabinets/{i}/draw")
def draw(slug: str, i: int):
    P, c = _cabinet(slug, i)
    try:                                   # drawing again replaces the cabinet instead of adding a copy
        mcp_client.call("sketchup_delete_cabinet", {"name": c["spec"]["name"]}, timeout=30)
    except mcp_client.ToolError:
        pass                               # not in the model yet
    text = mcp_client.call("sketchup_create_cabinet", {"cabinet": c["spec"], "position": c["position"]},
                           projects.dxf_dir(slug), timeout=60)
    c["drawn"] = True
    projects.save(slug, P)
    return {"text": text, "project": projects.detail(slug)}


@app.post("/api/projects/{slug}/cabinets/{i}/dxf")
def dxf(slug: str, i: int, body: dict = Body(default={})):
    _, c = _cabinet(slug, i)
    text = mcp_client.call("cad_generate_dxf", {"cabinet": c["spec"], "split": bool(body.get("split"))},
                           projects.dxf_dir(slug))
    return {"text": text, "project": projects.detail(slug)}


@app.post("/api/projects/{slug}/ask")
def ask(slug: str, body: dict = Body(...)):
    projects.path(slug)
    prompt = (body.get("prompt") or "").strip()
    if not prompt:
        raise HTTPException(422, "écrivez votre demande")
    if len(prompt) > 8000:
        raise HTTPException(422, "demande trop longue")
    title = "Claude : " + (prompt[:60] + ("…" if len(prompt) > 60 else ""))
    jid = jobs.add(slug, "claude", "ask", title, {"type": "claude", "prompt": prompt})
    return {"jobs": [public(jobs.get(jid))]}


PHOTO_TYPES = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif"}


@app.post("/api/kitchen")
def new_kitchen(body: dict = Body(...)):
    """A new project from a kitchen description and photos: the photos go to <project>\\Photos, then Claude
    reads them, designs the cabinets and draws them in SketchUp through the connector."""
    import base64
    prompt = (body.get("prompt") or "").strip()
    if not prompt:
        raise HTTPException(422, "décrivez la cuisine")
    if len(prompt) > 8000:
        raise HTTPException(422, "description trop longue")
    photos = body.get("photos") or []
    if not isinstance(photos, list) or len(photos) > 10:
        raise HTTPException(422, "10 photos au maximum")
    decoded = []
    for i, ph in enumerate(photos):
        ext = PHOTO_TYPES.get((ph or {}).get("type"))
        if not ext:
            raise HTTPException(422, f"photo {i + 1} : JPEG, PNG, WebP ou GIF uniquement")
        try:
            data = base64.b64decode(ph.get("data") or "", validate=True)
        except ValueError:
            raise HTTPException(422, f"photo {i + 1} illisible")
        if not data or len(data) > 15 * 1024 * 1024:
            raise HTTPException(422, f"photo {i + 1} : vide ou plus de 15 Mo")
        decoded.append((ext, data))
    name = (body.get("name") or "").strip() or prompt.splitlines()[0][:60]
    slug = projects.create(name, body.get("client"), prompt)
    d = projects.path(slug) / "Photos"
    d.mkdir(exist_ok=True)
    paths = []
    for i, (ext, data) in enumerate(decoded, 1):
        p = d / f"photo-{i:02d}{ext}"
        p.write_bytes(data)
        paths.append(str(p))
    if settings.runner() == "desktop":          # the conversation happens in Claude Desktop (Atet Connect)
        return {"slug": slug, "jobs": [], "photos": paths}
    request = prompt + "\n\nConçois les meubles de cette cuisine, dessine-les dans SketchUp, enregistre-les dans projet.json et prépare leurs DXF."
    title = "Claude : nouvelle cuisine " + name[:40]
    jid = jobs.add(slug, "claude", "ask", title, {"type": "claude", "prompt": request, "photos": paths})
    return {"slug": slug, "jobs": [public(jobs.get(jid))]}


RELEVE_REQUEST = """Refais le relevé de la pièce à partir des images jointes (photos de la pièce, images tirées de vidéos, \
ou photo du relevé papier / d'un croquis), puis dessine-le proprement en 2D.

1. Ouvre chaque image avec Read. Les images « video-… » se suivent dans l'ordre du film : sers-t'en pour faire le tour de la pièce.
2. Retrouve les murs dans l'ordre, en tournant dans le sens des aiguilles d'une montre vu de dessus (Face 1, Face 2, …), \
et pour chaque mur : longueur intérieure, hauteur sous plafond, ouvertures (fenêtres, portes, passages : position depuis \
l'extrémité GAUCHE du mur vue de l'intérieur, largeur, allège, hauteur) et points techniques (gaz, eau, évacuation, prises, \
hotte, radiateur, compteur, poteau). Un mur qui tourne à gauche (pièce en L, décroché) a turn = "left".
3. Les cotes écrites (relevé papier, mètre visible, notes ci-dessous) sont la vérité : garde-les telles quelles. \
Sinon, estime à partir de repères connus (porte 2040 × 830, carrelage 600 ou 450, meuble bas 600 de large / 720 + plinthe, \
prise à 300 ou 1100, plan de travail à 900, brique 220…) et mets uncertain: true sur toute valeur estimée.
4. Vérifie que la pièce se referme (côtés opposés cohérents) et explique les écarts.
5. Enregistre le relevé avec sketchup_create_room (avec le projet ; il est gardé même si SketchUp est fermé), \
puis écris le plan 2D de l'existant avec cad_existing_plans.
6. Termine par un tableau court des murs (longueur, ouvertures, points) en signalant ce qu'il faut mesurer sur place."""

VIDEO_FRAME = re.compile(r"^video-\d{2}-\d{3}$")


@app.post("/api/projects/{slug}/releve-media")
def releve_media(slug: str, body: dict = Body(...)):
    """Photos of the room / frames taken from its videos (the app extracts them) / a photo of the paper relevé:
    saved in <project>\\Photos\\Releve-<date>, then Claude rebuilds the relevé and its 2D plan from them."""
    import base64
    projects.path(slug)
    images = body.get("images") or []
    if not isinstance(images, list) or not images:
        raise HTTPException(422, "ajoutez au moins une photo ou une vidéo")
    if len(images) > 40:
        raise HTTPException(422, "40 images au maximum (photos + images des vidéos)")
    note = (body.get("note") or "").strip()[:4000]
    d = projects.path(slug) / "Photos" / time.strftime("Releve-%Y%m%d-%H%M%S")
    d.mkdir(parents=True, exist_ok=True)
    paths = []
    for i, im in enumerate(images, 1):
        ext = PHOTO_TYPES.get((im or {}).get("type"))
        if not ext:
            raise HTTPException(422, f"image {i} : JPEG, PNG, WebP ou GIF uniquement")
        try:
            data = base64.b64decode(im.get("data") or "", validate=True)
        except ValueError:
            raise HTTPException(422, f"image {i} illisible")
        if not data or len(data) > 15 * 1024 * 1024:
            raise HTTPException(422, f"image {i} : vide ou plus de 15 Mo")
        stem = str(im.get("name") or "")
        stem = stem if VIDEO_FRAME.match(stem) else f"photo-{i:02d}"
        p = d / f"{stem}{ext}"
        p.write_bytes(data)
        paths.append(str(p))
    if settings.runner() == "desktop":
        return {"jobs": [], "folder": str(d), "photos": paths}
    request = RELEVE_REQUEST + (f"\n\nNotes de l'atelier (cotes prises sur place) :\n{note}" if note else "")
    jid = jobs.add(slug, "claude", "ask", f"Claude : relevé depuis {len(paths)} image(s)",
                   {"type": "claude", "prompt": request, "photos": paths})
    return {"jobs": [public(jobs.get(jid))], "folder": str(d), "photos": paths}


@app.get("/api/sketchup/cabinets")
def sketchup_cabinets():
    return mcp_client.call_json("sketchup_list_cabinets", timeout=20)


# ------------------------------------------------------------------ layers and machine

@app.post("/api/layers/check")
def check_layers(body: dict = Body(...)):
    p = body.get("path") or ""
    if not Path(p).is_absolute():
        raise HTTPException(422, "donnez le chemin complet du fichier DXF")
    return mcp_client.call_json("cad_check_layers", {"path": p})


@app.get("/api/dxf")
def dxf_view(path: str):
    from . import dxfview
    try:
        return dxfview.read(path)
    except (ValueError, OSError) as e:
        raise HTTPException(422, str(e))


@app.post("/api/dxf/rename-layer")
def dxf_rename(body: dict = Body(...)):
    from . import dxfview
    try:
        n = dxfview.rename_layer(body.get("path") or "", body.get("from") or "", body.get("to") or "")
        return {"renamed": n, "view": dxfview.read(body["path"])}
    except (ValueError, OSError) as e:
        raise HTTPException(422, str(e))


@app.post("/api/open")
def open_file(body: dict = Body(...)):
    from . import dxfview
    try:
        dxfview.open_external(body.get("path") or "")
    except (ValueError, OSError) as e:
        raise HTTPException(422, f"ouverture impossible : {e}")
    return {"ok": True}


@app.get("/api/machine/programs")
def machine_programs(folder: str = ""):
    if folder and not Path(folder).is_absolute():
        raise HTTPException(422, "chemin de dossier invalide")
    r = mcp_client.call_json("machine_list_programs", {"folder": folder} if folder else {})
    return r if isinstance(r, list) else []


@app.post("/api/machine/send")
def machine_send(body: dict = Body(...)):
    p = body.get("path") or ""
    if not Path(p).is_absolute():
        raise HTTPException(422, "donnez le chemin complet du programme")
    return {"text": mcp_client.call("machine_send_program", {"path": p, "overwrite": bool(body.get("overwrite"))})}


@app.post("/api/projects/{slug}/cam-send")
def cam_send(slug: str, body: dict = Body(default={})):
    """The latest GO PROD (CSV + per-part DXF) into Base CAD's Exports, where 2020 CAM imports from."""
    projects.path(slug)
    try:
        return {"text": mcp_client.call("cam_send", {"project": slug, "overwrite": bool(body.get("overwrite"))}, timeout=120)}
    except mcp_client.ToolError as e:
        if "EXISTE :" in str(e):
            raise HTTPException(409, str(e))   # the UI asks before sending again with overwrite
        raise


def _first_pdf(text):
    """The PDF path a dossier tool reports on its first line ("<title> : <path>.pdf"), or None."""
    first = (text or "").strip().splitlines()[0] if (text or "").strip() else ""
    m = re.match(r"^[^:]*:\s*(.+?)\s*$", first)
    return m.group(1) if m and m.group(1).lower().endswith(".pdf") else None


@app.post("/api/projects/{slug}/validation")
def validation(slug: str):
    """Client validation dossier (step 5): recap, plan, elevations, composition and signature page into the Validation folder.
    Uses the recap saved in validation.json; fields not filled in print as « à compléter »."""
    projects.path(slug)
    text = mcp_client.call("validation_dossier", {"project": slug}, timeout=300)
    return {"text": text, "pdf": _first_pdf(text)}


@app.post("/api/projects/{slug}/go-prod")
def go_prod(slug: str):
    """GO PROD (step 6): cut list, consumption, assembly drawings and per-part DXF into the project's Production folder."""
    projects.path(slug)
    text = mcp_client.call("production_dossier", {"project": slug}, timeout=300)
    return {"text": text, "pdf": _first_pdf(text)}


# ------------------------------------------------------------------ 2020 library

@app.get("/api/library/status")
def library_status():
    return mcp_client.call_json("library_2020_status", timeout=30)


@app.post("/api/library/refresh")
def library_refresh():
    return {"text": mcp_client.call("library_2020_import", timeout=300)}


@app.post("/api/library/check-jobs")
def library_check_jobs(body: dict = Body(default={})):
    limit = body.get("limit")
    if limit is not None and not (isinstance(limit, int) and 1 <= limit <= 50):
        raise HTTPException(422, "nombre de chantiers invalide (1 à 50)")
    return {"text": mcp_client.call("cam_check_jobs", {"limit": limit} if limit else {}, timeout=300)}


# ------------------------------------------------------------------ jobs

@app.get("/api/jobs")
def list_jobs(slug: str | None = None, limit: int = 60):
    return [public(j) for j in jobs.list(slug, limit)]


@app.get("/api/jobs/{jid}")
def get_job(jid: int):
    j = jobs.get(jid)
    if not j:
        raise HTTPException(404, "tâche introuvable")
    return public(j)


@app.post("/api/jobs/{jid}/cancel")
def cancel_job(jid: int):
    if not jobs.cancel(jid):
        raise HTTPException(409, "cette tâche n'est ni en attente ni en cours")
    return public(jobs.get(jid))


@app.get("/api/jobs/{jid}/logs")
def job_logs(jid: int, after: int = 0):
    return jobs.logs(jid, after)


@app.get("/api/jobs/{jid}/stream")
async def job_stream(jid: int, request: Request, after: int = 0):
    if not jobs.get(jid):
        raise HTTPException(404, "tâche introuvable")

    async def gen():
        seq, last = after, None
        while True:
            if await request.is_disconnected():
                return
            rows = await asyncio.to_thread(jobs.logs, jid, seq)
            for r in rows:
                seq = r["seq"]
                yield f"id: {seq}\ndata: {json.dumps(r, ensure_ascii=False)}\n\n"
            j = await asyncio.to_thread(jobs.get, jid)
            st = (j["status"], j["progress"], j["eta_s"])
            if st != last:
                last = st
                yield f"event: status\ndata: {json.dumps(public(j), ensure_ascii=False)}\n\n"
            if j["status"] not in ACTIVE and not rows:
                yield "event: end\ndata: {}\n\n"
                return
            await asyncio.sleep(0.3 if rows else 0.6)

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# ------------------------------------------------------------------ the built UI

if Path(config.DIST).exists():
    app.mount("/", StaticFiles(directory=str(config.DIST), html=True), name="ui")
else:
    @app.get("/")
    def no_ui():
        return JSONResponse({"detail": f"l'interface n'est pas construite : npm run build dans desktop/ ({config.DIST})"},
                            status_code=503)
