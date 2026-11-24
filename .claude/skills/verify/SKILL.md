---
name: verify
description: Use before committing, before saying a change in Mozak firme is done, or when asked "radi li", "proveri", "verify". Runs this repo's checks and returns evidence (the command and its output, or a screenshot).
effort: high
---

# Verify: Mozak firme

## Koraci
1. Brzo: `sh .claude/verify.sh` (pytest offline). Mora exit 0.
2. Dirao pretragu ili promptove: pokreni server na :8010 (vidi README), pa `sh .claude/verify.sh full` (`eval/run.py`, prepisuje `eval/rezultat.json`). Exit 2 = server ne radi.
3. Mobilni prikaz: `scripts/mobile-check.mjs` headless; ne menjaj viewport Uroševog pregledača.

## Gotchas
- RAG jezgro je DocuMind: promena retrieval-a se radi tamo, pa se proveravaju oba repoa.

## Dokaz i granice
- U odgovoru navedi tačnu komandu i poslednje redove izlaza. Bez toga nije „gotovo“.
- Ista provera pada posle 3 kruga popravki: stani i javi Urošu šta si probao.
- Commit hook sam pokreće brzi `.claude/verify.sh`; ovaj skil je za proveru pre toga i za `full`.
