# Instalacija kod klijenta (jedna strana)

**Šta treba:** računar ili server sa bar 10 GB RAM-a slobodnih za Docker (16 GB ukupno; sa 6 GB Ollama ubija gemma3 pri učitavanju), Docker sa Compose dodatkom i oko 6 GB diska za modele. Internet treba samo za prvo povlačenje modela; posle toga sve radi lokalno.

## 1. Korpus firme
Napravi folder `korpus-klijenta/` po uzoru na `corpus/` u ovom repou:
- `dokumenti/*.md`: pravilnici, procedure, cenovnici. U zaglavlju: `naslov`, `pristup` (uprava, kancelarija, teren), `vlasnik`, `proveriti_do`, po potrebi `spolja: da` (sme klijentu).
- `sastanci/*.md`: zapisnici (ili ih kasnije zavodi kroz aplikaciju).
- `mejlovi.json`, `kalendar.json`, `crm.json`: izvoz iz postojećih alata, polja kao u demo fajlovima.

Proveri pre prvog pokretanja: `python scripts/proveri_korpus.py korpus-klijenta`. Greške se moraju ispraviti, a upozorenja treba pregledati (npr. JMBG koji će biti maskiran).

## 2. Lični tokeni
`tokeni/tokeni.txt` pored `docker-compose.yml` (montira se ceo folder, pa se vidi i izmena iz editora koji čuva preimenovanjem; stara instalacija sa `tokeni.txt` pored compose fajla: `mkdir tokeni && mv tokeni.txt tokeni/`), jedan zaposleni po redu (`#` je komentar):
```
<dug-nasumican-token>:uprava:Marko Kovač
<drugi>:kancelarija:Jelena Pavlović
<treci>:teren:Petar Ilić
```
Token se pravi sa `python -c "import secrets; print(secrets.token_urlsafe(24))"`. Ime ide u dnevnik pristupa i potvrde čitanja. Fajl se čita ponovo kad se promeni: novi zaposleni ili opoziv tokena važe odmah, bez restarta. Fajl sa greškom ne briše važeće tokene, a bez fajla aplikacija odbija da se pokrene (nikad ne prelazi u otvoreni demo). U `.env` po potrebi: `MOZAK_HOSTS=mozak.firma.local:8010`.

## 3. Pokretanje
```
DOCUMIND=../documind scripts/build_image.sh
docker compose up -d
```
Prvi start povlači `bge-m3` i `gemma3:4b` (nekoliko minuta), pa indeksira korpus. Sledeći startovi preskaču modele koji već postoje, pa rade i bez interneta. Aplikacija je na `http://127.0.0.1:8010`. Za pristup iz mreže stavi reverse proxy sa HTTPS-om ispred i dodaj njegovo ime u `MOZAK_HOSTS`.

## 4. Posle instalacije
- Prvi sastanak: 30 pitanja koja zaposleni stvarno postavljaju, upisana u `eval/pitanja.json`, i `python eval/run.py` kao početna mera.
- Nedeljni izveštaj (kartica „Nedeljni izveštaj“) vlasniku svakog ponedeljka; praznine u znanju se zatvaraju pisanjem odgovora u aplikaciji.
- Bekap iz cron-a svake noći (baza + korpus, čuva poslednjih 14). Baza je u Docker volumenu, pa bekap ide kroz kontejner:
  `docker compose exec -T mozak sh scripts/backup.sh /data/backup && docker compose cp mozak:/data/backup/. ./backup/`.
  Skripta odbija da radi ako baze nema, umesto da tiho napravi praznu kopiju. Korpus klijenta je i u `./korpus-klijenta` na hostu.
- Telegram bot za teren: `TELEGRAM_TOKEN` (od @BotFather) i `MOZAK_TELEGRAM_KORISNICI=chat_id:uloga,...`.

Provereno 9.12.2026 (Colima, 10 GB): `docker compose up -d` podiže ollama 0.31.1, modeli i mozak (healthy). Proverene su prijava ličnim tokenom (401 bez tokena), `/ready`, odgovor sa izvorom („Dragan Mitić, tehnički direktor [1]“), upis u `data/mozak.db` koji preživljava ponovno pravljenje kontejnera i OCR skeniranog PDF-a. Sa 6 GB model pada pri učitavanju, a aplikacija tada kaže „Model trenutno ne odgovara“ umesto „nema odgovora“. Slika `ollama:0.12.6` je bila prestara za trenutni manifest gemma3 (412), pa je zakucana 0.31.1.
