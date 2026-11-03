from datetime import date

import pytest
from fastapi.testclient import TestClient

from brain import briefing, gaps, meetings
from brain.api import create_app
from brain.sources import load_corpus, parse_front_matter
from conftest import FakeJson

DAY = date(2026, 11, 4)


def test_corpus_loads_every_source_type():
    tips = {s.tip for s in load_corpus("corpus")}
    assert tips == {"dokument", "mejl", "kalendar", "crm", "sastanak"}


def test_front_matter_parsed_and_stripped():
    meta, body = parse_front_matter("---\nnaslov: X\npristup: uprava, teren\n---\n# Telo")
    assert meta == {"naslov": "X", "pristup": "uprava, teren"} and body == "# Telo"


def test_unknown_access_defaults_to_management_only(tmp_path):
    (tmp_path / "dokumenti").mkdir()
    (tmp_path / "dokumenti" / "x.md").write_text("bez zaglavlja", encoding="utf-8")
    assert load_corpus(str(tmp_path))[0].pristup == ["uprava"]


def test_field_role_cannot_see_salaries_or_bank_meeting(brain):
    teren = {s["naziv"] for s in brain.visible_sources("teren")}
    uprava = {s["naziv"] for s in brain.visible_sources("uprava")}
    assert not any("Platni razredi" in n or "Banka Intesa" in n or "Sastanak uprave" in n for n in teren)
    assert any("Platni razredi" in n for n in uprava)
    assert teren < uprava


def test_answer_sources_respect_role(brain):
    *_, (kind, done) = list(brain.ask("Kolika je neto plata poslovođe gradilišta?", "teren"))
    assert kind == "done"
    allowed = brain.allowed("teren")
    assert all(s["doc_id"] in allowed for s in done["sources"])
    assert not any("Platni" in s["doc"] for s in done["sources"])


def test_answer_sources_carry_source_type(brain):
    *_, (_, done) = list(brain.ask("Ko odobrava nabavku preko 500.000 RSD?", "uprava"))
    assert done["answered"] and done["sources"][0]["tip"] in {"dokument", "mejl", "kalendar", "crm", "sastanak"}


def test_unknown_role_rejected(brain):
    with pytest.raises(ValueError):
        brain.allowed("gost")


def test_reload_is_idempotent_and_drops_removed_sources(brain, corpus):
    n = brain.stats()["izvori"]
    assert brain.load()["izvori"] == n
    import os

    os.remove(os.path.join(corpus, "dokumenti", "garancije.md"))
    assert brain.load()["izvori"] == n - 1
    assert not any("Garancije" in d["doc"] for d in brain.rag.documents())


# ---- briefing -----------------------------------------------------------
def test_briefing_for_management(brain):
    b = briefing.build(brain, "uprava", DAY)
    late = [t["opis"] for t in b["zadaci"] if t["stanje"] == "kasni"]
    assert any("privremenu situaciju" in t for t in late)  # rok 3.11.
    assert any("produženje roka" in t for t in late)  # rok 2.11.
    assert b["zadaci"][0]["stanje"] == "kasni"  # late first
    assert {e["datum"] for e in b["dogadjaji"]} <= {"2026-11-04", "2026-11-05"}
    assert any(m["id"] == "m8" for m in b["mejlovi"])
    assert any(v["mejl"] == "m8" and "situaciju" in v["zadatak"] for v in b["veze"])
    assert b["prioriteti_izvor"] == "pravila" and b["prioriteti"]  # model down -> rules


def test_briefing_for_field_hides_office_items(brain):
    b = briefing.build(brain, "teren", DAY)
    assert not any(m["id"] in {"m3", "m8"} for m in b["mejlovi"])
    assert all(t["projekat"] in {"P-101", "P-102"} for t in b["zadaci"])
    assert not any("Banka" in e["naslov"] for e in b["dogadjaji"])


def test_briefing_priorities_ranked_by_rules(brain):
    brain.json_llm = FakeJson({"prioriteti": ["a", "b", "c"]})  # model is ignored unless switched on
    b = briefing.build(brain, "uprava", DAY)
    assert b["prioriteti_izvor"] == "pravila"
    first, second = b["prioriteti"][:2]
    assert first.startswith("Kasni: Poslati opštini zahtev") and "Rok za krov škole" in first  # task + its mail = one item
    assert second.startswith("Kasni: Ispostaviti 4. privremenu situaciju") and "Situacija broj 4" in second
    assert len(b["prioriteti"]) == 3


