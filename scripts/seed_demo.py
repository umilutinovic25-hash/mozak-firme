"""Fills data/pitanja.jsonl with two weeks of realistic questions so the knowledge-gap view has
something to show in a demo. Answered/unanswered is what the corpus really supports.

    .venv/bin/python scripts/seed_demo.py   (adds nothing if the log already has entries)
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from brain.gaps import QuestionLog  # noqa: E402

ROWS = [
    ("2026-10-21T07:12", "teren", "Koji je PIB firme?", False, [], None),
    ("2026-10-23T09:40", "kancelarija", "PIB firme za fakturu?", False, [], None),
    ("2026-10-29T14:05", "teren", "Koji je PIB naše firme?", False, [], None),
    ("2026-10-22T06:55", "teren", "Koliko dana unapred se naručuje pumpa za beton?", False, [], None),
    ("2026-10-30T06:48", "teren", "Kada treba poručiti pumpu za beton?", False, [], None),
    ("2026-10-27T11:20", "kancelarija", "Ko nam radi knjigovodstvo i koji je kontakt?", False, [], None),
    ("2026-10-28T15:02", "teren", "Gde se baca šut i ko plaća kontejner?", False, [], None),
    ("2026-11-02T08:15", "teren", "Šta da radim ako kran otkaže usred betoniranja?", False, [], None),
    ("2026-10-20T07:30", "teren", "Ko odobrava nabavku od 200.000 dinara?", True, ["Procedura nabavke materijala i usluga"], 1),
    ("2026-10-24T13:10", "teren", "Koliko iznosi dnevnica za rad van Beograda?", True, ["Godišnji odmori, bolovanja i putni troškovi"], 1),
    ("2026-10-26T10:00", "kancelarija", "Koliko traje garancija na hidroizolaciju?", True, ["Garancije i reklamacije kupaca", "CRM P-104: Porodična kuća Jovanović, Batajnica"], -1),
    ("2026-10-31T09:25", "kancelarija", "Koja je cena zamene crepa po kvadratu?", True, ["Cenovnik radova 2026"], None),
    ("2026-11-01T12:40", "uprava", "Kolika je ugovorna kazna za krov škole?", True, ["Sastanak: Sastanak uprave (2026-10-30)"], 1),
    ("2026-11-03T07:05", "teren", "Do kada prijavljujem povredu na radu?", True, ["Pravilnik o bezbednosti i zdravlju na radu"], 1),
]
COMMENTS = {"Koliko traje garancija na hidroizolaciju?": "Rekao datum za kuću Jovanović umesto opšteg pravila od 5 godina"}

log = QuestionLog(os.path.join(os.getenv("MOZAK_DATA", "data"), "pitanja.jsonl"))
if log.rows():
    print("Dnevnik već ima unose, ništa nije dodato.")
    sys.exit(0)
for when, role, q, answered, sources, rating in ROWS:
    qid = log.record(q, role, answered, sources, when=when)
    if rating:
        log.rate(qid, rating, COMMENTS.get(q))
print(f"Dodato {len(ROWS)} pitanja.")
