"""An older passage about a project gets a note before the model sees it when a newer mail/meeting about the same
project was retrieved too (rule, not model). The note rides on a copy of the hit, never the index."""
from datetime import date

from conftest import FakeJson  # noqa: F401


def _hits(brain, q, role="teren"):
    return brain.rag.retrieve(q, 8, "hybrid", brain.allowed(role))


def _hit(brain, doc_prefix, needle=""):
    from app.rag import Hit
    c = next(c for c in brain.rag.store.chunks if c.doc.startswith(doc_prefix) and needle in c.text)
    return Hit(chunk=c, score=1.0, dense=1.0, bm25=1.0)


def test_older_meeting_note_points_to_newer_mail(brain):
    meeting = _hit(brain, "Sastanak: Koordinacija", "10. novembar")
    floor3 = _hit(brain, "Sastanak: Koordinacija", "26. oktobra")
    mail = _hit(brain, "Mejl: Kran")
    out = {id(h0): h for h0, h in zip((meeting, floor3, mail), brain.rag._with_newer_notes([meeting, floor3, mail]))}
    assert "10. novembar [zastarelo: noviji izvor (Mejl, 2026-11-03) kaže 12. novembar]" in out[id(meeting)].chunk.text
    assert "zastarelo" not in out[id(floor3)].chunk.text  # 3rd floor, other fact: no conflict, no noise
    assert out[id(mail)].chunk.text == mail.chunk.text  # the newest source is untouched


def test_note_never_written_into_index(brain):
    _hits(brain, "Kad se betonira 4. sprat na P-101 i zašto je pomereno, kran?")
    assert not any("noviji izvor" in c.text for c in brain.rag.store.chunks)


def test_documents_and_other_projects_get_no_note(brain):
    hits = _hits(brain, "Ko odobrava nabavku od 200.000 dinara?")
    assert not any("noviji izvor" in h.chunk.text for h in hits)


def test_conflict_tag_lands_in_the_conflicting_sentence_on_every_date():
    from brain.core import date_conflicts
    old = "Isporuka materijala je 15. marta. Plaćanje fakture ide do 15. marta."
    new = "Plaćanje fakture pomeramo do 20. aprila."
    assert [(s.rstrip("."), o, n) for s, o, n in date_conflicts(old, new)] == [("Plaćanje fakture ide do 15. marta", "15. marta", "20. aprila")]
    two = "Betoniranje ploče je 10. novembar, a pumpa za betoniranje ploče stiže 9. novembra."
    newer = "Betoniranje ploče pomeramo za 12. novembar, pumpa za betoniranje ploče stiže 11. novembra."
    got = {(o, n) for _, o, n in date_conflicts(two, newer)}
    assert ("10. novembar", "12. novembar") in got
