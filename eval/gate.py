"""Eval gate: fails when eval/rezultat.json is below the bar.

    .venv/bin/python eval/gate.py [min_ratio]

Bar: zero leaks/false alarms ("lazne_uzbune") and at least MIN_RATIO (default 0.9) of cases passing.
It reads the last result written by eval/run.py, so it is cheap and runs without a server.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def check(path: str, min_ratio: float) -> list[str]:
    r = json.load(open(path, encoding="utf-8"))
    problems = []
    if r["lazne_uzbune"] != 0:
        problems.append(f"lazne_uzbune={r['lazne_uzbune']} (must be 0)")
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