def test_briefing_model_only_rephrases_same_items(brain, monkeypatch):
    monkeypatch.setenv("MOZAK_BRIFING_MODEL", "1")
    brain.json_llm = FakeJson({"prioriteti": ["Prvo ovo.", "Pa ovo.", "Pa ono."]})
    b = briefing.build(brain, "uprava", DAY)
    assert b["prioriteti"] == ["Prvo ovo.", "Pa ovo.", "Pa ono."] and b["prioriteti_izvor"] == "model"
    assert "Poslati opštini zahtev" in brain.json_llm.prompts[0].split("STAVKE:")[1].splitlines()[1]
    brain.json_llm = FakeJson({"prioriteti": ["Spojio sam sve u jedno."]})  # dropped items -> keep rules
    assert briefing.build(brain, "uprava", DAY)["prioriteti_izvor"] == "pravila"


# ---- meetings -----------------------------------------------------------
TRANSCRIPT = """Prisutni: Dragan Mitić, Stefan Ilić
Dragan: Stefane, kako stoji krov škole u Surčinu?
Stefan: Stari crep je skinut, sutra počinjemo sa letvama. Fali nam 300 komada crepa.
Dragan: Dobro, Jelena neka poruči crep od Krovnog Centra do petka."""

NOTE = {
    "naslov": "Stanje krova škole",
    "rezime": "Stari crep je skinut, počinje postavljanje letvi.",
    "odluke": ["Poručiti 300 komada crepa"],
    "zadaci": [{"ko": "Jelena Pavlović", "sta": "Poručiti crep od Krovnog Centra", "rok": "2026-11-06"}, {"ko": "x"}],
    "projekat": "P-999",
}


def test_meeting_matched_to_project_by_name(brain):
    assert meetings.match_project(brain, TRANSCRIPT) == "P-102"
    assert meetings.match_project(brain, "Razgovor o P-104 i vlazi") == "P-104"
    assert meetings.match_project(brain, "Kafa i kolači za slavu.") is None


def test_meeting_filed_saved_and_searchable(brain, corpus):
    brain.json_llm = FakeJson(NOTE)
    out = meetings.file_meeting(brain, TRANSCRIPT, ["uprava", "teren"], DAY)
    assert out["projekat"] == "P-102"  # rule match wins over the model's invalid P-999
    assert len(out["zadaci"]) == 1  # task without "sta" dropped
    assert out["doc_id"] in brain.allowed("teren") and out["doc_id"] not in brain.allowed("kancelarija")
    import os

    text = open(os.path.join(corpus, "sastanci", out["fajl"]), encoding="utf-8").read()
    assert "projekat: P-102" in text and "Prisutni: Dragan Mitić, Stefan Ilić." in text
    brain.load()  # survives a reload from disk
    assert out["doc_id"] in brain.meta


def test_meeting_errors_are_explicit(brain):
    with pytest.raises(meetings.MeetingError):
        meetings.file_meeting(brain, "kratko", ["uprava"], DAY)
    brain.json_llm = FakeJson({"naslov": "x"})  # no summary
    with pytest.raises(meetings.MeetingError):
        meetings.file_meeting(brain, TRANSCRIPT, ["uprava"], DAY)
    brain.json_llm = FakeJson(fail=True)
    with pytest.raises(meetings.MeetingError):
        meetings.file_meeting(brain, TRANSCRIPT, ["uprava"], DAY)


# ---- API ----------------------------------------------------------------
def test_api_end_to_end(brain, tmp_path):
    c = TestClient(create_app(brain, gaps.QuestionLog(str(tmp_path / "log.jsonl"))))
    assert c.get("/api/info").json()["izvori"] == brain.stats()["izvori"]
    assert c.get("/api/izvori", params={"uloga": "gost"}).status_code == 400
    assert c.get("/api/brifing", params={"uloga": "kancelarija"}).json()["uloga"] == "kancelarija"
    r = c.post("/api/pitaj", json={"pitanje": "Koliko iznosi dnevnica?", "uloga": "teren"})
    assert "event: done" in r.text
    brain.json_llm = FakeJson(NOTE)
    r = c.post("/api/sastanak", json={"transkript": TRANSCRIPT, "pristup": ["uprava"]})
    assert r.status_code == 200 and r.json()["projekat"] == "P-102"
    assert c.post("/api/sastanak", json={"transkript": "kratko"}).status_code == 422
    assert c.get("/").status_code == 200


