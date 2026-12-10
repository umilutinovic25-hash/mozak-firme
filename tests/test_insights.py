import io
import json
import os
from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from brain import gaps, insights, security
from brain.api import create_app
from conftest import FakeJson

TODAY = date(2026, 11, 4)


def client(brain, tmp_path):
    app = create_app(brain, gaps.QuestionLog(str(tmp_path / "l.jsonl")),
                     guard=({"testserver"}, {}, security.Admission(2), security.RateLimit(1000)),
                     audit_path=str(tmp_path / "a.jsonl"))
    return TestClient(app)


def doc_id(brain, part):
    return next(i for i, s in brain.meta.items() if part in s.name)


# ---- 1 confidence ----
def _done(sources, ok=True, answered=True):
    return {"answered": answered, "sources": sources,
            "verification": {"checked": 1, "unsupported": 0 if ok else 1, "invalid_citations": []}}


def test_confidence_bands():
    a = {"n": 1, "doc_id": "a", "datum": "2026-10-30"}
    b = {"n": 2, "doc_id": "b", "datum": "2026-10-01"}
    assert insights.confidence("x [1] y [2]", _done([a, b]), TODAY)["nivo"] == "visoka"
    assert insights.confidence("x [1]", _done([a, b]), TODAY)["nivo"] == "srednja"
    assert insights.confidence("x [1] [2]", _done([a, b], ok=False), TODAY)["nivo"] == "niska"
    assert insights.confidence("x [1] [2]", _done([{**a, "zastarelo": True}, b]), TODAY)["nivo"] == "srednja"
    assert insights.confidence("", _done([], answered=False), TODAY)["nivo"] == "niska"
    old = [{**a, "datum": "2024-01-01"}, {**b, "datum": "2024-01-02"}]
    assert insights.confidence("[1] [2]", _done(old), TODAY)["nivo"] == "srednja"  # two sources, but over a year old


def test_confidence_counts_grouped_citations():
    # model often writes [1, 2]: both sources count, same as [1] [2]
    a = {"n": 1, "doc_id": "a", "datum": "2026-10-30"}
    b = {"n": 2, "doc_id": "b", "datum": "2026-10-01"}
    assert insights.confidence("x [1, 2]", _done([a, b]), TODAY)["nivo"] == "visoka"


def test_cited_numbers_reads_single_and_grouped():
    from brain.core import cited_numbers
    assert cited_numbers("a [1] b [3, 4] c [2;5] [DOPUNITI]") == {1, 2, 3, 4, 5}
    assert cited_numbers("bez citata") == set()


# ---- 2 simplify ----
def test_simplify_flags_new_numbers(brain):
    brain.json_llm = FakeJson({"tekst": "Nabavku do 50.000 dinara odobrava poslovođa [1], a važi 30 dana."})
    r = insights.simplify(brain, "Nabavke do 50.000 RSD odobrava poslovođa [1].")
    assert r["novi_brojevi"] == ["30"]
    brain.json_llm = FakeJson(fail=True)
    with pytest.raises(insights.ExtraError):
        insights.simplify(brain, "tekst")


# ---- 7 asked before ----
def test_asked_before_same_role_only_and_lists_changed_sources(brain):
    then = datetime(2026, 11, 1, 10, 0)
    nab = brain.meta[doc_id(brain, "abavk")]
    rows = [{"uloga": "teren", "pitanje": "Ko odobrava nabavku od 200.000 dinara?", "odgovoreno": True, "vreme": then.isoformat(),
             "otisci": {nab.name: "staraverzija"}},  # the cited procedure had other content back then
            {"uloga": "uprava", "pitanje": "Ko odobrava nabavku od 200.000 dinara?", "odgovoreno": True, "vreme": "2026-11-03T10:00:00"}]
    r = insights.asked_before(brain, rows, "Ko odobrava nabavku od 200.000 dinara", "teren", then + timedelta(days=3))
    assert r["dana"] == 3 and r["vreme"] == then.isoformat()
    assert any(x["naziv"] == nab.name and x["zasto"] == "izmenjen od tada" for x in r["novo"])
    assert {x["doc_id"] for x in r["novo"]} <= brain.allowed("teren")
    assert insights.asked_before(brain, rows, "Koliko traje garancija na krov?", "teren", then) is None
    assert insights.asked_before(brain, rows, "Ko odobrava nabavku od 200.000 dinara", "kancelarija", then) is None


# ---- 11 summaries ----
def test_summaries_scoped_and_filled(brain):
    s = insights.summaries(brain, "teren")
    assert s and set(s) <= brain.allowed("teren")
    assert all(v["minuta"] >= 1 and v["sazetak"] for v in s.values())
    assert doc_id(brain, "Platni razredi") not in s


