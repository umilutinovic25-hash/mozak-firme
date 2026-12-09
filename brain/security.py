"""Request guards for the HTTP API.

- Host allow-list (DNS rebinding: a hostile page that rebinds its name to 127.0.0.1 is refused).
- Foreign Origin and non-JSON bodies are refused before any handler runs (CORS blocks reading, not executing).
- Optional tokens: MOZAK_TOKENI="token:uloga[:Ime Prezime],..." (or MOZAK_TOKENI_FAJL, re-read on change) binds the
  role, and with a personal token the person, to the token; the client can no longer choose either.
  Without tokens the app runs in demo mode (role switcher) and says so in /api/info.
- A cap on concurrent model calls; the surplus gets 503 + Retry-After with zero model calls.
- Security headers with an enforcing CSP on every response.
"""
from __future__ import annotations

import hmac
import ipaddress
import json
import logging
import os
import threading
import time
import uuid
from datetime import datetime

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from . import db
from . import sources as src

CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; "
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; worker-src 'self'; manifest-src 'self'"
)
MODEL_PATHS = ("/api/pitaj", "/api/nacrt", "/api/sastanak", "/api/brifing", "/api/prevedi", "/api/proveri-tekst", "/api/slika",
               "/api/pojednostavi", "/api/skeniraj", "/api/praznine/nacrt")


class Tokens(dict):
    """token -> role, plus token -> person (`names`). Optionally backed by a file that is re-read when it changes,
    so a token is added or revoked without a restart. A broken file keeps the previous tokens (logged)."""

    def __init__(self, roles=None, names=None, path: str | None = None, extra: "Tokens | None" = None):
        super().__init__(roles or {})
        self.names: dict[str, str] = dict(names or {})
        self.path, self._seen, self._extra, self._lock = path, _NEVER, extra, threading.RLock()

    def snapshot(self) -> tuple[dict[str, str], dict[str, str]]:
        with self._lock:
            return dict(self), dict(self.names)

    @classmethod
    def from_file(cls, path: str, extra: "Tokens | None" = None) -> "Tokens":
        t = cls(path=path, extra=extra)
        t.refresh(strict=True)
        return t

    def refresh(self, strict: bool = False) -> None:
        if not self.path:
            return
        sig = None
        try:
            st = os.stat(self.path)
            # inode and size too: editors save by renaming a new file over the old one, sometimes within one tick
            sig = (st.st_mtime_ns, st.st_size, st.st_ino)
            if sig == self._seen:
                return
            with open(self.path, encoding="utf-8") as f:
                lines = [x.split("#", 1)[0].strip() for x in f]
            fresh = parse_tokens(",".join(x for x in lines if x))
        except (OSError, ValueError) as e:
            if strict:
                raise ValueError(f"MOZAK_TOKENI_FAJL: {e}") from e
            if sig != self._seen:  # once per change, not on every request
                logging.getLogger("mozak").error("tokeni nisu ponovo učitani, važe prethodni: %s", e)
            self._seen = sig
            return
        base = self._extra or Tokens()
        roles, names = {**base, **fresh}, {**base.names, **fresh.names}  # built first, swapped in under the lock
        with self._lock:
            self.clear()
            self.update(roles)
            self.names = names
            self._seen = sig


_NEVER = object()  # no read attempted yet: the first failure, even a missing file, is always logged


def auth_required(tokens) -> bool:
    """Tokens are configured: from the configuration, never from how many are loaded right now. An emptied tokens
    file locks everyone out; it must not drop the app into demo mode (role switcher, no sign-in)."""
    return bool(tokens) or bool(getattr(tokens, "path", None))


