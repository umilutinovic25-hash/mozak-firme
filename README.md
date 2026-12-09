# Mozak firme

AI asistent koji zna sve što firma zna: procedure, mejlove, kalendar, CRM i zapisnike sastanaka. Svaki zaposleni pita na srpskom i dobija odgovor sa citatom, ali samo iz izvora koje njegova uloga sme da vidi.

Demo radi za izmišljenu građevinsku firmu **Kovač Gradnja d.o.o.** (Zemun, 26 zaposlenih) na fiksni dan, 4. novembar 2026.

## Čemu služi
U maloj firmi znanje je rasuto: procedure su u dokumentima, dogovori u mejlovima, rokovi u CRM-u, odluke na sastancima. Ljudi gube vreme tražeći ih ili pitaju kolegu. Mozak firme ih spaja u jedno mesto za pitanja na srpskom. Odgovor uvek dolazi sa citatom izvora, a kad podatka nema, sistem to kaže umesto da izmišlja. Svako vidi samo ono što njegova uloga sme: poslovođa sa terena ne može da dobije platne razrede, ni posredno kroz odgovor.

## Demo
[![Demo: Mozak firme](docs/demo.gif)](docs/demo.mp4)

Snimak (54 s, [pun video](docs/demo.mp4)): pitanje sa terena sa citatima iz zapisnika i mejla, isto pitanje o plati kod uprave i kod terena, brifing za danas, zavođenje sastanka iz transkripta, lista izvora i nedeljni izveštaj.

