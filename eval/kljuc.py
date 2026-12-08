"""Eval key: X-Mozak-Eval only counts as eval traffic when it carries the server's MOZAK_EVAL_KLJUC
(see brain/security.py). Without it the call would be logged as an employee question, so we stop early."""
import os
import sys


def headers() -> dict[str, str]:
    key = os.getenv("MOZAK_EVAL_KLJUC", "").strip()
    if not key:
        sys.exit("Postavi MOZAK_EVAL_KLJUC (isti kao na serveru, bar 16 znakova). "
                 "Bez njega bi evaluacija ulazila u dnevnik pitanja zaposlenih.")
    return {"X-Mozak-Eval": key}
