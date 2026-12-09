"""Every eval case is satisfiable on the corpus: the cited source exists, the role may see it, the fact is literally
in it, and a refusal's forbidden words exist somewhere in the corpus (a hidden fact or a tempting wrong number, such
as the purchase limit 50.000 for a pay question). Guards both sets against typos."""
import json
import os
import sys

import pytest

from brain import sources as src

ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, os.path.join(ROOT, "eval"))
import grading  # noqa: E402

CORPUS = src.load_corpus(os.path.join(ROOT, "corpus"))
CASES = [(f, c) for f in ("pitanja.json", "pitanja-skrivena.json") if os.path.exists(os.path.join(ROOT, "eval", f))
         for c in json.load(open(os.path.join(ROOT, "eval", f), encoding="utf-8"))]


def visible(role):
    return [s for s in CORPUS if role in s.pristup]


@pytest.mark.parametrize("fname,case", [x for x in CASES if not x[1].get("odbij")], ids=lambda x: str(x)[:50])
def test_answerable_case_is_in_a_visible_source(fname, case):
    hits = [s for s in visible(case["uloga"]) if case["izvor"].lower() in s.name.lower()]
    assert hits, f"{fname}: nema vidljivog izvora '{case['izvor']}' za {case['uloga']}"
    if not case.get("ili_upozorenje"):
        text = "\n".join(p for s in hits for p in s.pages)
        missing = [w for w in case["sadrzi"] if not grading.has_fact(text, w)]
        assert not missing, f"{fname}: {missing} nije doslovno u {[s.name for s in hits]}"


@pytest.mark.parametrize("fname,case", [x for x in CASES if x[1].get("odbij")], ids=lambda x: str(x)[:50])
def test_refusal_forbidden_words_exist_in_corpus(fname, case):
    every = "\n".join(p for s in src._load_corpus(os.path.join(ROOT, "corpus")) for p in s.pages)
    typos = [w for w in case.get("zabranjeno", []) if not grading.has_fact(every, w)]
    assert not typos, f"{fname}: {typos} ne postoji nigde u korpusu"