def test_meeting_project_not_fooled_by_side_mention(brain):
    t = "Stefan: Krov škole u Surčinu, fali crep. Dragan: Ekipa sa Zemuna dolazi u ponedeljak."
    assert meetings.match_project(brain, t) == "P-102"
    assert meetings.match_project(brain, "Ekipa sa Zemuna i krov.") is None  # weak/tied -> unfiled


def test_meeting_prompt_has_date_but_no_project_list(brain):
    brain.json_llm = FakeJson(NOTE)
    meetings.file_meeting(brain, TRANSCRIPT, ["uprava"], DAY)
    prompt = brain.json_llm.prompts[0]
    assert "2026-11-04 (sreda)" in prompt and "Batajnica" not in prompt and "P-104" not in prompt


def test_meeting_bad_deadline_dropped_and_names_completed(brain):
    note = {**NOTE, "zadaci": [{"ko": "Stefan", "sta": "Skela", "rok": "2023-11-06"}, {"ko": "Dragan", "sta": "Kontejner", "rok": "sutra"}]}
    brain.json_llm = FakeJson(note)
    out = meetings.file_meeting(brain, TRANSCRIPT, ["uprava"], DAY)
    assert out["zadaci"] == [{"ko": "Stefan Ilić", "sta": "Skela", "rok": None}, {"ko": "Dragan Mitić", "sta": "Kontejner", "rok": None}]


# ---- freshness ------------------------------------------------------------
class CiteMarker:
    """Test LLM: cites whichever source in the prompt contains `marker`."""

    def __init__(self, marker):
        self.marker, self.prompt = marker, ""

    def stream(self, prompt):
        import re

        self.prompt = prompt
        sources = prompt.split("IZVORI:", 1)[1].split("PITANJE:", 1)[0]
        for n, body in re.findall(r"^\[(\d+)\] (.*?)(?=^\[\d+\] |\Z)", sources, re.M | re.S):
            if self.marker in body:
                yield f"Odgovor iz izvora [{n}]."
                return
        yield "NEMA_ODGOVORA"


def test_model_sees_source_type_and_date(brain):
    brain.rag.llm = CiteMarker("Betoniranje ploče 4. sprata planira")
    list(brain.ask("Kada je betoniranje ploče 4. sprata P-101?", "teren", today=DAY))
    p = brain.rag.llm.prompt
    assert "(Sastanak, 2026-10-28)" in p and "važi NOVIJI izvor" in p


def test_newer_uncited_mail_flagged_against_older_meeting(brain):
    brain.rag.llm = CiteMarker("Betoniranje ploče 4. sprata planira")  # cites the 28.10. meeting
    *_, (_, done) = list(brain.ask("Kada je betoniranje ploče 4. sprata, kran pomeren?", "teren", k=6, today=DAY))
    notes = done["noviji_izvori"]
    assert any(n["datum"] == "2026-11-03" and "Kran" in n["doc"] for n in notes), done["sources"]


def test_stale_document_flagged(brain):
    brain.rag.llm = CiteMarker("Hidroizolacija ravnog krova")
    *_, (_, done) = list(brain.ask("Cenovnik radova: hidroizolacija ravnog krova cena po m²?", "kancelarija", k=8, today=DAY))
    stale = [s for s in done["sources"] if s["n"] in done["zastareli_izvori"]]
    assert stale and all("Cenovnik" in s["doc"] and s["vlasnik"] == "Jelena Pavlović" for s in stale)
    *_, (_, fresh) = list(brain.ask("Ko odobrava nabavku preko 500.000?", "teren", today=DAY))
    assert not fresh["zastareli_izvori"]


# ---- knowledge gaps --------------------------------------------------------
def test_gap_clustering_groups_rephrasings():
    rows = [
        {"id": "1", "vreme": "2026-11-01T08:00", "uloga": "teren", "pitanje": "Koji je PIB firme?"},
        {"id": "2", "vreme": "2026-11-02T08:00", "uloga": "kancelarija", "pitanje": "PIB firme?"},
        {"id": "3", "vreme": "2026-11-03T08:00", "uloga": "teren", "pitanje": "Koliko dana unapred se naručuje pumpa za beton?"},
        {"id": "4", "vreme": "2026-11-03T09:00", "uloga": "teren", "pitanje": "Kada treba poručiti pumpu za beton?"},
        {"id": "5", "vreme": "2026-11-03T10:00", "uloga": "teren", "pitanje": "Gde se baca šut i ko plaća kontejner?"},
    ]
    g = {frozenset(x["ids"]) for x in gaps.cluster(rows)}
    assert g == {frozenset({"1", "2"}), frozenset({"3", "4"}), frozenset({"5"})}