def parse_tokens(spec: str | None) -> Tokens:
    """"token:uloga" or "token:uloga:Ime Prezime", comma separated."""
    roles, names = {}, {}
    for part in (spec or "").split(","):
        if ":" not in part:
            continue
        bits = [x.strip() for x in part.split(":")]
        if len(bits) >= 3 and bits[-2] in src.ROLES:  # token:uloga:ime
            tok, role, name = ":".join(bits[:-2]), bits[-2], " ".join(bits[-1].split())
            if len(name) < 3:
                raise ValueError("Ime uz token mora imati bar 3 znaka")
            names[tok] = name
        else:
            tok, role = ":".join(bits[:-1]), bits[-1]
        if len(tok) < 16:
            raise ValueError("Token mora imati bar 16 znakova")
        if role not in src.ROLES:
            raise ValueError(f"Nepoznata uloga u MOZAK_TOKENI: {role}")
        roles[tok] = role
    return Tokens(roles, names)


def who_for_token(tokens: dict[str, str], presented: str | None) -> tuple[str | None, str | None]:
    """(role, person) for a presented token; person is None for a shared role token."""
    if not presented:
        return None, None
    roles, names = tokens.snapshot() if hasattr(tokens, "snapshot") else (dict(tokens), {})
    for tok, role in roles.items():
        if hmac.compare_digest(tok.encode(), presented.encode()):
            return role, names.get(tok)
    return None, None


def role_for_token(tokens: dict[str, str], presented: str | None) -> str | None:
    return who_for_token(tokens, presented)[0]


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


ACTIONS = {
    "/api/pitaj": "pitanje", "/api/brifing": "brifing", "/api/nacrt": "nacrt", "/api/sastanak": "sastanak",
    "/api/izvori": "izvori", "/api/praznine": "praznine", "/api/praznine/eval": "praznine_eval",
    "/api/praznine/odgovor": "odgovor_na_prazninu", "/api/izvestaj": "izvestaj", "/api/osvezi": "osvezi",
    "/api/info": "info", "/api/metrika": "metrika", "/api/zdravlje": "zdravlje", "/api/pristup": "dnevnik_pristupa", "/api/dokument": "dodaj_dokument", "/api/crm/zadatak": "crm_zadatak",
    "/api/trazi": "trazi", "/api/uporedi": "uporedi", "/api/vremenska-linija": "vremenska_linija", "/api/projekti": "projekti",
    "/api/graf": "graf", "/api/uvod": "uvod", "/api/toplotna": "toplotna_mapa", "/api/proveri-tekst": "proveri_tekst",
    "/api/prevedi": "prevedi", "/api/zahtev-pristupa": "zahtev_pristupa", "/api/slika": "slika_u_tekst",
    "/api/pojednostavi": "pojednostavi", "/api/sazeci": "sazeci", "/api/kontradikcije": "kontradikcije", "/api/recnik": "recnik",
    "/api/mejl": "uvoz_mejla", "/api/skeniraj": "skeniraj", "/api/praznine/nacrt": "nacrt_praznine", "/api/razgovor": "podeli_razgovor",
    "/api/plan": "nedeljni_plan", "/api/odluke": "odluke",
}
PREFIX_ACTIONS = (("/api/procitao/", "potvrda_citanja"), ("/api/procitano/", "ko_je_procitao"), ("/api/verzije/", "verzije"),
                  ("/api/razgovor/", "otvori_razgovor"))
REASONS = {401: "bez_tokena", 403: "zabranjeno", 404: "ne_postoji", 415: "pogresan_format", 421: "nepoznat_host",
           422: "neispravan_zahtev", 400: "neispravan_zahtev", 409: "vec_postoji", 413: "prevelik", 429: "previse_zahteva", 503: "zauzeto"}


