"""Request guards for the HTTP API.

- Host allow-list (DNS rebinding: a hostile page that rebinds its name to 127.0.0.1 is refused).
- Foreign Origin and non-JSON bodies are refused before any handler runs (CORS blocks reading, not executing).
- Optional tokens: MOZAK_TOKENI="token:uloga,..." binds the role to the token; the client can no longer choose it.
  Without tokens the app runs in demo mode (role switcher) and says so in /api/info.
- A cap on concurrent model calls; the surplus gets 503 + Retry-After with zero model calls.
- Security headers with an enforcing CSP on every response.
"""
from __future__ import annotations

import hmac
import os
import threading

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from . import sources as src

CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; "
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
)
MODEL_PATHS = ("/api/pitaj", "/api/nacrt", "/api/sastanak", "/api/brifing")


def parse_tokens(spec: str | None) -> dict[str, str]:
    out = {}
    for part in (spec or "").split(","):
        if ":" in part:
            tok, role = (x.strip() for x in part.rsplit(":", 1))
            if len(tok) < 16:
                raise ValueError("Token mora imati bar 16 znakova")
            if role not in src.ROLES:
                raise ValueError(f"Nepoznata uloga u MOZAK_TOKENI: {role}")
            out[tok] = role
    return out


def role_for_token(tokens: dict[str, str], presented: str | None) -> str | None:
    if not presented:
        return None
    for tok, role in tokens.items():
        if hmac.compare_digest(tok.encode(), presented.encode()):
            return role
    return None


class Admission:
    """Counts model work in flight; refuses instead of queueing."""

    def __init__(self, limit: int):
        if not isinstance(limit, int) or limit < 1:
            raise ValueError("MOZAK_MAX_ISTOVREMENO mora biti ceo broj >= 1")
        self.limit, self.active, self._lock = limit, 0, threading.Lock()

    def try_enter(self) -> bool:
        with self._lock:
            if self.active >= self.limit:
                return False
            self.active += 1
            return True

    def leave(self) -> None:
        with self._lock:
            self.active = max(0, self.active - 1)


class Guard(BaseHTTPMiddleware):
    def __init__(self, app, hosts: set[str], tokens: dict[str, str], admission: Admission):
        super().__init__(app)
        self.hosts, self.tokens, self.admission = hosts, tokens, admission

    async def dispatch(self, request: Request, call_next):
        host = request.headers.get("host", "")
        if host not in self.hosts:
            return self._deny(421, "Nepoznat host")
        origin = request.headers.get("origin")
        if origin and origin.split("://", 1)[-1] not in self.hosts:
            return self._deny(403, "Zahtev sa drugog sajta nije dozvoljen")
        if request.method == "POST" and request.url.path.startswith("/api/") and request.url.path != "/api/osvezi":
            if request.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._deny(415, "Telo zahteva mora biti application/json")
        if self.tokens and request.url.path.startswith("/api/"):
            role = role_for_token(self.tokens, (request.headers.get("authorization") or "").removeprefix("Bearer ").strip() or None)
            if role is None:
                return self._deny(401, "Potreban je token")
            request.state.token_role = role
        busy = request.url.path in MODEL_PATHS
        if busy and not self.admission.try_enter():
            r = self._deny(503, "Model je zauzet, pokušaj ponovo za par sekundi")
            r.headers["Retry-After"] = "5"
            return r
        try:
            response = await call_next(request)
        except Exception:
            if busy:
                self.admission.leave()
            raise
        if busy:
            # streaming answers hold the slot until the stream ends (or the client disconnects)
            body = getattr(response, "body_iterator", None)
            if body is not None:
                async def release(it=body):
                    try:
                        async for chunk in it:
                            yield chunk
                    finally:
                        self.admission.leave()
                response.body_iterator = release()
            else:
                self.admission.leave()
        for k, v in {
            "Content-Security-Policy": CSP,
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "X-Frame-Options": "DENY",
            "Cache-Control": "no-store" if request.url.path.startswith("/api/") else "no-cache",
        }.items():
            response.headers.setdefault(k, v)
        return response

    @staticmethod
    def _deny(code: int, msg: str) -> JSONResponse:
        r = JSONResponse({"detail": msg}, status_code=code)
        r.headers["Content-Security-Policy"] = CSP
        return r


def settings(port_hint: str | None = None) -> tuple[set[str], dict[str, str], Admission]:
    port = port_hint or os.getenv("MOZAK_PORT", "8010")
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    hosts |= {h.strip() for h in os.getenv("MOZAK_HOSTS", "").split(",") if h.strip()}
    raw = os.getenv("MOZAK_MAX_ISTOVREMENO", "2")
    try:
        limit = int(raw)
    except ValueError:
        raise ValueError("MOZAK_MAX_ISTOVREMENO mora biti ceo broj >= 1") from None
    return hosts, parse_tokens(os.getenv("MOZAK_TOKENI")), Admission(limit)
