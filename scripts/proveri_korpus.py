"""Checks a client's corpus before the first load: missing access, owners, review dates, broken JSON,
and personal data that would be masked. Exit code 1 when something must be fixed.

    .venv/bin/python scripts/proveri_korpus.py [putanja/do/korpusa]
"""
from __future__ import annotations

import json
import os
import re
import sys
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from brain import sources as src  # noqa: E402

CRM_KEYS = {"sifra", "naziv", "klijent", "kontakt", "status", "faza", "poslovodja", "vrednost_rsd", "rok", "pristup"}
MAIL_KEYS = {"id", "datum", "od", "za", "naslov", "telo", "ceka_odgovor", "pristup"}
EVENT_KEYS = {"datum", "od", "do", "naslov", "mesto", "ucesnici", "pristup"}


def check(root: str) -> tuple[list[str], list[str]]:
    errors, warnings = [], []
    for sub in ("dokumenti", "sastanci"):
        d = os.path.join(root, sub)
        for fn in sorted(os.listdir(d)) if os.path.isdir(d) else []:
            if not fn.endswith((".md", ".txt")):
                continue
            with open(os.path.join(d, fn), encoding="utf-8") as f:
                meta, body = src.parse_front_matter(f.read())
            where = f"{sub}/{fn}"
            if not meta:
                warnings.append(f"{where}: nema zaglavlja; vidi ga samo uprava")
            roles = [r.strip() for r in meta.get("pristup", "").split(",") if r.strip()]
            bad = [r for r in roles if r not in src.ROLES]
            if bad:
                errors.append(f"{where}: nepoznata uloga u pristupu: {', '.join(bad)}")
            if sub == "dokumenti":
                if not meta.get("vlasnik"):
                    warnings.append(f"{where}: nema vlasnika")
                due = meta.get("proveriti_do")
                if not due:
                    warnings.append(f"{where}: nema roka provere")
                else:
                    try:
                        if date.fromisoformat(due) < date.today():
                            warnings.append(f"{where}: rok provere {due} je prošao")
                    except ValueError:
                        errors.append(f"{where}: proveriti_do nije datum (YYYY-MM-DD): {due}")
            if roles != ["uprava"] and src.mask_pii(body) != body:
                warnings.append(f"{where}: sadrži JMBG/račun koji će biti maskiran za {', '.join(r for r in roles if r != 'uprava')}")
            if not body.strip():
                errors.append(f"{where}: prazan dokument")
    for name, keys, pick in (("mejlovi.json", MAIL_KEYS, lambda j: j), ("kalendar.json", EVENT_KEYS, lambda j: j),
                             ("crm.json", CRM_KEYS, lambda j: j.get("projekti", []))):
        path = os.path.join(root, name)
        if not os.path.exists(path):
            warnings.append(f"{name}: ne postoji (preskače se)")
            continue
        try:
            with open(path, encoding="utf-8") as f:
                items = pick(json.load(f))
        except (json.JSONDecodeError, AttributeError) as e:
            errors.append(f"{name}: neispravan JSON ({e})")
            continue
        for i, it in enumerate(items):
            missing = keys - set(it)
            if missing:
                errors.append(f"{name}[{i}]: nedostaje {', '.join(sorted(missing))}")
            elif [r for r in it["pristup"] if r not in src.ROLES]:
                errors.append(f"{name}[{i}]: nepoznata uloga u pristupu")
        if name == "crm.json":
            codes = [it.get("sifra") for it in items]
            if len(codes) != len(set(codes)):
                errors.append("crm.json: šifre projekata se ponavljaju")
            if any(not re.fullmatch(r"P-\d{3}", str(c)) for c in codes):
                errors.append("crm.json: šifra projekta mora biti oblika P-123")
    return errors, warnings


def main() -> int:
    root = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "corpus")
    errors, warnings = check(root)
    for e in errors:
        print("GREŠKA ", e)
    for w in warnings:
        print("pažnja ", w)
    print(f"\n{len(errors)} grešaka, {len(warnings)} upozorenja")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
