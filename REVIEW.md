# Review instructions

## Šta je Important ovde
Curenje podataka između uloga (`Brain.allowed(role)`), izvor bez `pristup` polja koji nije ograničen na upravu, kopiran DocuMind kod umesto uvoza, odluka o redosledu/projektu vraćena modelu bez merenja.
Stil, imenovanje i predlozi refaktora su najviše Nit.

## Ograniči nitove
Najviše 5 Nit nalaza po pregledu.

## Ne prijavljuj
- Ono što `.claude/verify.sh` već proverava (testovi koji prolaze).
- `eval/rezultat.json` (generiše se)

## Uvek proveri
- Svaki novi izvor ima `pristup`; nepoznat = samo uprava
- Izmena pretrage ima eval rezultat

## Dokaz
Svaka tvrdnja o ponašanju traži `file:line` iz izvora, ne pretpostavku iz imena. Rezime počinje brojem nalaza i jasno kaže kad nema šta da se popravi.