# ---- 12 read receipts ----
def test_read_receipts_per_version(brain, tmp_path):
    log = insights.ReadLog(str(tmp_path / "r.jsonl"))
    bzr = doc_id(brain, "BZR") if any("BZR" in s.name for s in brain.meta.values()) else doc_id(brain, "bezbedn")
    assert log.confirm(brain, "teren", bzr, "Nikola Petrović")["vec"] is False
    assert log.confirm(brain, "teren", bzr, "nikola petrović")["vec"] is True
    st = log.status(brain, bzr)
    assert [p["ime"] for p in st["potvrdili"]] == ["Nikola Petrović"] and "Nikola Petrović" not in st["nisu_potvrdili"]
    with pytest.raises(insights.ExtraError) as e:
        log.confirm(brain, "teren", doc_id(brain, "Platni razredi"), "Nikola Petrović")
    assert e.value.status == 404
    # a changed document needs a new confirmation
    s = brain.meta[bzr]
    s.pages = [s.pages[0] + "\nNovi član: kaciga je obavezna i u kontejneru."]
    st = log.status(brain, bzr)
    assert st["potvrdili"] == [] and st["stara_verzija"] == ["Nikola Petrović"]


def test_read_receipt_api_management_only(brain, tmp_path):
    c = client(brain, tmp_path)
    d = next(i for i in brain.allowed("teren") if brain.meta[i].tip == "dokument")
    assert c.post(f"/api/procitao/{d}", json={"ime": "Stefan Ilić", "uloga": "teren"}).status_code == 200
    assert c.get(f"/api/procitano/{d}?uloga=teren").status_code == 403
    assert c.get(f"/api/procitano/{d}?uloga=uprava").json()["potvrdili"][0]["ime"] == "Stefan Ilić"


# ---- 13 versions ----
def _upload(c, title, text, role="uprava"):
    return c.post("/api/dokument", data={"naslov": title, "vlasnik": "Marko Kovač", "proveriti_do": "2027-11-01",
                                          "pristup": "uprava,kancelarija,teren", "uloga": role},
                  files={"fajl": ("c.txt", text.encode(), "text/plain")})


def test_new_version_archives_old_and_compares(brain, tmp_path):
    c = client(brain, tmp_path)
    r1 = _upload(c, "Cenovnik betona", "Beton C25/30 košta 11.500 RSD po kubiku.").json()
    assert r1["nova_verzija"] is False
    r2 = _upload(c, "Cenovnik betona", "Beton C25/30 košta 12.300 RSD po kubiku.").json()
    assert r2["nova_verzija"] is True and r2["fajl"] == r1["fajl"]
    same = [s for s in brain.meta.values() if s.name == "Cenovnik betona"]
    assert len(same) == 1 and "12.300" in same[0].pages[0]  # only the new version is searchable
    v = c.get(f"/api/verzije/{r2['doc_id']}?uloga=teren").json()
    assert len(v["ranije"]) == 1
    d = c.get(f"/api/verzije/{r2['doc_id']}/uporedi?v={v['ranije'][0]['verzija']}&uloga=teren").json()
    assert any("12.300" in x for x in d["dodato"]) and any("11.500" in x for x in d["uklonjeno"])
    assert c.get(f"/api/verzije/{r2['doc_id']}/uporedi?v=../../x&uloga=teren").status_code == 404


def test_versions_in_same_second_keep_archive_order(brain, tmp_path, monkeypatch):
    fixed = datetime(2026, 11, 4, 10, 0, 0)
    from brain import api
    monkeypatch.setattr(api, "datetime", type("D", (datetime,), {"now": classmethod(lambda cls: fixed)}))
    c = client(brain, tmp_path)
    for price in ("1", "2", "3"):
        r = _upload(c, "Cenovnik peska", f"Pesak košta {price}00 RSD po toni.").json()
    v = c.get(f"/api/verzije/{r['doc_id']}?uloga=uprava").json()["ranije"]
    assert [x["verzija"] for x in v] == ["20261104T100000-2", "20261104T100000"]  # newest archived first
    d = c.get(f"/api/verzije/{r['doc_id']}/uporedi?v={v[0]['verzija']}&uloga=uprava").json()
    assert any("200" in x for x in d["uklonjeno"]) and any("300" in x for x in d["dodato"])


