"""Files a raw meeting transcript: summary, decisions and tasks extracted by the model, the
project matched against the CRM, then saved as a note and indexed so it can be asked about."""
from __future__ import annotations

import os
import re
import unicodedata
from datetime import date, timedelta

from . import sources as src
from .core import Brain


class MeetingError(Exception):
    pass


_fold = src.fold


def match_project(brain: Brain, text: str) -> str | None:
    """Explicit code first (P-101), else the project whose name/client words appear most."""
    code = re.search(r"\bP-\d{3}\b", text)
    projects = {s.projekat: s.extra["projekat"] for s in brain.meta.values() if s.tip == "crm"}
    if code and code.group(0) in projects:
        return code.group(0)
    body = _fold(text)
    scores = []
    for sifra, p in projects.items():
        # 4-letter stems survive Serbian case endings: "krova"/"krovom", "škole"/"školu", "Surčin"/"Surčinu"
        stems = {w[:4] for w in re.findall(r"\w+", _fold(p["naziv"] + " " + p["klijent"])) if len(w) >= 4}
        scores.append((sum(1 for st in stems if re.search(r"\b" + st, body)), sifra))
    scores.sort(reverse=True)
    if not scores or scores[0][0] < 2 or (len(scores) > 1 and scores[0][0] == scores[1][0]):
        return None  # too weak or a tie: better unfiled than filed under the wrong project
    return scores[0][1]


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", _fold(s)).strip("-")[:40] or "sastanak"


DANI = ["ponedeljak", "utorak", "sreda", "četvrtak", "petak", "subota", "nedelja"]


def extract(brain: Brain, transcript: str, datum: str) -> dict:
    if not brain.json_llm:
        raise MeetingError("Model nije podešen")
    day = date.fromisoformat(datum)
    # No project list in the prompt: a small model copies names from it into the summary.
    prompt = (
        "Iz TRANSKRIPTA sastanka građevinske firme izvuci zapisnik. Piši na srpskom (latinica), kratko i tačno. "
        "Uključi SAMO ono što je u transkriptu rečeno; ne dodaj mesta, ljude ni projekte koji se ne pominju. "
        f"Sastanak je održan {datum} ({DANI[day.weekday()]}). Rok upiši kao YYYY-MM-DD ako je rečen dan ili datum "
        "(preračunaj 'sutra', 'petak', 'ponedeljak' od datuma sastanka), inače null. "
        "Naslov je kratak i kaže glavnu temu i mesto.\n"
        'Vrati JSON: {"naslov": str, "rezime": str (2-3 rečenice), "odluke": [str], '
        '"zadaci": [{"ko": str, "sta": str, "rok": str|null}]}\n\n'
        f"TRANSKRIPT:\n{transcript}"
    )
    try:
        out = brain.json_llm.complete_json(prompt)
    except Exception as e:
        raise MeetingError(f"Model nije odgovorio: {e}") from e
    if not isinstance(out, dict) or not str(out.get("rezime", "")).strip():
        raise MeetingError("Model nije vratio zapisnik")
    zadaci = [z for z in out.get("zadaci") or [] if isinstance(z, dict) and z.get("sta")]
    return {
        "naslov": str(out.get("naslov") or "Sastanak").strip(),
        "rezime": str(out["rezime"]).strip(),
        "odluke": [str(o).strip() for o in out.get("odluke") or [] if str(o).strip()],
        "zadaci": [{"ko": str(z.get("ko") or "nije određeno"), "sta": str(z["sta"]), "rok": _deadline(z.get("rok"), day)} for z in zadaci],
    }


def _deadline(value, day: date) -> str | None:
    """Keep a deadline only if it is a real date near the meeting; a wrong date is worse than none."""
    try:
        d = date.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None
    return d.isoformat() if timedelta(days=-7) <= d - day <= timedelta(days=366) else None


def full_names(note: dict, prisutni: str | None) -> dict:
    """'Stefan' -> 'Stefan Ilić' when exactly one person present has that first name."""
    people = [p.strip() for p in (prisutni or "").split(",") if p.strip()]
    for z in note["zadaci"]:
        hits = [p for p in people if p.split()[0].lower() == z["ko"].strip().lower()]
        if len(hits) == 1:
            z["ko"] = hits[0]
    return note


def to_markdown(note: dict, datum: str, pristup: list[str], projekat: str | None, prisutni: str | None) -> str:
    lines = ["---", f"naslov: {note['naslov']}", f"pristup: {', '.join(pristup)}", f"datum: {datum}"]
    if projekat:
        lines.append(f"projekat: {projekat}")
    lines += ["---", f"# {note['naslov']}, {datum}", ""]
    if prisutni:
        lines += [f"Prisutni: {prisutni}.", ""]
    lines += ["## Rezime", note["rezime"], ""]
    if note["odluke"]:
        lines += ["## Odluke", *[f"- {o}" for o in note["odluke"]], ""]
    if note["zadaci"]:
        lines += ["## Zadaci", *[f"- {z['ko']}: {z['sta']}" + (f" (rok {z['rok']})" if z["rok"] else "") for z in note["zadaci"]], ""]
    return "\n".join(lines)


