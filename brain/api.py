"""HTTP API + the static UI. Run: .venv/bin/uvicorn brain.api:app --port 8010"""
from __future__ import annotations

import json
import os
from datetime import date

from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import briefing, meetings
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


def create_app(brain: Brain | None = None) -> FastAPI:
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

    @app.post("/api/osvezi")
    def osvezi():
        return brain.load()

    web = os.path.join(ROOT, "web")
    if os.path.isdir(web):
        app.mount("/", StaticFiles(directory=web, html=True), name="ui")
    return app


app = create_app() if os.getenv("MOZAK_NO_AUTOLOAD") != "1" else None
