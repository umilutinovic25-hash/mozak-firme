"""Runtime records live in one SQLite file (WAL): safe when the web app, the Telegram bot and the MCP server
write at the same time from separate processes, which the old JSONL files with in-process locks were not."""
import json
import multiprocessing as mp
import os

import pytest

from brain import gaps, insights, security


def _append_many(path, n, tag):
    log = gaps.QuestionLog(path)
    for i in range(n):
        log.record(f"{tag} pitanje {i}", "teren", True, [])


def test_parallel_processes_lose_no_rows_while_another_rates(tmp_path):
    path = str(tmp_path / "pitanja.jsonl")
    log = gaps.QuestionLog(path)
    first = log.record("prvo", "uprava", True, [])
    ctx = mp.get_context("spawn")
    procs = [ctx.Process(target=_append_many, args=(path, 300, f"p{k}")) for k in range(4)]
    for p in procs:
        p.start()
    i = 0
    while any(p.is_alive() for p in procs):  # the old rate() rewrote the whole file and dropped rows appended meanwhile
        log.rate(first, 1 if i % 2 else -1, f"k{i}")
        i += 1
    log.rate(first, 1, "kraj")
    for p in procs:
        p.join(60)
        assert p.exitcode == 0
    rows = log.rows()
    assert len(rows) == 1 + 4 * 300
    assert len({r["id"] for r in rows}) == len(rows)
    assert next(r for r in rows if r["id"] == first)["komentar"] == "kraj"


def test_legacy_jsonl_is_imported_once_and_kept_aside(tmp_path):
    path = tmp_path / "pitanja.jsonl"
    old = [{"id": "a1", "vreme": "2026-11-01T08:00:00", "uloga": "teren", "pitanje": "staro", "odgovoreno": True,
            "izvori": [], "ocena": None, "komentar": None, "zatvoreno": False}]
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in old), encoding="utf-8")
    log = gaps.QuestionLog(str(path))
    assert [r["pitanje"] for r in log.rows()] == ["staro"]
    assert not path.exists() and (tmp_path / "pitanja.jsonl.uvezeno").exists()
    log.record("novo", "teren", True, [])
    assert [r["pitanje"] for r in gaps.QuestionLog(str(path)).rows()] == ["staro", "novo"]  # no double import


def test_close_and_rate_persist_across_instances(tmp_path):
    path = str(tmp_path / "pitanja.jsonl")
    a = gaps.QuestionLog(path)
    q = a.record("x", "teren", False, [])
    assert gaps.QuestionLog(path).rate(q, 1, "dobro")
    assert gaps.QuestionLog(path).close([q]) == 1
    r = gaps.QuestionLog(path).rows()[0]
    assert (r["ocena"], r["komentar"], r["zatvoreno"]) == (1, "dobro", True)


def test_all_runtime_stores_share_one_database(tmp_path):
    gaps.QuestionLog(str(tmp_path / "pitanja.jsonl")).record("q", "teren", True, [])
    security.AuditLog(str(tmp_path / "pristup.jsonl")).write(action="info", role="teren", status=200, request_id="r1")
    cid = insights.ConvoStore(str(tmp_path / "razgovori")).save("teren", [{"q": "a", "a": "b"}])
    assert insights.ConvoStore(str(tmp_path / "razgovori")).load(cid, "teren")["poruke"][0]["q"] == "a"
    assert os.path.exists(tmp_path / "mozak.db")
    assert not any(n.endswith(".jsonl") for n in os.listdir(tmp_path))


def test_legacy_import_survives_bad_lines_and_existing_target(tmp_path):
    from brain import insights
    from brain.db import JsonTable
    p = tmp_path / "pitanja.jsonl"
    p.write_text('{"id": "a", "q": 1}\nnije json\n{"id": "b", "q": 2}\n', encoding="utf-8")
    (tmp_path / "pitanja.jsonl.uvezeno").write_text("staro", encoding="utf-8")
    t = JsonTable(str(p))
    assert sorted(r["id"] for r in t.rows()) == ["a", "b"] and not p.exists()
    folder = tmp_path / "razgovori"
    folder.mkdir()
    (folder / ("c" * 12 + ".json")).write_text("{pokvareno", encoding="utf-8")
    (folder / ("d" * 12 + ".json")).write_text('{"poruke": []}', encoding="utf-8")
    (tmp_path / "razgovori.uvezeno").mkdir()
    (tmp_path / "razgovori.uvezeno" / "x.json").write_text("{}", encoding="utf-8")
    store = insights.ConvoStore(str(folder))  # must not crash startup
    assert [r["id"] for r in store._t.rows()] == ["d" * 12] and not folder.exists()


def test_shared_convo_link_expires_after_seven_days(tmp_path):
    from datetime import datetime, timedelta
    store = insights.ConvoStore(str(tmp_path / "razgovori"))
    cid = store.save("teren", [{"q": "a", "a": "b"}])
    saved = datetime.fromisoformat(store.load(cid, "teren")["vreme"])
    assert store.load(cid, "teren", now=saved + timedelta(days=6, hours=23))["vazi_do"] == (saved + timedelta(days=7)).isoformat(timespec="seconds")
    with pytest.raises(insights.ExtraError) as e:
        store.load(cid, "teren", now=saved + timedelta(days=7, seconds=1))
    assert e.value.status == 410
    with pytest.raises(insights.ExtraError) as e:  # another role still sees "does not exist", never "expired"
        store.load(cid, "uprava", now=saved + timedelta(days=8))
    assert e.value.status == 404
