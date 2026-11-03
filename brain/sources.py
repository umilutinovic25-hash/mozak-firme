"""Loads the company's sources (documents, mail, calendar, CRM, meeting notes) as text documents
with metadata: source type, who may see it, date and project."""
from __future__ import annotations

import json
import os
import unicodedata
from dataclasses import dataclass, field

ROLES = ("uprava", "kancelarija", "teren")
TIP_LABELS = {"dokument": "Dokument", "mejl": "Mejl", "kalendar": "Kalendar", "crm": "CRM", "sastanak": "Sastanak"}
ROLE_LABELS = {"uprava": "Uprava", "kancelarija": "Kancelarija", "teren": "Teren"}


@dataclass
class Source:
    name: str  # shown to the user as the citation title
    pages: list[str]
    tip: str  # dokument | mejl | kalendar | crm | sastanak
    pristup: list[str]
    datum: str | None = None
    projekat: str | None = None
    extra: dict = field(default_factory=dict)


import re as _re

# Personal identifiers that no role besides management needs. Business phone numbers stay.
_PII = [  # order matters: an account number contains 13 digits that would look like a JMBG
    (_re.compile(r"(?<!\d)\d{3}-\d{6,13}-\d{2}(?!\d)"), "[račun uklonjen]"),
    (_re.compile(r"\bRS\d{2}(?:\s?\d{4}){4}\s?\d{2}\b"), "[IBAN uklonjen]"),
    (_re.compile(r"(?<!\d)\d{13}(?!\d)"), "[JMBG uklonjen]"),
]


def mask_pii(text: str) -> str:
    for pattern, label in _PII:
        text = pattern.sub(label, text)
    return text


def fold(s: str) -> str:
    """Lowercase, đ->dj, strip diacritics: 'Surčinu' and 'surcinu' match."""
    s = unicodedata.normalize("NFKD", s.lower().replace("đ", "dj"))
    return "".join(c for c in s if not unicodedata.combining(c))


def parse_front_matter(text: str) -> tuple[dict, str]:
    if not text.startswith("---\n"):
        return {}, text
    end = text.find("\n---", 4)
    if end == -1:
        return {}, text
    meta = {}
    for line in text[4:end].splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip()] = v.strip()
    return meta, text[end + 4 :].lstrip("\n")


def _roles(value) -> list[str]:
    items = value if isinstance(value, list) else str(value).split(",")
    roles = [r.strip() for r in items if r.strip() in ROLES]
    return roles or ["uprava"]  # unknown access = most restrictive


def load_markdown(path: str, tip: str) -> Source:
    with open(path, encoding="utf-8") as f:
        meta, body = parse_front_matter(f.read())
    title = meta.get("naslov") or os.path.splitext(os.path.basename(path))[0]
    if tip == "sastanak" and meta.get("datum"):
        title = f"Sastanak: {title} ({meta['datum']})"
    return Source(title, [body], tip, _roles(meta.get("pristup", "uprava")), meta.get("datum"), meta.get("projekat") or None, {"fajl": os.path.basename(path), "vlasnik": meta.get("vlasnik"), "proveriti_do": meta.get("proveriti_do"), "spolja": meta.get("spolja") == "da"})


def mail_text(m: dict) -> str:
    return f"Mejl od: {m['od']}\nZa: {m['za']}\nDatum: {m['datum']}\nNaslov: {m['naslov']}\n\n{m['telo']}"


def event_text(e: dict) -> str:
    who = ", ".join(e.get("ucesnici", []))
    return f"Kalendar, {e['datum']} od {e['od']} do {e['do']}: {e['naslov']}. Mesto: {e['mesto']}. Učesnici: {who}."


def rsd(n: int) -> str:
    return f"{n:,}".replace(",", ".")


def project_public_text(p: dict) -> str:
    """What a client may be told about their own project: no internal tasks, people or notes."""
    return f"Projekat {p['sifra']}: {p['naziv']}. Status: {p['status']}. Faza: {p['faza']}. Ugovoreni rok: {p['rok']}."


def project_text(p: dict) -> str:
    lines = [
        f"CRM projekat {p['sifra']}: {p['naziv']}",
        f"Klijent: {p['klijent']} (kontakt: {p['kontakt']})",
        f"Status: {p['status']}. Faza: {p['faza']}.",
        f"Poslovođa: {p['poslovodja']}. Vrednost: {rsd(p['vrednost_rsd'])} RSD. Rok: {p['rok']}.",
        "Otvoreni zadaci:",
    ]
    for t in p.get("zadaci", []):
        state = "završen" if t.get("zavrsen") else "otvoren"
        lines.append(f"- {t['opis']} (odgovoran: {t['odgovoran']}, rok: {t['rok']}, {state})")
    return "\n".join(lines)


def load_corpus(root: str) -> list[Source]:
    out = _load_corpus(root)
    for s in out:
        if s.pristup != ["uprava"]:  # anything a non-management role can retrieve is masked at ingest
            s.pages = [mask_pii(p) for p in s.pages]
    return out


def _load_corpus(root: str) -> list[Source]:
    out: list[Source] = []
    for sub, tip in (("dokumenti", "dokument"), ("sastanci", "sastanak")):
        d = os.path.join(root, sub)
        if os.path.isdir(d):
            for fn in sorted(os.listdir(d)):
                if fn.endswith((".md", ".txt")):
                    out.append(load_markdown(os.path.join(d, fn), tip))
    mails = _json(root, "mejlovi.json", [])
    for m in mails:
        out.append(Source(f"Mejl: {m['naslov']} ({m['datum'][:10]})", [mail_text(m)], "mejl", _roles(m["pristup"]), m["datum"][:10], m.get("projekat"), {"mejl": m}))
    for e in _json(root, "kalendar.json", []):
        out.append(Source(f"Kalendar: {e['naslov']} ({e['datum']})", [event_text(e)], "kalendar", _roles(e["pristup"]), e["datum"], e.get("projekat"), {"dogadjaj": e}))
    for p in _json(root, "crm.json", {}).get("projekti", []):
        out.append(Source(f"CRM {p['sifra']}: {p['naziv']}", [project_text(p)], "crm", _roles(p["pristup"]), p.get("azurirano"), p["sifra"], {"projekat": p}))
    return out


def _json(root: str, name: str, default):
    path = os.path.join(root, name)
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)
