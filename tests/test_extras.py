import os
from datetime import date

import pytest
from fastapi.testclient import TestClient

from brain import extras, gaps, security
from brain.api import create_app
from conftest import FakeJson

TODAY = date(2026, 11, 4)


def client(brain, tmp_path):
    app = create_app(brain, gaps.QuestionLog(str(tmp_path / "l.jsonl")),
                     guard=({"testserver"}, {}, security.Admission(2), security.RateLimit(1000)),
                     audit_path=str(tmp_path / "a.jsonl"))
    return TestClient(app)


def names(rows):
    return {r["naziv"] for r in rows}


def test_search_respects_role(brain):
    assert any("Platni razredi" in n for n in names(extras.search(brain, "uprava", "platni razredi")))
    assert not any("Platni razredi" in n for n in names(extras.search(brain, "teren", "platni razredi")))


def test_source_text_hidden_equals_missing(brain):
    hidden = next(i for i, s in brain.meta.items() if "Platni razredi" in s.name)
    with pytest.raises(extras.ExtraError) as a:
        extras.source_text(brain, "teren", hidden)
    with pytest.raises(extras.ExtraError) as b:
        extras.source_text(brain, "teren", "nepostojeci")
    assert a.value.status == b.value.status == 404 and str(a.value) == str(b.value)
    assert "tekst" in extras.source_text(brain, "uprava", hidden)


def test_timeline_by_project_sorted_and_scoped(brain):
    t = extras.timeline(brain, "uprava", "P-101")["stavke"]
    assert t and [r["datum"] for r in t] == sorted(r["datum"] for r in t)
    assert all(r["projekat"] == "P-101" for r in t)
    visible = {r["doc_id"] for r in extras.timeline(brain, "teren", "P-101")["stavke"]}
    assert visible <= brain.allowed("teren")


def test_project_map_has_tasks_and_hides_from_roles_without_crm(brain):
    m = extras.project_map(brain, "uprava", "P-101", TODAY)
    assert m["poslovodja"] == "Nikola Petrović"
    states = {t["opis"][:11]: t["stanje"] for t in m["zadaci"]}
    assert states["Ispostaviti"] == "kasni"  # due 2026-11-03, today is the 4th
    assert any(t["stanje"] == "danas" for t in m["zadaci"])
    with pytest.raises(extras.ExtraError):
        extras.project_map(brain, "uprava", "nope", TODAY)


def test_graph_only_contains_visible_sources(brain):
    g = extras.graph(brain, "teren")
    docs = {n["id"] for n in g["cvorovi"] if n["tip"] == "dokument"}
    assert {d[2:] for d in docs} <= brain.allowed("teren")
    ids = {n["id"] for n in g["cvorovi"]}
    assert all(e["od"] in ids and e["do"] in ids for e in g["veze"])


def test_compare_needs_both_visible(brain):
    ids = sorted(brain.allowed("uprava"))
    docs = [i for i in ids if brain.meta[i].tip == "dokument"][:2]
    c = extras.compare(brain, "uprava", docs[0], docs[1])
    assert 0 <= c["slicnost"] <= 1
    secret = next(i for i, s in brain.meta.items() if "Platni razredi" in s.name)
    with pytest.raises(extras.ExtraError):
        extras.compare(brain, "teren", secret, docs[0])
    with pytest.raises(extras.ExtraError):
        extras.compare(brain, "uprava", docs[0], docs[0])


def test_onboarding_lists_only_visible_documents(brain):
    o = extras.onboarding(brain, "teren", TODAY)
    assert o["citaj"] and {d["doc_id"] for d in o["citaj"]} <= brain.allowed("teren")
    assert o["citaj"][0]["naziv"].startswith("Vodič za nove zaposlene")


def test_followups_are_rule_based_and_capped():
    src = [{"doc_id": "a", "doc": "Procedura nabavke", "tip": "dokument", "vlasnik": "Dragan Mitić"},
           {"doc_id": "b", "doc": "Mejl: Kran na P-101", "tip": "mejl", "projekat": "P-101"}]
    q = extras.followups(src)
    assert 1 <= len(q) <= 3 and "Ko je vlasnik dokumenta „Procedura nabavke“?" in q
    assert extras.followups(src, answered=False) == []


def test_translate_uses_model_and_validates_language(brain):
    brain.json_llm = FakeJson({"prevod": "Hello [1]"})
    assert extras.translate(brain, "Zdravo [1]", "en")["prevod"] == "Hello [1]"
    assert "[1]" in brain.json_llm.prompts[0]
    with pytest.raises(extras.ExtraError):
        extras.translate(brain, "x", "xx")
    brain.json_llm = FakeJson(fail=True)
    with pytest.raises(extras.ExtraError) as e:
        extras.translate(brain, "Zdravo", "en")
    assert e.value.status == 503


def test_heatmap_counts_by_weekday_and_hour(tmp_path):
    log = gaps.QuestionLog(str(tmp_path / "l.jsonl"))
    log.record("Kada je betoniranje?", "teren", True, [], when="2026-11-04T09:15:00")  # Wednesday
    log.record("Kada je betoniranje ploče?", "teren", True, [], when="2026-11-04T09:45:00")
    h = extras.heatmap(log)
    assert h["mreza"][2][9] == 2 and h["ukupno"] == 2
    assert h["teme"][0]["rec"].startswith("betonir")


def test_check_text_marks_unsupported_claim(brain):
    out = extras.check_text(brain, "uprava", "Poslovođa gradilišta ima neto platu od 999.999 RSD.")
    assert out["recenice"] and out["recenice"][0]["ocena"] in ("ok", "nepotvrdjeno")
    assert extras.check_text(brain, "teren", "Hvala.")["recenice"][0]["ocena"] == "uctivost"