class AuditLog:
    """Append-only access log with a closed field set: never bodies, questions, tokens or free text
    from the client. Allowed and refused requests are both recorded."""

    def __init__(self, path: str | None):
        self.path = path
        self._t = db.JsonTable(path) if path else None  # rows in data/mozak.db (table pristup)

    def write(self, *, action: str, role: str | None, status: int, request_id: str, user: str | None = None) -> None:
        if not self.path:
            return
        row = {
            "vreme": datetime.now().isoformat(timespec="seconds"),
            "zahtev": request_id,
            "akcija": action,
            "uloga": role if role in src.ROLES else None,
            "korisnik": user,  # from a personal token only, never from client text
            "ishod": "ok" if status < 400 else "odbijeno",
            "razlog": None if status < 400 else REASONS.get(status, "greska"),
            "status": status,
        }
        self._t.append(row)

    def tail(self, n: int = 200) -> list[dict]:
        return self.query(limit=n)

    def query(self, limit: int = 200, akcija: str | None = None, ishod: str | None = None, za: str | None = None,
              od: str | None = None, do: str | None = None) -> list[dict]:
        """Newest first. Filters: action, outcome (ok/odbijeno), role, and an inclusive date range (YYYY-MM-DD)."""
        if not self._t:
            return []
        out = []
        if True:
            for r in reversed(self._t.rows()):
                day = r["vreme"][:10]
                if (akcija and r["akcija"] != akcija) or (ishod and r["ishod"] != ishod) or (za and r["uloga"] != za) \
                        or (od and day < od) or (do and day > do):
                    continue
                out.append(r)
                if len(out) >= limit:
                    break
        return out


CSV_COLUMNS = ("vreme", "zahtev", "akcija", "uloga", "korisnik", "ishod", "razlog", "status")


def csv_safe(value) -> str:
    """Spreadsheet formula injection: a cell that starts with = + - @ is read as a formula, so it gets a quote."""
    text = "" if value is None else str(value)
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


def audit_csv(rows: list[dict]) -> str:
    import csv
    import io

    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(CSV_COLUMNS)
    for r in rows:
        w.writerow([csv_safe(r.get(c)) for c in CSV_COLUMNS])
    return buf.getvalue()


IMAGE_LIMIT = 6 * 1024 * 1024  # photo for OCR: smaller than a document
SCAN_LIMIT = 40 * 1024 * 1024  # up to 12 phone photos in one scan
UPLOAD_LIMIT = 11 * 1024 * 1024  # a bit above the 10 MB document cap: refused on Content-Length before the body is read
ACCESS_LOG = logging.getLogger("mozak.access")


class RateLimit:
    """Sliding one-minute window per client; the concurrency cap alone lets one client take every slot."""

    def __init__(self, per_minute: int, clock=time.monotonic, max_keys: int = 5000):
        if not isinstance(per_minute, int) or per_minute < 1:
            raise ValueError("MOZAK_LIMIT_MINUT mora biti ceo broj >= 1")
        self.per_minute, self.clock, self.max_keys = per_minute, clock, max_keys
        self.overflow_limit = per_minute * 10  # shared by every newcomer while the table is full of active clients
        self._hits, self._lock = {}, threading.Lock()

    def allow(self, key: str) -> bool:
        now = self.clock()
        with self._lock:
            if key not in self._hits and len(self._hits) >= self.max_keys:
                self._hits = {k: v for k, v in self._hits.items() if v and now - v[-1] < 60}  # drop only idle clients
                if len(self._hits) >= self.max_keys:
                    # full of active clients: active histories stay untouched; newcomers share one limited bucket
                    key, limit = "__overflow__", self.overflow_limit
                else:
                    limit = self.per_minute
            else:
                limit = self.overflow_limit if key == "__overflow__" else self.per_minute
            q = [t for t in self._hits.get(key, []) if now - t < 60]
            ok = len(q) < limit
            if ok:
                q.append(now)
            self._hits[key] = q
            return ok


def client_key(host: str) -> str:
    """Rate-limit bucket for an address: IPv6 clients rotate freely inside their /64, so they share one bucket."""
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return host
    return str(ipaddress.ip_network(f"{ip}/64", strict=False)) if ip.version == 6 else host


