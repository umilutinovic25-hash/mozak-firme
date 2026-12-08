from brain.ranges import amounts, range_notes

TABLE = """| Iznos nabavke (bez PDV-a) | Ko odobrava | Uslov |
|---|---|---|
| do 50.000 RSD | poslovođa gradilišta | račun se predaje kancelariji do petka |
| 50.000 do 500.000 RSD | Dragan Mitić, tehnički direktor | trebovanje preko Jelene Pavlović |
| preko 500.000 RSD | Marko Kovač, vlasnik | najmanje tri pisane ponude |"""


def test_amounts_in_questions():
    assert amounts("Ko odobrava kupovinu materijala od 300 hiljada?") == [300_000]
    assert amounts("nabavka od 200.000 dinara") == [200_000]
    assert amounts("račun 300000 RSD") == [300_000]
    assert amounts("ponuda od 2 miliona dinara") == [2_000_000]
    assert amounts("oko 1,5 miliona") == [1_500_000]
    assert amounts("20 hiljada dinara") == [20_000]


def test_numbers_that_are_not_money_are_ignored():
    assert amounts("garancija je 5 godina") == []
    assert amounts("sprat 4, rok 10. novembra") == []
    assert amounts("P-101 i 3 radnika") == []


def _who(question):
    return range_notes(question, TABLE)


def test_amount_gets_the_row_it_falls_into():
    (note,) = _who("Ko odobrava kupovinu materijala od 300 hiljada?")
    assert "300.000" in note and "50.000 do 500.000 RSD" in note
    assert "Ko odobrava: Dragan Mitić, tehnički direktor" in note
    assert "Poslovođa" not in note and "Marko" not in note


def test_open_ended_rows():
    assert "Marko Kovač" in _who("nabavka od 2 miliona dinara")[0]
    assert "poslovođa gradilišta" in _who("račun od 20 hiljada dinara")[0]


def test_boundaries_are_inclusive_at_the_top_only():
    assert "poslovođa gradilišta" in _who("tačno 50.000 dinara")[0]
    assert "Dragan Mitić" in _who("tačno 50.001 dinara")[0]
    assert "Dragan Mitić" in _who("tačno 500.000 dinara")[0]
    assert "Marko Kovač" in _who("tačno 500.001 dinar")[0]


def test_no_amount_or_no_range_table_means_no_note():
    assert _who("Ko odobrava nabavku?") == []
    assert range_notes("od 300 hiljada", "| Ime | Uloga |\n|---|---|\n| Dragan | tehnički direktor |") == []
    assert range_notes("od 300 hiljada", "Obična rečenica bez tabele.") == []


def test_retrieval_adds_the_note_to_the_policy_chunk(brain):
    allowed = brain.allowed("teren")
    hits = brain.rag.retrieve("Ko odobrava kupovinu materijala od 300 hiljada?", 4, doc_ids=allowed)
    text = " ".join(h.chunk.text for h in hits)
    assert "spada u red" in text and "Dragan Mitić" in text


def test_note_is_per_question_and_never_written_into_the_index(brain):
    allowed = brain.allowed("teren")
    brain.rag.retrieve("Ko odobrava kupovinu materijala od 300 hiljada?", 4, doc_ids=allowed)
    hits = brain.rag.retrieve("Ko odobrava kupovinu materijala?", 4, doc_ids=allowed)
    assert all("spada u red" not in h.chunk.text for h in hits)
