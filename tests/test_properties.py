"""Property testovi: tvrdnje o pristupu i ličnim podacima koje moraju važiti za svaki ulaz.

Ovo su mesta gde bi greška značila curenje podataka (uloga vidi tuđi dokument, JMBG ostane u tekstu),
pa ih Hypothesis proverava na hiljadama generisanih ulaza umesto na par ručnih primera.
"""
import re

from hypothesis import HealthCheck, given, settings, strategies as st

from brain import sources as src

role_like = st.sampled_from(list(src.ROLES)) | st.text(max_size=12)


@given(st.one_of(st.lists(role_like, max_size=5), st.text(max_size=40)))
def test_pristup_je_uvek_poznat_i_nikad_prazan(value):
    roles = src._roles(value)
    assert roles and set(roles) <= set(src.ROLES)


@given(st.lists(st.text(max_size=12).filter(lambda r: r.strip() not in src.ROLES), max_size=5))
def test_nepoznat_pristup_znaci_samo_uprava(value):
    assert src._roles(value) == ["uprava"]


filler = st.text(alphabet="abcčćdđ ,.:-\n", max_size=30)
jmbg = st.text(alphabet="0123456789", min_size=13, max_size=13)


@given(st.lists(st.tuples(filler, jmbg), min_size=1, max_size=4), filler)
def test_jmbg_nikad_ne_ostaje_posle_maskiranja(parts, tail):
    text = "".join(f + j for f, j in parts) + tail
    masked = src.mask_pii(text)
    assert not re.search(r"(?<!\d)\d{13}(?!\d)", masked)


@given(st.text(max_size=200))
def test_maskiranje_je_idempotentno(text):
    once = src.mask_pii(text)
    assert src.mask_pii(once) == once


@settings(max_examples=40, deadline=None, suppress_health_check=[HealthCheck.function_scoped_fixture])
@given(st.sampled_from(list(src.ROLES)), st.text(alphabet="abcdefghijklmnoprstuvz šđčćž?", min_size=3, max_size=60))
def test_pretraga_vraca_samo_dozvoljene_dokumente(brain, role, question):
    ids = brain.allowed(role)
    assert ids == {d for d, s in brain.meta.items() if role in s.pristup}
    hits = brain.rag.retrieve(question, 8, "hybrid", ids or {"__none__"})
    assert {h.chunk.doc_id for h in hits} <= ids
