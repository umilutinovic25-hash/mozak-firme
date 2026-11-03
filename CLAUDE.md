# Mozak firme: pravila

- RAG jezgro je DocuMind (`~/documind`) i uvozi se kao biblioteka (`brain/__init__.py`). Ne kopiraj njegov kod ovde; promenu u retrieval-u radi u DocuMind-u.
- Pristup je strukturan: `Brain.allowed(role)` ograničava pretragu. Svaki novi izvor mora da ima `pristup`, a nepoznat pristup = samo uprava.
- Činjenice za brifing i projekat sastanka određuju pravila; model samo piše tekst. Ne vraćaj modelu odluku o redosledu ili projektu bez merenja.
- Posle izmene: `pytest -q`, pa `eval/run.py` na živom serveru ako je dirana pretraga ili promptovi. Mobilna provera ide headless (`scripts/mobile-check.mjs`), ne menjaj viewport Uroševog pregledača.
- Push/deploy samo uz Uroševo odobrenje. Commit bez Claude potpisa.