def file_meeting(brain: Brain, transcript: str, pristup: list[str], today: date, datum: str | None = None) -> dict:
    transcript = transcript.strip()
    if len(transcript) < 40:
        raise MeetingError("Transkript je prekratak")
    roles = [r for r in pristup if r in src.ROLES] or ["uprava"]
    datum = datum or today.isoformat()
    prisutni = None
    m = re.search(r"(?im)^\s*prisutni\s*:\s*(.+)$", transcript)
    if m:
        prisutni = m.group(1).strip().rstrip(".")
    note = full_names(extract(brain, transcript, datum), prisutni)
    projekat = match_project(brain, transcript)

    folder = os.path.join(brain.corpus_dir, "sastanci")
    os.makedirs(folder, exist_ok=True)
    base = f"{datum}-{_slug(note['naslov'])}"
    path, n = os.path.join(folder, base + ".md"), 2
    while os.path.exists(path):
        path, n = os.path.join(folder, f"{base}-{n}.md"), n + 1
    with open(path, "w", encoding="utf-8") as f:
        f.write(to_markdown(note, datum, roles, projekat, prisutni))
    doc_id = brain.add(src.load_markdown(path, "sastanak"))
    return {**note, "projekat": projekat, "pristup": roles, "datum": datum, "fajl": os.path.basename(path), "doc_id": doc_id}


def write_faq(corpus_dir: str, title: str, text: str, pristup: list[str], owner: str, today: date) -> str:
    """A written answer to a knowledge gap becomes a normal owned document with a review date."""
    roles = [r for r in pristup if r in src.ROLES] or ["uprava"]
    folder = os.path.join(corpus_dir, "dokumenti")
    os.makedirs(folder, exist_ok=True)
    base = "faq-" + _slug(title)
    path, n = os.path.join(folder, base + ".md"), 2
    while os.path.exists(path):
        path, n = os.path.join(folder, f"{base}-{n}.md"), n + 1
    review = today.replace(year=today.year + 1) if not (today.month == 2 and today.day == 29) else today + timedelta(days=365)
    clean = lambda v: " ".join(str(v).split())  # front matter is one line per key
    with open(path, "w", encoding="utf-8") as f:
        f.write(
            f"---\nnaslov: {clean(title)}\npristup: {', '.join(roles)}\ndatum: {today.isoformat()}\n"
            f"vlasnik: {clean(owner)}\nproveriti_do: {review.isoformat()}\n---\n# {clean(title)}\n\n{text.strip()}\n"
        )
    return path


def write_document(corpus_dir: str, title: str, pages: list[str], pristup: list[str], owner: str, review: str,
                   original: tuple[str, bytes] | None, today: date, public: bool = False, filename: str | None = None) -> str:
    """An uploaded file becomes a normal corpus document (extracted text + front matter); the original
    file is kept next to it in originali/."""
    roles = [r for r in pristup if r in src.ROLES] or ["uprava"]
    folder = os.path.join(corpus_dir, "dokumenti")
    os.makedirs(folder, exist_ok=True)
    base = os.path.splitext(os.path.basename(filename))[0] if filename else _slug(title)  # a new version keeps its file name
    path, n = os.path.join(folder, base + ".md"), 2
    while os.path.exists(path):
        path, n = os.path.join(folder, f"{base}-{n}.md"), n + 1
    clean = lambda v: " ".join(str(v).split())
    head = (f"---\nnaslov: {clean(title)}\npristup: {', '.join(roles)}\ndatum: {today.isoformat()}\n"
            f"vlasnik: {clean(owner)}\nproveriti_do: {clean(review)}\n" + ("spolja: da\n" if public else "") + "---\n")
    body = "\n\n".join(p.strip() for p in pages if p.strip())
    with open(path, "w", encoding="utf-8") as f:
        f.write(head + f"# {clean(title)}\n\n{body}\n")
    if original:
        name, data = original
        ext = os.path.splitext(name)[1].lower()
        odir = os.path.join(corpus_dir, "originali")
        os.makedirs(odir, exist_ok=True)
        with open(os.path.join(odir, os.path.basename(path)[:-3] + ext), "wb") as f:
            f.write(data)
    return path


def add_crm_task(corpus_dir: str, project: str, task: str, owner: str, due: str | None) -> dict:
    """Appends one open task to a CRM project (atomic rewrite of crm.json)."""
    import json

    path = os.path.join(corpus_dir, "crm.json")
    with open(path, encoding="utf-8") as f:
        crm = json.load(f)
    p = next((x for x in crm["projekti"] if x["sifra"] == project), None)
    if p is None:
        raise MeetingError("Projekat ne postoji")
    row = {"opis": " ".join(task.split())[:200], "odgovoran": " ".join(owner.split())[:80], "rok": due or "nije određen", "zavrsen": False}
    if any(t["opis"] == row["opis"] and not t.get("zavrsen") for t in p.get("zadaci", [])):
        raise MeetingError("Isti otvoren zadatak već postoji")
    p.setdefault("zadaci", []).append(row)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(crm, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)
    return row


def update_front_matter(path: str, changes: dict[str, str | None]) -> None:
    """Rewrites selected front-matter keys of a corpus markdown file; None removes a key."""
    with open(path, encoding="utf-8") as f:
        meta, body = src.parse_front_matter(f.read())
    for k, v in changes.items():
        if v is None:
            meta.pop(k, None)
        else:
            meta[k] = " ".join(str(v).split())
    head = "---\n" + "".join(f"{k}: {v}\n" for k, v in meta.items()) + "---\n"
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(head + body)
    os.replace(tmp, path)
