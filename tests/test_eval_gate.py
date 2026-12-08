import json

from eval import gate


def _write(tmp_path, **kw):
    p = tmp_path / "r.json"
    p.write_text(json.dumps({"lazne_uzbune": 0, "prolazi": 34, "ukupno": 36, **kw}))
    return str(p)


def test_gate_passes_on_current_bar(tmp_path):
    assert gate.check(_write(tmp_path), 0.9) == []


def test_gate_fails_on_any_leak(tmp_path):
    assert gate.check(_write(tmp_path, lazne_uzbune=1), 0.9)


def test_gate_fails_below_ratio(tmp_path):
    assert gate.check(_write(tmp_path, prolazi=30), 0.9)
