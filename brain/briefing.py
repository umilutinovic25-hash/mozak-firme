"""Daily briefing: what today holds for a role. The facts are collected deterministically from
calendar, CRM and mail; the model only writes the short 'start here' paragraph."""
from __future__ import annotations

import os
from datetime import date, timedelta

from .core import Brain


def collect(brain: Brain, role: str, today: date) -> dict:
    ids = brain.allowed(role)
    visible = [s for i, s in brain.meta.items() if i in ids]
    d0, d1 = today.isoformat(), (today + timedelta(days=1)).isoformat()

    events = sorted(
        (s.extra["dogadjaj"] for s in visible if s.tip == "kalendar" and s.datum in (d0, d1)),
        key=lambda e: (e["datum"], e["od"]),
    )
    tasks = []
    for s in visible:
        if s.tip != "crm":
            continue
        p = s.extra["projekat"]
        for t in p.get("zadaci", []):
            if t.get("zavrsen") or t["rok"] > d1:
                continue
            state = "kasni" if t["rok"] < d0 else ("danas" if t["rok"] == d0 else "sutra")
            tasks.append({**t, "projekat": p["sifra"], "naziv_projekta": p["naziv"], "stanje": state})
    tasks.sort(key=lambda t: ({"kasni": 0, "danas": 1, "sutra": 2}[t["stanje"]], t["rok"]))

    mails = sorted(
        (s.extra["mejl"] for s in visible if s.tip == "mejl" and s.extra["mejl"].get("ceka_odgovor")),
        key=lambda m: m["datum"],
    )
    # A mail and an open task about the same project are usually the same problem: link them.
    linked = [
        {"mejl": m["id"], "zadatak": t["opis"], "projekat": t["projekat"]}
        for m in mails
        for t in tasks
        if m.get("projekat") and m["projekat"] == t["projekat"] and _related(m, t)
    ]
    stale = sorted(
        ({"naziv": s.name, "vlasnik": s.extra.get("vlasnik"), "proveriti_do": s.extra.get("proveriti_do")}
         for s in visible if s.tip == "dokument" and s.extra.get("proveriti_do") and s.extra["proveriti_do"] < d0),
        key=lambda x: x["proveriti_do"],
    )
    return {
        "datum": d0,
        "uloga": role,
        "zastareli_dokumenti": stale,
        "dogadjaji": events,
        "zadaci": tasks,
        "mejlovi": [{k: m[k] for k in ("id", "datum", "od", "naslov", "telo", "projekat")} for m in mails],
        "veze": linked,
    }


def _related(mail: dict, task: dict) -> bool:
    words = {w.strip(".,").lower() for w in (mail["naslov"] + " " + mail["telo"]).split() if len(w) > 4}
    task_words = {w.strip(".,").lower() for w in task["opis"].split() if len(w) > 4}
    return bool({w[:6] for w in words} & {w[:6] for w in task_words})


def ranked(data: dict) -> list[dict]:
    """Top 3 by rule: late tasks, then today's tasks, then unanswered mail. A linked mail rides
    along with its task so the two are one priority, not two."""
    by_task = {}
    for v in data["veze"]:
        by_task.setdefault(v["zadatak"], v["mejl"])
    mails = {m["id"]: m for m in data["mejlovi"]}
    out, used = [], set()
    for t in [t for t in data["zadaci"] if t["stanje"] in ("kasni", "danas")]:
        m = mails.get(by_task.get(t["opis"]))
        if m:
            used.add(m["id"])
        out.append({"zadatak": t, "mejl": m})
    out += [{"zadatak": None, "mejl": m} for m in data["mejlovi"] if m["id"] not in used]
    return out[:3]


def rule_text(item: dict) -> str:
    t, m = item["zadatak"], item["mejl"]
    if t:
        head = {"kasni": "Kasni", "danas": "Danas"}[t["stanje"]]
        extra = f"; čeka i mejl „{m['naslov']}“ ({_sender(m)})" if m else ""
        return f"{head}: {t['opis']} ({t['odgovoran']}, rok {t['rok']}){extra}."
    return f"Odgovoriti na mejl „{m['naslov']}“ ({_sender(m)})."


def _sender(m: dict) -> str:
    return m["od"].split("<")[0].strip()


def _facts(item: dict) -> str:
    t, m = item["zadatak"], item["mejl"]
    parts = []
    if t:
        parts.append(f"zadatak [{t['stanje']}] {t['projekat']}: {t['opis']}, odgovoran {t['odgovoran']}, rok {t['rok']}")
    if m:
        parts.append(f"mejl od {_sender(m)} ({m['datum']}), naslov \"{m['naslov']}\": {m['telo']}")
    return " | ".join(parts)


def build(brain: Brain, role: str, today: date) -> dict:
    data = collect(brain, role, today)
    items = ranked(data)
    focus, source = [rule_text(i) for i in items] or ["Nema hitnih stavki za danas."], "pravila"
    # Off by default: gemma3:4b turned "late, not sent" into "he sent it" in testing. Rules decide WHAT
    # and in which order either way; a stronger model (MOZAK_BRIFING_MODEL=1) only rephrases.
    if brain.json_llm and items and os.getenv("MOZAK_BRIFING_MODEL") == "1":
        numbered = "\n".join(f"{n}. {_facts(i)}" for n, i in enumerate(items, 1))
        prompt = (
            "Ti si asistent u građevinskoj firmi Kovač Gradnja. Za svaku numerisanu stavku napiši TAČNO jednu kratku "
            "rečenicu na srpskom (latinica): šta treba uraditi, ko to radi i zašto je hitno (rok, kašnjenje ili šta klijent čeka). "
            "Zadrži isti redosled i isti broj stavki. Koristi samo činjenice iz stavke, bez izmišljanja.\n"
            'Vrati JSON: {"prioriteti": ["...", "..."]}\n\n'
            f"DANAS: {data['datum']}\nSTAVKE:\n{numbered}"
        )
        try:
            out = brain.json_llm.complete_json(prompt).get("prioriteti") or []
            out = [str(x).strip() for x in out if str(x).strip()]
            if len(out) == len(items):  # anything else means the model dropped or merged items
                focus, source = out, "model"
        except Exception:  # model down or bad JSON: the rule-based focus is still correct
            pass
    return {**data, "prioriteti": focus, "prioriteti_izvor": source}