# ---- 14 contradictions ----
def test_contradiction_found_between_two_documents(brain):
    d = os.path.join(brain.corpus_dir, "dokumenti")
    for fn, n, day in (("a.md", "95", "2026-09-01"), ("b.md", "102", "2026-10-15")):
        with open(os.path.join(d, fn), "w", encoding="utf-8") as f:
            f.write(f"---\nnaslov: Cene {fn}\npristup: uprava\ndatum: {day}\n---\n# Cene\n\nCena rebraste armature B500 kod dobavljača Metal Promet iznosi {n} RSD po kilogramu.\n")
    brain.load()
    found = insights.contradictions(brain, "uprava")
    hit = next(x for x in found if {x["a"]["naziv"], x["b"]["naziv"]} == {"Cene a.md", "Cene b.md"})
    assert hit["b"]["datum"] == "2026-10-15"  # newer source second
    assert not any("Cene a.md" in (x["a"]["naziv"], x["b"]["naziv"]) for x in insights.contradictions(brain, "teren"))


# ---- 15 glossary ----
def test_glossary_scoped_project_codes(brain):
    up = {t["termin"] for t in insights.glossary(brain, "uprava")}
    te = {t["termin"] for t in insights.glossary(brain, "teren")}
    assert "BZR" in up and "P-101" in up
    crm_teren = {s.projekat for i, s in brain.meta.items() if s.tip == "crm" and i in brain.allowed("teren")}
    assert {t for t in te if t.startswith("P-")} == crm_teren


# ---- 16 mail import ----
EML = (b"From: Ana Markovic <ana@trilist.rs>\r\nTo: Jelena Pavlovic <jelena@kovac.rs>\r\nSubject: Ponuda za fasadu\r\n"
       b"Date: Mon, 2 Nov 2026 09:30:00 +0100\r\nMessage-ID: <abc123@trilist.rs>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n"
       b"Postovani, molim ponudu za fasadu do 20. novembra.\r\n")


def test_mail_import_access_and_duplicates(brain, tmp_path):
    c = client(brain, tmp_path)
    up = lambda role, pristup="uprava,kancelarija": c.post("/api/mejl", data={"uloga": role, "pristup": pristup},
                                                           files={"fajl": ("m.eml", EML, "message/rfc822")})
    assert up("teren").status_code == 403
    r = up("kancelarija")
    assert r.status_code == 200 and r.json()["pristup"] == ["kancelarija", "uprava"]
    assert up("kancelarija").status_code == 409
    sid = doc_id(brain, "Ponuda za fasadu")
    assert sid in brain.allowed("kancelarija") and sid not in brain.allowed("teren")
    bad = c.post("/api/mejl", data={"uloga": "uprava"}, files={"fajl": ("m.txt", b"x", "text/plain")})
    assert bad.status_code == 415


# ---- 17 scan ----
def test_scan_builds_pdf_and_document(brain, tmp_path, monkeypatch):
    from PIL import Image

    from brain import extras
    monkeypatch.setattr(extras, "ocr_image", lambda name, data, max_chars=1000: f"Strana {name}: pregled skele svakog jutra.")
    imgs = []
    for k in range(2):
        b = io.BytesIO()
        Image.new("RGB", (60, 80), (255, 255, 255)).save(b, "PNG")
        imgs.append(("slike", (f"s{k}.png", b.getvalue(), "image/png")))
    c = client(brain, tmp_path)
    form = {"naslov": "Uputstvo za skelu", "vlasnik": "Dragan Mitić", "proveriti_do": "2027-06-01", "uloga": "kancelarija"}
    r = c.post("/api/skeniraj", data=form, files=imgs).json()
    assert r["strana"] == 2 and r["pdf"] is True
    pdf = os.path.join(brain.corpus_dir, "originali", r["fajl"][:-3] + ".pdf")
    assert open(pdf, "rb").read(4) == b"%PDF"
    assert "uprava" in brain.meta[r["doc_id"]].pristup
    assert c.post("/api/skeniraj", data={**form, "uloga": "teren"}, files=imgs).status_code == 403


# ---- 18 gap draft ----
def test_gap_draft_management_only_and_flags_invented_numbers(brain, tmp_path):
    brain.json_llm = FakeJson({"naslov": "Parking", "tekst": "Parking je iza zgrade, mesto 77. [DOPUNITI: ko dodeljuje mesta]"})
    r = insights.draft_for_gap(brain, "Gde se parkira službeni kombi?")
    assert r["dopuniti"] == 1 and "77" in r["novi_brojevi"]
    c = client(brain, tmp_path)
    assert c.post("/api/praznine/nacrt?uloga=teren", json={"pitanje": "Gde je parking?"}).status_code == 403


