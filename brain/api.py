"""HTTP API + the static UI. Run: .venv/bin/uvicorn brain.api:app --port 8010"""
from __future__ import annotations

import json
import os
from datetime import date

from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import briefing, drafts, gaps, meetings
from . import sources as src
from .core import Brain, BrainRag, OllamaJson
from app.providers import make_providers  # DocuMind
from app.stores import NumpyStore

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


class Sastanak(BaseModel):
    transkript: str = Field(min_length=1, max_length=20000)
    pristup: list[str] = ["uprava", "kancelarija", "teren"]
    datum: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class Nacrt(BaseModel):
    mejl_id: str = Field(min_length=1, max_length=40)
    uloga: str


class Ocena(BaseModel):
    ocena: int = Field(ge=-1, le=1)
    komentar: str | None = Field(default=None, max_length=500)


class OdgovorNaPrazninu(BaseModel):
    ids: list[str] = Field(min_length=1)
    naslov: str = Field(min_length=3, max_length=120)
    tekst: str = Field(min_length=10, max_length=5000)
    pristup: list[str] = ["uprava", "kancelarija", "teren"]
    vlasnik: str = Field(default="Marko Kovač", max_length=80)


def create_app(brain: Brain | None = None, log: gaps.QuestionLog | None = None) -> FastAPI:
    log = log or gaps.QuestionLog(os.path.join(DATA, "pitanja.jsonl"))
    if brain is None:
        emb, llm = make_providers()
        brain = Brain(BrainRag(emb, llm, store=NumpyStore(DATA)), CORPUS, OllamaJson())
        brain.load()
    app = FastAPI(title="Mozak firme")
    app.state.brain = brain

    def role_or_400(uloga: str) -> str:
        if uloga not in src.ROLES:
            raise HTTPException(400, f"Uloga mora biti jedna od: {', '.join(src.ROLES)}")
        return uloga

    @app.get("/api/info")
    def info():
        return {"firma": "Kovač Gradnja d.o.o.", "danas": today().isoformat(), "uloge": src.ROLE_LABELS, **brain.stats()}

    @app.get("/api/izvori")
    def izvori(uloga: str):
        return brain.visible_sources(role_or_400(uloga))

    @app.post("/api/pitaj")
    def pitaj(p: Pitanje):
        role = role_or_400(p.uloga)

        def sse():
            try:
                for kind, payload in brain.ask(p.pitanje, role, [t.model_dump() for t in p.istorija], today=today()):
                    if kind == "done":
                        payload["pitanje_id"] = log.record(p.pitanje, role, payload["answered"], [s["doc"] for s in payload["sources"]])
                    yield f"event: {kind}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"
            except Exception as e:  # model/embedding outage reaches the UI instead of a dead stream
                yield f"event: error\ndata: {json.dumps(str(e), ensure_ascii=False)}\n\n"

        return StreamingResponse(sse(), media_type="text/event-stream")

    @app.get("/api/brifing")
    def brifing(uloga: str):
        return briefing.build(brain, role_or_400(uloga), today())

    @app.post("/api/sastanak")
    def sastanak(s: Sastanak):
        try:
            return meetings.file_meeting(brain, s.transkript, s.pristup, today(), s.datum)
        except meetings.MeetingError as e:
            raise HTTPException(422, str(e))

    @app.post("/api/nacrt")
    def nacrt(n: Nacrt):
        try:
            return drafts.draft(brain, n.mejl_id, role_or_400(n.uloga), today())
        except drafts.DraftError as e:
            raise HTTPException(404 if "ne postoji" in str(e) else 422, str(e))

    @app.post("/api/ocena/{qid}")
    def ocena(qid: str, o: Ocena):
        if o.ocena == 0 or not log.rate(qid, o.ocena, o.komentar):
            raise HTTPException(404, "Pitanje ne postoji")
        return {"ok": True}

    def management_only(uloga: str):
        # Demo-level check (the role comes from the client). A real deployment takes the role from login.
        if role_or_400(uloga) != "uprava":
            raise HTTPException(403, "Praznine u znanju vidi samo uprava")

    @app.get("/api/praznine")
    def praznine(uloga: str):
        management_only(uloga)
        return gaps.report(log)

    @app.get("/api/praznine/eval")
    def praznine_eval(uloga: str):
        management_only(uloga)
        return gaps.as_eval_cases(log)

    @app.post("/api/praznine/odgovor")
    def praznina_odgovor(o: OdgovorNaPrazninu, uloga: str):
        management_only(uloga)
        path = meetings.write_faq(brain.corpus_dir, o.naslov, o.tekst, o.pristup, o.vlasnik, today())
        doc_id = brain.add(src.load_markdown(path, "dokument"))
        return {"doc_id": doc_id, "fajl": os.path.basename(path), "zatvoreno": log.close(o.ids)}

    @app.post("/api/osvezi")
    def osvezi():
        return brain.load()

    web = os.path.join(ROOT, "web")
    if os.path.isdir(web):
        app.mount("/", StaticFiles(directory=web, html=True), name="ui")
    return app


app = create_app() if os.getenv("MOZAK_NO_AUTOLOAD") != "1" else None
