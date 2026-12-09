"""Personal tokens: the token names the person, not just the role. The name comes from the token, never the client."""
import json
import os
import time

import pytest
from fastapi.testclient import TestClient

from brain import gaps, security
from brain.api import create_app

TA, TB, TOLD = "a" * 20, "b" * 20, "c" * 20


def client(brain, tmp_path, tokens):
    app = create_app(brain, gaps.QuestionLog(str(tmp_path / "l.jsonl")),
                     guard=({"testserver"}, tokens, security.Admission(2), security.RateLimit(1000)),
                     eval_path=str(tmp_path / "e.json"), audit_path=str(tmp_path / "a.jsonl"))
    return TestClient(app)


def test_parse_name_and_old_format():
    t = security.parse_tokens(f"{TA}:teren:Petar Ilić, {TOLD}:uprava")
    assert t == {TA: "teren", TOLD: "uprava"}  # still a token -> role mapping
    assert t.names == {TA: "Petar Ilić"}
    with pytest.raises(ValueError):
        security.parse_tokens(f"{TA}:teren:P")  # a name needs at least 3 letters


def test_info_says_who_is_signed_in(brain, tmp_path):
    c = client(brain, tmp_path, security.parse_tokens(f"{TA}:teren:Petar Ilić"))
    info = c.get("/api/info", headers={"authorization": f"Bearer {TA}"}).json()
    assert info["uloga_tokena"] == "teren" and info["korisnik"] == "Petar Ilić"


def test_audit_row_carries_person_from_token(brain, tmp_path):
    c = client(brain, tmp_path, security.parse_tokens(f"{TA}:teren:Petar Ilić,{TOLD}:kancelarija"))
    c.get("/api/izvori", headers={"authorization": f"Bearer {TA}"})
    c.get("/api/izvori", headers={"authorization": f"Bearer {TOLD}"})
    rows = list(reversed(security.AuditLog(str(tmp_path / "a.jsonl")).query()))
    assert [r.get("korisnik") for r in rows if r["akcija"] == "izvori"] == ["Petar Ilić", None]


def test_read_confirmation_uses_token_name_not_client_text(brain, tmp_path):
    c = client(brain, tmp_path, security.parse_tokens(f"{TA}:teren:Petar Ilić,{TB}:uprava:Marko Kovač"))
    h = {"authorization": f"Bearer {TA}"}
    doc = c.get("/api/izvori", headers=h).json()[0]["doc_id"]
    r = c.post(f"/api/procitao/{doc}", json={"ime": "Marko Kovač"}, headers=h)
    assert r.status_code == 200
    status = c.get(f"/api/procitano/{doc}", headers={"authorization": f"Bearer {TB}"}).json()
    who = [p["ime"] for p in status["potvrdili"]]
    assert who == ["Petar Ilić"]  # a field worker cannot confirm in the director's name


def test_tokens_file_is_reloaded_without_restart(tmp_path):
    f = tmp_path / "tokeni.txt"
    f.write_text(f"# komentar\n{TA}:teren:Petar Ilić\n")
    t = security.Tokens.from_file(str(f))
    assert security.who_for_token(t, TA) == ("teren", "Petar Ilić")
    time.sleep(0.01)
    f.write_text(f"{TB}:kancelarija:Jelena Pavlović\n")  # Petar's token revoked, Jelena added
    os.utime(f, (time.time() + 5, time.time() + 5))
    t.refresh()
    assert security.who_for_token(t, TA) == (None, None)
    assert security.who_for_token(t, TB) == ("kancelarija", "Jelena Pavlović")


def test_broken_tokens_file_keeps_previous_tokens(tmp_path):
    f = tmp_path / "tokeni.txt"
    f.write_text(f"{TA}:teren:Petar Ilić\n")
    t = security.Tokens.from_file(str(f))
    f.write_text("kratak:teren\n")
    os.utime(f, (time.time() + 5, time.time() + 5))
    t.refresh()  # a typo while editing must not lock everyone out or open the app
    assert security.who_for_token(t, TA) == ("teren", "Petar Ilić")


