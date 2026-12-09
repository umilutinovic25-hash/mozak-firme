import json
import logging

from fastapi.testclient import TestClient

from brain import gaps, security
from brain.api import create_app

KEY = "tajna-vrednost-za-eval"
ASK = {"pitanje": "Koliko iznosi dnevnica?", "uloga": "teren"}


def client(brain, tmp_path, tokens=None, limit=2, per_minute=1000, eval_key=None, ready=None):
    app = create_app(brain, gaps.QuestionLog(str(tmp_path / "l.jsonl")),
                     guard=({"testserver"}, tokens or {}, security.Admission(limit), security.RateLimit(per_minute)),
                     eval_path=str(tmp_path / "e.json"), audit_path=str(tmp_path / "a.jsonl"), eval_key=eval_key, ready=ready)
    return TestClient(app)


def test_health_is_open_and_minimal(brain, tmp_path):
    c = client(brain, tmp_path, tokens={"t" * 20: "uprava"})  # tokens on: /health still needs none
    r = c.get("/health")
    assert r.status_code == 200 and r.json() == {"ok": True}
    assert c.get("/health", headers={"Host": "evil.example"}).status_code == 421


def test_ready_reports_dependency_state(brain, tmp_path):
    up = client(brain, tmp_path, ready=lambda: True)
    down = client(brain, tmp_path, ready=lambda: False)
    assert up.get("/ready").status_code == 200
    r = down.get("/ready")
    assert r.status_code == 503 and r.json() == {"ok": False}  # no internals in the body


def test_request_id_on_every_response_including_refusals(brain, tmp_path):
    c = client(brain, tmp_path, tokens={"t" * 20: "uprava"})
    ok = c.get("/api/info", headers={"Authorization": "Bearer " + "t" * 20})
    no = c.get("/api/info")
    assert len(ok.headers["x-request-id"]) == 12
    assert no.status_code == 401 and no.headers["x-request-id"] == no.json()["zahtev"]
    assert ok.headers["x-request-id"] != no.headers["x-request-id"]


def test_access_log_line_is_structured_and_never_holds_the_question(brain, tmp_path, caplog):
    c = client(brain, tmp_path)
    with caplog.at_level(logging.INFO, logger="mozak.access"):
        c.post("/api/pitaj", json=ASK)
    rows = [json.loads(r.getMessage()) for r in caplog.records if r.name == "mozak.access"]
    assert rows and set(rows[-1]) == {"zahtev", "akcija", "uloga", "status", "ms"}
    assert rows[-1]["akcija"] == "pitanje" and rows[-1]["status"] == 200
    assert "dnevnica" not in " ".join(r.getMessage() for r in caplog.records)


def test_metrics_count_requests_and_errors(brain, tmp_path):
    c = client(brain, tmp_path, tokens={"t" * 20: "uprava"})
    h = {"Authorization": "Bearer " + "t" * 20}
    c.get("/api/info", headers=h)
    c.get("/api/info")  # 401
    m = c.get("/api/metrika", headers=h).text
    assert 'mozak_zahtevi_ukupno{status="200"} ' in m and 'mozak_zahtevi_ukupno{status="401"} 1' in m
    assert "mozak_trajanje_sekundi_zbir" in m
    assert c.get("/api/metrika").status_code == 401  # not public when tokens are on


def test_rate_limit_per_client_with_eval_exempt(brain, tmp_path):
    a, b = "a" * 20, "b" * 20
    c = client(brain, tmp_path, tokens={a: "teren", b: "teren"}, limit=5, per_minute=2, eval_key=KEY)
    ha, hb = {"Authorization": f"Bearer {a}"}, {"Authorization": f"Bearer {b}"}
    assert [c.post("/api/pitaj", json=ASK, headers=ha).status_code for _ in range(2)] == [200, 200]
    r = c.post("/api/pitaj", json=ASK, headers=ha)
    assert r.status_code == 429 and r.headers["retry-after"]
    assert c.post("/api/pitaj", json=ASK, headers=hb).status_code == 200  # other client unaffected
    assert c.post("/api/pitaj", json=ASK, headers={**ha, "X-Mozak-Eval": KEY}).status_code == 200


