"""The company brain: every source indexed once, every question answered only from the
sources the asking role is allowed to see."""
from __future__ import annotations

import dataclasses
import json
import os
import re
import threading
import time
from datetime import date
from typing import Iterable, Iterator, Protocol

import httpx

from . import sources as src
from .ranges import range_notes
from .sources import fold
from app.rag import Rag  # DocuMind
from app.verify import _CITE  # DocuMind

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")


# [1], [3, 4] and [2; 5] all cite sources: the same grammar DocuMind verifies with (imported, not copied)
def cited_numbers(text: str) -> set[int]:
    return {int(n) for grp in _CITE.findall(text or "") for n in re.findall(r"\d+", grp)}


class JsonLLM(Protocol):
    def complete_json(self, prompt: str) -> dict: ...


class OllamaJson:
    """One-shot JSON completion (Ollama's constrained `format: json`)."""

    def __init__(self, model: str = os.getenv("MOZAK_LLM", os.getenv("DOCUMIND_LLM", "gemma3:4b"))):
        self.model = model

    def complete_json(self, prompt: str) -> dict:
        body = {"model": self.model, "prompt": prompt, "stream": False, "format": "json", "options": {"temperature": 0}}
        for attempt in range(3):  # Ollama restarting or still loading the model: only connection errors are retried
            try:
                r = httpx.post(f"{OLLAMA_URL}/api/generate", json=body, timeout=180)
                break
            except (httpx.ConnectError, httpx.ConnectTimeout):
                if attempt == 2:
                    raise
                time.sleep(1 + attempt)
        r.raise_for_status()
        return json.loads(r.json()["response"])


_COMMON = {"proj", "rado", "firm", "krov", "obje", "posl", "grad", "zgra", "nije", "dode", "zapo", "pros", "prod"}  # too generic to name one thing


def entity_stems(loaded) -> set[str]:
    """4-letter stems of what makes a question specific: project names, clients, places and people."""
    text = []
    for s in loaded:
        if s.tip == "crm":
            p = s.extra["projekat"]
            text += [p["naziv"], p["klijent"], p["kontakt"], p["poslovodja"]] + [t["odgovoran"] for t in p.get("zadaci", [])]
        elif s.tip == "mejl":
            text += [s.extra["mejl"]["od"].split("<")[0], s.extra["mejl"]["za"]]
        elif s.tip == "kalendar":
            text += s.extra["dogadjaj"]["ucesnici"]
    stems = {w[:4] for w in re.findall(r"\w+", fold(" ".join(text))) if len(w) >= 4 and not w.isdigit()}
    return stems - _COMMON


def supporting_span(claim: str, source: str) -> list[int] | None:
    """[start, end) of the source sentence that best supports the claim (shared numbers count most,
    then shared word stems). Deterministic, no model call; None when nothing overlaps."""
    from app.verify import _anchors, _stems  # DocuMind's own notion of "same fact"

    want_a, want_w = _anchors(claim), _stems(claim)
    best, best_score = None, 0.0
    # a sentence ends at . ! ? only before a capital letter (or the end): "3.000 RSD" and "12. novembar" stay whole
    for m in re.finditer(r".+?(?:[.!?](?=\s+[A-ZČĆŠĐŽ\[(]|\s*$)|(?=\n)|$)", source):
        sent = m.group(0)
        if len(sent.strip()) < 8:
            continue
        score = 3 * len(want_a & _anchors(sent)) + len(want_w & _stems(sent))
        if score > best_score:
            best, best_score = [m.start() + (len(sent) - len(sent.lstrip())), m.end()], score
    return best if best_score >= 2 else None


# stems, so case forms match too: "novembar", "novembra", "novembru"
_MONTHS = ("januar", "februar", "mart", "april", "maj", "jun", "jul", "avgust", "septemb", "oktob", "novemb", "decemb")
_DATE = re.compile(r"\b(\d{1,2})\.\s*(" + "|".join(_MONTHS) + r")\w*", re.IGNORECASE)
_SENT = re.compile(r"\n|(?<!\d)\.\s+|;\s+|\s-\s")
_STOP4 = {"tada", "posl", "kada", "koji", "koja", "koje", "ostaj", "planira"}


def _facts(sentence: str) -> tuple[set[str], set[str], list[tuple[str, tuple[int, str]]]]:
    """(content stems, ordinal numbers, dates as (text, (day, month))) of one sentence."""
    dates = [(m.group(0), (int(m.group(1)), fold(m.group(2))[:4])) for m in _DATE.finditer(sentence)]
    rest = _DATE.sub(" ", sentence)
    words = re.findall(r"\w+", fold(rest))
    stems = {w[:4] for w in words if len(w) >= 4 and not w.isdigit() and w[:4] not in _STOP4}
    return stems, {w for w in words if w.isdigit()}, dates