## Šta radi
- **Pitaj:** hibridna pretraga (vektori + BM25), odgovor sa citatima, provera citata, odbijanje kad podatka nema. Opšte pitanje (bez projekta, klijenta, mesta ili osobe) dobija prvo pravilnike, a zapisi iz CRM-a se tada izbacuju. U svakom citiranom izvoru istaknuta je rečenica koja potvrđuje tvrdnju. Jezgro je [DocuMind](https://github.com/umilutinovic25-hash/documind) i koristi se kao biblioteka, bez kopiranja koda.
- **Pristup po ulozi:** uprava vidi 27 izvora, kancelarija 24, teren 11. Plate, sastanak uprave i sastanak sa bankom ne mogu ni da se pretraže iz uloge koja ih ne sme videti, pa ne mogu ni da procure u odgovor.
- **Svežina:** model zna tip i datum svakog izvora. Ispod odgovora piše „postoji noviji izvor“ kad noviji mejl ili zapisnik nije citiran. Dokument kom je prošao datum provere dobija oznaku *zastarelo* i ime vlasnika.
- **Brifing za danas:** zadaci koji kasne, današnji i sutrašnji rokovi, kalendar i mejlovi bez odgovora. Mejl i zadatak o istoj stvari se spajaju u jedan prioritet.
- **Nacrt odgovora na mejl:** svaka rečenica je označena kao potvrđena, nepotvrđena, bez izvora ili „dopuni“. Za spoljnog primaoca model vidi samo dokumente označene sa `spolja: da` i osnovne podatke projekta. Ništa se ne šalje automatski.
- **Zavedi sastanak:** nalepiš transkript i model napravi rezime, odluke i zadatke sa punim imenima i rokovima. Pravila zatim nađu projekat u CRM-u, a zapisnik se čuva i odmah može da se pretražuje.
- **Ko zna više:** uz odgovor do dve osobe koje treba pitati (vlasnik citiranog dokumenta, ljudi iz izvora).
- **Nedeljni izveštaj (uprava):** šta kasni, šta se pitalo, praznine, dokumenti za proveru, procena ušteđenog vremena; Markdown za preuzimanje, `/izvestaj` u botu, MCP alat. Brifing ističe dokumente kojima je prošao rok provere.
- **Dodavanje dokumenata:** PDF/TXT/MD (skenovi kroz OCR) sa vlasnikom, rokom provere i pristupom; kancelarija ne može da sakrije dokument od uprave. Uprava menja pristup i označava dokumente kao proverene.
- **Zadaci iz zapisnika u CRM:** tek posle klika „Dodaj u CRM“, samo u projekat koji uloga vidi.
- **Lični podaci:** JMBG, brojevi računa i IBAN se maskiraju pri učitavanju u svemu što vidi neko osim uprave.
- **Dnevnik pristupa:** zatvoren skup polja (vreme, uloga, akcija, ishod, razlog), dozvoljeni i odbijeni zahtevi; bez teksta pitanja i tokena.
- **PWA:** instalira se na telefon; kešira se samo ljuska aplikacije, nikad odgovori ni dokumenti.
- **Praznine u znanju (uprava):** pitanja bez odgovora, grupisana po značenju, i odgovori ocenjeni kao nekorisni. Odgovor koji uprava napiše postaje dokument sa vlasnikom i datumom provere. Sve se može izvesti kao slučajevi za evaluaciju.
- **MCP server:** `MOZAK_ULOGA=kancelarija .venv/bin/python -m brain.mcp_server`. Ulogu određuje onaj ko pokreće server, a ne model.
- **Telegram bot za teren:** `TELEGRAM_TOKEN=… MOZAK_TELEGRAM_KORISNICI="chat_id:teren,…" .venv/bin/python -m brain.telegram_bot`. Nepoznat chat dobija samo svoj ID. Jutarnji brifing stiže sam u `MOZAK_BRIFING_VREME` (07:00); `/bez_brifinga`, `/brifing`, `/izvestaj` (uprava).
- **Pitanja:** glasom (Web Speech u pregledaču), sa slike (OCR, macOS), razgovor koji se nadovezuje sa dugmetom „Novi razgovor“, sačuvana pitanja po ulozi, predložena sledeća pitanja iz citiranih izvora (po pravilima, bez modela), prevod odgovora (en, ru, hu, ro, de).
- **Pregled znanja:** pretraga i komandna paleta (`Ctrl/Cmd+K`), bočni panel sa celim izvorom, poređenje dva dokumenta, vremenska linija teme ili projekta, mapa projekta (zadaci, ljudi, izvori), mreža ljudi i projekata, praćenje teme (javi kad se pojavi nešto novo ili izmenjeno), lista „Novi u firmi“ sastavljena iz izvora uloge.
- **Rad sa zadacima:** brifing sa karticama koje se prevlače (urađeno ili odloži do sutra, samo za korisnika, CRM se ne menja) i podsetnik `.ics` za zadatak.
- **Provera teksta:** nalepiš nacrt, svaka rečenica se poredi sa izvorima uloge.
- **Zahtev upravi:** kad nema odgovora, pitanje se šalje upravi kao praznina u znanju; sistem ne otkriva da li podatka nema ili ga uloga ne vidi.
- **Uprava:** toplotna mapa pitanja po danu i satu, termometar rokova provere dokumenata.
- **Interfejs:** tamna/svetla/večernja tema, traka sa izvorima uloge, prečice na tastaturi (`?`), gestovi na telefonu (prevlačenje za tabove, povlačenje za osvežavanje), mod „Vodič kroz demo“ za prikaz klijentu.
- **Instalacija kod klijenta:** `docs/INSTALACIJA.md`, `scripts/build_image.sh`, `docker-compose.yml`, provera korpusa `scripts/proveri_korpus.py`.

## Pokretanje
```bash
ollama serve &                       # bge-m3 + gemma3:4b
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn brain.api:app --port 8010   # http://127.0.0.1:8010
.venv/bin/python scripts/seed_demo.py          # demo dnevnik pitanja za „Praznine u znanju“
```
DocuMind se očekuje u `~/documind`; druga lokacija se zadaje sa `DOCUMIND_PATH`.

| Env | Podrazumevano | Značenje |
|---|---|---|
| `MOZAK_DANAS` | `2026-11-04` | dan demoa (`danas` = pravi današnji datum) |
| `MOZAK_CORPUS` / `MOZAK_DATA` | `corpus` / `data` | izvori / indeks i dnevnik pitanja |
| `MOZAK_TOKENI` | — | `token:uloga[:Ime Prezime],…`: uloga (i osoba, uz ime) dolazi iz tokena; bez toga je demo sa biranjem uloge |
| `MOZAK_TOKENI_FAJL` | — | isto, jedan token po redu (`#` komentar). Fajl se čita ponovo kad se promeni, pa se token dodaje ili opoziva bez restarta, a fajl sa greškom ne briše važeće tokene. Ime ide u dnevnik pristupa i potvrde čitanja |
| `MOZAK_EVAL_KLJUC` | — | tajni ključ (bar 16 znakova) koji evaluacija šalje u `X-Mozak-Eval`; bez njega zaglavlje ne znači ništa i svaki poziv je običan saobraćaj. Isti ključ mora biti u okruženju servera i `eval/run.py` |
| `MOZAK_LIMIT_MINUT` | 60 | najviše pitanja/nacrta/zapisnika u minutu po klijentu (token ili adresa); preko toga 429 + `Retry-After`. Eval sa ključem je izuzet |
| `MOZAK_IMAGE` | `mozak-firme:latest` | tag slike za compose; u produkciji zakucaj datumski tag koji ispiše `scripts/build_image.sh` |
| `MOZAK_PORT` / `MOZAK_HOSTS` | `8010` / — | dozvoljeni Host zaglavlja (zaštita od DNS rebinding-a) |
| `MOZAK_MAX_ISTOVREMENO` | `2` | najviše poziva modela u toku; višak dobija 503 + Retry-After |
| `MOZAK_LLM` | `gemma3:4b` | model za zapisnike i nacrte (JSON) |
| `MOZAK_BRIFING_MODEL` | isključeno | `1` = model preformuliše prioritete brifinga |
| `ANTHROPIC_API_KEY` | — | odgovori idu preko Claude-a (DocuMind) |

## Bezbednost
Host allow-list, odbijanje tuđeg Origin-a i ne-JSON POST zahteva pre ijednog poziva modelu, tokeni koji vezuju ulogu, ograničenje istovremenih poziva, CSP (`script-src 'self'`, bez inline koda) i ugašena API dokumentacija. Testovi dokazuju da odbijeni zahtevi ne pozivaju model i da zlonameran mejl ne može da proširi ulogu ni izvore. To je dokaz kontrole izvršavanja, a ne otpornosti modela na ubrizgavanje.

## Provere
- `.venv/bin/python -m pytest -q`: 57 testova bez modela i mreže.
- **Podaci i bekap:** pitanja, ocene, dnevnik pristupa, potvrde čitanja i podeljeni razgovori su u `data/mozak.db` (SQLite, WAL), pa web, Telegram bot i MCP server mogu da pišu u isto vreme bez gubitka redova. Stari `.jsonl` fajlovi se uvoze jednom i preimenuju u `*.uvezeno`. `sh scripts/backup.sh [folder]` pravi kopiju baze (bezbedno i dok aplikacija radi) i arhivu korpusa, i čuva poslednjih 14. Aplikacija radi sa jednim worker-om jer je vektorski indeks u memoriji.
- **Skriveni skup** (`eval/pitanja-skrivena.json`, 20 pitanja): napisao ga je tester koji je video samo korpus, ne kod ni `pitanja.json`. Pokreće se sa `MOZAK_EVAL_SKUP=skriveni`, a rezultat ide u `eval/rezultat-skriveni.json`. Taj skup se **meri, a ne podešava**: pad se prijavljuje kao broj i ne popravlja se slučaj po slučaj. Prvo merenje 9.12.: glavni skup 52/53, skriveni 15/20. Stvarni padovi: noviji izvor je zanemaren (betoniranje), odgovor je nepotpun (rok Metal-Prometa), a umesto odbijanja je stiglo „nije pomenuto“. `tests/test_eval_cases.py` proverava da je svaki slučaj iz oba skupa ispunjiv na korpusu.
- `.venv/bin/python eval/nacrti_i_zapisnici.py`: nacrti (0 curenja internih podataka spoljnim primaocima, 90% rečenica potvrđeno) i zapisnik (projekat i 2/2 zadatka). Ocena je stroga: činjenica se poredi kao ceo broj, a slučaj „odbij“ prolazi samo ako je sistem stvarno odbio (ne samo ako nije izgovorio zabranjenu reč). `MOZAK_EVAL_PONOVI=3` ponavlja svaki slučaj (model nije deterministican), `eval/istorija.jsonl` čuva trend. Zahtevi evaluacije šalju `X-Mozak-Eval: <MOZAK_EVAL_KLJUC>` i ne upisuju se kao pitanja zaposlenih; u dnevniku pristupa ostaju kao `eval_*`. Bez postavljenog ključa evaluacija odbija da radi.
- `.venv/bin/python eval/run.py`: 36 pitanja (+ slučajevi nastali iz zatvorenih praznina u `data/eval-iz-dnevnika.json`); poslednje: 34/36, padaju dva svakodnevna pitanja gde gemma3:4b loše zaključuje (raspon 50.000–500.000, bolovanje). Ranije 30 na pravom modelu (tabele, opšte naspram projekta, ljudi, svežina, 8 pitanja koja uloga ne sme da zna ili firma nema). Sa gemma3:4b: 30/30 u tri uzastopna pokretanja (pre opšteg prioriteta 29/30); jedno spašeno upozorenjem o novijem izvoru; provera citata ne označava nijedan tačan odgovor (0/22).
- `NODE_PATH=<folder sa playwright> node scripts/mobile-check.mjs <izlaz>`: širina telefona, bez horizontalnog skrola.

## Poznata ograničenja (gemma3:4b)
- Ponekad pogrešno pročita tabelu (npr. plate) ili citira pogrešan izvor; provera citata to često, ali ne uvek, uhvati.
- U zapisniku i nacrtu ponekad izostavi stvar ili doda neizrečen rok. Zato su oba nacrti koje čovek pregleda, a prioritete brifinga podrazumevano pišu pravila.
- Font: IBM Plex Sans, SIL OFL 1.1 (`web/fonts/OFL.txt`).

## Rad i nadzor

- `GET /health`: živost, bez tokena, bez detalja. `GET /ready`: 200 kad Ollama odgovara, inače 503 (Docker `HEALTHCHECK` koristi `/health`).
- `GET /api/metrika` (traži token ako su tokeni uključeni): brojači zahteva po statusu i trajanje u Prometheus tekstu.
- Svaki odgovor nosi `X-Request-Id`; odbijanja ga nose i u telu (`zahtev`). Po zahtevu ide jedan JSON red u `mozak.access` log (isti zatvoren skup polja kao dnevnik pristupa: nikad pitanje, telo ni token).
- Greška modela ne prikazuje interne detalje korisniku; detalj je u logu uz isti `zahtev`.
- Zavisnosti su zakucane u `requirements.txt` (za razvoj `requirements-dev.txt`); proveru ranjivosti radi `uvx pip-audit -r requirements.txt`.
- **Limit po klijentu je zaštita od preopterećenja modela, ne od napada.** Radi u procesu: ključ je overen token (ili adresa kad tokena nema, IPv6 po /64), neaktivni se izbacuju, a kad je tabela puna novi dele jednu ograničenu kantu. Pred javnim internetom stavi reverse proxy (nginx/Caddy) sa ograničenjem po adresi i TLS-om; aplikacija tada vidi samo adresu proxy-ja, pa `X-Forwarded-Proto` koristi samo za HSTS.