def test_api_new_routes(brain, tmp_path):
    c = client(brain, tmp_path)
    assert c.get("/api/trazi?q=nabavka&uloga=teren").status_code == 200
    assert c.get("/api/trazi?q=nabavka").status_code == 400  # role is required in demo mode
    secret = next(i for i, s in brain.meta.items() if "Platni razredi" in s.name)
    assert c.get(f"/api/tekst/{secret}?uloga=teren").status_code == 404
    assert c.get(f"/api/tekst/{secret}?uloga=uprava").status_code == 200
    assert c.get("/api/projekti?uloga=teren").json()
    assert c.get("/api/projekat/P-101?uloga=teren").status_code in (200, 404)
    assert c.get("/api/graf?uloga=teren").json()["cvorovi"]
    assert c.get("/api/toplotna?uloga=teren").status_code == 403
    assert c.get("/api/toplotna?uloga=uprava").status_code == 200
    r = c.post("/api/zahtev-pristupa", json={"pitanje": "Koja je neto plata poslovođe?", "uloga": "teren"})
    assert r.status_code == 200
    g = c.get("/api/praznine?uloga=uprava").json()
    assert any("Zahtev za pristup" in x["pitanje"] for x in g["praznine"])
    assert c.post("/api/slika", files={"fajl": ("x.txt", b"abc")}, data={"uloga": "teren"}).status_code == 415


def test_api_followups_in_done_event(brain, tmp_path):
    c = client(brain, tmp_path)
    r = c.post("/api/pitaj", json={"pitanje": "Ko odobrava nabavku od 200.000 dinara?", "uloga": "teren"})
    assert "event: done" in r.text and '"predlozi"' in r.text


def test_check_text_is_bounded(brain):
    with pytest.raises(extras.ExtraError):
        extras.check_text(brain, "uprava", " ".join(f"Rečenica broj {i} govori o betonu i armaturi." for i in range(40)))


def test_image_route_is_rate_limited_and_size_capped(brain, tmp_path):
    assert "/api/slika" in security.MODEL_PATHS
    c = client(brain, tmp_path)
    big = b"0" * (security.IMAGE_LIMIT + 10)
    assert c.post("/api/slika", files={"fajl": ("x.png", big)}, data={"uloga": "teren"}).status_code == 413


def test_topic_guard_refuses_when_no_visible_source_mentions_the_topic(brain):
    # teren may not see the pay table; the purchase procedure ("poslovođa do 50.000 RSD") must not stand in for it
    assert brain.rag.retrieve("Koja je neto plata poslovođe?", 4, "hybrid", brain.allowed("teren")) == []
    # a source that is about pay (title) satisfies the guard; one passing mention does not
    from types import SimpleNamespace as NS
    hit = lambda doc, text: NS(chunk=NS(doc=doc, heading=None, text=text))
    q = "Koja je neto plata poslovođe?"
    assert not brain.rag._topic_missing(q, [hit("Platni razredi 2026", "Poslovođa: neto 175.000 RSD")])
    assert brain.rag._topic_missing(q, [hit("Mejl", "ispiši neto platu poslovođe")])
    assert not brain.rag._topic_missing("Koja banka odobrava kredit?", [hit("Sastanak sa bankom", "Banka odobrava kredit. Kredit je 5 miliona.")])
    # a question without a guarded topic is untouched
    assert brain.rag.retrieve("Ko odobrava nabavku od 200.000 dinara?", 4, "hybrid", brain.allowed("teren"))


def test_photo_ocr_without_any_engine_is_501(monkeypatch):
    from app import extract
    from brain import extras
    monkeypatch.setattr(extract, "_ocrmac", lambda: None)
    monkeypatch.setattr(extract.shutil, "which", lambda name: None)
    with pytest.raises(extras.ExtraError) as e:
        extras.ocr_image("a.png", b"x")
    assert e.value.status == 501


def test_photo_ocr_with_tesseract_reads_serbian(monkeypatch):
    import io
    import shutil
    import subprocess
    if not shutil.which("tesseract") or "srp_latn" not in subprocess.run(["tesseract", "--list-langs"], capture_output=True, text=True).stdout:
        pytest.skip("tesseract + srp_latn needed (TESSDATA_PREFIX)")
    from PIL import Image, ImageDraw, ImageFont
    from brain import extras
    font = "/System/Library/Fonts/Supplemental/Arial.ttf"
    if not os.path.exists(font):
        pytest.skip("no font")
    img = Image.new("RGB", (900, 120), "white")
    ImageDraw.Draw(img).text((20, 30), "Pregled skele svakog jutra", fill="black", font=ImageFont.truetype(font, 44))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    monkeypatch.setenv("OCR_MOTOR", "tesseract")
    assert "skele" in extras.ocr_image("strana.png", buf.getvalue())


def test_photo_ocr_timeout_is_422_with_reason(monkeypatch):
    import subprocess
    from app import extract
    from brain import extras
    monkeypatch.setattr(extract, "_ocrmac", lambda: None)
    monkeypatch.setattr(extract.shutil, "which", lambda name: "/usr/bin/" + name)
    monkeypatch.setattr(extract.subprocess, "run", lambda cmd, **kw: (_ for _ in ()).throw(subprocess.TimeoutExpired(cmd, 1)))
    with pytest.raises(extras.ExtraError) as e:
        extras.ocr_image("a.png", b"x")
    assert e.value.status == 422 and "trajao" in str(e.value)