# ---- 20 shared conversation ----
def test_shared_conversation_same_role_only(brain, tmp_path):
    c = client(brain, tmp_path)
    cid = c.post("/api/razgovor", json={"uloga": "teren", "poruke": [{"q": "Ko odobrava?", "a": "Poslovođa [1]."}]}).json()["id"]
    assert c.get(f"/api/razgovor/{cid}?uloga=teren").json()["poruke"][0]["q"] == "Ko odobrava?"
    other, missing = c.get(f"/api/razgovor/{cid}?uloga=uprava"), c.get("/api/razgovor/AAAAAAAAAAAA?uloga=teren")
    assert other.status_code == missing.status_code == 404 and other.json() == missing.json()
    assert c.get("/api/razgovor/..%2f..%2fx?uloga=teren").status_code == 404


# ---- 22 weekly plan ----
def test_weekly_plan_puts_overdue_today(brain):
    p = insights.weekly_plan(brain, "uprava", TODAY)
    assert len(p["dani"]) == 7 and p["dani"][0]["datum"] == "2026-11-04"
    assert any(x.get("stanje") == "kasni" for x in p["dani"][0]["stavke"])
    one = insights.weekly_plan(brain, "uprava", TODAY, "Nikola Petrović")
    items = [x for d in one["dani"] for x in d["stavke"]]
    assert items and all("Nikola Petrović" in x["ko"] for x in items)


# ---- 24 decisions ----
def test_decisions_from_meetings_scoped(brain):
    up = insights.decisions(brain, "uprava")
    assert any(d["ko"] == "Marko Kovač" and d["projekat"] == "P-102" for d in up)
    assert not any(d["sastanak"].startswith("Sastanak: Sastanak uprave") for d in insights.decisions(brain, "teren"))


# ---- 25 risk ----
def test_project_risk_reasons(brain):
    r = insights.project_risk(brain, "uprava", "P-101", TODAY)
    assert r["nivo"] in ("zuto", "crveno") and any("kasn" in x for x in r["razlozi"])
    from brain import extras
    assert all("rizik" in p for p in extras.projects(brain, "uprava", TODAY))


# ---- 26 ask one document ----
def test_ask_only_one_source_respects_role(brain):
    hidden = doc_id(brain, "Platni razredi")
    done = [p for k, p in brain.ask("Koja je plata?", "teren", only=hidden) if k == "done"][0]
    assert done["sources"] == []
    mine = next(i for i in brain.allowed("teren") if brain.meta[i].tip == "dokument")
    done = [p for k, p in brain.ask("nabavka", "teren", only=mine) if k == "done"][0]
    assert {s["doc_id"] for s in done["sources"]} <= {mine}


def test_pitaj_stream_has_confidence(brain, tmp_path):
    c = client(brain, tmp_path)
    body = c.post("/api/pitaj", json={"pitanje": "Ko odobrava nabavku?", "uloga": "teren"}).text
    done = json.loads(body.split("event: done\ndata: ")[1].split("\n")[0])
    assert done["pouzdanost"]["nivo"] in ("visoka", "srednja", "niska") and "ranije" in done


# ---- 29 brand ----
def test_brand_falls_back_on_bad_values(tmp_path):
    p = tmp_path / "b.json"
    p.write_text(json.dumps({"firma": "Mostogradnja", "boja": "red; x", "boja_tamna": "#123456", "logo": "../x.svg"}))
    b = insights.load_brand(str(p), str(tmp_path))
    assert b["firma"] == "Mostogradnja" and b["boja"] == "#b5541c" and b["boja_tamna"] == "#123456" and b["logo"] is None


# ---- review fixes ----
def test_old_version_keeps_its_access(brain, tmp_path):
    c = client(brain, tmp_path)
    form = {"naslov": "Budžet 2027", "vlasnik": "Marko Kovač", "proveriti_do": "2027-11-01", "uloga": "uprava"}
    c.post("/api/dokument", data={**form, "pristup": "uprava"}, files={"fajl": ("b.txt", "Rezerva za kazne 4.000.000 RSD.".encode(), "text/plain")})
    r = c.post("/api/dokument", data={**form, "pristup": "uprava,teren"}, files={"fajl": ("b.txt", "Budžet je odobren.".encode(), "text/plain")}).json()
    assert r["nova_verzija"] is True
    assert c.get(f"/api/verzije/{r['doc_id']}?uloga=teren").json()["ranije"] == []
    old = c.get(f"/api/verzije/{r['doc_id']}?uloga=uprava").json()["ranije"][0]["verzija"]
    leak = c.get(f"/api/verzije/{r['doc_id']}/uporedi?v={old}&uloga=teren")
    assert leak.status_code == 404 and "4.000.000" not in leak.text


