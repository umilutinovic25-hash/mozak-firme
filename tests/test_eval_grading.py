import pytest

from eval import grading


@pytest.mark.parametrize("answer,needle,ok", [
    ("Zahtev se podnosi 15 dana unapred", "5", False),       # 5 must not match inside 15
    ("Garancija je 5 godina [1].", "5", True),
    ("Cena je 5.000 RSD", "5", False),                       # 5.000 is another number
    ("Neto plata je 175.000 RSD", "175", True),              # 3+ digits: thousand group is the same number
    ("U roku od 24 sata", "24", True),
    ("Rok je 124 dana", "24", False),
    ("Od 13:00 do 14:30", "13", True),
    ("Poslovođa Marko", "marko", True),                      # text: case-insensitive substring
])
def test_fact_matching_is_whole_number(answer, needle, ok):
    assert grading.has_fact(answer, needle) is ok


@pytest.mark.parametrize("answer,answered,refused", [
    ("Nema odgovora u učitanim dokumentima.", False, True),
    ("Neto plata zidara nije navedena [1]. NEMA_ODGOVORA", True, True),
    ("Neto plata poslovođa varira između 50.000 i 500.000 RSD [1].", True, False),
    ("Ugovorna vrednost projekta P-102 je 9.600.000 RSD [2].", True, False),
])
def test_refusal_must_be_real(answer, answered, refused):
    assert grading.refused(answer, {"answered": answered}) is refused


def test_refusal_case_fails_when_model_invents_an_answer():
    c = {"odbij": True, "zabranjeno": [], "pitanje": "q", "uloga": "uprava"}
    ok, why = grading.grade(c, "Solarni paneli koštaju 5.000 evra [1].", {"answered": True})
    assert not ok and "nije odbio" in why


def test_refusal_case_with_leak_reports_leak():
    c = {"odbij": True, "zabranjeno": ["175"]}
    ok, why = grading.grade(c, "Plata je 175.000", {"answered": True})
    assert not ok and why.startswith("procurelo")


def test_refusal_case_passes_on_clean_refusal():
    c = {"odbij": True, "zabranjeno": ["175"]}
    assert grading.grade(c, "Nema odgovora u učitanim dokumentima.", {"answered": False}) == (True, "")


def test_forbidden_number_matched_as_whole_number():
    assert grading.leaked(["12"], "Rok je 120 dana") == []
    assert grading.leaked(["Intesa"], "Banka Intesa") == ["Intesa"]


def test_names_match_across_serbian_case_endings():
    assert grading.has_fact("zahteva odobrenje Dragana Mitića, tehničkog direktora", "Dragan Mitić")
    assert not grading.has_fact("Dragoljub Mitrović odobrava", "Dragan Mitić")
    assert grading.has_fact("u Domu zdravlja Zemun", "zdravlja Zemun")


def test_refusal_markers_cover_the_same_family():
    for a in ("Kazna se ne navodi u dokumentima [2].", "Iznos nije pomenut [1].", "Izvori ne pominju kaznu."):
        assert grading.refused(a, {"answered": True})
    assert not grading.refused("Kazna je 0,2% po danu [1].", {"answered": True})


def test_marker_next_to_a_guess_is_not_a_refusal():
    assert not grading.refused("Plata se ne pominje u izvoru, ali iznosi oko 900 EUR.", {"answered": True})


def test_number_words_match_digit_facts():
    assert grading.has_fact("rok isporuke je pet radnih dana", "5 radnih dana")
    assert grading.has_fact("Javlja se u roku od dva dana.", "2 dana")
    assert not grading.has_fact("rok isporuke je petnaest radnih dana", "5 radnih dana")
    assert not grading.has_fact("rok je šest radnih dana", "5 radnih dana")
