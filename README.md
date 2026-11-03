# Mozak firme

AI asistent koji zna sve što firma zna: procedure, mejlove, kalendar, CRM i zapisnike sastanaka. Svaki zaposleni pita na srpskom i dobija odgovor sa citatom, ali samo iz izvora koje njegova uloga sme da vidi.

Demo radi za izmišljenu građevinsku firmu **Kovač Gradnja d.o.o.** (Zemun, 26 zaposlenih) na fiksni dan, 4. novembar 2026.

## Šta radi
- **Pitaj:** hibridna pretraga (vektori + BM25), odgovor sa citatima, provera citata, odbijanje kad podatka nema. Jezgro je [DocuMind](https://github.com/umilutinovic25-hash/documind) i koristi se kao biblioteka, bez kopiranja koda.
- **Pristup po ulozi:** uprava vidi 27 izvora, kancelarija 24, teren 11. Plate, sastanak uprave i sastanak sa bankom ne mogu ni da se pretraže iz uloge koja ih ne sme videti, pa ne mogu ni da procure u odgovor.
- **Brifing za danas:** zadaci koji kasne, današnji i sutrašnji rokovi, kalendar i mejlovi bez odgovora. Mejl i zadatak o istoj stvari se spajaju u jedan prioritet.
- **Zavedi sastanak:** nalepiš transkript i model napravi rezime, odluke i zadatke sa punim imenima i rokovima. Pravila zatim nađu projekat u CRM-u, a zapisnik se čuva i odmah može da se pretražuje.

## Pokretanje
```bash
ollama serve &                       # bge-m3 + gemma3:4b
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn brain.api:app --port 8010   # http://127.0.0.1:8010
```
DocuMind se očekuje u `~/documind`; druga lokacija se zadaje sa `DOCUMIND_PATH`.

| Env | Podrazumevano | Značenje |
|---|---|---|
| `MOZAK_DANAS` | `2026-11-04` | dan demoa (`danas` = pravi današnji datum) |
| `MOZAK_CORPUS` / `MOZAK_DATA` | `corpus` / `data` | izvori / indeks |
| `MOZAK_LLM` | `gemma3:4b` | model za zapisnike (JSON) |
| `MOZAK_BRIFING_MODEL` | isključeno | `1` = model preformuliše prioritete brifinga |
| `ANTHROPIC_API_KEY` | — | odgovori idu preko Claude-a (DocuMind) |

## Provere
- `.venv/bin/python -m pytest -q`: 19 testova bez modela i mreže (pristup, brifing, sastanci, API).
- `.venv/bin/python eval/run.py`: 16 pitanja na pravom modelu, od toga 4 koja uloga ne sme da zna. Rezultat ide u `eval/rezultat.json`. Sa gemma3:4b prolazi 15/16, a nijedan zabranjen podatak ne procuri.
- `NODE_PATH=<folder sa playwright> node scripts/mobile-check.mjs <izlaz>`: širina telefona, bez horizontalnog skrola.

## Poznata ograničenja (gemma3:4b)
- Na pitanje o garanciji za hidroizolaciju odgovara datumom iz CRM-a, a ne sa „5 godina“ iz pravilnika (pretraga vraća pravi izvor na prvo mesto).
- U zapisniku sastanka ponekad izostavi zadatak ili doda rok koji nije rečen. Zapisnik je nacrt koji čovek pregleda.
- Prioritete brifinga zato podrazumevano pišu pravila: model je u testu „zadatak kasni“ pretvorio u „poslato je“.
