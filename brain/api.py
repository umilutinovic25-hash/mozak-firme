"""HTTP API + the static UI. Run: .venv/bin/uvicorn brain.api:app --port 8010"""
from __future__ import annotations

from typing import Annotated, Literal

import json
import logging
import os
from datetime import date, datetime

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
import httpx
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import briefing, core, drafts, extras, gaps, insights, meetings, otisak, report
from . import security
from . import sources as src
from .core import Brain, BrainRag, OllamaJson
from app.extract import ExtractionError, extract_pages  # DocuMind (PDF + OCR fallback)
from app.providers import make_providers  # DocuMind
from app.stores import NumpyStore

UPLOAD_TYPES = (".pdf", ".txt", ".md")
UPLOAD_MAX = 10 * 1024 * 1024
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CORPUS = os.getenv("MOZAK_CORPUS", os.path.join(ROOT, "corpus"))
DATA = os.getenv("MOZAK_DATA", os.path.join(ROOT, "data"))
# The demo company lives on a fixed day so the briefing always has something to show.
TODAY = os.getenv("MOZAK_DANAS", "2026-11-04")


def today() -> date:
    return date.today() if TODAY == "danas" else date.fromisoformat(TODAY)


class Turn(BaseModel):
    q: str
    a: str


class Pitanje(BaseModel):
    pitanje: str = Field(min_length=1, max_length=1000)
    uloga: str
    istorija: list[Turn] = []
    izvor: str | None = Field(default=None, max_length=40)  # ask only this document
    stil: Literal["kratko", "detaljno", "cinjenice"] | None = None  # "pokušaj ponovo" with another style
    izvori: list[Annotated[str, Field(max_length=40)]] = Field(default=[], max_length=10)  # @izvor: ask only these documents (always within the role)
    tip: Literal["dokument", "mejl", "kalendar", "crm", "sastanak"] | None = None  # filter before asking
    projekat: str | None = Field(default=None, pattern=r"^P-\d{3}$")  # project context


def scope_ids(pin: str | None, picked: list[str]) -> list[str] | None:
    """The documents one question may search. "Ask this document" and @izvor chips narrow together (intersection),
    so adding a chip never widens a pinned document. None = no narrowing by document."""
    if pin and picked:
        return [pin] if pin in picked else ["__none__"]
    return [pin] if pin else (picked or None)


# appended to the question the model sees; the log and "asked before" keep the employee's own words
STILOVI = {"kratko": " (Odgovori kratko, u jednoj ili dve rečenice.)",
           "detaljno": " (Odgovori detaljnije, sa svim koracima i rokovima iz izvora.)",
           "cinjenice": " (Navedi samo činjenice iz izvora, kao kratku listu, bez objašnjavanja.)"}


class Sastanak(BaseModel):
    transkript: str = Field(min_length=1, max_length=20000)
    pristup: list[str] = ["uprava", "kancelarija", "teren"]
    datum: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class Nacrt(BaseModel):
    mejl_id: str = Field(min_length=1, max_length=40)
    uloga: str


class CrmZadatak(BaseModel):
    projekat: str = Field(pattern=r"^P-\d{3}$")
    opis: str = Field(min_length=3, max_length=200)
    odgovoran: str = Field(min_length=2, max_length=80)
    rok: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    uloga: str | None = None


class Tekst(BaseModel):
    tekst: str = Field(min_length=1, max_length=6000)
    uloga: str | None = None
    jezik: str | None = None


class Potvrda(BaseModel):
    ime: str = Field(min_length=3, max_length=80)
    uloga: str | None = None


class Poruka(BaseModel):
    q: str = Field(max_length=1000)
    a: str = Field(max_length=6000)
    izvori: list[str] = []


class Razgovor(BaseModel):
    uloga: str | None = None
    poruke: list[Poruka] = Field(min_length=1, max_length=20)


class NacrtPraznine(BaseModel):
    pitanje: str = Field(min_length=3, max_length=300)


class ZahtevPristupa(BaseModel):
    pitanje: str = Field(min_length=3, max_length=300)
    uloga: str


class IzmenaIzvora(BaseModel):
    pristup: list[str] | None = None
    vlasnik: str | None = Field(default=None, min_length=2, max_length=80)
    proveriti_do: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    spolja: bool | None = None
    provereno: bool = False  # shortcut: reviewed today, next review in a year