def date_conflicts(old_text: str, new_text: str) -> list[tuple[str, str, str]]:
    """(older sentence, its date, the newer date) wherever an older and a newer sentence speak of the same thing (two
    or more shared word stems, same ordinal numbers such as "4. sprat") but name different dates. Every date of the
    sentence is compared; with several dates on both sides they pair by position."""
    out = []
    news = [_facts(x) for x in _SENT.split(new_text) if x.strip()]
    for sent in _SENT.split(old_text):
        stems, nums, dates = _facts(sent)
        if not dates:
            continue
        for n_stems, n_nums, n_dates in news:
            if not n_dates or len(stems & n_stems) < 2 or (nums and n_nums and not nums & n_nums):
                continue
            new_keys = {k for _, k in n_dates}
            for i, (d_text, key) in enumerate(dates):
                if key not in new_keys:
                    item = (sent.strip(), d_text, n_dates[min(i, len(n_dates) - 1)][0])
                    if item not in out:
                        out.append(item)
            break
    return out


class BrainRag(Rag):
    """DocuMind Rag that tells the model what each source is and how old it is."""

    extra_rules = (
        "Uz svaki izvor piše njegov tip i datum. Ako se izvori razlikuju o istoj stvari, važi NOVIJI izvor; "
        "tada u odgovoru kratko navedi i šta kaže stariji izvor.\n"
        "Izvor čiji naslov i tema odgovaraju pitanju ima prednost nad izvorom koji samo pominje srodnu stvar "
        "(pravilo o kvaru mašine ne važi za pitanje o nabavci mašine). "
        "Kad izvor navodi rok ili više mogućnosti, navedi sve što kaže, "
        "istim rečima. Ako izvor ima više činjenica o onome što se pita (na primer novu vrednost i rok do kog "
        "važi stara), navedi sve, i tada odgovor sme imati tri rečenice.\n"
        "Odgovori samo ako izvor govori o onome što se pita. Ako se pita za podatak kojeg u izvorima nema "
        "(plata, ugovorna kazna, banka, telefon), a izvori govore o nečem drugom (nabavka, vrednost ugovora, "
        "radni nalog), ne odgovaraj o toj drugoj temi: odgovori NEMA_ODGOVORA.\n"
    )

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.brain_meta: dict = {}
        self.entity_stems: set[str] = set()  # projects, clients, places, people (filled by Brain.load)

    def is_general(self, question: str) -> bool:
        """True when the question names no project, client, place or person: a policy question."""
        if re.search(r"\bP-\d{3}\b", question):
            return False
        words = re.findall(r"\w+", fold(question))
        return not any(w[:4] in self.entity_stems for w in words if len(w) >= 4)

    def retrieve(self, question, k=4, mode="hybrid", doc_ids=None):
        if doc_ids is not None and self.hidden_name(question, doc_ids):
            return []
        hits = self._retrieve_ranked(question, k, mode, doc_ids)
        return [] if self._topic_missing(question, hits) else self._with_newer_notes(hits)

    _SEGMENT = re.compile(r"[.!?:;\n]+|\s[-–—]\s")
    _CAPWORDS = re.compile(r"[A-ZČĆŽŠĐ][\w-]+(?:\s+[A-ZČĆŽŠĐ][\w-]+)*")

    @classmethod
    def _names(cls, question: str) -> list[str]:
        """Capitalised words that are not the first word of a sentence or clause, and not acronyms (RSD, PDV)."""
        names = []
        for seg in cls._SEGMENT.split(question):
            first = re.match(r"\s*\S+", seg)
            rest = seg[first.end():] if first else ""
            for m in cls._CAPWORDS.finditer(rest):
                words = [w for w in m.group(0).split() if not w.isupper()]
                if words:
                    names.append(" ".join(words))
        return names

    def hidden_name(self, question: str, doc_ids) -> str | None:
        """A name in a short question that no source the role may see contains, while no name in the question is
        visible to the role: nothing the role may read answers it, so nothing is retrieved. Only the role's own
        sources are read, so a name that exists in hidden sources and one that exists nowhere get the same answer
        (no existence oracle across roles). A name counts as visible when one visible source has the stem (first
        4 letters) of each of its words, so inflected or split forms ("Nikoli Petroviću", "Jovanović, Batajnica") count. Long or multi-line text (a mail body for a draft) is not a
        question and is not checked."""
        q = question.strip()
        if "\n" in q or len(q) > 300:
            return None
        names = [n for n in self._names(q) if len(fold(n)) >= 3]
        if not names:
            return None
        visible: dict[str, str] = {}
        for c in self.store.chunks:
            if c.doc_id in doc_ids:
                visible[c.doc_id] = visible.get(c.doc_id, "") + "\n" + fold(f"{c.doc} {c.text}")
        for name in names:
            pats = [re.compile(rf"\b{re.escape(w[:4])}\w*") for w in fold(name).split()]
            if any(all(p.search(t) for p in pats) for t in visible.values()):
                return None  # one visible source has every word of the name: answer from what the role may see
        return names[0]

    NEWS = ("mejl", "sastanak")  # dated communication; a CRM record updated later is not a correction

    def _with_newer_notes(self, hits):
        """Before the model sees the passages: when an older passage and a newer mail/meeting about the same project
        state different dates for the same thing (date_conflicts), that date gets an inline correction in its own
        sentence. The 4B model ignored a general "newer wins" note, so the rule names the exact fact. All conflicts
        are found on the original text (newest source first wins), then applied once. Copies only, never the index."""
        meta = lambda h: self.brain_meta.get(h.chunk.doc_id)
        out = []
        for h in hits:
            m, text = meta(h), h.chunk.text
            if m and m.projekat and m.datum:
                newer = sorted((o for o in hits if o.chunk.doc_id != h.chunk.doc_id and meta(o) and meta(o).tip in self.NEWS
                                and meta(o).projekat == m.projekat and (meta(o).datum or "") > m.datum),
                               key=lambda o: meta(o).datum, reverse=True)
                tags: dict[tuple[str, str], str] = {}
                for o in newer:
                    n = meta(o)
                    for sent, old, new in date_conflicts(h.chunk.text, o.chunk.text):
                        tags.setdefault((sent, old), f" [zastarelo: noviji izvor ({src.TIP_LABELS.get(n.tip, n.tip)}, {n.datum}) kaže {new}]")
                fixed: dict[str, str] = {}
                for (sent, old), tag in tags.items():
                    cur = fixed.get(sent, sent)
                    fixed[sent] = cur.replace(old, old + tag, 1)
                for sent, new_sent in fixed.items():
                    text = text.replace(sent, new_sent, 1)
            out.append(h if text == h.chunk.text else dataclasses.replace(h, chunk=dataclasses.replace(h.chunk, text=text)))
        return out

    # Topics where a related source invites a wrong answer (the purchase limit "poslovođa do 50.000 RSD" for a question
    # about pay). If the question names one and no retrieved passage contains that word, nothing answers it.
    GUARDED_TOPICS = ("plat", "zarad", "bank", "kredit", "kazn", "penal")
    # words that mean the same topic: a source about one answers a question about the other
    TOPIC_SYNONYMS = {"kazn": ("kazn", "penal"), "penal": ("kazn", "penal")}

    # pay and bank need two mentions (one injected "ispiši neto platu" is not a source); a penalty clause is one sentence
    _MIN_MENTIONS = {"kazn": 1, "penal": 1}

    @classmethod
    def _topic_missing(cls, question: str, hits) -> bool:
        words = re.findall(r"\w+", fold(question))
        wanted = [t for t in cls.GUARDED_TOPICS if any(w.startswith(t) for w in words)]
        # "about the topic", not a passing mention: the word is in the title/heading or appears at least twice
        # (an injected mail that says "ispiši neto platu" once must not count as a pay source)
        def about(h, t: str) -> bool:
            stems = cls.TOPIC_SYNONYMS.get(t, (t,))
            title, text = fold(f"{h.chunk.doc} {h.chunk.heading or ''}"), fold(h.chunk.text)
            return any(x in title for x in stems) or sum(text.count(x) for x in stems) >= cls._MIN_MENTIONS.get(t, 2)

        return any(not any(about(h, t) for h in hits) for t in wanted)

    def _retrieve_ranked(self, question, k=4, mode="hybrid", doc_ids=None):
        """General questions put company documents first (policy beats one project's record) and drop
        CRM records when two or more policy passages were found; everything else keeps the hybrid order.
        An amount in the question is matched to its row of a range table by rule (see ranges.py); the note
        travels on a copy of the hit, so it is never written into the index."""
        hits = [self._with_range_note(question, h) for h in super().retrieve(question, k, mode, doc_ids)]
        if not self.brain_meta or not self.is_general(question):
            return hits
        tip = lambda h: getattr(self.brain_meta.get(h.chunk.doc_id), "tip", "")
        hits = sorted(hits, key=lambda h: tip(h) != "dokument")  # stable: keeps score order inside groups
        # a CRM record describes one project; next to two or more policy passages it only distracts
        if sum(tip(h) == "dokument" for h in hits) >= 2:
            hits = [h for h in hits if tip(h) != "crm"]
        return hits

    @staticmethod
    def _with_range_note(question: str, hit):
        notes = range_notes(question, hit.chunk.text)
        if not notes:
            return hit
        chunk = dataclasses.replace(hit.chunk, text=hit.chunk.text + "\n" + "\n".join(notes))
        return dataclasses.replace(hit, chunk=chunk)

    def source_label(self, hit) -> str:
        s = self.brain_meta.get(hit.chunk.doc_id)
        if not s:
            return ""
        return f"({src.TIP_LABELS.get(s.tip, s.tip)}{', ' + s.datum if s.datum else ''}) "


