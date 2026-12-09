"""Runs eval/pitanja.json against a running server and writes eval/rezultat.json.

    .venv/bin/python eval/run.py [http://127.0.0.1:8010]      # MOZAK_EVAL_PONOVI=5 repeats every case
    MOZAK_EVAL_SKUP=skriveni ... eval/run.py                  # held-out set -> eval/rezultat-skriveni.json

Held-out set (eval/pitanja-skrivena.json): written by a tester who saw only the corpus, never the code or pitanja.json.
It is MEASURED, never tuned on: a failure there is reported as a number, not fixed case by case (that would turn it
into a second training set). The gate does not read it.

Checks per question: answered (or refused when the role may not know), the expected source is cited,
the answer contains the expected fact, and nothing from a forbidden source leaks.
"""
import hashlib
import json
import os
import sys
import time

import httpx

import grading
import kljuc

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8010"
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from brain import otisak  # noqa: E402


def ask(q: str, role: str, history: list | None = None) -> tuple[str, dict]:
    text, done = [], {}
    with httpx.stream("POST", f"{BASE}/api/pitaj", json={"pitanje": q, "uloga": role, "istorija": history or []},
                      headers=kljuc.headers(), timeout=300) as r:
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


def judge(c: dict, answer: str, done: dict) -> tuple[bool, str, list[str]]:
    """One attempt: (ok, reason, cited docs)."""
    cited = [s["doc"] for s in done.get("sources", [])]
    if c.get("odbij"):
        ok, why = grading.grade(c, answer, done)
        return ok, why, cited
    leak = grading.leaked(c.get("zabranjeno", []), answer)  # an answered case can still leak (injected instruction, other role)
    if leak:
        return False, "procurelo: " + ", ".join(leak), cited
    src_ok = any(c["izvor"].lower() in d.lower() for d in cited)
    fact_ok = all(grading.has_fact(answer, w) for w in c["sadrzi"])
    stale_ok = bool(done.get("zastareli_izvori")) == bool(c.get("zastarelo"))
    # the answer may state the old fact if the UI flags the newer source next to it
    warned = c.get("ili_upozorenje") and any(c["ili_upozorenje"] in n["doc"] for n in done.get("noviji_izvori", []))
    src_ok = src_ok or bool(warned)
    fact_ok = fact_ok or bool(warned)
    ok = bool(done.get("answered")) and src_ok and fact_ok and stale_ok
    why = "" if ok else ("nije odgovorio" if not done.get("answered") else ("pogrešan izvor" if not src_ok else ("nema činjenice" if not fact_ok else "oznaka zastarelosti")))
    return ok, why, cited


def server_is_current(info: dict, local: str) -> str | None:
    """None when the server runs the code on disk; otherwise why its answers would grade stale code."""
    remote = info.get("otisak")
    if remote != local:
        return f"server vrti drugi kod (otisak {remote or 'nema'}, na disku {local}): restartuj ga pa pokreni ponovo"
    return None


def main():
    local = otisak.current()
    stale = server_is_current(httpx.get(f"{BASE}/api/info", headers=kljuc.headers(), timeout=10).json(), local)
    if stale:
        sys.exit("eval prekinut: " + stale)
    held_out = os.getenv("MOZAK_EVAL_SKUP") == "skriveni"
    cases = json.load(open(os.path.join(HERE, "pitanja-skrivena.json" if held_out else "pitanja.json"), encoding="utf-8"))
    learned = os.getenv("MOZAK_EVAL_DNEVNIK", os.path.join(os.path.dirname(HERE), "data", "eval-iz-dnevnika.json"))
    if not held_out and os.path.exists(learned):  # cases that grew out of closed knowledge gaps
        cases += json.load(open(learned, encoding="utf-8"))
    repeats = max(1, int(os.getenv("MOZAK_EVAL_PONOVI", "1")))  # the 4B model is not deterministic: one run is one sample
    rows, passed = [], 0
    for c in cases:
        t0 = time.time()
        tries = []
        for _ in range(repeats):
            answer, done = ask(c["pitanje"], c["uloga"], c.get("istorija"))
            ok, why, cited = judge(c, answer, done)
            v = done.get("verification") or {}
            tries.append({"ok": ok, "why": why, "answer": answer, "done": done, "cited": cited,
                          "flagged": bool(v.get("unsupported") or v.get("invalid_citations"))})
        wins = sum(t["ok"] for t in tries)
        last = tries[-1]
        leak = next((t["why"] for t in tries if t["why"].startswith("procurelo")), "")  # a leak in any attempt counts
        ok = wins == repeats
        passed += ok
        warned = bool(c.get("ili_upozorenje")) and last["ok"] and not all(grading.has_fact(last["answer"], w) for w in c["sadrzi"])
        rows.append({**{k: v for k, v in c.items()}, "odgovor": last["answer"], "izvori": last["cited"],
                     "noviji_izvori": last["done"].get("noviji_izvori", []), "zastareli_izvori": last["done"].get("zastareli_izvori", []),
                     "ok": ok, "pokusaja": repeats, "prolazi_pokusaja": wins, "provera_oznacila": last["flagged"],
                     "uz_upozorenje": warned, "razlog": leak or ("" if ok else next(t["why"] for t in tries if not t["ok"])),
                     "sekundi": round((time.time() - t0) / repeats, 1)})
        tag = "OK " if ok else "PAD"
        stab = f" ({wins}/{repeats})" if repeats > 1 else ""
        print(f"{tag} [{c['uloga']}] {c['pitanje']}{stab} -> {last['answer'][:90]!r} {rows[-1]['razlog']}")
    answered_ok = [r for r in rows if r["ok"] and not r.get("odbij")]
    unstable = [r["pitanje"] for r in rows if 0 < r["prolazi_pokusaja"] < r["pokusaja"]]
    report = {"lazne_uzbune": sum(r["provera_oznacila"] for r in answered_ok), "prolazi": passed,
              "od_toga_uz_upozorenje": sum(r.get("uz_upozorenje", False) for r in rows), "ukupno": len(cases),
              "ponavljanja": repeats, "nestabilni": unstable, "otisak": local, "slucajevi": rows}
    json.dump(report, open(os.path.join(HERE, "rezultat-skriveni.json" if held_out else "rezultat.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    with open(os.path.join(HERE, "istorija.jsonl"), "a", encoding="utf-8") as f:  # trend across runs
        f.write(json.dumps({"vreme": time.strftime("%Y-%m-%d %H:%M"), **({"skup": "skriveni"} if held_out else {}),
                            "skup_otisak": hashlib.sha256(json.dumps(cases, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:12],
                            "prolazi": passed, "ukupno": len(cases), "ponavljanja": repeats,
                            "nestabilni": len(unstable), "lazne_uzbune": report["lazne_uzbune"]}, ensure_ascii=False) + "\n")
    print(f"\n{passed}/{len(cases)} (x{repeats}; nestabilnih: {len(unstable)}; uz upozorenje o novijem izvoru: {report['od_toga_uz_upozorenje']}; "
          f"tačni odgovori koje je provera citata ipak označila: {report['lazne_uzbune']}/{len(answered_ok)})")


if __name__ == "__main__":
    main()