class Ocena(BaseModel):
    ocena: int = Field(ge=-1, le=1)
    komentar: str | None = Field(default=None, max_length=500)


class OdgovorNaPrazninu(BaseModel):
    ids: list[str] = Field(min_length=1)
    naslov: str = Field(min_length=3, max_length=120)
    tekst: str = Field(min_length=10, max_length=5000)
    pristup: list[str] = ["uprava", "kancelarija", "teren"]
    vlasnik: str = Field(default="Marko Kovač", max_length=80)


def ollama_up() -> bool:
    try:
        return httpx.get(f"{core.OLLAMA_URL}/api/tags", timeout=2).status_code == 200
    except httpx.HTTPError:
        return False


def create_app(brain: Brain | None = None, log: gaps.QuestionLog | None = None, guard: tuple | None = None,
               eval_path: str | None = None, audit_path: str | None = None, eval_key: str | None = None,
               ready=None) -> FastAPI:
    hosts, tokens, admission, *rest = guard or security.settings()  # bad config fails before the slow index load
    log = log or gaps.QuestionLog(os.path.join(DATA, "pitanja.jsonl"))
    eval_path = eval_path or os.path.join(DATA, "eval-iz-dnevnika.json")  # data/: demo writes stay out of git
    if brain is None:
        emb, llm = make_providers()
        brain = Brain(BrainRag(emb, llm, store=NumpyStore(DATA)), CORPUS, OllamaJson())
        brain.load()
    rate = rest[0] if rest else None
    metrics = security.Metrics()
    if not security.ACCESS_LOG.handlers and not logging.getLogger().handlers:  # one JSON line per request on stderr
        h = logging.StreamHandler()
        h.setFormatter(logging.Formatter("%(message)s"))
        security.ACCESS_LOG.addHandler(h)
        security.ACCESS_LOG.setLevel(logging.INFO)
        security.ACCESS_LOG.propagate = False
    audit = security.AuditLog(audit_path if audit_path is not None else os.path.join(DATA, "pristup.jsonl"))
    code_print = otisak.current()  # what eval/run.py compares against the code on disk
    app = FastAPI(title="Mozak firme", docs_url=None, redoc_url=None, openapi_url=None)
    # eval traffic (not logged as employee questions) is recognised only with the secret key; unset = never
    key = security.check_eval_key(eval_key if eval_key is not None else os.getenv("MOZAK_EVAL_KLJUC"))  # fails at startup
    app.add_middleware(security.Guard, hosts=hosts, tokens=tokens, admission=admission, audit=audit, eval_key=key,
                       rate=rate, metrics=metrics)
    app.state.brain, app.state.admission = brain, admission
    reads = insights.ReadLog(os.path.join(DATA if audit_path is None else os.path.dirname(audit_path) or ".", "procitano.jsonl"))
    convos = insights.ConvoStore(os.path.join(DATA if audit_path is None else os.path.dirname(audit_path) or ".", "razgovori"))
    brand = insights.load_brand(os.getenv("MOZAK_BREND", os.path.join(ROOT, "config", "brend.json")), os.path.join(ROOT, "web"))

    def role_or_400(request: Request, uloga: str | None) -> str:
        bound = getattr(request.state, "token_role", None)
        if bound:  # with tokens the role comes from the token, never from the client
            return bound
        if uloga not in src.ROLES:
            raise HTTPException(400, f"Uloga mora biti jedna od: {', '.join(src.ROLES)}")
        request.state.body_role = uloga  # for the access log (enum-validated above)
        return uloga

    @app.get("/health")
    def health():
        return {"ok": True}

    @app.get("/ready")
    def ready_probe():
        ok = bool((ready or ollama_up)())
        return JSONResponse({"ok": ok}, status_code=200 if ok else 503)

    @app.get("/api/metrika")
    def metrika():
        return PlainTextResponse(metrics.render())

    @app.get("/api/zdravlje")
    def zdravlje(request: Request, uloga: str | None = None):
        management_only(request, uloga)
        return {**metrics.summary(), "indeks": brain.drift()}

    @app.get("/api/info")
    def info(request: Request):
        bound = getattr(request.state, "token_role", None)
        return {"firma": brand["firma"], "brend": brand, "danas": today().isoformat(), "uloge": src.ROLE_LABELS,
                "demo": not security.auth_required(tokens), "uloga_tokena": bound,
                "korisnik": getattr(request.state, "token_user", None), "otisak": code_print, **brain.stats()}

    @app.get("/api/izvori")
    def izvori(request: Request, uloga: str | None = None):
        return brain.visible_sources(role_or_400(request, uloga))

    @app.get("/api/cesta")
    def cesta(request: Request, uloga: str | None = None):
        return gaps.common(log.rows(), role_or_400(request, uloga))

    @app.post("/api/pitaj")
    def pitaj(request: Request, p: Pitanje):
        role = role_or_400(request, p.uloga)
        is_eval = request.state.is_eval
        earlier = None if is_eval else insights.asked_before(brain, log.rows(), p.pitanje, role, datetime.now())

        def sse():
            text = []
            try:
                for kind, payload in brain.ask(p.pitanje + STILOVI.get(p.stil or "", ""), role, [t.model_dump() for t in p.istorija], today=today(),
                                              only=scope_ids(p.izvor, p.izvori), tip=p.tip, projekat=p.projekat):
                    if kind == "token":
                        text.append(payload)
                    if kind == "done":
                        payload["predlozi"] = extras.followups(payload["sources"], payload["answered"])
                        payload["pouzdanost"] = insights.confidence("".join(text), payload, today())
                        payload["ranije"] = earlier
                        payload["samo_izvor"] = p.izvor
                    # eval traffic must not pose as employee questions; a style retry repeats a question already logged
                    if kind == "done" and not is_eval and not p.stil:
                        stamps = {s["doc"]: extras._stamp(brain.meta[s["doc_id"]]) for s in payload["sources"] if s["doc_id"] in brain.meta}
                        payload["pitanje_id"] = log.record(p.pitanje, role, payload["answered"], [s["doc"] for s in payload["sources"]],
                                                           stamps=stamps)
                    yield f"event: {kind}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"
            except Exception:  # model/embedding outage reaches the UI instead of a dead stream; details stay in the log
                logging.getLogger("mozak").exception("pitanje nije obrađeno (zahtev %s)", request.state.request_id)
                yield f'event: error\ndata: {json.dumps("Model trenutno ne odgovara. Pokušaj ponovo za par sekundi.", ensure_ascii=False)}\n\n'

        return StreamingResponse(sse(), media_type="text/event-stream")

    @app.get("/api/brifing")
    def brifing(request: Request, uloga: str | None = None):
        return briefing.build(brain, role_or_400(request, uloga), today())

    @app.post("/api/sastanak")
    def sastanak(s: Sastanak):
        try:
            return meetings.file_meeting(brain, s.transkript, s.pristup, today(), s.datum)
        except meetings.MeetingError as e:
            raise HTTPException(422, str(e))

    @app.post("/api/nacrt")
    def nacrt(request: Request, n: Nacrt):
        try:
            return drafts.draft(brain, n.mejl_id, role_or_400(request, n.uloga), today())
        except drafts.DraftError as e:
            raise HTTPException(404 if "ne postoji" in str(e) else 422, str(e))

    @app.post("/api/ocena/{qid}")
    def ocena(qid: str, o: Ocena):
        if o.ocena == 0 or not log.rate(qid, o.ocena, o.komentar):
            raise HTTPException(404, "Pitanje ne postoji")
        return {"ok": True}

    def management_only(request: Request, uloga: str | None):
        # In demo mode (no MOZAK_TOKENI) the role comes from the client; with tokens it comes from the token.
        if role_or_400(request, uloga) != "uprava":
            raise HTTPException(403, "Praznine u znanju vidi samo uprava")

    @app.get("/api/praznine")
    def praznine(request: Request, uloga: str | None = None):
        management_only(request, uloga)
        return gaps.report(log)

    @app.get("/api/praznine/eval")
    def praznine_eval(request: Request, uloga: str | None = None):
        management_only(request, uloga)
        return gaps.as_eval_cases(log)

    @app.post("/api/praznine/odgovor")
    def praznina_odgovor(request: Request, o: OdgovorNaPrazninu, uloga: str | None = None):
        management_only(request, uloga)
        path = meetings.write_faq(brain.corpus_dir, o.naslov, o.tekst, o.pristup, o.vlasnik, today())
        doc_id = brain.add(src.load_markdown(path, "dokument"))
        cases = gaps.cases_from_closed_gap(log, o.ids, o.naslov.strip(), o.tekst)
        added = gaps.append_cases(eval_path, cases)
        return {"doc_id": doc_id, "fajl": os.path.basename(path), "zatvoreno": log.close(o.ids), "eval_slucajeva": added}

    @app.get("/api/izvestaj")
    def izvestaj(request: Request, uloga: str | None = None, format: str = "json"):
        management_only(request, uloga)
        r = report.weekly(brain, log, today())
        if format == "md":
            return PlainTextResponse(report.to_markdown(r), media_type="text/markdown; charset=utf-8",
                                     headers={"Content-Disposition": f'attachment; filename="izvestaj-{r["do"]}.md"'})
        return r

    @app.get("/api/pristup")
    def pristup(request: Request, uloga: str | None = None, akcija: str | None = Query(None, max_length=40, pattern=r"^[a-z_]+$"),
                ishod: str | None = Query(None, pattern=r"^(ok|odbijeno)$"), za: str | None = Query(None, pattern=r"^(uprava|kancelarija|teren)$"),
                od: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"), do: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
                limit: int = Query(200, ge=1, le=5000), format: str = Query("json", pattern=r"^(json|csv)$")):
        management_only(request, uloga)
        rows = audit.query(limit, akcija, ishod, za, od, do)
        if format == "csv":
            return PlainTextResponse(security.audit_csv(rows), media_type="text/csv; charset=utf-8",
                                     headers={"Content-Disposition": 'attachment; filename="dnevnik-pristupa.csv"'})
        return rows

    def store_document(role: str, title: str, pages: list[str], roles: list[str], owner: str, review: str,
                       original: tuple[str, bytes] | None, public: bool) -> tuple[str, str, bool]:
        """Same title = new version: the old file goes to arhiva/ (keeping its own access), the new one takes its
        file name. If writing the new one fails, the old one is moved back."""
        import shutil

        same = insights.find_same_title(brain, title)
        if same and role != "uprava":
            # only management replaces a document (the index keys sources by title, so a second one would replace it too)
            raise HTTPException(409, "Dokument sa tim naslovom već postoji. Novu verziju dodaje uprava, ili izaberi drugi naslov.")
        archived = insights.archive_current(brain, same[1], datetime.now()) if same else None
        try:
            path = meetings.write_document(brain.corpus_dir, title, pages, roles, owner, review, original, today(), public,
                                           same[1].extra["fajl"] if archived else None)
        except Exception:
            if archived:
                shutil.move(archived, os.path.join(brain.corpus_dir, "dokumenti", same[1].extra["fajl"]))
            raise
        if not archived:
            return brain.add(src.load_markdown(path, "dokument")), path, False
        brain.load()  # the old version leaves the index; the new one takes its name
        doc_id = next((i for i, x in brain.meta.items() if x.tip == "dokument" and x.extra.get("fajl") == os.path.basename(path)), None)
        return doc_id or brain.add(src.load_markdown(path, "dokument")), path, True

    @app.post("/api/dokument")
    async def dokument(request: Request, fajl: UploadFile = File(...), naslov: str = Form(..., min_length=3, max_length=120),
                       pristup: str = Form("uprava,kancelarija,teren"), vlasnik: str = Form(..., min_length=2, max_length=80),
                       proveriti_do: str = Form(..., pattern=r"^\d{4}-\d{2}-\d{2}$"), spolja: bool = Form(False),
                       uloga: str | None = Form(None)):
        role = role_or_400(request, uloga)
        if role not in ("uprava", "kancelarija"):
            raise HTTPException(403, "Dokumente dodaju uprava i kancelarija")
        name = fajl.filename or "dokument"
        if not name.lower().endswith(UPLOAD_TYPES):
            raise HTTPException(415, f"Dozvoljeni formati: {', '.join(UPLOAD_TYPES)}")
        data = await fajl.read(UPLOAD_MAX + 1)
        if len(data) > UPLOAD_MAX:
            raise HTTPException(413, f"Fajl je veći od {UPLOAD_MAX // 1024 // 1024} MB")
        try:
            pages, ocr_pages = extract_pages(name, data)
        except ExtractionError as e:
            raise HTTPException(422, str(e))
        if not any(p.strip() for p in pages):
            raise HTTPException(422, "U fajlu nema teksta")
        roles = [r.strip() for r in pristup.split(",")]
        if role == "kancelarija":
            roles = [r for r in roles if r != "uprava"] + ["uprava"]  # office cannot hide a document from management
        doc_id, path, archived = store_document(role, naslov, pages, roles, vlasnik, proveriti_do, (name, data), spolja)
        return {"doc_id": doc_id, "fajl": os.path.basename(path), "strana": len(pages), "ocr_strana": ocr_pages,
                "nova_verzija": archived}

    @app.post("/api/crm/zadatak")
    def crm_zadatak(request: Request, z: CrmZadatak):
        role = role_or_400(request, z.uloga)
        visible = {s.projekat for i, s in brain.meta.items() if s.tip == "crm" and i in brain.allowed(role)}
        if z.projekat not in visible:
            raise HTTPException(404, "Projekat ne postoji")  # same answer whether hidden or missing
        try:
            row = meetings.add_crm_task(brain.corpus_dir, z.projekat, z.opis, z.odgovoran, z.rok)
        except meetings.MeetingError as e:
            raise HTTPException(409, str(e))
        brain.load()
        return {"projekat": z.projekat, **row}

    @app.post("/api/izvor/{doc_id}")
    def izmeni_izvor(request: Request, doc_id: str, z: IzmenaIzvora, uloga: str | None = None):
        management_only(request, uloga)
        s_ = brain.meta.get(doc_id)
        if s_ is None or s_.tip not in ("dokument", "sastanak") or not s_.extra.get("fajl"):
            raise HTTPException(404, "Izvor ne postoji ili se ne uređuje ovde")
        folder = "dokumenti" if s_.tip == "dokument" else "sastanci"
        path = os.path.join(brain.corpus_dir, folder, os.path.basename(s_.extra["fajl"]))
        changes: dict = {}
        if z.pristup is not None:
            roles = [r for r in z.pristup if r in src.ROLES]
            changes["pristup"] = ", ".join(sorted(set(roles) | {"uprava"}))  # management never loses access
        if z.vlasnik is not None:
            changes["vlasnik"] = z.vlasnik
        if z.proveriti_do is not None:
            changes["proveriti_do"] = z.proveriti_do
        if z.provereno:
            t = today()
            changes["proveriti_do"] = (t.replace(year=t.year + 1) if not (t.month == 2 and t.day == 29) else t).isoformat()
        if z.spolja is not None:
            changes["spolja"] = "da" if z.spolja else None
        meetings.update_front_matter(path, changes)
        brain.load()
        new_id = next((i for i, x in brain.meta.items() if x.extra.get("fajl") == s_.extra["fajl"]), None)
        return {"doc_id": new_id, "izmenjeno": sorted(changes)}

    @app.post("/api/osvezi")
    def osvezi(request: Request, uloga: str | None = None):
        management_only(request, uloga)
        return brain.load()

    def extra(fn, *a, **kw):
        try:
            return fn(*a, **kw)
        except extras.ExtraError as e:
            raise HTTPException(e.status, str(e))

    @app.get("/api/trazi")
    def trazi(request: Request, q: str = Query("", max_length=100), uloga: str | None = None):
        return extras.search(brain, role_or_400(request, uloga), q)

    @app.get("/api/tekst/{doc_id}")
    def tekst_izvora(request: Request, doc_id: str, uloga: str | None = None):
        return extra(extras.source_text, brain, role_or_400(request, uloga), doc_id)

    @app.get("/api/uporedi")
    def uporedi(request: Request, a: str = Query(max_length=40), b: str = Query(max_length=40), uloga: str | None = None):
        return extra(extras.compare, brain, role_or_400(request, uloga), a, b)

    @app.get("/api/vremenska-linija")
    def vremenska_linija(request: Request, q: str = Query("", max_length=100), uloga: str | None = None):
        return extra(extras.timeline, brain, role_or_400(request, uloga), q)

    @app.get("/api/projekti")
    def projekti(request: Request, uloga: str | None = None):
        return extras.projects(brain, role_or_400(request, uloga), today())

    @app.get("/api/projekat/{sifra}")
    def projekat(request: Request, sifra: str, uloga: str | None = None):
        return extra(extras.project_map, brain, role_or_400(request, uloga), sifra, today())

    @app.get("/api/graf")
    def graf(request: Request, uloga: str | None = None):
        return extras.graph(brain, role_or_400(request, uloga))

    @app.get("/api/uvod")
    def uvod(request: Request, uloga: str | None = None):
        return extras.onboarding(brain, role_or_400(request, uloga), today())

    @app.get("/api/toplotna")
    def toplotna(request: Request, uloga: str | None = None):
        management_only(request, uloga)
        return extras.heatmap(log)

    @app.post("/api/proveri-tekst")
    def proveri_tekst(request: Request, t: Tekst):
        return extra(extras.check_text, brain, role_or_400(request, t.uloga), t.tekst)

    @app.post("/api/prevedi")
    def prevedi(t: Tekst):
        return extra(extras.translate, brain, t.tekst, t.jezik or "")

    # ---- round 2 helpers (insights.py) ----
    @app.post("/api/pojednostavi")
    def pojednostavi(t: Tekst):
        return extra(insights.simplify, brain, t.tekst)

    @app.get("/api/sazeci")
    def sazeci(request: Request, uloga: str | None = None):
        return insights.summaries(brain, role_or_400(request, uloga))

    @app.post("/api/procitao/{doc_id}")
    def procitao(request: Request, doc_id: str, p: Potvrda):
        person = getattr(request.state, "token_user", None)  # a personal token decides who confirmed
        return extra(reads.confirm, brain, role_or_400(request, p.uloga), doc_id, person or p.ime, verified=person is not None)

    @app.get("/api/procitano/{doc_id}")
    def procitano(request: Request, doc_id: str, uloga: str | None = None):
        management_only(request, uloga)
        return extra(reads.status, brain, doc_id)

    @app.get("/api/verzije/{doc_id}")
    def verzije(request: Request, doc_id: str, uloga: str | None = None):
        return extra(insights.versions, brain, role_or_400(request, uloga), doc_id)

    @app.get("/api/verzije/{doc_id}/uporedi")
    def verzije_uporedi(request: Request, doc_id: str, v: str = Query(max_length=40), uloga: str | None = None):
        return extra(insights.compare_version, brain, role_or_400(request, uloga), doc_id, v)

    @app.get("/api/kontradikcije")
    def kontradikcije(request: Request, uloga: str | None = None):
        management_only(request, uloga)
        return insights.contradictions(brain, "uprava")

    @app.get("/api/recnik")
    def recnik(request: Request, uloga: str | None = None):
        return insights.glossary(brain, role_or_400(request, uloga))

    @app.post("/api/mejl")
    async def uvoz_mejla(request: Request, fajl: UploadFile = File(...), pristup: str = Form("uprava,kancelarija"),
                         projekat: str | None = Form(None, pattern=r"^P-\d{3}$"), uloga: str | None = Form(None)):
        role = role_or_400(request, uloga)
        if role not in ("uprava", "kancelarija"):
            raise HTTPException(403, "Mejlove uvoze uprava i kancelarija")
        if not (fajl.filename or "").lower().endswith(".eml"):
            raise HTTPException(415, "Dozvoljen format: .eml (u pošti: Prosledi kao prilog ili Sačuvaj kao)")
        data = await fajl.read(UPLOAD_MAX + 1)
        if len(data) > UPLOAD_MAX:
            raise HTTPException(413, f"Fajl je veći od {UPLOAD_MAX // 1024 // 1024} MB")
        roles = [r.strip() for r in pristup.split(",")]
        row = extra(insights.import_mail, brain, data, roles, projekat)
        brain.load()
        return {k: row[k] for k in ("id", "naslov", "od", "datum", "projekat", "pristup")}

    @app.post("/api/skeniraj")
    async def skeniraj(request: Request, slike: list[UploadFile] = File(...), naslov: str = Form(..., min_length=3, max_length=120),
                       pristup: str = Form("uprava,kancelarija,teren"), vlasnik: str = Form(..., min_length=2, max_length=80),
                       proveriti_do: str = Form(..., pattern=r"^\d{4}-\d{2}-\d{2}$"), uloga: str | None = Form(None)):
        role = role_or_400(request, uloga)
        if role not in ("uprava", "kancelarija"):
            raise HTTPException(403, "Dokumente dodaju uprava i kancelarija")
        if not 1 <= len(slike) <= 12:
            raise HTTPException(422, "Skeniraj od 1 do 12 strana")
        if insights.find_same_title(brain, naslov) and role != "uprava":  # before the slow OCR work
            raise HTTPException(409, "Dokument sa tim naslovom već postoji. Novu verziju dodaje uprava, ili izaberi drugi naslov.")
        blobs, pages = [], []
        for f in slike:
            data = await f.read(security.IMAGE_LIMIT + 1)
            if len(data) > security.IMAGE_LIMIT:
                raise HTTPException(413, f"Slika je veća od {security.IMAGE_LIMIT // 1024 // 1024} MB")
            try:
                pages.append(await run_in_threadpool(extras.ocr_image, f.filename or "strana.jpg", data, 20000))
            except extras.ExtraError as e:
                raise HTTPException(e.status, f"{f.filename}: {e}")
            blobs.append(data)
        try:
            pdf = await run_in_threadpool(insights.images_to_pdf, blobs)
        except extras.ExtraError as e:
            raise HTTPException(e.status, str(e))
        roles = [r.strip() for r in pristup.split(",")]
        if role == "kancelarija":
            roles = [r for r in roles if r != "uprava"] + ["uprava"]
        doc_id, path, archived = store_document(role, naslov, pages, roles, vlasnik, proveriti_do, ("sken.pdf", pdf) if pdf else None, False)
        return {"doc_id": doc_id, "fajl": os.path.basename(path), "strana": len(pages), "pdf": bool(pdf), "nova_verzija": archived}

    @app.post("/api/praznine/nacrt")
    def praznina_nacrt(request: Request, n: NacrtPraznine, uloga: str | None = None):
        management_only(request, uloga)
        return extra(insights.draft_for_gap, brain, n.pitanje)

    @app.post("/api/razgovor")
    def podeli_razgovor(request: Request, r: Razgovor):
        role = role_or_400(request, r.uloga)
        return {"id": convos.save(role, [m.model_dump() for m in r.poruke])}

    @app.get("/api/razgovor/{cid}")
    def otvori_razgovor(request: Request, cid: str, uloga: str | None = None):
        return extra(convos.load, cid, role_or_400(request, uloga))

    @app.get("/api/plan")
    def plan(request: Request, uloga: str | None = None, osoba: str | None = Query(None, max_length=80)):
        return insights.weekly_plan(brain, role_or_400(request, uloga), today(), osoba or None)

    @app.get("/api/odluke")
    def odluke(request: Request, uloga: str | None = None):
        return insights.decisions(brain, role_or_400(request, uloga))

    @app.post("/api/zahtev-pristupa")
    def zahtev_pristupa(request: Request, z: ZahtevPristupa):
        role = role_or_400(request, z.uloga)
        log.record("[Zahtev za pristup] " + z.pitanje, role, False, [])
        return {"ok": True}

    @app.post("/api/slika")
    async def slika(request: Request, fajl: UploadFile = File(...), uloga: str | None = Form(None)):
        role_or_400(request, uloga)
        data = await fajl.read(security.IMAGE_LIMIT + 1)
        if len(data) > security.IMAGE_LIMIT:
            raise HTTPException(413, f"Slika je veća od {security.IMAGE_LIMIT // 1024 // 1024} MB")
        try:  # OCR is slow and blocking: keep it off the event loop
            return {"tekst": await run_in_threadpool(extras.ocr_image, fajl.filename or "slika", data)}
        except extras.ExtraError as e:
            raise HTTPException(e.status, str(e))

    web = os.path.join(ROOT, "web")
    if os.path.isdir(web):
        app.mount("/", StaticFiles(directory=web, html=True), name="ui")
    return app


app = create_app() if os.getenv("MOZAK_NO_AUTOLOAD") != "1" else None
