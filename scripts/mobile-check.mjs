// Headless phone-width check: no horizontal scroll on any tab, in light and dark theme, as management (sees the report tab).
// NODE_PATH=<folder with playwright> node scripts/mobile-check.mjs <out-dir> [url]
import { createRequire } from "module";
const require = createRequire(process.env.NODE_PATH + "/");
const { chromium } = require("playwright");
const out = process.argv[2] || ".";
const browser = await chromium.launch();
let bad = 0;
for (const scheme of ["light", "dark"]) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: scheme });
  await ctx.addInitScript(() => localStorage.setItem("tura", "1"));  // first-run tour is modal; checked in e2e-more.mjs
  const page = await ctx.newPage();
  await page.goto(process.argv[3] || "http://127.0.0.1:8010/");
  await page.waitForSelector("#roles button");
  await page.click('#roles button:has-text("Uprava")');
  for (const tab of ["pitaj", "brifing", "sastanak", "projekti", "izvori", "uvod", "provera", "izvestaj"]) {
    await page.click(`.tabs button[data-tab="${tab}"]`);
    await page.waitForTimeout(tab === "brifing" || tab === "izvestaj" || tab === "projekti" || tab === "uvod" ? 1500 : 300);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    if (sw > 375) bad++;
    console.log(scheme, tab, "scrollWidth", sw, sw > 375 ? "PREKORAČENJE" : "ok");
    await page.screenshot({ path: `${out}/mobile-${scheme}-${tab}.png`, fullPage: tab !== "pitaj" });
  }
  await ctx.close();
}
await browser.close();
process.exit(bad ? 1 : 0);