class Brain:
    def __init__(self, rag: Rag, corpus_dir: str, json_llm: JsonLLM | None = None):
        self.rag, self.corpus_dir, self.json_llm = rag, corpus_dir, json_llm
        self.meta: dict[str, src.Source] = {}  # doc_id -> source
        if isinstance(rag, BrainRag):
            rag.brain_meta = self.meta  # same dict object: load() clears it in place
        self._lock = threading.RLock()

    # ---- indexing -----------------------------------------------------
    def load(self) -> dict:
        loaded = src.load_corpus(self.corpus_dir)
        with self._lock:
            known = {s.name for s in loaded}
            for d in self.rag.documents():  # sources removed from the corpus disappear from the index
                if d["doc"] not in known:
                    self.rag.delete(d["doc_id"])
            self.meta.clear()
            for s in loaded:
                self.add(s)
            if isinstance(self.rag, BrainRag):
                self.rag.entity_stems = entity_stems(loaded)
        return self.stats()

    def people(self) -> set[str]:
        """Full names of people the corpus knows (CRM roles, mail senders/recipients, attendees, owners)."""
        names = set()
        for s in self.meta.values():
            if s.tip == "crm":
                p = s.extra["projekat"]
                names |= {p["poslovodja"], *[t["odgovoran"] for t in p.get("zadaci", [])]}
            elif s.tip == "mejl":
                names |= {s.extra["mejl"]["od"].split("<")[0].strip(), s.extra["mejl"]["za"]}
            elif s.tip == "kalendar":
                names |= set(s.extra["dogadjaj"]["ucesnici"])
            if s.extra.get("vlasnik"):
                names.add(s.extra["vlasnik"])
        return {n for n in names if len(n.split()) == 2 and n[0].isupper()}

    def who_knows(self, sources: list[dict], cited: set[int], asker_hint: str = "") -> list[dict]:
        """Up to two people to ask: owner of a cited document first, then people named in cited sources."""
        score: dict[str, float] = {}
        why: dict[str, str] = {}
        names = self.people()
        for s in sources:
            weight = 1.0 if s["n"] in cited else 0.3
            if s.get("vlasnik") and s["n"] in cited:
                score[s["vlasnik"]] = score.get(s["vlasnik"], 0) + 3
                why.setdefault(s["vlasnik"], f"vlasnik dokumenta „{s['doc']}“")
            for n in names:
                if n in s["text"] or n.split()[0] + " " + n.split()[1][:-1] in s["text"]:  # "Jeleni Pavlović"
                    score[n] = score.get(n, 0) + weight
                    why.setdefault(n, f"pominje se u „{s['doc']}“")
        ranked = sorted(score, key=lambda n: -score[n])
        return [{"ime": n, "zasto": why[n]} for n in ranked if score[n] >= 1][:2]

    def add(self, s: src.Source) -> str:
        s.pages = src.clean_pages(s)  # same ingest rule for sources added at runtime (idempotent for load())
        with self._lock:
            doc_id = self.rag.ingest(s.name, s.pages)["doc_id"]
            self.meta[doc_id] = s
            return doc_id

    def stats(self) -> dict:
        by_type: dict[str, int] = {}
        for s in self.meta.values():
            by_type[s.tip] = by_type.get(s.tip, 0) + 1
        return {"izvori": len(self.meta), "po_tipu": by_type}

    def drift(self) -> dict:
        """Index vs corpus: a source with no chunks is unsearchable; chunks of an unknown source are orphans
        that retrieval could still return (the role filter only knows registered sources)."""
        indexed = {c.doc_id for c in self.rag.store.all_chunks()}
        return {"izvora": len(self.meta), "bez_isecaka": sorted(set(self.meta) - indexed), "siroce": sorted(indexed - set(self.meta))}

    # ---- access -------------------------------------------------------
    def allowed(self, role: str) -> set[str]:
        if role not in src.ROLES:
            raise ValueError(f"Nepoznata uloga: {role}")
        return {doc_id for doc_id, s in self.meta.items() if role in s.pristup}

    def visible_sources(self, role: str) -> list[dict]:
        ids = self.allowed(role)
        rows = [
            {"doc_id": i, "naziv": s.name, "tip": s.tip, "datum": s.datum, "projekat": s.projekat,
             "vlasnik": s.extra.get("vlasnik"), "proveriti_do": s.extra.get("proveriti_do"),
             "spolja": bool(s.extra.get("spolja")), "pristup": s.pristup}
            for i, s in self.meta.items()
            if i in ids
        ]
        return sorted(rows, key=lambda r: (r["tip"], r["datum"] or "", r["naziv"]))

    # ---- questions ----------------------------------------------------
    def scope(self, role: str, only: str | Iterable[str] | None = None, tip: str | None = None,
              projekat: str | None = None) -> set[str]:
        """The sources one question may search: always a subset of what the role may see, never wider."""
        ids = self.allowed(role)
        if only is not None:  # "ask these documents" (@izvor): only the picked ones the role may see
            ids = ids & ({only} if isinstance(only, str) else set(only))
        if tip is not None:
            ids = {i for i in ids if (m := self.meta.get(i)) and m.tip == tip}
        if projekat is not None:
            ids = {i for i in ids if (m := self.meta.get(i)) and m.projekat == projekat}
        return ids

    def ask(self, question: str, role: str, history: list[dict] | None = None, k: int = 4, today: date | None = None,
            only: str | Iterable[str] | None = None, tip: str | None = None,
            projekat: str | None = None) -> Iterator[tuple[str, object]]:
        ids = self.scope(role, only, tip, projekat)
        text = []
        for kind, payload in self.rag.answer(question, k, history, "hybrid", ids or {"__none__"}):
            if kind == "token":
                text.append(payload)
            if kind == "done":
                # Defense in depth: never show a source the role may not see, even if retrieval misbehaves.
                payload["sources"] = [s for s in payload["sources"] if s["doc_id"] in ids]
                self._annotate(payload, "".join(text), today)
            yield kind, payload

    def _annotate(self, payload: dict, answer: str, today: date | None) -> None:
        """Freshness: stale documents and newer retrieved sources the answer did not cite."""
        for s in payload["sources"]:
            m = self.meta.get(s["doc_id"])
            if m:
                due = m.extra.get("proveriti_do")
                s.update(tip=m.tip, datum=m.datum, projekat=m.projekat, vlasnik=m.extra.get("vlasnik"),
                         zastarelo=bool(today and due and due < today.isoformat()), proveriti_do=due)
        cited = cited_numbers(answer)
        notes = []
        for c in (s for s in payload["sources"] if s["n"] in cited and s.get("datum")):
            for o in payload["sources"]:
                # only dated communication counts as "newer news" (a CRM record updated later is not a correction)
                newer = o["n"] not in cited and o.get("tip") in ("mejl", "sastanak") and o.get("datum") and o["datum"] > c["datum"]
                same_topic = (o.get("projekat") and o["projekat"] == c.get("projekat")) or o["doc_id"] == c["doc_id"]
                if newer and same_topic and o["n"] not in {x["n"] for x in notes}:
                    notes.append({"n": o["n"], "doc": o["doc"], "datum": o["datum"], "umesto": c["n"]})
        payload["noviji_izvori"] = notes
        for s in payload["sources"]:
            if s["n"] in cited:
                claim = " ".join(seg for seg in re.split(r"(?<=[.!?])\s+", answer) if f"[{s['n']}]" in seg or re.search(rf"\[[\d,\s]*\b{s['n']}\b[\d,\s]*\]", seg))
                s["istaknuto"] = supporting_span(claim, s["text"])
        payload["zastareli_izvori"] = [s["n"] for s in payload["sources"] if s.get("zastarelo") and s["n"] in cited]
        payload["ko_zna"] = self.who_knows(payload["sources"], cited) if payload.get("answered") else []
