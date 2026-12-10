// Headless end-to-end check of the second-round UI helpers against a running server (default :8011).
// NODE_PATH=<folder with playwright> node scripts/e2e-more.mjs <out-dir> [base-url]
// Exits 1 if any check fails or the page logs an error / CSP violation.
import { createRequire } from "module";
const require = createRequire(process.env.NODE_PATH + "/");
const { chromium } = require("playwright");
const out = process.argv[2] || ".", base = process.argv[3] || "http://127.0.0.1:8011";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
let failed = 0;
const check = async (name, fn) => {
  try { const r = await fn(); console.log(r === false ? "PAD " : "ok  ", name); if (r === false) failed++; }
  catch (e) { failed++; console.log("PAD ", name, "-", String(e).split("\n")[0]); }
};
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` });
const askAndWait = async (q) => {
  const n = await page.locator(".msg-a").count();
  await page.fill("#q", q); await page.press("#q", "Enter");
  await page.waitForFunction((k) => document.querySelectorAll(".msg-a").length > k && !document.querySelector("#ask button[type=submit]").disabled, n, { timeout: 120000 });
  return page.locator(".msg-a").last();
};

await page.goto(base + "/");
await page.waitForSelector("#roles button");

await check("30 obilazak se sam pojavi prvi put", async () => { await page.waitForSelector("#tour", { timeout: 4000 }); await shot("tour"); return true; });
await check("30 obilazak ide napred i zatvara se", async () => {
  await page.click("#tour-next"); await page.waitForSelector("#tour"); await page.click("#tour-skip");
  return (await page.locator("#tour").count()) === 0;
});

await page.click('#roles button:has-text("Teren")');
await check("1 pouzdanost uz odgovor", async () => {
  const a = await askAndWait("Ko odobrava nabavku od 200.000 dinara?");
  await page.waitForTimeout(300);
  return (await a.locator(".conf").count()) === 1 || (await a.evaluate((el) => el.classList.contains("refused")));
});
await check("15 rečnik: termin sa objašnjenjem u odgovoru ili izvoru", async () => {
  await page.click('.tabs [data-tab="izvori"]'); await page.waitForTimeout(500);
  await page.locator("#izvori-list li", { hasText: "bezbednosti" }).locator(".open-src").click();
  await page.waitForSelector("#sidepanel abbr.term", { timeout: 4000 });
  return true;
});
await check("11 sažetak u panelu i u listi izvora", async () => {
  await page.waitForSelector("#sidepanel .sum", { timeout: 4000 });
  return (await page.locator("#izvori-list .sum-d").count()) > 0;
});
await check("12 potvrda čitanja", async () => {
  await page.fill("#sidepanel .read-form input", "Stefan Ilić"); await page.click("#sidepanel .read-form button");
  await page.waitForSelector("#toast:not([hidden])"); return (await page.textContent("#toast")).includes("otvrđeno");
});
await check("26 pitaj samo ovaj izvor (dugme u panelu)", async () => {
  await page.click("#sidepanel .ask-this");
  await page.waitForSelector("#only-chip");
  const a = await askAndWait("Šta se radi kod povrede na radu?");
  const names = await a.locator(".srcs .nm").allTextContents();
  await shot("only-source");
  return names.every((n) => n.includes("bezbednosti")) && (await a.textContent()).includes("Odgovor samo iz");
});
await check("26 ukloni ograničenje", async () => { await page.click("#only-chip button"); return (await page.locator("#only-chip").count()) === 0; });
await check("7 isto pitanje drugi put", async () => {
  const a = await askAndWait("Ko odobrava nabavku od 200.000 dinara?");
  return (await a.locator(".again").count()) === 1 || (await a.evaluate((el) => el.classList.contains("refused")));
});
await check("27 klik na citat otvara izvor desno sa istaknutom rečenicom", async () => {
  const a = page.locator(".msg-a:not(.refused)").last();
  const before = await page.getAttribute("#sidepanel", "data-id");
  await a.locator(".text .cite").first().click();
  await page.waitForFunction((b) => document.querySelector("#sidepanel")?.dataset.id !== b && document.querySelector("#sidepanel .doc"), before, { timeout: 4000 });
  const marked = await page.locator("#sidepanel #sp-mark").count();  // istaknuto može da pređe više ćelija tabele; početak je jedan
  const split = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector("main")).marginRight) > 300);
  await shot("split");
  return marked === 1 && split;
});
await check("2 objasni kao novom", async () => {
  const a = page.locator(".msg-a:not(.refused)").last();
  await a.locator(".simplify").click();
  await a.locator(".simple-out:not([hidden]) p").first().waitFor({ timeout: 120000 });
  return true;
});
await check("20 podeli razgovor i otvori link (ista uloga)", async () => {
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.click("#convo-share"); await page.waitForTimeout(600);
  const url = await page.evaluate(() => navigator.clipboard.readText());
  const p2 = await ctx.newPage();
  await p2.goto(url); await p2.waitForSelector(".shared-head", { timeout: 6000 });
  const n = await p2.locator(".msg-a.shared").count();
  await p2.close();
  return url.includes("#razgovor=") && n >= 2;
});

await page.click('#roles button:has-text("Uprava")');
await check("22 plan za nedelju u brifingu", async () => {
  await page.click('.tabs [data-tab="brifing"]'); await page.waitForSelector(".plan-day", { timeout: 15000 });
  await page.selectOption("#plan-person", "Nikola Petrović"); await page.waitForTimeout(500); await shot("plan");
  return (await page.locator(".plan-day").count()) === 7;
});
await check("25 rizik na karticama projekata", async () => {
  await page.click('.tabs [data-tab="projekti"]'); await page.waitForSelector(".card.proj .proj-risk"); await shot("risk");
  return (await page.locator(".card.proj.crveno .proj-risk.crveno").count()) >= 1;
});
await check("24 odluke na jednom mestu", async () => {
  await page.click('.seg [data-v="odluke"]'); await page.waitForSelector("#proj-body .item"); await shot("odluke");
  return (await page.textContent("#proj-body")).includes("Marko Kovač");
});
await check("28 mreža: čvor se prevlači i vraća elastično", async () => {
  await page.click('.seg [data-v="graf"]'); await page.waitForSelector(".graph .n");
  const g = page.locator(".graph .n.osoba").first();
  const before = await g.getAttribute("transform"), box = await g.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await page.mouse.move(box.x + 150, box.y + 90, { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(800); await shot("graph");
  return before !== (await g.getAttribute("transform"));
});
await check("16 i 17 forme za uvoz mejla i skeniranje (uprava)", async () => {
  await page.click('.tabs [data-tab="izvori"]'); await page.waitForSelector("#ingest-more");
  return (await page.locator("#mail-form, #scan-form").count()) === 2;
});
await check("16 uvoz .eml kroz formu", async () => {
  await page.click("#ingest-more summary >> nth=0");
  await page.setInputFiles('#mail-form input[type=file]', { name: "m.eml", mimeType: "message/rfc822",
    buffer: Buffer.from("From: Ana <ana@trilist.rs>\r\nTo: Jelena <j@k.rs>\r\nSubject: Proba uvoza e2e\r\nMessage-ID: <e2e-" + Date.now() + "@x>\r\nDate: Mon, 2 Nov 2026 09:30:00 +0100\r\n\r\nTekst probnog mejla za uvoz.\r\n") });
  await page.click("#mail-form button[type=submit]");
  await page.waitForFunction(() => document.querySelector("#mail-msg")?.textContent.startsWith("Uvezeno"), null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(800);
  return (await page.textContent("#izvori-list")).includes("Proba uvoza e2e");
});
await check("13 nova verzija dokumenta + poređenje u panelu", async () => {
  const up = async (txt) => {
    await page.fill('#upload input[name=naslov]', "Cenovnik betona e2e"); await page.fill('#upload input[name=vlasnik]', "Marko Kovač");
    await page.fill('#upload input[name=proveriti_do]', "2027-11-01");
    await page.setInputFiles('#upload input[name=fajl]', { name: "c.txt", mimeType: "text/plain", buffer: Buffer.from(txt) });
    await page.click("#upload button[type=submit]");
    await page.waitForFunction(() => /Dodato|Nova verzija/.test(document.querySelector("#upload-msg").textContent), null, { timeout: 15000 });
    return page.textContent("#upload-msg");
  };
  await up("Beton C25/30 košta 11.500 RSD po kubiku.");
  const m2 = await up("Beton C25/30 košta 12.300 RSD po kubiku.");
  await page.waitForTimeout(600);
  await page.locator("#izvori-list li", { hasText: "Cenovnik betona e2e" }).locator(".open-src").click();
  await page.waitForSelector("#sidepanel .versions [data-v]"); await page.click("#sidepanel .versions [data-v]");
  await page.waitForSelector("#sidepanel .diff.plus li"); await shot("versions");
  return m2.startsWith("Nova verzija") && (await page.textContent("#sidepanel .diff.plus")).includes("12.300");
});
await check("12 uprava vidi ko je pročitao", async () => {
  await page.click('.tabs [data-tab="izvori"]'); await page.waitForTimeout(300);
  await page.locator("#izvori-list li", { hasText: "bezbednosti" }).locator(".open-src").click();
  await page.click("#sidepanel .who-read"); await page.waitForSelector("#sidepanel .who-out h3");
  return (await page.textContent("#sidepanel .who-out")).includes("Stefan Ilić");
});
await check("14 izvori koji se ne slažu u izveštaju", async () => {
  await page.keyboard.press("Escape");
  await page.click('.tabs [data-tab="izvestaj"]'); await page.waitForSelector("text=Izvori koji se ne slažu", { timeout: 15000 });
  return true;
});
await check("18 ponovljena praznina dobija nacrt modela", async () => {
  await page.click('.tabs [data-tab="praznine"]'); await page.waitForSelector("#praznine-body .item.gap button", { timeout: 10000 });
  await page.locator("#praznine-body .item.gap button").first().click();
  await page.click(".gap-form .gap-draft").catch(() => {});
  await page.waitForFunction(() => document.querySelector(".gap-form textarea")?.value.length > 10 || /Model nije|nije podešen/.test(document.querySelector(".gap-note")?.textContent), null, { timeout: 120000 });
  await shot("gap-draft");
  return (await page.inputValue(".gap-form textarea")).length > 10;
});
await check("23 dugme za diktiranje uživo postoji (ako pregledač ima govor)", async () => {
  await page.click('.tabs [data-tab="sastanak"]');
  const has = await page.evaluate(() => !!(window.SpeechRecognition || window.webkitSpeechRecognition));
  return has ? (await page.locator("#live-btn").count()) === 1 : true;
});
await check("30 obilazak iz palete komandi", async () => {
  await page.keyboard.press("Control+k"); await page.fill("#palette-q", "obilazak"); await page.keyboard.press("Enter");
  await page.waitForSelector("#tour"); await page.keyboard.press("Escape");
  return (await page.locator("#tour").count()) === 0;
});
await check("bez grešaka u konzoli i CSP prekršaja", async () => { if (errors.length) console.log(errors.join("\n")); return errors.length === 0; });
await browser.close();
console.log(failed ? `${failed} PROVERA PALO` : "sve provere prošle");
process.exit(failed ? 1 : 0);
