"""One secret per launch. AtetStudio.exe reads it from the engine's first stdout line and opens the window on
/boot/<token>, which sets an HttpOnly cookie; every /api and /media request needs that cookie (or the token as a
bearer header / `token` query, for scripts). This only stops other programs and web pages on the PC from using the
engine: there are no user accounts."""
import os
import secrets

from fastapi.responses import JSONResponse, RedirectResponse

from . import config

TOKEN = os.environ.get("ATET_TOKEN") or secrets.token_urlsafe(32)
COOKIE = "atet_session"


def boot_url():
    return f"http://{config.HOST}:{config.PORT}/boot/{TOKEN}"


def presented(request):
    c = request.cookies.get(COOKIE)
    if c:
        return c
    h = request.headers.get("authorization", "")
    if h.lower().startswith("bearer "):
        return h[7:].strip()
    return request.query_params.get("token")


def allowed(request):
    p = request.url.path
    if not config.AUTH or p == "/api/ping":
        return True
    if not (p.startswith("/api/") or p.startswith("/media/")):
        return True
    return secrets.compare_digest(presented(request) or "", TOKEN)


async def middleware(request, call_next):
    if not allowed(request):
        return JSONResponse({"detail": "non autorisé : ouvrez Atet Studio par son raccourci"}, status_code=401)
    return await call_next(request)


def boot_response(token):
    if not secrets.compare_digest(token or "", TOKEN):
        return JSONResponse({"detail": "lien de démarrage périmé : relancez Atet Studio"}, status_code=403)
    r = RedirectResponse("/", status_code=303)
    r.set_cookie(COOKIE, TOKEN, httponly=True, samesite="strict", path="/")
    return r
