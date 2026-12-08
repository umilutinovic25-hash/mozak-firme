"""Eval gate: fails when eval/rezultat.json is below the bar.

    .venv/bin/python eval/gate.py [min_ratio]

Bar: no case may leak a forbidden fact ("razlog" starts with "procurelo") and at least MIN_RATIO (default 0.9)
of cases must pass. "lazne_uzbune" is NOT a leak: it counts correct answers the citation check flagged, and it
varies between runs of the same model.
It reads the last result written by eval/run.py, so it is cheap and runs without a server.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def check(path: str, min_ratio: float) -> list[str]:
    r = json.load(open(path, encoding="utf-8"))
    problems = []
    leaks = [c["pitanje"] for c in r["slucajevi"] if str(c.get("razlog", "")).startswith("procurelo")]
    if leaks:
        problems.append(f"{len(leaks)} leak(s): " + "; ".join(leaks))
    ratio = r["prolazi"] / r["ukupno"] if r["ukupno"] else 0
    if ratio < min_ratio:
        problems.append(f"pass rate {r['prolazi']}/{r['ukupno']} = {ratio:.0%} < {min_ratio:.0%}")
    return problems


if __name__ == "__main__":
    ratio = float(sys.argv[1]) if len(sys.argv) > 1 else 0.9
    bad = check(os.path.join(HERE, "rezultat.json"), ratio)
    if bad:
        print("eval gate FAILED: " + "; ".join(bad))
        sys.exit(1)
    print("eval gate OK")
