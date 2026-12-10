# Plan: 60 UX predloga (10.12.2026), u rundama

Uroš: "svih 60, u rundama". Svaka runda: kod u `web/ux.js` + `web/ux.css` (novi moduli, kuke u app.js samo gde mora),
pytest + `scripts/e2e-more.mjs` na izolovanoj 8011 (kopija korpusa/data) + snimci ekrana, commit + push.
Gotovo za rundu = svaka stavka vidljiva/proverena na snimku ili e2e, 0 grešaka u konzoli i CSP.

- R1 Pitaj ekran: A1 nit razmišljanja, A2 šina izvora sa relevantnošću, A3 citat-čipovi sa naslovom, A8 kursor kucanja,
  A9 Pitaj→Zaustavi, A10 pečat citata, B3 izmena pitanja, B5 ponovo (kraće/detaljnije/činjenice), B6 kopiraj sa citatima,
  B9 zašto ovaj izvor, B10 panel izvora skrol do rečenice, B15 prečice (↑, Esc, Ctrl+Shift+C).
- R2 Brojevi/podaci: A11 brojač, A12 LCD rokovi, A13 Gantt, A14 bento uprava, A15 sparkline praznina, A16 manometar rizika, A17 tlocrt izvora.
- R3 Atmosfera: A4 kinetički naslov, A5 reflektor kursora, A6 svetla ivica kartica, A7 interaktivni prazan ekran, A18–A30.
- R4 Olakšice: B1 @izvori, B2 /komande, B4 grananje, B7 kontekst projekta, B8 filter pre pitanja, B11 istorija, B12 prikačena,
  B13 šabloni po ulozi, B14 autocomplete, B16 TTS, B17 ruke zauzete, B18 red pitanja offline.
- R5 Tim/prilagođavanje: B20 ispravka vlasniku, B21 link 7 dana, B22 pitaj kolegu (Telegram), B24 praćenje+obaveštenje u app,
  B25 veličina/gustina, B26 visok kontrast, B27 ćirilica, B28 uvoz/izvoz, B29 prevlačenje bilo gde, B30 status sistema.
- Preskočeno (spoljni nalozi, javlja se Urošu): B19 web push (VAPID/HTTPS), B23 mejl rezime (SMTP nalog).