class Metrics:
    """Counters in Prometheus text format: request count by status, time total and slowest."""

    def __init__(self):
        self.by_status: dict[int, int] = {}
        self.seconds, self.slowest, self.count = 0.0, 0.0, 0
        self._lock = threading.Lock()

    def observe(self, status: int, seconds: float) -> None:
        with self._lock:
            self.by_status[status] = self.by_status.get(status, 0) + 1
            self.count += 1
            self.seconds += seconds
            self.slowest = max(self.slowest, seconds)

    def summary(self) -> dict:
        with self._lock:
            n = self.count
            refused = sum(v for k, v in self.by_status.items() if k in (401, 403, 413, 421, 429))
            return {"zahteva": n, "po_statusu": {str(k): v for k, v in sorted(self.by_status.items())},
                    "greske_servera": sum(v for k, v in self.by_status.items() if k >= 500), "odbijeno": refused,
                    "udeo_odbijenih": round(refused / n, 3) if n else 0.0,
                    "prosek_ms": round(self.seconds / n * 1000, 1) if n else 0.0, "najduze_ms": round(self.slowest * 1000, 1)}

    def render(self) -> str:
        with self._lock:
            lines = ["# TYPE mozak_zahtevi_ukupno counter"]
            lines += [f'mozak_zahtevi_ukupno{{status="{k}"}} {v}' for k, v in sorted(self.by_status.items())]
            lines += ["# TYPE mozak_trajanje_sekundi_zbir counter", f"mozak_trajanje_sekundi_zbir {self.seconds:.3f}",
                      "# TYPE mozak_trajanje_sekundi_najduze gauge", f"mozak_trajanje_sekundi_najduze {self.slowest:.3f}"]
        return "\n".join(lines) + "\n"


EVAL_KEY_MIN = 16


def check_eval_key(key: str | None) -> str | None:
    """MOZAK_EVAL_KLJUC: empty/unset = eval traffic is not recognised at all (the safe default)."""
    key = (key or "").strip() or None
    if key and len(key) < EVAL_KEY_MIN:
        raise ValueError(f"MOZAK_EVAL_KLJUC mora imati bar {EVAL_KEY_MIN} znakova")
    return key


def is_eval_request(request: Request, key: str | None) -> bool:
    """X-Mozak-Eval is client-controlled, so it only counts when it carries the server's secret key.
    Without a configured key nothing is eval traffic, so the header can never hide a question or an access."""
    sent = request.headers.get("x-mozak-eval")
    return bool(key and sent is not None and hmac.compare_digest(sent.encode(), key.encode()))