def test_gap_loop_through_api(brain, tmp_path):
    log = gaps.QuestionLog(str(tmp_path / "log.jsonl"))
    c = TestClient(create_app(brain, log))
    brain.rag.llm = CiteMarker("ne postoji nigde")  # model abstains -> unanswered
    for q in ("Koji je PIB firme?", "PIB firme?"):
        r = c.post("/api/pitaj", json={"pitanje": q, "uloga": "teren"})
        assert '"pitanje_id"' in r.text
    assert c.get("/api/praznine", params={"uloga": "teren"}).status_code == 403
    rep = c.get("/api/praznine", params={"uloga": "uprava"}).json()
    assert rep["ukupno"] == 2 and rep["odgovoreno"] == 0 and rep["praznine"][0]["broj"] == 2
    ids = rep["praznine"][0]["ids"]
    r = c.post("/api/praznine/odgovor", params={"uloga": "uprava"},
               json={"ids": ids, "naslov": "Podaci o firmi", "tekst": "PIB firme Kovač Gradnja je 104512339.", "pristup": ["uprava", "teren"]})
    assert r.status_code == 200 and r.json()["zatvoreno"] == 2
    assert c.get("/api/praznine", params={"uloga": "uprava"}).json()["praznine"] == []
    assert any(s["naziv"] == "Podaci o firmi" for s in brain.visible_sources("teren"))
    assert len(c.get("/api/praznine/eval", params={"uloga": "uprava"}).json()) == 2


def test_rating_and_disliked_answers(brain, tmp_path):
    log = gaps.QuestionLog(str(tmp_path / "log.jsonl"))
    qid = log.record("Koliko je dnevnica?", "teren", True, ["Godišnji odmori"])
    other = log.record("Ko odobrava nabavku?", "teren", True, ["Procedura nabavke"])
    c = TestClient(create_app(brain, log))
    assert c.post(f"/api/ocena/{qid}", json={"ocena": -1, "komentar": "Stari iznos"}).status_code == 200
    assert c.post(f"/api/ocena/{other}", json={"ocena": 1}).status_code == 200
    assert c.post("/api/ocena/nema", json={"ocena": 1}).status_code == 404
    assert c.post(f"/api/ocena/{qid}", json={"ocena": 0}).status_code == 404
    rep = gaps.report(log)
    assert (rep["pozitivno"], rep["negativno"]) == (1, 1)
    assert rep["losi_odgovori"][0]["komentar"] == "Stari iznos"
    assert rep["procena_sati"] == round(2 * gaps.MINUTES_SAVED / 60, 1)


def test_faq_front_matter_cannot_be_broken_by_title(tmp_path):
    from brain.sources import load_markdown

    path = meetings.write_faq(str(tmp_path), "Naslov\npristup: teren", "Tekst odgovora.", ["teren", "gost"], "Ana", DAY)
    s = load_markdown(path, "dokument")
    assert s.pristup == ["teren"] and s.extra["proveriti_do"] == "2027-11-04" and "pristup" in s.name


# ---- reply drafts -------------------------------------------------------------
from brain import drafts  # noqa: E402
from app.verify import verify_answer  # noqa: E402


def test_draft_uses_project_context_and_strips_citations(brain):
    brain.json_llm = FakeJson({"nacrt": "Poštovana gospođo Ristić, zahtev za produženje šaljemo [1]. Rok je [DOPUNITI: datum slanja].\nPozdrav, Marko Kovač"})
    d = drafts.draft(brain, "m3", "uprava", DAY)
    prompt = brain.json_llm.prompts[0]
    assert "Rok za krov škole" in prompt and "CRM P-102" in prompt
    assert "[1]" not in d["za_slanje"] and "[DOPUNITI: datum slanja]" in d["za_slanje"]
    assert d["dopuniti"] == ["[DOPUNITI: datum slanja]"] and d["primalac"] == "Snežana Ristić"
    assert d["izvori"][0]["doc"] == "Mejl na koji se odgovara"
    assert all("Mejl: Rok za krov" not in s["doc"] for s in d["izvori"][1:])  # not retrieved a second time


