"""Refuse by rule when the question is about something only sources hidden from the role talk about."""
from app.rag import Hit
from app.stores import Chunk


def hit(doc, text):
    return Hit(chunk=Chunk(doc_id="x", doc=doc, page=1, text=text, heading=None), score=1.0, dense=1.0, bm25=1.0)


def test_penalty_synonyms_need_a_source_that_names_the_penalty(brain):
    rain = hit("Sastanak: Koordinacija", "Marko šalje zahtev za produženje roka zbog kiše.")
    assert brain.rag._topic_missing("Koliki je penal po danu ako zakasnimo sa krovom škole?", [rain])
    assert brain.rag._topic_missing("Kolika je kazna za kašnjenje?", [rain])
    board = hit("Sastanak uprave", "Ugovorna kazna je 0,2% vrednosti ugovora po danu kašnjenja, najviše 10%.")
    assert not brain.rag._topic_missing("Koliki je penal po danu?", [board])  # penal = ugovorna kazna


def test_name_only_in_hidden_sources_is_refused(brain):
    teren = brain.allowed("teren")
    assert brain.rag.hidden_name("Šta je Ana iz Tri Lista pitala u vezi ponude?", teren) in ("Ana", "Tri Lista")
    assert brain.rag.hidden_name("Šta je Ana iz Tri Lista pitala u vezi ponude?", brain.allowed("kancelarija")) is None
    assert brain.rag.hidden_name("Ko pregleda skelu na Cara Dušana?", teren) is None  # visible to teren
    # a name in no visible source gets the same answer whether hidden sources have it or not (no existence oracle)
    assert brain.rag.hidden_name("Koliko košta Mercedes Sprinter?", teren) == "Mercedes Sprinter"
    assert brain.rag.hidden_name("Šta radi Nikoli Petroviću sutra?", teren) is None  # inflected visible name
    assert brain.rag.retrieve("Šta je Ana iz Tri Lista pitala u vezi ponude?", 4, "hybrid", teren) == []


def test_names_skip_sentence_starts_and_acronyms(brain):
    names = brain.rag._names("Pitanje: Koliko RSD košta crep? Ana iz Tri Lista zove - Marko zna.")
    assert "Koliko" not in names and "RSD" not in names and "Marko" not in names
    assert "Tri Lista" in names


def test_visible_name_wins_and_mail_bodies_are_not_checked(brain):
    teren = brain.allowed("teren")
    assert brain.rag.hidden_name("Šta pita Ana iz Tri Lista i ko pregleda skelu na Cara Dušana?", teren) is None
    assert brain.rag.hidden_name("Ponuda za Tri Lista\nPozdrav, Ana", teren) is None