def test_emptied_tokens_file_locks_everyone_out_never_opens_demo(brain, tmp_path):
    f = tmp_path / "tokeni.txt"
    f.write_text(f"{TA}:teren:Petar Ilić\n")
    c = client(brain, tmp_path, security.Tokens.from_file(str(f)))
    assert c.get("/api/izvori", headers={"authorization": f"Bearer {TA}"}).status_code == 200
    f.write_text("# svi opozvani\n")
    os.utime(f, (time.time() + 5, time.time() + 5))
    assert c.get("/api/izvori", headers={"authorization": f"Bearer {TA}"}).status_code == 401
    assert c.get("/api/izvori", params={"uloga": "uprava"}).status_code == 401  # no fallback to the role switcher
    assert c.get("/api/info").status_code == 401


def test_empty_tokens_file_at_start_still_requires_tokens(brain, tmp_path):
    f = tmp_path / "tokeni.txt"
    f.write_text("")
    c = client(brain, tmp_path, security.Tokens.from_file(str(f)))
    assert c.get("/api/izvori", params={"uloga": "uprava"}).status_code == 401


def test_shared_role_token_receipt_is_marked_unverified(brain, tmp_path):
    c = client(brain, tmp_path, security.parse_tokens(f"{TA}:teren,{TB}:uprava:Marko Kovač"))
    doc = c.get("/api/izvori", headers={"authorization": f"Bearer {TA}"}).json()[0]["doc_id"]
    c.post(f"/api/procitao/{doc}", json={"ime": "Neko Drugi"}, headers={"authorization": f"Bearer {TA}"})
    c.post(f"/api/procitao/{doc}", json={"ime": "bilo šta"}, headers={"authorization": f"Bearer {TB}"})
    got = {p["ime"]: p["provereno"] for p in c.get(f"/api/procitano/{doc}", headers={"authorization": f"Bearer {TB}"}).json()["potvrdili"]}
    assert got == {"Neko Drugi": False, "Marko Kovač": True}


def test_missing_tokens_file_fails_before_index_load(monkeypatch, tmp_path):
    monkeypatch.setenv("MOZAK_TOKENI_FAJL", str(tmp_path / "nema.txt"))
    from brain import api
    monkeypatch.setattr(api, "make_providers", lambda: pytest.fail("index load must not start with bad config"))
    with pytest.raises(ValueError, match="MOZAK_TOKENI_FAJL"):
        create_app()


def test_token_file_replaced_by_rename_is_seen_and_broken_file_logged_once(tmp_path, caplog):
    import os
    from brain import security
    p = tmp_path / "tokeni.txt"
    p.write_text("a" * 20 + ":teren:Marko Kovač\n", encoding="utf-8")
    t = security.Tokens.from_file(str(p))
    st = os.stat(p)
    new = tmp_path / "novi.txt"  # an editor saves by writing a new file and renaming it over the old one
    new.write_text("b" * 20 + ":teren:Ana Ilić\n", encoding="utf-8")
    os.utime(new, ns=(st.st_atime_ns, st.st_mtime_ns))  # same mtime: only the inode/size tells
    os.replace(new, p)
    t.refresh()
    assert "a" * 20 not in t and t.names["b" * 20] == "Ana Ilić"
    p.write_text("kratak:teren\n", encoding="utf-8")
    with caplog.at_level("ERROR", logger="mozak"):
        for _ in range(5):
            t.refresh()
    assert sum("tokeni nisu" in r.getMessage() for r in caplog.records) == 1
    assert t.names["b" * 20] == "Ana Ilić"  # the broken file keeps the previous tokens


def test_backup_refuses_missing_database(tmp_path):
    import pytest
    from brain.db import backup
    with pytest.raises(FileNotFoundError):
        backup(str(tmp_path / "nema.db"), str(tmp_path / "out.db"))
    assert not (tmp_path / "nema.db").exists()


def test_verified_receipt_replaces_typed_one_for_same_name(brain, tmp_path):
    from brain import insights
    log = insights.ReadLog(str(tmp_path / "r.jsonl"))
    doc = next(i for i in brain.allowed("teren"))
    assert log.confirm(brain, "teren", doc, "Marko Kovač", verified=False)["vec"] is False
    assert log.confirm(brain, "teren", doc, "Marko Kovač", verified=True)["vec"] is False  # recorded, not "already"
    assert log.confirm(brain, "teren", doc, "Marko Kovač", verified=True)["vec"] is True
    assert log.confirm(brain, "teren", doc, "Marko Kovač", verified=False)["vec"] is True
    who = [p for p in log.status(brain, doc)["potvrdili"] if p["ime"] == "Marko Kovač"]
    assert who == [{**who[0], "provereno": True}] and len(who) == 1