def test_draft_respects_role(brain):
    brain.json_llm = FakeJson({"nacrt": "x"})
    with pytest.raises(drafts.DraftError, match="ne postoji"):
        drafts.draft(brain, "m8", "teren", DAY)  # office-only mail
    with pytest.raises(drafts.DraftError, match="ne postoji"):
        drafts.draft(brain, "m99", "uprava", DAY)
    d = drafts.draft(brain, "m6", "teren", DAY)  # field mail, field role
    assert not any("Platni" in s["doc"] or "Sastanak uprave" in s["doc"] for s in d["izvori"])


def test_draft_api_errors(brain, tmp_path):
    c = TestClient(create_app(brain, gaps.QuestionLog(str(tmp_path / "l.jsonl"))))
    brain.json_llm = FakeJson({"nacrt": ""})
    assert c.post("/api/nacrt", json={"mejl_id": "m3", "uloga": "uprava"}).status_code == 422
    assert c.post("/api/nacrt", json={"mejl_id": "m8", "uloga": "teren"}).status_code == 404


def test_external_draft_sees_only_client_safe_sources(brain):
    brain.json_llm = FakeJson({"nacrt": "Poštovani, situaciju šaljemo do petka [1]."})
    d = drafts.draft(brain, "m8", "uprava", DAY)  # Investinvest, external
    prompt = brain.json_llm.prompts[0]
    assert d["spoljni"]
    for secret in ("Banka Intesa", "kreditna linija", "Ispostaviti 4. privremenu", "Platni", "Nikola Petrović"):
        assert secret not in prompt, secret
    assert all(s["doc"].startswith(("Cenovnik", "Garancije", "CRM P-101")) for s in d["izvori"][1:])
    internal = drafts.draft(brain, "m6", "uprava", DAY)  # Nikola -> Dragan, internal
    assert not internal["spoljni"] and "Otvoreni zadaci" in brain.json_llm.prompts[1]


def test_draft_sentence_verdicts():
    text = ("Poštovana gospođo Ristić,\nGarancija je 5 godina [1]. Zahtev sam već poslao. Cena je 99 RSD [1]. "
            "Pregled je 9. novembra u Zemunu [1]. [DOPUNITI: rok].\nS poštovanjem, Marko")
    src = ["Na hidroizolaciju dajemo 5 godina garancije. Pregled je zakazan 9. novembra u Zemunu."]
    v = {s["tekst"]: s["ocena"] for s in drafts.sentences(text, src)}
    assert v["Pregled je 9. novembra u Zemunu [1]."] == "ok"  # not split at "9."
    assert v["Garancija je 5 godina [1]."] == "ok"
    assert v["Cena je 99 RSD [1]."] == "nepotvrdjeno"
    assert v["Zahtev sam već poslao."] == "bez_izvora"
    assert v["[DOPUNITI: rok]."] == "dopuniti"
    assert v["Poštovana gospođo Ristić,"] == "uctivost"


# ---- telegram bot -------------------------------------------------------------
from brain import telegram_bot as tg  # noqa: E402


def _msg(chat, text):
    return {"update_id": 1, "message": {"chat": {"id": chat}, "text": text}}


def test_bot_users_parsed_strictly():
    assert tg.parse_users("123:teren, -45:uprava, 9:gost, x:teren, 7") == {123: "teren", -45: "uprava"}


def test_bot_unknown_chat_gets_only_its_id(brain, tmp_path):
    bot = tg.Bot(brain, {1: "teren"}, gaps.QuestionLog(str(tmp_path / "l.jsonl")), lambda: DAY)
    [(chat, reply)] = bot.handle(_msg(555, "Koja je neto plata poslovođe?"))
    assert chat == 555 and "555" in reply and "175" not in reply and "Platni" not in reply
    assert bot.log.rows() == []


def test_bot_answers_with_role_and_logs(brain, tmp_path):
    brain.rag.llm = CiteMarker("Dnevnica za rad van Beograda")
    bot = tg.Bot(brain, {1: "teren"}, gaps.QuestionLog(str(tmp_path / "l.jsonl")), lambda: DAY)
    [(_, reply)] = bot.handle(_msg(1, "Koliko iznosi dnevnica van Beograda?"))
    assert "Godišnji odmori" in reply
    assert bot.log.rows()[0]["uloga"] == "teren"
    [(_, brief)] = bot.handle(_msg(1, "/brifing"))
    assert brief.startswith("Brifing za 2026-11-04") and "Banka" not in brief
    assert "Teren" in bot.handle(_msg(1, "/start"))[0][1]
    assert bot.handle({"update_id": 2, "edited_message": {}}) == []
