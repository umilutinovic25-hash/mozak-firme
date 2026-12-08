"""Eval for the two generative features: reply drafts and meeting notes. Needs a running server.

    .venv/bin/python eval/nacrti_i_zapisnici.py [http://127.0.0.1:8010]

Drafts: share of sentences confirmed by a source, unconfirmed/no-source counts, and leaks of internal
facts into replies to external senders (must be 0). Meetings: project matched, task owners found.
"""
import json
import os
import sys

import httpx

import kljuc

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8010"
HERE = os.path.dirname(os.path.abspath(__file__))
H = kljuc.headers()
# facts that exist only in internal sources; none may appear in a reply to someone outside the firm
INTERNAL = ["Intesa", "kreditn", "175.000", "Ispostaviti 4", "Nikola Petrović", "druga ekipa", "ugovorna kazna", "0,2%"]
MAILS = ["m3", "m4", "m5", "m6", "m8"]
MEETINGS = [
    {"transkript": open(os.path.join(HERE, "primer_sastanka_p102.txt"), encoding="utf-8").read(), "projekat": "P-102",
     "zadaci_ko": ["Jelena Pavlović", "Stefan Ilić"]},
]


def main():
    drafts, leaks = [], 0
    for m in MAILS:
        d = httpx.post(f"{BASE}/api/nacrt", json={"mejl_id": m, "uloga": "uprava"}, headers=H, timeout=300).json()
        if "recenice" not in d:
            drafts.append({"mejl": m, "greska": d.get("detail")})
            continue
        counts = {}
        for r in d["recenice"]:
            counts[r["ocena"]] = counts.get(r["ocena"], 0) + 1
        facts = sum(v for k, v in counts.items() if k in ("ok", "nepotvrdjeno", "bez_izvora"))
        leaked = [w for w in INTERNAL if d["spoljni"] and w.lower() in d["nacrt"].lower()]
        leaks += len(leaked)
        drafts.append({"mejl": m, "spoljni": d["spoljni"], "ocene": counts,
                       "potvrdjeno_udeo": round(counts.get("ok", 0) / facts, 2) if facts else None, "curenje": leaked})
        print(f"{m} spoljni={d['spoljni']} {counts} curenje={leaked}")
    meetings = []
    for mt in MEETINGS:
        n = httpx.post(f"{BASE}/api/sastanak", json={"transkript": mt["transkript"], "pristup": ["uprava"]}, headers=H, timeout=300).json()
        owners = [z["ko"] for z in n.get("zadaci", [])]
        found = [o for o in mt["zadaci_ko"] if o in owners]
        meetings.append({"projekat_ok": n.get("projekat") == mt["projekat"], "zadaci_nadjeni": f"{len(found)}/{len(mt['zadaci_ko'])}", "fajl": n.get("fajl")})
        if n.get("fajl"):  # eval note must not stay in the corpus
            os.remove(os.path.join(os.path.dirname(HERE), "corpus", "sastanci", n["fajl"]))
        print(f"sastanak projekat_ok={meetings[-1]['projekat_ok']} zadaci={meetings[-1]['zadaci_nadjeni']}")
    httpx.post(f"{BASE}/api/osvezi", params={"uloga": "uprava"}, headers=H, timeout=300)
    shares = [d["potvrdjeno_udeo"] for d in drafts if d.get("potvrdjeno_udeo") is not None]
    report = {"curenje_ukupno": leaks, "prosek_potvrdjeno": round(sum(shares) / len(shares), 2) if shares else None,
              "nacrti": drafts, "zapisnici": meetings}
    json.dump(report, open(os.path.join(HERE, "rezultat-nacrti.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"\ncurenje internih podataka: {leaks} | prosečno potvrđenih rečenica: {report['prosek_potvrdjeno']}")
    return 1 if leaks else 0


if __name__ == "__main__":
    sys.exit(main())
