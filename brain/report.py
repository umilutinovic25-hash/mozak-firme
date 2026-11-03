"""Weekly report for the owner: what is late, what people asked, what the brain could not answer,
which documents went stale and an honest time-saved estimate. Facts only, no model."""
from __future__ import annotations

import re
from collections import Counter
from datetime import date, timedelta

from . import briefing, gaps
from .core import Brain
from .sources import fold

_STOP = gaps._STOP | {"koliko", "iznosi", "moram", "kome", "kada", "treba", "firme", "nase", "naše"}


def topics(questions: list[str], n: int = 5) -> list[tuple[str, int]]:
    words = Counter()
    for q in questions:
        for w in {w for w in re.findall(r"\w+", fold(q)) if len(w) >= 5 and w not in _STOP}:
            words[w[:6]] += 1
    return [(w, c) for w, c in words.most_common(n) if c >= 2]


def weekly(brain: Brain, log: gaps.QuestionLog, today: date) -> dict:
    start = today - timedelta(days=7)
    rows = [r for r in log.rows() if r["vreme"][:10] > start.isoformat()]
    answered = [r for r in rows if r["odgovoreno"]]
    b = briefing.collect(brain, "uprava", today)
    rep = gaps.report(log)
    return {
        "od": (start + timedelta(days=1)).isoformat(),
        "do": today.isoformat(),
        "pitanja": len(rows),
        "odgovoreno": len(answered),
        "po_ulozi": dict(Counter(r["uloga"] for r in rows)),
        "teme": topics([r["pitanje"] for r in rows]),
        "korisno": sum(r["ocena"] == 1 for r in rows),
        "nekorisno": sum(r["ocena"] == -1 for r in rows),
        "procena_sati": round(len(answered) * gaps.MINUTES_SAVED / 60, 1),
        "minuta_po_pitanju": gaps.MINUTES_SAVED,
        "kasni": [t for t in b["zadaci"] if t["stanje"] == "kasni"],
        "otvorene_praznine": rep["praznine"][:5],
        "zatvorene_praznine": sum(1 for r in rows if r["zatvoreno"]),
        "zastareli_dokumenti": b["zastareli_dokumenti"],
    }


def to_markdown(r: dict) -> str:
    out = [f"# Nedeljni izveštaj, Kovač Gradnja ({r['od']} – {r['do']})", ""]
    out += [f"- Pitanja: **{r['pitanja']}**, odgovoreno iz izvora: **{r['odgovoreno']}**"
            + (f" ({', '.join(f'{k} {v}' for k, v in r['po_ulozi'].items())})" if r["po_ulozi"] else ""),
            f"- Ocene: {r['korisno']} korisnih, {r['nekorisno']} nekorisnih",
            f"- Ušteđeno: ~{r['procena_sati']} h (procena: {r['minuta_po_pitanju']} min po odgovorenom pitanju)", ""]
    if r["kasni"]:
        out += ["## Kasni", *[f"- {t['opis']} ({t['projekat']}, {t['odgovoran']}, rok {t['rok']})" for t in r["kasni"]], ""]
    if r["otvorene_praznine"]:
        out += ["## Šta ljudi pitaju, a nigde nije zapisano", *[f"- {g['pitanje']} ({g['broj']}×, {', '.join(g['uloge'])})" for g in r["otvorene_praznine"]], ""]
    if r["zastareli_dokumenti"]:
        out += ["## Dokumenti za proveru", *[f"- {d['naziv']}: rok provere {d['proveriti_do']}, vlasnik {d['vlasnik'] or 'nije određen'}" for d in r["zastareli_dokumenti"]], ""]
    if r["teme"]:
        out += ["## Najčešće teme pitanja", *[f"- {w}… ({c}×)" for w, c in r["teme"]], ""]
    return "\n".join(out).rstrip() + "\n"
