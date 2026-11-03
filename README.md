# Mozak firme

AI asistent koji zna sve što firma zna: procedure, mejlove, kalendar, CRM i zapisnike sastanaka. Svaki zaposleni pita na srpskom i dobija odgovor sa citatom, ali samo iz izvora koje njegova uloga sme da vidi.

Demo radi za izmišljenu građevinsku firmu **Kovač Gradnja d.o.o.** (Zemun, 26 zaposlenih) na fiksni dan, 4. novembar 2026.

## Šta radi
- **Pitaj:** hibridna pretraga (vektori + BM25), odgovor sa citatima, provera citata, odbijanje kad podatka nema. Opšte pitanje (bez projekta, klijenta, mesta ili osobe) dobija prvo pravilnike, a zapisi iz CRM-a se tada izbacuju. U svakom citiranom izvoru istaknuta je rečenica koja potvrđuje tvrdnju. Jezgro je [DocuMind](https://github.com/umilutinovic25-hash/documind) i koristi se kao biblioteka, bez kopiranja koda.
- **Pristup po ulozi:** uprava vidi 27 izvora, kancelarija 24, teren 11. Plate, sastanak uprave i sastanak sa bankom ne mogu ni da se pretraže iz uloge koja ih ne sme videti, pa ne mogu ni da procure u odgovor.
- **Svežina:** model zna tip i datum svakog izvora. Ispod odgovora piše „postoji noviji izvor“ kad noviji mejl ili zapisnik nije citiran. Dokument kom je prošao datum provere dobija oznaku *zastarelo* i ime vlasnika.
- **Brifing za danas:** zadaci koji kasne, današnji i sutrašnji rokovi, kalendar i mejlovi bez odgovora. Mejl i zadatak o istoj stvari se spajaju u jedan prioritet.
- **Nacrt odgovora na mejl:** svaka rečenica je označena kao potvrđena, nepotvrđena, bez izvora ili „dopuni“. Za spoljnog primaoca model vidi samo dokumente označene sa `spolja: da` i osnovne podatke projekta. Ništa se ne šalje automatski.
- **Zavedi sastanak:** nalepiš transkript i model napravi rezime, odluke i zadatke sa punim imenima i rokovima. Pravila zatim nađu projekat u CRM-u, a zapisnik se čuva i odmah može da se pretražuje.
- **Praznine u znanju (uprava):** pitanja bez odgovora, grupisana po značenju, i odgovori ocenjeni kao nekorisni. Odgovor koji uprava napiše postaje dokument sa vlasnikom i datumom provere. Sve se može izvesti kao slučajevi za evaluaciju.
- **MCP server:** `MOZAK_ULOGA=kancelarija .venv/bin/python -m brain.mcp_server`. Ulogu određuje onaj ko pokreće server, a ne model.
- **Telegram bot za teren:** `TELEGRAM_TOKEN=… MOZAK_TELEGRAM_KORISNICI="chat_id:teren,…" .venv/bin/python -m brain.telegram_bot`. Nepoznat chat dobija samo svoj ID.

## Pokretanje
```bash
ollama serve &                       # bge-m3 + gemma3:4b
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn brain.api:app --port 8010   # http://127.0.0.1:8010
.venv/bin/python scripts/seed_demo.py          # demo dnevnik pitanja za „Praznine u znanju“
```
DocuMind se očekuje u `~/documind`; druga lokacija se zadaje sa `DOCUMIND_PATH`.

| Env | Podrazumevano | Značenje |
|---|---|---|
| `MOZAK_DANAS` | `2026-11-04` | dan demoa (`danas` = pravi današnji datum) |
| `MOZAK_CORPUS` / `MOZAK_DATA` | `corpus` / `data` | izvori / indeks i dnevnik pitanja |
| `MOZAK_TOKENI` | — | `token:uloga,…`: uloga dolazi iz tokena (bez toga je demo sa biranjem uloge) |
| `MOZAK_PORT` / `MOZAK_HOSTS` | `8010` / — | dozvoljeni Host zaglavlja (zaštita od DNS rebinding-a) |
| `MOZAK_MAX_ISTOVREMENO` | `2` | najviše poziva modela u toku; višak dobija 503 + Retry-After |
| `MOZAK_LLM` | `gemma3:4b` | model za zapisnike i nacrte (JSON) |
| `MOZAK_BRIFING_MODEL` | isključeno | `1` = model preformuliše prioritete brifinga |
| `ANTHROPIC_API_KEY` | — | odgovori idu preko Claude-a (DocuMind) |

## Bezbednost
Host allow-list, odbijanje tuđeg Origin-a i ne-JSON POST zahteva pre ijednog poziva modelu, tokeni koji vezuju ulogu, ograničenje istovremenih poziva, CSP (`script-src 'self'`, bez inline koda) i ugašena API dokumentacija. Testovi dokazuju da odbijeni zahtevi ne pozivaju model i da zlonameran mejl ne može da proširi ulogu ni izvore. To je dokaz kontrole izvršavanja, a ne otpornosti modela na ubrizgavanje.

## Provere
- `.venv/bin/python -m pytest -q`: 44 testa bez modela i mreže.
- `.venv/bin/python eval/run.py`: 30 pitanja na pravom modelu (tabele, opšte naspram projekta, ljudi, svežina, 8 pitanja koja uloga ne sme da zna ili firma nema). Sa gemma3:4b: 30/30 u tri uzastopna pokretanja (pre opšteg prioriteta 29/30); jedno spašeno upozorenjem o novijem izvoru; provera citata ne označava nijedan tačan odgovor (0/22).
- `NODE_PATH=<folder sa playwright> node scripts/mobile-check.mjs <izlaz>`: širina telefona, bez horizontalnog skrola.

## Poznata ograničenja (gemma3:4b)
- Ponekad pogrešno pročita tabelu (npr. plate) ili citira pogrešan izvor; provera citata to često, ali ne uvek, uhvati.
- U zapisniku i nacrtu ponekad izostavi stvar ili doda neizrečen rok. Zato su oba nacrti koje čovek pregleda, a prioritete brifinga podrazumevano pišu pravila.
- Font: IBM Plex Sans, SIL OFL 1.1 (`web/fonts/OFL.txt`).
