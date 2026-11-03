# Instalacija kod klijenta (jedna strana)

**Šta treba:** računar ili server sa 8 GB RAM-a (16 GB preporučeno), Docker sa Compose dodatkom i oko 6 GB diska za modele. Internet treba samo za prvo povlačenje modela; posle toga sve radi lokalno.

## 1. Korpus firme
Napravi folder `korpus-klijenta/` po uzoru na `corpus/` u ovom repou:
- `dokumenti/*.md`: pravilnici, procedure, cenovnici. U zaglavlju: `naslov`, `pristup` (uprava, kancelarija, teren), `vlasnik`, `proveriti_do`, po potrebi `spolja: da` (sme klijentu).
- `sastanci/*.md`: zapisnici (ili ih kasnije zavodi kroz aplikaciju).
- `mejlovi.json`, `kalendar.json`, `crm.json`: izvoz iz postojećih alata, polja kao u demo fajlovima.

Proveri pre prvog pokretanja: `python scripts/proveri_korpus.py korpus-klijenta`. Greške se moraju ispraviti, a upozorenja treba pregledati (npr. JMBG koji će biti maskiran).

## 2. Tokeni po ulozi
U `.env` pored `docker-compose.yml`:
```
MOZAK_TOKENI=<dug-nasumican-token>:uprava,<drugi>:kancelarija,<treci>:teren
MOZAK_HOSTS=mozak.firma.local:8010
```
Token se pravi sa `python -c "import secrets; print(secrets.token_urlsafe(24))"`. Svaki zaposleni dobija token svoje uloge.

## 3. Pokretanje
```
DOCUMIND=../documind scripts/build_image.sh
docker compose up -d
```
Prvi start povlači `bge-m3` i `gemma3:4b` (nekoliko minuta), pa indeksira korpus. Aplikacija je na `http://127.0.0.1:8010`. Za pristup iz mreže stavi reverse proxy sa HTTPS-om ispred i dodaj njegovo ime u `MOZAK_HOSTS`.

## 4. Posle instalacije
- Prvi sastanak: 30 pitanja koja zaposleni stvarno postavljaju, upisana u `eval/pitanja.json`, i `python eval/run.py` kao početna mera.
- Nedeljni izveštaj (kartica „Nedeljni izveštaj“) vlasniku svakog ponedeljka; praznine u znanju se zatvaraju pisanjem odgovora u aplikaciji.
- Telegram bot za teren: `TELEGRAM_TOKEN` (od @BotFather) i `MOZAK_TELEGRAM_KORISNICI=chat_id:uloga,...`.

Provereno 3.11.2026: `scripts/build_image.sh` gradi image, kontejner učitava 27 demo izvora i odgovara na pitanje preko Ollama-e. `docker compose` nije proveren na ovoj mašini (nema Compose dodatka).
