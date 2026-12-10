# Design

Radni izgled od 10.12.2026 (Uroš: „kao prava app“, uzori Slack/Teams, Procore/Fieldwire, Glean/Guru, Linear/Notion). Konvencija kategorije je namerna: korisnik treba da se snađe kao u alatima koje već koristi. Svi vizuelni tokeni i oblici žive u `web/radna.css`, koji se učitava poslednji; stariji fajlovi (`styles.css`, `extras.css`, `more.css`, `ux.css`) daju raspored komponenti i ponašanje.

## Raspored
- **≥1024px:** bočna traka `.rail` (248px): firma, uloga (segmentirana kontrola), Pretraži ⌘K, alatke, navigacija sa ikonama, a u podnožju šta uloga vidi, datum i stanje sistema. Glavni deo ima lepljiv naslov stranice (`#page-title`), a sadržaj je do 880px.
- **Izvor:** desni panel 500px (420px između 1100 i 1279px). Od 1100px deli ekran sa glavnim delom, ispod toga ga prekriva.
- **Asistent u ćošku** (`web/agent.js`): plavo dugme sa građevinskim šlemom dole desno, zaobljen kvadrat kao oznaka firme, na svakoj kartici osim „Pitaj“, uz oblačić koji zavisi od ekrana (može da se sakrije). Panel 380px, a na telefonu se širi preko cele širine. Pita isti `/api/pitaj` uz ulogu korisnika, prikazuje citirane izvore (otvaraju se u bočnom panelu) i ima „Otvori u Pitaj“.
- **<1024px:** zbijeno zaglavlje (firma i ikonice, uloga, pristup i datum), pa lepljivi tabovi vodoravno. Polje za pitanje je pri dnu, kao Slack composer.
- **≤640px:** kartice su donja traka (ikona iznad kratkog naziva iz `data-short`), ista dugmad kao na računaru; sledeća stavka viri sa ivice kad ih ima više. Polje za pitanje, traka razgovora, toast i asistent stoje iznad trake (`--bnav`).

## Boje (Restrained: neutralne + jedan plavi akcenat)
| token | svetla | tamna | uloga |
|---|---|---|---|
| `--bg` | #f6f7f9 | #131417 | platno glavnog dela |
| `--rail` | #eef0f3 | #0e0f11 | bočna traka i mobilno zaglavlje |
| `--surface` | #ffffff | #1a1b1f | kartice, liste, panel, composer |
| `--surface-2` | #f1f3f6 | #212328 | ispune, otvoren izvor, pitanje korisnika |
| `--ink` / `--muted` | #16181d / #596170 | #e7e8eb / #9ba1ac | tekst |
| `--line` / `--line-2` | #e1e4e9 / #cdd2da | #2a2c31 / #3a3d44 | ivice, ivice polja |
| `--accent` | #2f5bd3 | #5f8bff | primarna dugmad, izabrano, citati |
| `--warn` | #b8321f | #f2806f | kasni, upozorenja |
| `--caution` | #8a5d00 | #e2b443 | srednji rizik, ističe uskoro |
| `--ok` | #1d7347 | #4fc38c | provereno, u redu |

Svetla tema je podrazumevana (kancelarija danju, teren na suncu); tamna i „prati sistem“ su u ciklusu teme. Visok kontrast (`:root.contrast`) ima sopstvene vrednosti u oba režima. Istaknuta rečenica izvora je žuti marker, a ne akcenat.

## Tipografija
Sistemski font (`-apple-system`, Segoe UI Variable, Roboto). Osnova je 14px na računaru i 15px na telefonu, a odgovor 15/16px. Naslovi imaju težinu 650 i tracking -0.01em. Brojevi su tabularni. Monospace samo za kod i `kbd` (`--code`); `--mono` je namerno isto što i `--font`.

## Oblici i dubina
- Radijus: kartice i liste 12px, kontrole 8px, oznake 5px. Pilule se ne koriste.
- Dubina: kartica ima ivicu ili senku, nikad oboje. Senka samo na plutajućim elementima (composer, panel, paleta, toast).
- Liste (brifing, izvori, praznine) su jedna kartica sa redovima odvojenim linijom, a ne niz kartica.
- Oznake (`.tag`): mala tonirana pločica, prvo slovo veliko.

## Sadržaj dokumenata
Izvori i bočni panel prikazuju markdown (`md()` u `app.js`): naslovi, liste, **podebljano** i tabele u okviru sa zaglavljem; sve ostalo je escape-ovano. Istaknuta rečenica je žuti marker i deli se po ćelijama tabele. Citati `[3]` i `[3, 4]` postaju po jedna oznaka za svaki broj.

## Ikone
Znak aplikacije je beli građevinski šlem na plavoj (`--accent`) podlozi: favicon, PWA ikone (`icon-192/512.png`, šlem u bezbednoj zoni za maskable) i dugme asistenta. Rizik projekta je tačka u boji uz šifru i oznaka („Visok rizik“), bez trake uz ivicu kartice.

## Pokret
Samo funkcionalno: panel i istorija ulaze za 220ms (ease-out). Prelazi na hover traju 120–150ms. Bez ulaznih animacija po sekcijama, sjaja, reflektora, zrna, mreže i staklenog efekta. `prefers-reduced-motion` gasi i ovo.

## Ne vraćati
Mrežu plana u pozadini, mono natpise, pruge na logu, LCD rokove, nalepnice umesto tooltipa, lebdeće ikone, rolo-vrata i šrafove. Sve je uklonjeno u redizajnu 10.12.
