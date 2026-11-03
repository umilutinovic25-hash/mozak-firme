"""The company brain: every source indexed once, every question answered only from the
sources the asking role is allowed to see."""
from __future__ import annotations

import json
import os
import threading
from typing import Iterator, Protocol

import httpx

from . import sources as src
from app.rag import Rag  # DocuMind

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")


class JsonLLM(Protocol):
    def complete_json(self, prompt: str) -> dict: ...


class OllamaJson:
    """One-shot JSON completion (Ollama's constrained `format: json`)."""

    def __init__(self, model: str = os.getenv("MOZAK_LLM", os.getenv("DOCUMIND_LLM", "gemma3:4b"))):
        self.model = model

    def complete_json(self, prompt: str) -> dict:
        r = httpx.post(
            f"{OLLAMA_URL}/api/generate",
            json={"model": self.model, "prompt": prompt, "stream": False, "format": "json", "options": {"temperature": 0}},
            timeout=180,
        )
        r.raise_for_status()
        return json.loads(r.json()["response"])


class Brain:
    def __init__(self, rag: Rag, corpus_dir: str, json_llm: JsonLLM | None = None):
        self.rag, self.corpus_dir, self.json_llm = rag, corpus_dir, json_llm
        self.meta: dict[str, src.Source] = {}  # doc_id -> source
        self._lock = threading.RLock()

    # ---- indexing -----------------------------------------------------
    def load(self) -> dict:
        loaded = src.load_corpus(self.corpus_dir)
        with self._lock:
            known = {s.name for s in loaded}
            for d in self.rag.documents():  # sources removed from the corpus disappear from the index
                if d["doc"] not in known:
                    self.rag.delete(d["doc_id"])
            self.meta = {}
            for s in loaded:
                self.add(s)
        return self.stats()

    def add(self, s: src.Source) -> str:
        with self._lock:
            doc_id = self.rag.ingest(s.name, s.pages)["doc_id"]
            self.meta[doc_id] = s
            return doc_id

    def stats(self) -> dict:
        by_type: dict[str, int] = {}
        for s in self.meta.values():
            by_type[s.tip] = by_type.get(s.tip, 0) + 1
        return {"izvori": len(self.meta), "po_tipu": by_type}

    # ---- access -------------------------------------------------------
    def allowed(self, role: str) -> set[str]:
        if role not in src.ROLES:
            raise ValueError(f"Nepoznata uloga: {role}")
        return {doc_id for doc_id, s in self.meta.items() if role in s.pristup}

    def visible_sources(self, role: str) -> list[dict]:
        ids = self.allowed(role)
        rows = [
            {"doc_id": i, "naziv": s.name, "tip": s.tip, "datum": s.datum, "projekat": s.projekat}
            for i, s in self.meta.items()
            if i in ids
        ]
        return sorted(rows, key=lambda r: (r["tip"], r["datum"] or "", r["naziv"]))

    # ---- questions ----------------------------------------------------
    def ask(self, question: str, role: str, history: list[dict] | None = None, k: int = 4) -> Iterator[tuple[str, object]]:
        ids = self.allowed(role)
        for kind, payload in self.rag.answer(question, k, history, "hybrid", ids or {"__none__"}):
            if kind == "done":
                for s in payload["sources"]:
                    m = self.meta.get(s["doc_id"])
                    if m:
                        s.update(tip=m.tip, datum=m.datum, projekat=m.projekat)
                # Defense in depth: never show a source the role may not see, even if retrieval misbehaves.
                payload["sources"] = [s for s in payload["sources"] if s["doc_id"] in ids]
            yield kind, payload
