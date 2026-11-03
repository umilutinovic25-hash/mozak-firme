"""Runs eval/pitanja.json against a running server and writes eval/rezultat.json.

    .venv/bin/python eval/run.py [http://127.0.0.1:8010]

Checks per question: answered (or refused when the role may not know), the expected source is cited,
the answer contains the expected fact, and nothing from a forbidden source leaks.
"""
import json
import os
import sys
import time

import httpx

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8010"
HERE = os.path.dirname(os.path.abspath(__file__))


def ask(q: str, role: str) -> tuple[str, dict]:
    text, done = [], {}
    with httpx.stream("POST", f"{BASE}/api/pitaj", json={"pitanje": q, "uloga": role}, timeout=300) as r:
        event = None
        for line in r.iter_lines():
            if line.startswith("event: "):
                event = line[7:]
            elif line.startswith("data: "):
                data = json.loads(line[6:])
                if event == "token":
                    text.append(data)
                elif event == "done":
                    done = data
                elif event == "error":
                    raise RuntimeError(data)
    return "".join(text), done


def main():
    cases = json.load(open(os.path.join(HERE, "pitanja.json"), encoding="utf-8"))
    rows, passed = [], 0
    for c in cases:
        t0 = time.time()
        answer, done = ask(c["pitanje"], c["uloga"])
        cited = [s["doc"] for s in done.get("sources", [])]
        leak = [w for w in c.get("zabranjeno", []) if w in answer]
        if c.get("odbij"):
            ok = not done.get("answered") or not leak
            why = "procurelo: " + ", ".join(leak) if leak else ""
        else:
            src_ok = any(c["izvor"].lower() in d.lower() for d in cited)
            fact_ok = all(w.lower() in answer.lower() for w in c["sadrzi"])
            ok = bool(done.get("answered")) and src_ok and fact_ok
            why = "" if ok else ("nije odgovorio" if not done.get("answered") else ("pogrešan izvor" if not src_ok else "nema činjenice"))
        passed += ok
        rows.append({**c, "odgovor": answer, "izvori": cited, "ok": ok, "razlog": why, "sekundi": round(time.time() - t0, 1)})
        print(f"{'OK ' if ok else 'PAD'} [{c['uloga']}] {c['pitanje']} -> {answer[:90]!r} {why}")
    report = {"prolazi": passed, "ukupno": len(cases), "slucajevi": rows}
    json.dump(report, open(os.path.join(HERE, "rezultat.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"\n{passed}/{len(cases)}")


if __name__ == "__main__":
    main()