def test_hsts_only_over_https(brain, tmp_path):
    c = client(brain, tmp_path)
    assert "strict-transport-security" not in c.get("/api/info").headers
    h = c.get("/api/info", headers={"X-Forwarded-Proto": "https"}).headers
    assert "max-age" in h["strict-transport-security"]


def test_oversized_upload_refused_before_reading_the_body(brain, tmp_path):
    c = client(brain, tmp_path)
    r = c.post("/api/dokument", headers={"Content-Length": str(50 * 1024 * 1024), "Content-Type": "multipart/form-data; boundary=x"}, content=b"x")
    assert r.status_code == 413


def test_model_outage_message_has_no_internal_details(brain, tmp_path, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("ConnectError http://127.0.0.1:11434/api/generate refused")
        yield  # pragma: no cover
    monkeypatch.setattr(brain, "ask", boom)
    c = client(brain, tmp_path)
    body = c.post("/api/pitaj", json=ASK).text
    assert "event: error" in body and "11434" not in body and "RuntimeError" not in body


def test_rate_limiter_unit():
    rl = security.RateLimit(2, clock=iter([0, 1, 2, 61, 62]).__next__)
    assert [rl.allow("k") for _ in range(3)] == [True, True, False]
    assert rl.allow("k")  # window moved on


def test_ollama_json_retries_connection_errors_only(monkeypatch):
    import httpx

    from brain import core

    calls = []

    class R:
        def raise_for_status(self): pass
        def json(self): return {"response": '{"a": 1}'}

    def flaky(*a, **k):
        calls.append(1)
        if len(calls) == 1:
            raise httpx.ConnectError("refused")
        return R()

    monkeypatch.setattr(core.httpx, "post", flaky)
    monkeypatch.setattr(core.time, "sleep", lambda s: None)
    assert core.OllamaJson().complete_json("x") == {"a": 1} and len(calls) == 2

    def slow(*a, **k):
        calls.append(1)
        raise httpx.ReadTimeout("slow")

    calls.clear()
    monkeypatch.setattr(core.httpx, "post", slow)
    try:
        core.OllamaJson().complete_json("x")
    except httpx.ReadTimeout:
        pass
    assert len(calls) == 1  # a long generation that timed out is not repeated


def test_rate_limit_key_is_not_client_chosen_when_tokens_are_off(brain, tmp_path):
    c = client(brain, tmp_path, limit=5, per_minute=2)  # demo mode: no tokens
    codes = [c.post("/api/pitaj", json=ASK, headers={"Authorization": f"Bearer fake{i}"}).status_code for i in range(3)]
    assert codes == [200, 200, 429]  # rotating the header must not mint new buckets


def test_full_table_keeps_active_history_and_shares_one_limited_overflow_bucket():
    rl = security.RateLimit(2, clock=lambda: 0.0, max_keys=2)
    assert rl.allow("a") and rl.allow("a") and not rl.allow("a")  # a is at its limit
    assert rl.allow("b")
    # table is full of ACTIVE clients: a flood of new keys must not reset a's history ...
    flood = [rl.allow(f"new{i}") for i in range(30)]
    assert not rl.allow("a")
    # ... and the newcomers share one bucket with its own (larger) limit instead of minting buckets
    assert flood.count(True) == rl.overflow_limit and len(rl._hits) <= 3


def test_idle_clients_are_evicted_before_anything_is_refused():
    t = [0.0]
    rl = security.RateLimit(2, clock=lambda: t[0], max_keys=2)
    rl.allow("a"); rl.allow("b")
    t[0] = 120  # both idle now
    assert rl.allow("c") and rl.allow("c") and not rl.allow("c")  # a real bucket for c, not the overflow one
    assert "c" in rl._hits


def test_ipv6_clients_share_a_bucket_per_64_prefix():
    assert security.client_key("2001:db8:1:2:aaaa:bbbb:cccc:dddd") == security.client_key("2001:db8:1:2::1")
    assert security.client_key("2001:db8:1:3::1") != security.client_key("2001:db8:1:2::1")
    assert security.client_key("10.0.0.7") == "10.0.0.7"
    assert security.client_key("not-an-ip") == "not-an-ip"


def _seed_audit(c):
    h = {"Authorization": "Bearer " + "t" * 20}
    c.get("/api/info", headers=h)
    c.get("/api/info")                                   # refused: 401
    c.post("/api/pitaj", json=ASK, headers=h)
    return h


def test_audit_filters_by_action_outcome_and_limit(brain, tmp_path):
    c = client(brain, tmp_path, tokens={"t" * 20: "uprava"})
    h = _seed_audit(c)
    rows = c.get("/api/pristup", headers=h).json()
    assert {r["akcija"] for r in rows} >= {"info", "pitanje"}
    only = c.get("/api/pristup", params={"akcija": "info", "ishod": "odbijeno"}, headers=h).json()
    assert only and all(r["akcija"] == "info" and r["ishod"] == "odbijeno" for r in only)
    assert len(c.get("/api/pristup", params={"limit": 1}, headers=h).json()) == 1
    assert c.get("/api/pristup", params={"ishod": "nesto"}, headers=h).status_code == 422
    assert c.get("/api/pristup", params={"od": "nije-datum"}, headers=h).status_code == 422


def test_audit_date_range_filters(brain, tmp_path):
    c = client(brain, tmp_path, tokens={"t" * 20: "uprava"})
    h = _seed_audit(c)
    assert c.get("/api/pristup", params={"od": "2999-01-01"}, headers=h).json() == []
    assert c.get("/api/pristup", params={"do": "2000-01-01"}, headers=h).json() == []
    assert c.get("/api/pristup", params={"od": "2000-01-01", "do": "2999-01-01"}, headers=h).json()


def test_audit_csv_export_has_closed_columns_and_no_formula_injection(brain, tmp_path):
    c = client(brain, tmp_path, tokens={"t" * 20: "uprava"})
    h = _seed_audit(c)
    r = c.get("/api/pristup", params={"format": "csv"}, headers=h)
    assert r.headers["content-type"].startswith("text/csv") and "attachment" in r.headers["content-disposition"]
    head, *lines = r.text.strip().splitlines()
    assert head == "vreme,zahtev,akcija,uloga,korisnik,ishod,razlog,status" and lines
    assert security.csv_safe("=1+1") == "'=1+1" and security.csv_safe("+x") == "'+x" and security.csv_safe("ok") == "ok"


def test_audit_still_management_only(brain, tmp_path):
    c = client(brain, tmp_path, tokens={"a" * 20: "teren"})
    assert c.get("/api/pristup", params={"format": "csv"}, headers={"Authorization": "Bearer " + "a" * 20}).status_code == 403


def test_health_summary_is_management_only_and_counts_errors(brain, tmp_path):
    c = client(brain, tmp_path, tokens={"u" * 20: "uprava", "t" * 20: "teren"})
    hu, ht = {"Authorization": "Bearer " + "u" * 20}, {"Authorization": "Bearer " + "t" * 20}
    c.get("/api/info", headers=hu)
    c.get("/api/info")                                    # 401
    assert c.get("/api/zdravlje", headers=ht).status_code == 403
    z = c.get("/api/zdravlje", headers=hu).json()
    assert z["zahteva"] >= 3 and z["odbijeno"] >= 2 and z["greske_servera"] == 0
    assert z["po_statusu"]["401"] >= 1 and z["prosek_ms"] >= 0 and z["najduze_ms"] >= z["prosek_ms"]
    assert 0 <= z["udeo_odbijenih"] <= 1


def test_index_drift_detects_orphans_and_unindexed(brain, tmp_path):
    assert brain.drift() == {"izvora": len(brain.meta), "bez_isecaka": [], "siroce": []}
    victim = next(iter(brain.meta))
    brain.rag.remove(victim) if hasattr(brain.rag, "remove") else brain.rag.store.remove_doc(victim)
    d = brain.drift()
    assert d["bez_isecaka"] == [victim] and d["siroce"] == []
    brain.meta.pop(victim)                                # source gone from corpus, chunks gone too: clean again
    assert brain.drift()["bez_isecaka"] == []
    brain.rag.store.add([type(brain.rag.store.all_chunks()[0])("ghost", "x.md", 1, "tekst")], __import__("numpy").ones((1, 256)))
    assert brain.drift()["siroce"] == ["ghost"]


def test_health_includes_index_drift(brain, tmp_path):
    c = client(brain, tmp_path, tokens={"u" * 20: "uprava"})
    z = c.get("/api/zdravlje", headers={"Authorization": "Bearer " + "u" * 20}).json()
    assert z["indeks"]["bez_isecaka"] == [] and z["indeks"]["siroce"] == []