class Guard(BaseHTTPMiddleware):
    def __init__(self, app, hosts: set[str], tokens: dict[str, str], admission: Admission, audit: AuditLog | None = None,
                 eval_key: str | None = None, rate: RateLimit | None = None, metrics: Metrics | None = None):
        super().__init__(app)
        self.hosts, self.tokens, self.admission = hosts, tokens, admission
        self.auth = auth_required(tokens)  # fixed at start: fail closed when a tokens file is emptied later
        self.rate, self.metrics = rate, metrics or Metrics()
        self.audit = audit or AuditLog(None)
        self.eval_key = check_eval_key(eval_key)

    async def dispatch(self, request: Request, call_next):
        t0 = time.monotonic()
        request.state.is_eval = is_eval_request(request, self.eval_key)
        response = await self._dispatch(request, call_next)
        path, rid = request.url.path, request.state.request_id
        response.headers["X-Request-Id"] = rid
        if request.headers.get("x-forwarded-proto") == "https":
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000")
        self.metrics.observe(response.status_code, time.monotonic() - t0)
        if path.startswith("/api/"):
            action = ("eval_" if request.state.is_eval else "") + (ACTIONS.get(path) or next((a for pre, a in PREFIX_ACTIONS if path.startswith(pre)), None) or ("ocena" if path.startswith("/api/ocena/") else "izmena_izvora" if path.startswith("/api/izvor/") else "tekst_izvora" if path.startswith("/api/tekst/") else "projekat" if path.startswith("/api/projekat/") else "nepoznato"))
            role = getattr(request.state, "token_role", None) or request.query_params.get("uloga") or getattr(request.state, "body_role", None)
            self.audit.write(action=action, role=role, status=response.status_code, request_id=rid,
                             user=getattr(request.state, "token_user", None))
            # same closed field set as the audit file: never the question, body, token or any client text
            ACCESS_LOG.info(json.dumps({"zahtev": rid, "akcija": action, "uloga": role if role in src.ROLES else None,
                                        "status": response.status_code, "ms": round((time.monotonic() - t0) * 1000)}))
        return response

    async def _dispatch(self, request: Request, call_next):
        request.state.request_id = uuid.uuid4().hex[:12]
        host = request.headers.get("host", "")
        if host not in self.hosts:
            return self._deny(request, 421, "Nepoznat host")
        origin = request.headers.get("origin")
        if origin and origin.split("://", 1)[-1] not in self.hosts:
            return self._deny(request, 403, "Zahtev sa drugog sajta nije dozvoljen")
        if request.method == "POST" and request.url.path.startswith("/api/") and request.url.path != "/api/osvezi":
            expected = "multipart/form-data" if request.url.path in ("/api/dokument", "/api/slika", "/api/mejl", "/api/skeniraj") else "application/json"
            if request.headers.get("content-type", "").split(";")[0].strip() != expected:
                return self._deny(request, 415, f"Telo zahteva mora biti {expected}")
        presented = (request.headers.get("authorization") or "").removeprefix("Bearer ").strip() or None
        if self.auth and request.url.path.startswith("/api/"):
            if hasattr(self.tokens, "refresh"):
                self.tokens.refresh()  # file-backed tokens: revocation takes effect on the next request
            role, user = who_for_token(self.tokens, presented)
            if role is None:
                return self._deny(request, 401, "Potreban je token")
            request.state.token_role, request.state.token_user = role, user
        limit = {"/api/dokument": UPLOAD_LIMIT, "/api/slika": IMAGE_LIMIT, "/api/mejl": UPLOAD_LIMIT, "/api/skeniraj": SCAN_LIMIT}.get(request.url.path)
        if limit and request.headers.get("content-length", "0").isdigit() and int(request.headers["content-length"]) > limit:
            return self._deny(request, 413, "Fajl je prevelik")
        if self.rate and request.url.path in MODEL_PATHS and not request.state.is_eval \
                and not self.rate.allow(presented if self.auth else client_key(request.client.host if request.client else "?")):
            r = self._deny(request, 429, "Previše pitanja za kratko vreme, sačekaj minut")
            r.headers["Retry-After"] = "30"
            return r
        busy = request.url.path in MODEL_PATHS
        if busy and not self.admission.try_enter():
            r = self._deny(request, 503, "Model je zauzet, pokušaj ponovo za par sekundi")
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

    def _deny(self, request: Request, code: int, msg: str) -> JSONResponse:
        r = JSONResponse({"detail": msg, "zahtev": request.state.request_id}, status_code=code)
        r.headers["Content-Security-Policy"] = CSP
        return r


def settings(port_hint: str | None = None) -> tuple[set[str], dict[str, str], Admission, RateLimit]:
    port = port_hint or os.getenv("MOZAK_PORT", "8010")
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    hosts |= {h.strip() for h in os.getenv("MOZAK_HOSTS", "").split(",") if h.strip()}
    raw = os.getenv("MOZAK_MAX_ISTOVREMENO", "2")
    try:
        limit = int(raw)
    except ValueError:
        raise ValueError("MOZAK_MAX_ISTOVREMENO mora biti ceo broj >= 1") from None
    try:
        per_minute = int(os.getenv("MOZAK_LIMIT_MINUT", "60"))
    except ValueError:
        raise ValueError("MOZAK_LIMIT_MINUT mora biti ceo broj >= 1") from None
    tokens = parse_tokens(os.getenv("MOZAK_TOKENI"))
    if os.getenv("MOZAK_TOKENI_FAJL"):  # one "token:uloga:Ime Prezime" per line, re-read when the file changes
        tokens = Tokens.from_file(os.getenv("MOZAK_TOKENI_FAJL"), extra=tokens)
    return hosts, tokens, Admission(limit), RateLimit(per_minute)
