"""MCP server: Claude Code, Claude Desktop or any MCP client asks the company brain with the access
of the person running it. The role is fixed by whoever starts the server, never by the model.

    MOZAK_ULOGA=kancelarija .venv/bin/python -m brain.mcp_server
"""
from __future__ import annotations

import os

from mcp.server.mcpserver import MCPServer

from . import briefing, drafts, gaps, report
from . import sources as src
from .api import CORPUS, DATA, today
from .core import Brain, BrainRag, OllamaJson
from app.providers import LLMError, make_providers  # DocuMind
from app.stores import NumpyStore

ROLE = os.getenv("MOZAK_ULOGA", "teren")  # least privilege unless told otherwise
if ROLE not in src.ROLES:
    raise SystemExit(f"MOZAK_ULOGA mora biti jedna od: {', '.join(src.ROLES)}")

_brain: Brain | None = None
_log = gaps.QuestionLog(os.path.join(DATA, "pitanja.jsonl"))


def brain() -> Brain:
    global _brain
    if _brain is None:
        emb, llm = make_providers()
        _brain = Brain(BrainRag(emb, llm, store=NumpyStore(DATA)), CORPUS, OllamaJson())
        _brain.load()
    return _brain


server = MCPServer(
    name="mozak-firme",
    instructions=(
        f"Znanje firme Kovač Gradnja (procedure, mejlovi, kalendar, CRM, sastanci) sa pristupom uloge '{ROLE}'. "
        "Odgovori su samo iz izvora firme, sa citatima; 'nema odgovora' znači da firma to nije zapisala ili uloga ne sme da vidi."
    ),
)


@server.tool(description="Postavi pitanje o firmi. Vraća odgovor sa citatima izvora i upozorenjima o zastarelim ili novijim izvorima.")
def pitaj(pitanje: str) -> dict:
    text, done = [], {}
    try:
        for kind, payload in brain().ask(pitanje, ROLE, today=today()):
            if kind == "token":
                text.append(payload)
            elif kind == "done":
                done = payload
    except LLMError:  # outage: say so, and do not log it as a knowledge gap
        return {"odgovor": "Model trenutno ne odgovara. Pokušaj ponovo za par minuta.", "odgovoreno": False,
                "izvori": [], "noviji_izvori": []}
    _log.record(pitanje, ROLE, done.get("answered", False), [s["doc"] for s in done.get("sources", [])])
    return {
        "odgovor": "".join(text).strip(),
        "odgovoreno": done.get("answered", False),
        "izvori": [{"n": s["n"], "naziv": s["doc"], "tip": s.get("tip"), "datum": s.get("datum"), "zastarelo": s.get("zastarelo", False)} for s in done.get("sources", [])],
        "noviji_izvori": done.get("noviji_izvori", []),
    }


@server.tool(description="Dnevni brifing za ulogu: zadaci koji kasne, današnji rokovi, kalendar i mejlovi bez odgovora.")
def brifing() -> dict:
    return briefing.build(brain(), ROLE, today())


@server.tool(description="Spisak izvora koje ova uloga sme da vidi.")
def izvori() -> list[dict]:
    return brain().visible_sources(ROLE)


@server.tool(description="Nacrt odgovora na mejl (po id-ju iz brifinga). Nikad se ne šalje; rečenice su označene kao potvrđene ili ne.")
def nacrt_odgovora(mejl_id: str) -> dict:
    try:
        return drafts.draft(brain(), mejl_id, ROLE, today())
    except drafts.DraftError as e:
        return {"greska": str(e)}


if ROLE == "uprava":

    @server.tool(description="Pitanja na koja firma nema zapisan odgovor i loše ocenjeni odgovori (samo uprava).")
    def praznine() -> dict:
        return gaps.report(_log)

    @server.tool(description="Nedeljni izveštaj vlasniku u Markdown-u: šta kasni, šta se pitalo, praznine, dokumenti za proveru (samo uprava).")
    def nedeljni_izvestaj() -> str:
        return report.to_markdown(report.weekly(brain(), _log, today()))


if __name__ == "__main__":
    server.run("stdio")
