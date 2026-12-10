"""Question log, answer ratings and knowledge gaps: what people ask that the company never wrote down."""
from __future__ import annotations

import json
import os
import re
import uuid
from datetime import date, datetime, timedelta

from . import db
from .meetings import _fold

MINUTES_SAVED = 5  # stated assumption for the time-saved estimate, shown in the UI next to the number
_STOP = {"koji", "koja", "koje", "kako", "kada", "koliko", "kolika", "gde", "sta", "da", "li", "je", "se", "u", "na", "za", "i", "od", "do", "po", "mi", "mogu", "treba"}


class QuestionLog:
    """Questions, ratings and closed gaps in data/mozak.db (see db.py): safe across the web, bot and MCP processes."""

    def __init__(self, path: str):
        self.path = path
        self._t = db.JsonTable(path)

    def record(self, question: str, role: str, answered: bool, sources: list[str], when: str | None = None,
               stamps: dict[str, str] | None = None) -> str:
        row = {
            "id": uuid.uuid4().hex[:12],
            "vreme": when or datetime.now().isoformat(timespec="seconds"),
            "uloga": role,
            "pitanje": question.strip(),
            "odgovoreno": answered,
            "izvori": sources,
            "ocena": None,
            "komentar": None,
            "zatvoreno": False,
        }
        if stamps:  # content fingerprint of each cited source, for "what changed since you last asked"
            row["otisci"] = stamps
        self._t.append(row)
        return row["id"]

    def rate(self, qid: str, rating: int, comment: str | None = None) -> bool:
        def change(r: dict) -> bool:
            r["ocena"], r["komentar"] = rating, (comment or None)
            return True
        return self._t.update([qid], change) > 0

    def close(self, ids: list[str]) -> int:
        def change(r: dict) -> bool:
            if r["zatvoreno"]:
                return False
            r["zatvoreno"] = True
            return True
        return self._t.update(ids, change)

    def rows(self) -> list[dict]:
        return self._t.rows()


def _terms(q: str) -> set[str]:
    # 4-letter stems survive case endings ("pumpa"/"pumpu", "firme"/"firmi")
    return {w[:4] for w in re.findall(r"\w+", _fold(q)) if w not in _STOP and len(w) > 2}


def cluster(rows: list[dict], threshold: float = 0.3) -> list[dict]:
    """Groups near-duplicate questions ('Koji je PIB firme?' / 'PIB firme?') by term overlap."""
    groups: list[dict] = []
    for r in sorted(rows, key=lambda r: r["vreme"]):
        t = _terms(r["pitanje"])
        for g in groups:
            inter, union = len(t & g["_t"]), len(t | g["_t"]) or 1
            if (inter >= 2 and inter / union >= threshold) or (t and t <= g["_t"]) or (g["_t"] and g["_t"] <= t):
                g["pitanja"].append(r)
                g["_t"] |= t
                break
        else:
            groups.append({"_t": set(t), "pitanja": [r]})
    out = []
    for g in groups:
        qs = g["pitanja"]
        out.append({
            "pitanje": qs[-1]["pitanje"],
            "broj": len(qs),
            "uloge": sorted({q["uloga"] for q in qs}),
            "poslednje": qs[-1]["vreme"],
            "ids": [q["id"] for q in qs],
            "varijante": sorted({q["pitanje"] for q in qs})[:5],
        })
    out.sort(key=lambda g: g["poslednje"], reverse=True)  # newest first...
    out.sort(key=lambda g: g["broj"], reverse=True)  # ...within the most-asked first (stable sort)
    return out


def common(rows: list[dict], role: str, n: int = 20, min_count: int = 2) -> list[str]:
    """Questions this role asks most that got a not-disliked answer: suggestions while typing.
    Never another role's questions, so autocomplete cannot leak what uprava asks. A question asked only once
    may be one person's free text (a name, a salary), so only questions asked at least `min_count` times are
    suggested. The log keeps no user id, so repetition is the closest available stand-in for "several people"."""
    counts: dict[str, list] = {}
    for r in rows:
        if r.get("uloga") != role or not r.get("odgovoreno") or r.get("ocena") == -1:
            continue
        key = " ".join(re.findall(r"\w+", _fold(r["pitanje"])))
        c = counts.setdefault(key, [0, r["pitanje"]])
        c[0] += 1
    return [q for c, q in sorted(counts.values(), key=lambda c: -c[0]) if c >= min_count][:n]


def per_day(rows: list[dict], end: date, days: int = 14) -> list[dict]:
    """Questions per calendar day for the last `days` days up to `end`: all and unanswered (for a sparkline)."""
    out = []
    for i in range(days - 1, -1, -1):
        d = (end - timedelta(days=i)).isoformat()
        day_rows = [r for r in rows if str(r.get("vreme", "")).startswith(d)]
        out.append({"dan": d, "ukupno": len(day_rows), "bez_odgovora": sum(1 for r in day_rows if not r["odgovoreno"])})
    return out


def report(log: QuestionLog, today: date | None = None) -> dict:
    rows = log.rows()
    open_rows = [r for r in rows if not r["zatvoreno"]]
    unanswered = [r for r in open_rows if not r["odgovoreno"]]
    disliked = [r for r in open_rows if r["odgovoreno"] and r["ocena"] == -1]
    answered = sum(1 for r in rows if r["odgovoreno"])
    rated = [r for r in rows if r["ocena"] in (1, -1)]
    return {
        "ukupno": len(rows),
        "odgovoreno": answered,
        "pozitivno": sum(1 for r in rated if r["ocena"] == 1),
        "negativno": sum(1 for r in rated if r["ocena"] == -1),
        "procena_sati": round(answered * MINUTES_SAVED / 60, 1),
        "minuta_po_pitanju": MINUTES_SAVED,
        "praznine": cluster(unanswered),
        "po_danu": per_day(rows, today or date.today()),
        "losi_odgovori": [
            {k: r[k] for k in ("id", "vreme", "uloga", "pitanje", "izvori", "komentar")} for r in sorted(disliked, key=lambda r: r["vreme"], reverse=True)
        ],
    }


def as_eval_cases(log: QuestionLog) -> list[dict]:
    """Disliked answers and closed gaps become eval candidates; a person fills in the expected fact."""
    out = []
    for r in log.rows():
        if r["ocena"] == -1 or (r["zatvoreno"] and not r["odgovoreno"]):
            out.append({"uloga": r["uloga"], "pitanje": r["pitanje"], "izvor": "", "sadrzi": [], "napomena": r.get("komentar") or "iz dnevnika pitanja"})
    return out


def cases_from_closed_gap(log: QuestionLog, ids: list[str], title: str, answer: str) -> list[dict]:
    """Every question in a gap that management answered becomes a regression case: the new document
    must be cited and its key numbers/codes must be in the answer."""
    from app.verify import _anchors  # DocuMind's notion of a checkable fact

    facts = sorted(_anchors(answer), key=len, reverse=True)[:2]
    rows = {r["id"]: r for r in log.rows()}
    return [
        {"uloga": rows[i]["uloga"], "pitanje": rows[i]["pitanje"], "izvor": title, "sadrzi": facts, "tema": "iz dnevnika"}
        for i in ids
        if i in rows
    ]


def append_cases(path: str, cases: list[dict]) -> int:
    existing = []
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            existing = json.load(f)
    seen = {(c["uloga"], c["pitanje"]) for c in existing}
    new = [c for c in cases if (c["uloga"], c["pitanje"]) not in seen]
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(existing + new, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)
    return len(new)