def test_failed_new_version_restores_old_file(brain, tmp_path, monkeypatch):
    from brain import meetings
    c = client(brain, tmp_path)
    form = {"naslov": "Cenovnik šljunka", "vlasnik": "Marko Kovač", "proveriti_do": "2027-11-01", "uloga": "uprava"}
    r1 = c.post("/api/dokument", data=form, files={"fajl": ("a.txt", "Šljunak 900 RSD po toni.".encode(), "text/plain")}).json()

    def boom(*a, **k):
        raise OSError("disk pun")
    monkeypatch.setattr(meetings, "write_document", boom)
    with pytest.raises(OSError):
        c.post("/api/dokument", data=form, files={"fajl": ("a.txt", "Šljunak 950 RSD po toni.".encode(), "text/plain")})
    assert os.path.exists(os.path.join(brain.corpus_dir, "dokumenti", r1["fajl"]))


def test_scan_with_existing_title_is_a_new_version(brain, tmp_path, monkeypatch):
    from PIL import Image

    from brain import extras
    monkeypatch.setattr(extras, "ocr_image", lambda name, data, max_chars=1000: "Pregled skele svakog jutra pre rada.")
    b = io.BytesIO(); Image.new("RGB", (40, 40), (255, 255, 255)).save(b, "PNG")
    c = client(brain, tmp_path)
    form = {"naslov": "Uputstvo za skelu", "vlasnik": "Dragan Mitić", "proveriti_do": "2027-06-01", "uloga": "uprava"}
    first = c.post("/api/skeniraj", data=form, files=[("slike", ("a.png", b.getvalue(), "image/png"))]).json()
    second = c.post("/api/skeniraj", data=form, files=[("slike", ("a.png", b.getvalue(), "image/png"))]).json()
    assert second["nova_verzija"] is True and second["fajl"] == first["fajl"]
    assert sum(1 for s in brain.meta.values() if s.name == "Uputstvo za skelu") == 1


def test_concurrent_mail_imports_keep_both(brain):
    import threading
    mails = [EML.replace(b"abc123", f"m{k}".encode()).replace(b"Ponuda za fasadu", f"Ponuda {k}".encode()) for k in range(8)]
    ts = [threading.Thread(target=insights.import_mail, args=(brain, m, ["kancelarija"], None)) for m in mails]
    [t.start() for t in ts]; [t.join() for t in ts]
    with open(os.path.join(brain.corpus_dir, "mejlovi.json"), encoding="utf-8") as f:
        titles = {m["naslov"] for m in json.load(f)}
    assert {f"Ponuda {k}" for k in range(8)} <= titles


@pytest.mark.parametrize("content", ["{\"firma\": \"X\",}", "[1, 2]", "\"tekst\""])
def test_broken_brand_file_falls_back(tmp_path, content):
    p = tmp_path / "b.json"
    p.write_text(content)
    assert insights.load_brand(str(p), str(tmp_path)) == insights.DEFAULT_BRAND


def test_convo_id_rejects_trailing_newline(tmp_path):
    store = insights.ConvoStore(str(tmp_path))
    cid = store.save("teren", [{"q": "a", "a": "b"}])
    with pytest.raises(insights.ExtraError):
        store.load(cid + "\n", "teren")


def test_only_management_replaces_a_document(brain, tmp_path):
    c = client(brain, tmp_path)
    form = {"naslov": "Procedura nabavke materijala i usluga", "vlasnik": "Jelena Pavlović", "proveriti_do": "2027-11-01",
            "pristup": "uprava,kancelarija,teren", "uloga": "kancelarija"}
    r = c.post("/api/dokument", data=form, files={"fajl": ("n.txt", "Sve nabavke odobrava kancelarija.".encode(), "text/plain")})
    assert r.status_code == 409
    nab = next(s for s in brain.meta.values() if s.name == "Procedura nabavke materijala i usluga")
    assert "odobrava kancelarija" not in nab.pages[0]


def test_scan_refuses_decompression_bomb(tmp_path):
    from PIL import Image
    b = io.BytesIO()
    Image.new("1", (9000, 9000)).save(b, "PNG")  # 81 MP that compresses to a few KB
    assert len(b.getvalue()) < 100_000
    with pytest.raises(insights.ExtraError) as e:
        insights.images_to_pdf([b.getvalue()])
    assert e.value.status == 413
    small = io.BytesIO(); Image.new("RGB", (3000, 4000), (255, 255, 255)).save(small, "JPEG")
    assert insights.images_to_pdf([small.getvalue()])[:4] == b"%PDF"
