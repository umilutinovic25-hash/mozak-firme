// Headless phone-width check: no horizontal scroll on any tab, screenshots in the given folder.
// NODE_PATH=<folder with playwright> node scripts/mobile-check.mjs <out-dir>
import { createRequire } from "module";
const require = createRequire(process.env.NODE_PATH + "/");
const { chromium } = require("playwright");
const out = process.argv[2] || ".";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
await page.goto("http://127.0.0.1:8010/");
await page.waitForSelector("#roles button");
let bad = 0;
for (const tab of ["pitaj", "brifing", "sastanak", "izvori"]) {
  await page.click(`.tabs button[data-tab="${tab}"]`);
  await page.waitForTimeout(tab === "brifing" ? 1500 : 300);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  if (sw > 375) bad++;
  console.log(tab, "scrollWidth", sw, sw > 375 ? "PREKORAČENJE" : "ok");
  await page.screenshot({ path: `${out}/mobile-${tab}.png`, fullPage: tab !== "pitaj" });
}
await browser.close();
process.exit(bad ? 1 : 0);
