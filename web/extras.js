/* Extra helpers for the UI (loaded after app.js, which calls into window.Extras at fixed points).
   No inline styles anywhere: the CSP forbids them, so state goes into classes and CSS variables. */
(() => {
const ls = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const svg = (d) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  search: svg('<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/>'),
  bell: svg('<path d="M3.5 11.5h9l-1.2-1.7V7a3.3 3.3 0 0 0-6.6 0v2.8zM6.5 13.5a1.5 1.5 0 0 0 3 0"/>'),
  theme: svg('<circle cx="8" cy="8" r="5"/><path d="M8 3v10"/><path d="M8 3a5 5 0 0 1 0 10z" fill="currentColor"/>'),
  play: svg('<path d="M5 3.5v9l7-4.5z"/>'),
  mic: svg('<rect x="6" y="2" width="4" height="7" rx="2"/><path d="M3.5 8a4.5 4.5 0 0 0 9 0M8 12.5V14.5"/>'),
  camera: svg('<path d="M2 5.5h2.5l1-1.5h5l1 1.5H14v7H2z"/><circle cx="8" cy="9" r="2.3"/>'),
  star: svg('<path d="M8 2l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.2 4.4 13.1l.7-4L2.2 6.3l4-.6z"/>'),
  close: svg('<path d="M4 4l8 8M12 4l-8 8"/>'),
  more: svg('<circle cx="3.5" cy="8" r=".9"/><circle cx="8" cy="8" r=".9"/><circle cx="12.5" cy="8" r=".9"/>'),
};
const TABS = () => [...document.querySelectorAll(".tabs button")].filter((b) => !b.hidden).map((b) => b.dataset.tab);
const isTyping = (el = document.activeElement) => el && (el.matches?.("input, textarea, select") || el.isContentEditable);
const plural = (n, f) => f[n % 10 === 1 && n % 100 !== 11 ? 0 : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 1 : 2];
let swipeLock = false;

function toast(msg, label, fn) {
  const t = $("#toast");
  t.innerHTML = `<span>${esc(msg)}</span>${label ? `<button type="button" class="ghost small">${esc(label)}</button>` : ""}`;
  t.hidden = false;
  if (label) $("button", t).onclick = () => { fn(); t.hidden = true; };
  clearTimeout(toast.id);
  toast.id = setTimeout(() => (t.hidden = true), label ? 6000 : 3500);
}

async function post(path, body) {
  return api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}
const q = (o) => new URLSearchParams(o).toString();

/* ---------- 25 theme ---------- */
const MODES = [["sistem", "Tema: prati sistem"], ["svetla", "Tema: svetla"], ["tamna", "Tema: tamna"], ["vecernja", "Tema: tamna uveče (19–07 h)"]];
function applyTheme() {
  const mode = ls.get("tema", "svetla"), h = new Date().getHours();
  const eff = mode === "vecernja" ? (h >= 19 || h < 7 ? "tamna" : "svetla") : mode;
  const root = document.documentElement;
  if (eff === "sistem") { delete root.dataset.theme; root.style.removeProperty("color-scheme"); }
  else { root.dataset.theme = eff === "tamna" ? "dark" : "light"; root.style.colorScheme = eff === "tamna" ? "dark" : "light"; }
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  if (!root.classList.contains("branded")) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0e0f11" : "#eef0f3");
  const label = MODES.find((m) => m[0] === mode)[1];
  $("#btn-theme").title = label; $("#btn-theme").setAttribute("aria-label", label);
}
function cycleTheme() {
  const i = MODES.findIndex((m) => m[0] === ls.get("tema", "svetla"));
  const next = MODES[(i + 1) % MODES.length];
  ls.set("tema", next[0]); applyTheme(); toast(next[1]);
}

/* ---------- 18 access strip ---------- */
let shownCount = null;
function stride(n) { for (let s = 7; ; s++) { let a = s, b = n; while (b) [a, b] = [b, a % b]; if (a === 1) return s; } }
function renderStrip(mine) {
  const total = totalSources, dots = $("#dots");
  if (dots.children.length !== total) {
    dots.innerHTML = Array.from({ length: total }, () => "<i></i>").join("");
  }
  const st = stride(total);
  [...dots.children].forEach((d, i) => {
    const on = (i * st) % total < mine;
    d.style.setProperty("--d", `${(i * 17) % 300}ms`);
    d.classList.toggle("off", !on);
  });
  const from = shownCount ?? mine, text = $("#strip-text");
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / 500), n = Math.round(from + (mine - from) * k);
    text.innerHTML = `Tvoja uloga vidi <strong>${n}</strong> od ${total} ${plural(total, ["izvora", "izvora", "izvora"])}`;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  shownCount = mine;
}

/* ---------- 27 side panel ---------- */
let panelOpener = null;
function openPanel(html, opener) {
  const p = $("#sidepanel");
  p.innerHTML = `<div class="sp-head"><button type="button" class="icon-btn sp-close" aria-label="Zatvori panel">${IC.close}</button></div><div class="sp-body">${html}</div>`;
  p.hidden = false; document.body.classList.add("panel-open");
  panelOpener = opener || document.activeElement;
  $(".sp-close", p).onclick = closePanel; $(".sp-close", p).focus();
}
function closePanel() {
  const p = $("#sidepanel");
  if (p.hidden) return;
  p.hidden = true; document.body.classList.remove("panel-open"); panelOpener?.focus?.();
}
// the supporting sentence, found in the full text (whitespace may differ between the chunk and the document)
function markIn(text, mark) {
  if (!mark) return md(text);
  let a = text.indexOf(mark), len = mark.length;
  if (a < 0) {
    const words = mark.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const m = words.length ? new RegExp(words.join("\\s+")).exec(text) : null;
    if (!m) return md(text);
    a = m.index; len = m[0].length;
  }
  return md(text, [a, a + len], "sp-mark");
}
async function openSource(id, opener, mark) {
  try {
    const d = await api(`/api/tekst/${encodeURIComponent(id)}?${q({ uloga: role })}`);
    const due = d.proveriti_do ? `<span class="${d.proveriti_do < (window.TODAY || "") ? "stale-note" : ""}">provera do ${escd(d.proveriti_do)}</span>` : "";
    openPanel(`<div class="sp-kind"><span class="tag sutra">${esc(TIP[d.tip] || d.tip)}</span>${d.datum ? `<span class="muted">${escd(d.datum)}</span>` : ""}${d.projekat ? `<span class="muted">${esc(d.projekat)}</span>` : ""}</div>
      <h2>${esc(d.naziv)}</h2>${d.vlasnik ? `<p class="muted">Vlasnik: ${esc(d.vlasnik)} · ${due}</p>` : ""}<div class="doc md">${markIn(d.tekst, mark)}</div>`, opener);
    $("#sidepanel").dataset.id = id;
    $("#sp-mark")?.scrollIntoView({ block: "center" });
    window.More?.afterPanel(d, $("#sidepanel .sp-body"));
  } catch (err) { toast(err.message); }
}

/* ---------- 20/21 command palette and shortcuts ---------- */
let palItems = [], palSel = 0, palTimer = 0;
function commands() {
  const c = TABS().map((t) => ({ label: `Idi na: ${document.querySelector(`.tabs [data-tab="${t}"]`).textContent.replace(/\s*\d+\/\d+$/, "").trim()}`, run: () => setTab(t) }));
  document.querySelectorAll("#roles button:not(:disabled)").forEach((b) => c.push({ label: `Uloga: ${b.textContent}`, run: () => setRole(b.dataset.role) }));
  c.push({ label: "Promeni temu", run: cycleTheme }, { label: "Vodič kroz demo", run: () => toggleDemo(true) },
    { label: "Novi razgovor", run: newConvo }, { label: "Prečice na tastaturi", run: showHelp }, ...(window.More?.commands() || []), ...(window.Ux?.commands?.() || []));
  (ls.get(`moja:${role}`, [])).forEach((x) => c.push({ label: `Pitaj: ${x}`, run: () => { setTab("pitaj"); ask(x); } }));
  return c;
}
function renderPalette(results = []) {
  const term = $("#palette-q").value.trim().toLowerCase();
  const cmds = commands().filter((c) => !term || c.label.toLowerCase().includes(term)).slice(0, 7);
  palItems = [...results.map((r) => ({ label: r.naziv, sub: `${TIP[r.tip] || r.tip}${r.datum ? " · " + dmy(r.datum) : ""}`, run: () => openSource(r.doc_id) })), ...cmds];
  if (term.length >= 3) palItems.push({ label: `Vremenska linija: ${term}`, run: () => showTimeline(term) }, { label: `Prati temu: ${term}`, run: () => watch(term) });
  palSel = Math.min(palSel, Math.max(0, palItems.length - 1));
  $("#palette-list").innerHTML = palItems.map((it, i) => `<li role="option" aria-selected="${i === palSel}" data-i="${i}"><span>${esc(it.label)}</span>${it.sub ? `<span class="muted">${esc(it.sub)}</span>` : ""}</li>`).join("") || `<li class="muted">Nema rezultata.</li>`;
}
function openPalette() {
  $("#palette").hidden = false; $("#palette-q").value = ""; palSel = 0; renderPalette(); $("#palette-q").focus();
}
function closePalette() { $("#palette").hidden = true; }
function runPalette(i) { const it = palItems[i]; if (!it) return; closePalette(); it.run(); }
function showHelp() {
  $("#help-box").innerHTML = `<h2>Prečice na tastaturi</h2><dl class="keys">
    <dt><kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>K</kbd></dt><dd>Pretraga i komande</dd><dt><kbd>/</kbd></dt><dd>Pitanje</dd>
    <dt><kbd>g</kbd> pa <kbd>p</kbd> <kbd>b</kbd> <kbd>s</kbd> <kbd>r</kbd> <kbd>i</kbd> <kbd>u</kbd></dt><dd>Pitaj, brifing, sastanak, projekti, izvori, novi u firmi</dd>
    <dt><kbd>j</kbd> / <kbd>k</kbd> + <kbd>Enter</kbd></dt><dd>Kroz izvore, otvori u panelu</dd><dt><kbd>Esc</kbd></dt><dd>Zatvori panel ili prozor</dd></dl>
    <p class="muted">Telefon: prevuci levo/desno za sledeću karticu, povuci nadole na brifingu za osvežavanje.</p>`;
  $("#help").hidden = false;
}
let gPending = 0;
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("#palette").hidden ? openPalette() : closePalette(); return; }
  if (e.key === "Escape") {
    if (!$("#palette").hidden) closePalette(); else if (!$("#help").hidden) $("#help").hidden = true; else closePanel();
    return;
  }
  if (!$("#palette").hidden) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault(); palSel = (palSel + (e.key === "ArrowDown" ? 1 : -1) + palItems.length) % Math.max(1, palItems.length); renderPalette(palResults);
    } else if (e.key === "Enter") { e.preventDefault(); runPalette(palSel); }
    return;
  }
  if (isTyping() || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "/") { e.preventDefault(); setTab("pitaj"); $("#q").focus(); }
  else if (e.key === "?") showHelp();
  else if (gPending && Date.now() - gPending < 1200) {
    gPending = 0;
    const t = { p: "pitaj", b: "brifing", s: "sastanak", r: "projekti", i: "izvori", u: "uvod" }[e.key];
    if (t) setTab(t);
  } else if (e.key === "g") gPending = Date.now();
  else if ((e.key === "j" || e.key === "k") && !$("#izvori").hidden) moveSel(e.key === "j" ? 1 : -1);
  else if (e.key === "Enter" && !$("#izvori").hidden) $("#izvori-list li.sel")?.querySelector(".open-src")?.click();
});
let palResults = [];
function moveSel(dir) {
  const rows = [...document.querySelectorAll("#izvori-list li[data-id]")];
  if (!rows.length) return;
  let i = rows.findIndex((r) => r.classList.contains("sel"));
  rows[i]?.classList.remove("sel");
  i = Math.max(0, Math.min(rows.length - 1, i + dir));
  rows[i].classList.add("sel"); rows[i].scrollIntoView({ block: "nearest" });
}
$("#palette-q").addEventListener("input", () => {
  clearTimeout(palTimer);
  const term = $("#palette-q").value.trim();
  palSel = 0; renderPalette(palResults = []);
  if (term.length < 3) return;
  palTimer = setTimeout(async () => {
    try { palResults = (await api(`/api/trazi?${q({ q: term, uloga: role })}`)).slice(0, 6); renderPalette(palResults); } catch {}
  }, 200);
});
$("#palette-list").addEventListener("click", (e) => { const li = e.target.closest("li[data-i]"); if (li) runPalette(+li.dataset.i); });
$("#palette").addEventListener("click", (e) => { if (e.target.id === "palette") closePalette(); });
$("#help").addEventListener("click", (e) => { if (e.target.id === "help") $("#help").hidden = true; });

/* ---------- 1 voice, 2 photo ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
function initVoice() {
  if (!SR) return;
  const b = $("#btn-mic");
  b.hidden = false; b.innerHTML = IC.mic;
  b.title = "Pitaj glasom (govor obrađuje usluga pregledača)";
  b.onclick = () => {
    if (rec) { rec.stop(); return; }
    rec = new SR(); rec.lang = "sr-RS"; rec.interimResults = true; rec.continuous = false;
    rec.onresult = (e) => { $("#q").value = [...e.results].map((r) => r[0].transcript).join(" "); };
    rec.onerror = (e) => toast(e.error === "not-allowed" ? "Mikrofon nije dozvoljen u pregledaču." : "Glas nije prepoznat, pokušaj ponovo.");
    rec.onend = () => { rec = null; b.setAttribute("aria-pressed", "false"); b.classList.remove("rec"); $("#q").focus(); };
    b.setAttribute("aria-pressed", "true"); b.classList.add("rec"); rec.start();
  };
}
function initPhoto() {
  const b = $("#btn-photo"), f = $("#photo-file");
  b.hidden = false; b.innerHTML = IC.camera;
  b.onclick = () => f.click();
  f.onchange = async () => {
    const file = f.files[0]; f.value = "";
    if (!file) return;
    const fd = new FormData(); fd.append("fajl", file); fd.append("uloga", role);
    b.disabled = true; toast("Čitam tekst sa slike…");
    try {
      const r = await fetch("/api/slika", authed({ method: "POST", body: fd })), j = await r.json();
      if (!r.ok) throw new Error(typeof j.detail === "string" ? j.detail : `Greška ${r.status}`);
      $("#q").value = j.tekst.replace(/\s+/g, " ").trim().slice(0, 300); $("#q").focus();
      toast("Pročitano sa slike. Proveri tekst pa pitaj.");
    } catch (err) { toast(err.message); } finally { b.disabled = false; }
  };
}

/* ---------- 5 saved questions, 3 conversation ---------- */
function renderSaved() {
  $("#saved")?.remove();
  const list = ls.get(`moja:${role}`, []);
  if (!list.length) return;
  $("#primeri").insertAdjacentHTML("afterend", `<div id="saved"><h3>Moja pitanja</h3><div class="chips">${list.map((x, i) => `<span class="chip-x"><button type="button" data-ask="${i}">${esc(x)}</button><button type="button" class="x" data-del="${i}" aria-label="Ukloni pitanje">${IC.close}</button></span>`).join("")}</div></div>`);
  $("#saved").onclick = (e) => {
    const a = e.target.closest("[data-ask]"), d = e.target.closest("[data-del]");
    if (a) ask(list[+a.dataset.ask]);
    if (d) { list.splice(+d.dataset.del, 1); ls.set(`moja:${role}`, list); renderSaved(); }
  };
}
function newConvo() {
  history = []; document.querySelectorAll("#chat .msg-q, #chat .msg-a").forEach((n) => n.remove());
  $("#empty").hidden = false; renderSaved(); updateConvo(); setTab("pitaj");
}
function updateConvo() {
  const n = history.length;
  $("#convo").hidden = !n;
  if (n) $("#convo-text").textContent = `Razgovor traje (${n} ${plural(n, ["pitanje", "pitanja", "pitanja"])}): sledeće pitanje se nadovezuje na prethodna.`;
}
$("#convo-new").onclick = newConvo;

/* ---------- 8 reminders (.ics) ---------- */
function icsText(s) { return String(s).replace(/\\/g, "\\\\").replace(/[;,]/g, (c) => "\\" + c).replace(/\r?\n/g, "\\n"); }
function downloadIcs(opis, ko, rok) {
  const d = rok.replaceAll("-", "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Mozak firme//SR", "BEGIN:VEVENT", `UID:${crypto.randomUUID()}@mozak-firme`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`, `DTSTART;VALUE=DATE:${d}`, `SUMMARY:${icsText(opis)}`,
    `DESCRIPTION:${icsText("Odgovoran: " + ko)}`, "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsText(opis)}`, "TRIGGER:PT9H", "END:VALARM", "END:VEVENT", "END:VCALENDAR"];
  const url = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar" }));
  Object.assign(document.createElement("a"), { href: url, download: "podsetnik.ics" }).click();
  URL.revokeObjectURL(url);
}

/* ---------- question + answer extras (4, 9, 12, 13, 5) ---------- */
function onQuestion(bubble, text) {
  const saved = () => ls.get(`moja:${role}`, []).includes(text);
  const b = document.createElement("button");
  b.type = "button"; b.className = "star"; b.innerHTML = IC.star;
  const paint = () => { b.setAttribute("aria-pressed", String(saved())); b.title = b.ariaLabel = saved() ? "Ukloni iz sačuvanih pitanja" : "Sačuvaj pitanje"; };
  paint();
  b.onclick = () => {
    const l = ls.get(`moja:${role}`, []);
    ls.set(`moja:${role}`, saved() ? l.filter((x) => x !== text) : [...l, text].slice(-12));
    paint(); toast(saved() ? "Pitanje sačuvano (Moja pitanja)." : "Pitanje uklonjeno.");
  };
  bubble.append(b);
}
function afterAnswer(el, text, done) {
  const byN = Object.fromEntries(done.sources.map((s) => [s.n, s.doc_id]));
  el.querySelectorAll("details.src").forEach((d) => {
    const id = byN[d.dataset.ns.split(" ")[0]];
    if (id) d.insertAdjacentHTML("beforeend", `<button type="button" class="ghost small full-doc" data-id="${esc(id)}">Otvori ceo dokument</button>`);
  });
  el.querySelectorAll(".full-doc").forEach((b) => (b.onclick = () => openSource(b.dataset.id, b)));
  const row = document.createElement("div");
  row.className = "more";
  if ((done.predlozi || []).length) row.insertAdjacentHTML("beforeend", `<div class="chips followups" aria-label="Predložena pitanja">${done.predlozi.map((p) => `<button type="button">${esc(p)}</button>`).join("")}</div>`);
  row.insertAdjacentHTML("beforeend", `<div class="tr-row"><label>Prevedi <select aria-label="Jezik prevoda"><option value="">izaberi jezik</option><option value="en">engleski</option><option value="ru">ruski</option><option value="hu">mađarski</option><option value="ro">rumunski</option><option value="de">nemački</option></select></label><div class="tr-out" hidden></div></div>`);
  row.querySelectorAll(".followups button").forEach((b) => (b.onclick = () => ask(b.textContent)));
  const sel = $("select", row), out = $(".tr-out", row);
  sel.onchange = async () => {
    if (!sel.value) return;
    out.hidden = false; out.textContent = "Model prevodi…"; sel.disabled = true;
    try { const r = await post("/api/prevedi", { tekst: text, jezik: sel.value }); out.textContent = r.prevod; }
    catch (err) { out.textContent = err.message; } finally { sel.disabled = false; }
  };
  el.append(row);
}
function afterRefused(el, text) {
  el.insertAdjacentHTML("beforeend", `<div class="more"><p class="muted small-note">Odgovor je prazan ili zato što podatak nije zapisan, ili zato što ga tvoja uloga ne vidi; sistem ne otkriva koje je od toga. Uprava može da ga zapiše ili da ti ga odobri.</p>
    <div class="row"><button type="button" class="ghost small ask-mgmt">Pošalji pitanje upravi</button><button type="button" class="ghost small search-it">Traži reč u izvorima</button></div></div>`);
  $(".ask-mgmt", el).onclick = async (e) => {
    e.target.disabled = true;
    try { await post("/api/zahtev-pristupa", { pitanje: text.slice(0, 300), uloga: role }); e.target.textContent = "Poslato upravi"; }
    catch (err) { e.target.disabled = false; toast(err.message); }
  };
  $(".search-it", el).onclick = () => { openPalette(); $("#palette-q").value = text.replace(/[?.!]/g, "").split(/\s+/).filter((w) => w.length > 4).slice(0, 2).join(" "); $("#palette-q").dispatchEvent(new Event("input")); };
}

/* ---------- 22 swipe cards in the briefing, 8 reminders ---------- */
function afterBrief(box, b) {
  const list = box.querySelector(".list");
  const items = list ? [...list.querySelectorAll(":scope > .item")] : [];
  if (!items.length || !b.zadaci.length || items.length !== b.zadaci.length) return;
  const key = (t) => `${t.projekat}|${t.opis}`;
  const store = () => ls.get(`brif:${role}`, {});
  const tomorrow = new Date(window.TODAY + "T12:00:00"); tomorrow.setDate(tomorrow.getDate() + 1);
  const until = tomorrow.toISOString().slice(0, 10);
  const hiddenNow = (t) => { const s = store()[key(t)]; return !!s && (s.stanje === "done" || s.do > window.TODAY); };
  const paint = () => {
    let n = 0;
    items.forEach((it, i) => { const h = hiddenNow(b.zadaci[i]); it.hidden = h; n += h ? 1 : 0; });
    box.querySelector(".restore")?.remove();
    if (n) list.insertAdjacentHTML("afterend", `<p class="muted small-print restore">Sakriveno samo za tebe: ${n}. <button type="button" class="ghost small">Vrati sve</button></p>`);
    $(".restore button", box)?.addEventListener("click", () => { ls.set(`brif:${role}`, {}); paint(); });
  };
  const mark = (i, stanje) => {
    const s = store(), t = b.zadaci[i]; s[key(t)] = { stanje, do: until }; ls.set(`brif:${role}`, s); paint();
    toast(stanje === "done" ? "Označeno kao urađeno (samo za tebe, CRM se ne menja)." : "Odloženo do sutra.", "Poništi", () => { const x = store(); delete x[key(t)]; ls.set(`brif:${role}`, x); paint(); });
  };
  items.forEach((it, i) => {
    const t = b.zadaci[i];
    it.classList.add("swipe");
    it.insertAdjacentHTML("beforeend", `<span class="acts"><button type="button" class="ghost small a-done">Urađeno</button><button type="button" class="ghost small a-snooze">Odloži do sutra</button><button type="button" class="ghost small a-ics">Podsetnik (.ics)</button></span><button type="button" class="a-more" aria-label="Radnje za zadatak" aria-expanded="false">${IC.more}</button><span class="swipe-hint l">Odloži</span><span class="swipe-hint r">Urađeno</span>`);
    $(".a-more", it).onclick = (e) => { const open = it.classList.toggle("acts-open"); e.currentTarget.setAttribute("aria-expanded", String(open)); };
    $(".a-done", it).onclick = () => mark(i, "done"); $(".a-snooze", it).onclick = () => mark(i, "snooze");
    $(".a-ics", it).onclick = () => downloadIcs(t.opis, t.odgovoran, t.rok);
    let x0 = null, dx = 0;
    it.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; x0 = e.clientX; dx = 0; it.setPointerCapture(e.pointerId); });
    it.addEventListener("pointermove", (e) => {
      if (x0 === null) return;
      dx = e.clientX - x0;
      if (Math.abs(dx) > 8) { swipeLock = true; it.classList.add("dragging"); }
      it.style.setProperty("--dx", `${dx}px`); it.classList.toggle("to-r", dx > 0); it.classList.toggle("to-l", dx < 0);
    });
    const end = () => {
      if (x0 === null) return;
      const d = dx; x0 = null; it.classList.remove("dragging", "to-r", "to-l"); it.style.removeProperty("--dx");
      setTimeout(() => (swipeLock = false), 50);
      if (d > 90) mark(i, "done"); else if (d < -90) mark(i, "snooze");
    };
    it.addEventListener("pointerup", end); it.addEventListener("pointercancel", end);
  });
  paint();
}
function afterMeeting(out, n) {
  out.querySelectorAll(".tasks li").forEach((li, i) => {
    const z = n.zadaci[i];
    if (z?.rok) { li.insertAdjacentHTML("beforeend", `<button type="button" class="ghost small ics">Podsetnik</button>`); $(".ics", li).onclick = () => downloadIcs(z.sta, z.ko, z.rok); }
  });
}

/* ---------- 23 review thermometer, 7 compare, 27 open ---------- */
function afterSources(mine) {
  renderStrip(mine.length);
  $("#thermo")?.remove(); $("#compare-bar")?.remove();
  const today = window.TODAY || "";
  const soon = new Date(today + "T12:00:00"); soon.setDate(soon.getDate() + 60);
  const soonIso = soon.toISOString().slice(0, 10);
  const cnt = { ok: 0, uskoro: 0, isteklo: 0 };
  const rows = [...document.querySelectorAll("#izvori-list li[data-id]")];
  rows.forEach((li) => {
    const due = li.dataset.due, tip = li.dataset.tip;
    if (due) { const k = due < today ? "isteklo" : due <= soonIso ? "uskoro" : "ok"; cnt[k]++; li.insertAdjacentHTML("afterbegin", `<span class="dot ${k}" title="${k === "ok" ? "Provera nije blizu" : k === "uskoro" ? "Provera ističe u narednih 60 dana" : "Rok provere je istekao"}"></span>`); }
    li.insertAdjacentHTML("beforeend", `<span class="row-acts"><button type="button" class="ghost small open-src">Otvori</button>${tip === "dokument" || tip === "sastanak" ? `<label class="cmp"><input type="checkbox" class="cmp-box"> uporedi</label>` : ""}</span>`);
    $(".open-src", li).onclick = (e) => openSource(li.dataset.id, e.target);
  });
  const total = cnt.ok + cnt.uskoro + cnt.isteklo;
  if (total) $("#izvori-info").insertAdjacentHTML("afterend", `<div id="thermo" class="thermo" role="img" aria-label="Rokovi provere: ${cnt.ok} u redu, ${cnt.uskoro} uskoro, ${cnt.isteklo} isteklo">
    <div class="bar"><i class="ok w${Math.round((100 * cnt.ok) / total / 5) * 5}"></i><i class="uskoro w${Math.round((100 * cnt.uskoro) / total / 5) * 5}"></i><i class="isteklo w${Math.round((100 * cnt.isteklo) / total / 5) * 5}"></i></div>
    <span class="muted">${cnt.ok} u redu · ${cnt.uskoro} ističe u 60 dana · ${cnt.isteklo} isteklo</span></div>`);
  $("#izvori-list").insertAdjacentHTML("beforebegin", `<div id="compare-bar" class="compare-bar" hidden><span class="muted">Izaberi dva izvora za poređenje.</span> <button type="button" class="small" disabled>Uporedi izabrana</button></div>`);
  const bar = $("#compare-bar"), btn = $("button", bar);
  $("#izvori-list").onchange = (e) => {
    if (!e.target.classList.contains("cmp-box")) return;
    const on = [...document.querySelectorAll(".cmp-box:checked")];
    if (on.length > 2) { e.target.checked = false; return; }
    bar.hidden = !on.length; btn.disabled = on.length !== 2;
  };
  btn.onclick = async () => {
    const ids = [...document.querySelectorAll(".cmp-box:checked")].map((c) => c.closest("li").dataset.id);
    try {
      const c = await api(`/api/uporedi?${q({ a: ids[0], b: ids[1], uloga: role })}`);
      const list = (a, cls) => a.length ? `<ul class="diff ${cls}">${a.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : `<p class="muted">Nema.</p>`;
      openPanel(`<h2>Poređenje</h2><p class="muted">Sličnost ${Math.round(c.slicnost * 100)}%</p>
        <h3>Samo u: ${esc(c.a.naziv)}</h3>${list(c.samo_u_a, "minus")}<h3>Samo u: ${esc(c.b.naziv)}</h3>${list(c.samo_u_b, "plus")}`, btn);
    } catch (err) { toast(err.message); }
  };
}

/* ---------- 29 heat map (management) ---------- */
async function afterReport(box) {
  try {
    const h = await api("/api/toplotna?uloga=uprava");
    const max = Math.max(1, ...h.mreza.flat()), DAYS = ["Pon", "Uto", "Sre", "Čet", "Pet", "Sub", "Ned"];
    const cell = (n, d, hh) => `<i class="c lv${n ? Math.max(1, Math.ceil((5 * n) / max)) : 0}" title="${DAYS[d]} ${String(hh).padStart(2, "0")}h: ${n} ${plural(n, ["pitanje", "pitanja", "pitanja"])}"></i>`;
    const hours = Array.from({ length: 24 }, (_, i) => `<span>${i % 3 === 0 ? i : ""}</span>`).join("");
    box.insertAdjacentHTML("beforeend", `<h2>Kad se pita</h2><div class="heat" role="img" aria-label="Broj pitanja po danu i satu, ukupno ${h.ukupno}">
      <div class="heat-hours"><span></span>${hours}</div>${h.mreza.map((r, d) => `<div class="heat-row"><span>${DAYS[d]}</span>${r.map((n, hh) => cell(n, d, hh)).join("")}</div>`).join("")}</div>
      ${h.teme.length ? `<p class="muted">Najčešće teme: ${h.teme.map((t) => `<strong>${esc(t.rec)}</strong> ${t.broj}×`).join(" · ")}</p>` : ""}`);
  } catch {}
}

/* ---------- 6 follow a topic ---------- */
const watches = () => ls.get(`prati:${role}`, []);
async function snapshot(term) { return Object.fromEntries((await api(`/api/trazi?${q({ q: term, uloga: role })}`)).map((r) => [r.doc_id, r.h])); }
async function watch(term) {
  const l = watches();
  if (l.some((w) => w.q === term)) return toast("Tu temu već pratiš.");
  try { l.push({ q: term, snap: await snapshot(term) }); ls.set(`prati:${role}`, l); toast(`Pratiš temu „${term}“. Javiću kad se pojavi nešto novo ili izmenjeno.`); refreshWatch(); }
  catch (err) { toast(err.message); }
}
async function refreshWatch() {
  const l = watches(), btn = $("#btn-watch");
  btn.hidden = !l.length;
  if (!l.length) return;
  let changed = 0;
  for (const w of l) {
    try {
      const now = await snapshot(w.q);
      w.news = Object.entries(now).filter(([id, h]) => w.snap[id] !== h).map(([id]) => id);
      changed += w.news.length;
    } catch { w.news = []; }
  }
  btn.dataset.n = changed || ""; btn.classList.toggle("has-news", !!changed);
  btn.setAttribute("aria-label", changed ? `Praćene teme: ${changed} novih` : "Praćene teme");
  btn._w = l;
}
function showWatches() {
  const l = $("#btn-watch")._w || watches();
  openPanel(`<h2>Praćene teme</h2>${l.map((w, i) => `<div class="w-item"><strong>${esc(w.q)}</strong> <span class="muted">${(w.news || []).length ? `${w.news.length} ${plural(w.news.length, ["novo ili izmenjeno", "nova ili izmenjena", "novih ili izmenjenih"])}` : "bez promena"}</span>
    <div class="row"><button type="button" class="ghost small" data-seen="${i}">Označi kao viđeno</button><button type="button" class="ghost small" data-stop="${i}">Prestani da pratiš</button></div>
    ${(w.news || []).map((id) => `<button type="button" class="link-btn" data-open="${esc(id)}">Otvori izvor</button>`).join("")}</div>`).join("")}`, $("#btn-watch"));
  $("#sidepanel").onclick = async (e) => {
    const s = e.target.closest("[data-seen]"), x = e.target.closest("[data-stop]"), o = e.target.closest("[data-open]");
    if (o) return openSource(o.dataset.open, o);
    if (!s && !x) return;
    const arr = watches();
    if (x) arr.splice(+x.dataset.stop, 1); else arr[+s.dataset.seen].snap = await snapshot(arr[+s.dataset.seen].q);
    ls.set(`prati:${role}`, arr); await refreshWatch(); closePanel();
  };
}

/* ---------- 14 projects, 15 timeline, 19 graph ---------- */
let projView = "kartice";
async function renderProjects() {
  const box = $("#projekti");
  box.innerHTML = `<form class="proj-search" id="proj-search"><input id="proj-q" placeholder="Traži temu ili šifru projekta (npr. kran, krov, P-101)" aria-label="Tema ili šifra projekta"><button type="submit">Vremenska linija</button><button type="button" class="ghost" id="proj-watch">Prati temu</button></form>
    <div class="seg" role="group" aria-label="Prikaz"><button type="button" data-v="kartice" aria-pressed="${projView === "kartice"}">Projekti</button><button type="button" data-v="graf" aria-pressed="${projView === "graf"}">Mreža ljudi i projekata</button><button type="button" data-v="odluke" aria-pressed="${projView === "odluke"}">Odluke</button></div>
    <div id="proj-body"><p class="muted">Učitavam…</p></div>`;
  $("#proj-search").onsubmit = (e) => { e.preventDefault(); const t = $("#proj-q").value.trim(); if (t) showTimeline(t); };
  $("#proj-watch").onclick = () => { const t = $("#proj-q").value.trim(); if (t.length >= 3) watch(t); else toast("Upiši bar tri slova teme."); };
  box.querySelectorAll(".seg button").forEach((b) => (b.onclick = () => { projView = b.dataset.v; renderProjects(); }));
  try { projView === "graf" ? await renderGraph() : projView === "odluke" ? await window.More.renderDecisions($("#proj-body")) : await renderCards(); } catch (err) { $("#proj-body").innerHTML = `<p class="error">${esc(err.message)}</p>`; }
}
const RISK = { crveno: ["kasni", "Rizik: visok"], zuto: ["danas", "Rizik: srednji"], zeleno: ["ok", "Rizik: nizak"] };
function riskTag(r) {
  if (!r || !RISK[r.nivo]) return "";
  return `<span class="risk"><span class="light ${r.nivo}" aria-hidden="true"></span><span class="tag ${RISK[r.nivo][0]}">${RISK[r.nivo][1]}</span></span><span class="muted risk-why">${esc(r.razlozi.join(" · "))}</span>`;
}
let cardsGen = 0;  // novije crtanje liste pobeđuje: staro ne prepisuje otvoren projekat
async function renderCards() {
  const my = ++cardsGen;
  const ps = await api(`/api/projekti?${q({ uloga: role })}`);
  // detalj daje fazu, ugovoreni rok i zadatke; kartica radi i bez njega (samo kraća)
  const det = await Promise.all(ps.map((p) => api(`/api/projekat/${encodeURIComponent(p.sifra)}?${q({ uloga: role })}`).catch(() => null)));
  const LVL = { crveno: "Visok rizik", zuto: "Srednji rizik", zeleno: "Nizak rizik" };
  const card = (p, d) => {
    const open = (d?.zadaci || []).filter((t) => t.stanje !== "gotovo").sort((a, b) => String(a.rok).localeCompare(String(b.rok)));
    const next = open[0];
    const lvl = p.rizik?.nivo || "";
    return `<button type="button" class="card proj ${esc(lvl)}" data-p="${esc(p.sifra)}">
      <span class="proj-top"><span class="proj-code">${esc(p.sifra)}</span>${LVL[lvl] ? `<span class="proj-risk ${esc(lvl)}">${LVL[lvl]}</span>` : ""}</span>
      <strong class="proj-name">${esc(p.naziv)}</strong>
      <span class="proj-phase">${esc(d?.faza || p.status)}</span>
      <span class="proj-facts">
        <span><small>Sledeći rok</small>${next ? `<b class="${next.stanje === "kasni" ? "late" : ""}">${escd(next.rok)}</b><em>${esc(next.opis)}</em>` : `<b>—</b><em>nema otvorenih zadataka</em>`}</span>
        <span><small>Ugovoreni rok</small><b>${d?.rok ? escd(d.rok) : "—"}</b><em>${esc(p.poslovodja)}</em></span>
      </span>
      ${p.rizik?.razlozi?.length ? `<span class="proj-why">${esc(p.rizik.razlozi.join(" · "))}</span>` : ""}
    </button>`;
  };
  if (my !== cardsGen || !$("#proj-body")) return;
  $("#proj-body").innerHTML = `<div class="cards">${ps.map((p, i) => card(p, det[i])).join("") || `<p class="muted">Tvoja uloga ne vidi nijedan projekat.</p>`}</div>`;
  $("#proj-body").querySelectorAll(".card").forEach((c) => (c.onclick = () => showProject(c.dataset.p)));
}
async function showProject(code) {
  const body = $("#proj-body");
  try {
    const p = await api(`/api/projekat/${encodeURIComponent(code)}?${q({ uloga: role })}`);
    const STATE = { kasni: "kasni", danas: "danas", otvoreno: "sutra", gotovo: "ok" };
    body.innerHTML = `<button type="button" class="ghost small back">← Svi projekti</button>
      <h2>${esc(p.sifra)} · ${esc(p.naziv)}</h2><div class="risk-row">${riskTag(p.rizik)}</div><p class="muted">Klijent: ${esc(p.klijent)} · poslovođa ${esc(p.poslovodja)} · ${esc(p.status)}, ${esc(p.faza)} · ugovoreni rok ${escd(p.rok)}</p>
      <h3>Zadaci</h3><div class="list">${p.zadaci.map((t, i) => `<div class="item"><span class="tag ${STATE[t.stanje]}">${esc(t.stanje)}</span><span>${esc(t.opis)}</span><span class="meta">${esc(t.odgovoran)} · rok ${escd(t.rok)}</span><button type="button" class="ghost small" data-ics="${i}">Podsetnik (.ics)</button></div>`).join("") || `<p class="muted">Nema zadataka.</p>`}</div>
      ${p.mejlovi_bez_odgovora.length ? `<h3>Mejlovi bez odgovora</h3><ul>${p.mejlovi_bez_odgovora.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : ""}
      <h3>Ljudi</h3><p>${p.ljudi.map((l) => `<span class="chip-s">${esc(l.ime)} <span class="muted">${esc(l.uloge.join(", "))}</span></span>`).join(" ")}</p>
      <h3>Izvori vezani za projekat</h3><div class="list">${p.izvori.map((s) => `<div class="item"><span class="when">${s.datum ? escd(s.datum) : ""}</span><span>${esc(s.naziv)}</span><span class="meta">${esc(TIP[s.tip] || s.tip)}</span><button type="button" class="ghost small" data-src="${esc(s.doc_id)}">Otvori</button></div>`).join("") || `<p class="muted">Nema.</p>`}</div>
      <div class="row"><button type="button" class="ghost" id="p-timeline">Vremenska linija projekta</button></div>`;
    $(".back", body).onclick = renderProjects;
    $("#p-timeline").onclick = () => showTimeline(p.sifra);
    body.querySelectorAll("[data-src]").forEach((b) => (b.onclick = () => openSource(b.dataset.src, b)));
    body.querySelectorAll("[data-ics]").forEach((b) => (b.onclick = () => { const t = p.zadaci[+b.dataset.ics]; downloadIcs(t.opis, t.odgovoran, t.rok); }));
  } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
}
async function showTimeline(term) {
  setTab("projekti");
  if (!$("#proj-body")) await renderProjects();
  const body = $("#proj-body");
  body.innerHTML = `<p class="muted">Sastavljam vremensku liniju…</p>`;
  try {
    const t = await api(`/api/vremenska-linija?${q({ q: term, uloga: role })}`);
    body.innerHTML = `<button type="button" class="ghost small back">← Nazad</button><h2>Vremenska linija: ${esc(t.tema)}</h2>
      ${t.stavke.length ? `<ol class="timeline">${t.stavke.map((s) => `<li><span class="when">${escd(s.datum)}</span><span class="tag sutra">${esc(TIP[s.tip] || s.tip)}</span> <button type="button" class="link-btn" data-src="${esc(s.doc_id)}">${esc(s.naziv)}</button><p class="muted">${esc(s.isecak)}</p></li>`).join("")}</ol>` : `<p class="muted">Nema datiranih izvora za ovu temu u tvojoj ulozi.</p>`}`;
    $(".back", body).onclick = renderProjects;
    body.querySelectorAll("[data-src]").forEach((b) => (b.onclick = () => openSource(b.dataset.src, b)));
  } catch (err) { body.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
}
async function renderGraph() {
  const g = await api(`/api/graf?${q({ uloga: role })}`);
  const W = 860, H = 520, nodes = g.cvorovi.map((n, i) => ({ ...n, x: W / 2 + 200 * Math.cos(i), y: H / 2 + 200 * Math.sin(i), vx: 0, vy: 0 }));
  const by = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const links = g.veze.map((e) => ({ a: by[e.od], b: by[e.do] }));
  for (let it = 0; it < 220; it++) {
    for (const a of nodes) for (const b of nodes) {
      if (a === b) continue;
      const dx = a.x - b.x, dy = a.y - b.y, d2 = Math.max(dx * dx + dy * dy, 30), f = 5200 / d2;
      a.vx += (dx / Math.sqrt(d2)) * f; a.vy += (dy / Math.sqrt(d2)) * f;
    }
    for (const { a, b } of links) {
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 1, f = (d - 110) * 0.02;
      a.vx += (dx / d) * f; a.vy += (dy / d) * f; b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
    }
    for (const n of nodes) {
      n.vx += (W / 2 - n.x) * 0.004; n.vy += (H / 2 - n.y) * 0.004;
      n.x = Math.max(60, Math.min(W - 60, n.x + n.vx * 0.5)); n.y = Math.max(24, Math.min(H - 24, n.y + n.vy * 0.5)); n.vx *= 0.6; n.vy *= 0.6;
    }
  }
  const short = (s) => (s.length > 24 ? s.slice(0, 22) + "…" : s);
  $("#proj-body").innerHTML = `<p class="muted">Ljudi, projekti i dokumenti koje tvoja uloga vidi. Pređi mišem preko čvora da vidiš veze, klikni projekat ili dokument da ga otvoriš.</p>
    <svg class="graph" viewBox="0 0 ${W} ${H}" role="img" aria-label="Mreža ljudi, projekata i dokumenata">
      ${links.map((l) => `<line data-a="${esc(l.a.id)}" data-b="${esc(l.b.id)}" x1="${l.a.x.toFixed(1)}" y1="${l.a.y.toFixed(1)}" x2="${l.b.x.toFixed(1)}" y2="${l.b.y.toFixed(1)}"/>`).join("")}
      ${nodes.map((n) => `<g class="n ${n.tip}" data-id="${esc(n.id)}" tabindex="0" transform="translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})"><circle r="${n.tip === "projekat" ? 15 : n.tip === "dokument" ? 8 : 10}"/><text y="${n.tip === "projekat" ? 30 : 24}" text-anchor="middle">${esc(short(n.label))}</text></g>`).join("")}</svg>
    <p class="muted small-print">Čvorove možeš da prevučeš; veze se rastežu i vraćaju.</p><p class="legend"><span class="lg projekat"></span>Projekat <span class="lg osoba"></span>Osoba <span class="lg dokument"></span>Dokument (vlasnik)</p>`;
  const sv = $(".graph"), near = (id) => new Set(links.flatMap((l) => (l.a.id === id ? [l.b.id] : l.b.id === id ? [l.a.id] : [])).concat(id));
  const hi = (id) => {
    const keep = id ? near(id) : null;
    sv.querySelectorAll(".n").forEach((g) => g.classList.toggle("dim", !!keep && !keep.has(g.dataset.id)));
    sv.querySelectorAll("line").forEach((l) => l.classList.toggle("dim", !!keep && !(l.dataset.a === id || l.dataset.b === id)));
  };
  const gEl = Object.fromEntries([...sv.querySelectorAll(".n")].map((g) => [g.dataset.id, g]));
  const lEl = [...sv.querySelectorAll("line")];
  const paint = () => {
    nodes.forEach((n) => gEl[n.id].setAttribute("transform", `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`));
    links.forEach((l, i) => { lEl[i].setAttribute("x1", l.a.x.toFixed(1)); lEl[i].setAttribute("y1", l.a.y.toFixed(1)); lEl[i].setAttribute("x2", l.b.x.toFixed(1)); lEl[i].setAttribute("y2", l.b.y.toFixed(1)); });
  };
  // live springs while a node is dragged and for a moment after (the "elastic" settle); reduced motion = no settle
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let drag = null, frames = 0, raf = 0;
  const tick = () => {
    for (const { a, b } of links) {
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 1, f = (d - 110) * 0.03;
      a.vx += (dx / d) * f; a.vy += (dy / d) * f; b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
    }
    for (const a of nodes) for (const b of nodes) {
      if (a === b) continue;
      const dx = a.x - b.x, dy = a.y - b.y, d2 = Math.max(dx * dx + dy * dy, 30);
      if (d2 > 40000) continue;
      const f = 2600 / d2; a.vx += (dx / Math.sqrt(d2)) * f; a.vy += (dy / Math.sqrt(d2)) * f;
    }
    for (const n of nodes) {
      if (drag && n === drag.n) { n.vx = n.vy = 0; continue; }
      n.x = Math.max(30, Math.min(W - 30, n.x + n.vx * 0.5)); n.y = Math.max(20, Math.min(H - 20, n.y + n.vy * 0.5)); n.vx *= 0.82; n.vy *= 0.82;
    }
    paint();
    raf = (drag || --frames > 0) ? requestAnimationFrame(tick) : 0;
  };
  const kick = (n) => { frames = calm ? 1 : n; if (!raf) raf = requestAnimationFrame(tick); };
  const toSvg = (e) => { const p = sv.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; return p.matrixTransform(sv.getScreenCTM().inverse()); };
  const open = (id, g) => {
    if (by[id].tip === "projekat") { projView = "kartice"; renderProjects().then(() => showProject(id)); }
    else if (by[id].tip === "dokument") openSource(id.slice(2), g);
  };
  sv.querySelectorAll(".n").forEach((g) => {
    const n = by[g.dataset.id];
    g.onmouseenter = g.onfocus = () => hi(g.dataset.id); g.onmouseleave = g.onblur = () => { if (!drag) hi(null); };
    g.onkeydown = (e) => { if (e.key === "Enter") open(g.dataset.id, g); };
    g.addEventListener("pointerdown", (e) => {
      const p = toSvg(e);
      drag = { n, ox: n.x - p.x, oy: n.y - p.y, moved: 0 }; g.setPointerCapture(e.pointerId); g.classList.add("grab"); hi(g.dataset.id); kick(1);
    });
    g.addEventListener("pointermove", (e) => {
      if (!drag || drag.n !== n) return;
      const p = toSvg(e), nx = Math.max(30, Math.min(W - 30, p.x + drag.ox)), ny = Math.max(20, Math.min(H - 20, p.y + drag.oy));
      drag.moved += Math.abs(nx - n.x) + Math.abs(ny - n.y); n.x = nx; n.y = ny;
    });
    const up = () => {
      if (!drag || drag.n !== n) return;
      const moved = drag.moved; drag = null; g.classList.remove("grab"); hi(null); kick(90);
      if (moved < 4) open(g.dataset.id, g);  // a click, not a drag
    };
    g.addEventListener("pointerup", up); g.addEventListener("pointercancel", up);
  });
}

/* ---------- 11 onboarding ---------- */
async function renderOnboarding() {
  const box = $("#uvod");
  box.innerHTML = `<p class="muted">Učitavam…</p>`;
  try {
    const o = await api(`/api/uvod?${q({ uloga: role })}`);
    const keyOf = (k) => `uvod:${role}`;
    const done = ls.get(keyOf(), {});
    const items = [...o.citaj.map((d) => ({ k: "d:" + d.doc_id, t: `Pročitaj: ${d.naziv}`, id: d.doc_id, sub: d.vlasnik ? `vlasnik ${d.vlasnik}${d.zastarelo ? " · proveri da li je aktuelno" : ""}` : "" })),
      ...o.ljudi.map((l) => ({ k: "o:" + l.ime, t: `Upoznaj: ${l.ime}`, sub: `zna o: ${l.za.map((n) => n.replace(/\s*\(.*/, "")).join(", ")}` })),
      ...o.projekti.map((p) => ({ k: "p:" + p.sifra, t: `Pogledaj projekat ${p.sifra}`, proj: p.sifra, sub: `${p.naziv} · poslovođa ${p.poslovodja}` }))];
    const n = items.filter((i) => done[i.k]).length;
    box.innerHTML = `<h2>Prva nedelja u firmi</h2><p class="muted">Lista je sastavljena od dokumenata, ljudi i projekata koje tvoja uloga vidi. Čekirano ostaje na ovom uređaju.</p>
      <p class="prog"><progress max="${items.length}" value="${n}"></progress> <span id="uv-n">${n} od ${items.length}</span></p>
      <ul class="checklist">${items.map((i, ix) => `<li><label><input type="checkbox" data-k="${esc(i.k)}" ${done[i.k] ? "checked" : ""}> <span>${esc(i.t)}</span></label>${i.sub ? `<span class="muted">${esc(i.sub)}</span>` : ""}${i.id ? `<button type="button" class="ghost small" data-src="${esc(i.id)}">Otvori</button>` : ""}${i.proj ? `<button type="button" class="ghost small" data-proj="${esc(i.proj)}">Otvori</button>` : ""}</li>`).join("")}</ul>`;
    box.onchange = (e) => {
      if (!e.target.dataset.k) return;
      const d = ls.get(keyOf(), {}); d[e.target.dataset.k] = e.target.checked || undefined; ls.set(keyOf(), d);
      const c = items.filter((i) => d[i.k]).length; $("progress", box).value = c; $("#uv-n").textContent = `${c} od ${items.length}`;
    };
    box.onclick = (e) => {
      const s = e.target.closest("[data-src]"), p = e.target.closest("[data-proj]");
      if (s) openSource(s.dataset.src, s);
      if (p) { projView = "kartice"; setTab("projekti"); renderProjects().then(() => showProject(p.dataset.proj)); }
    };
  } catch (err) { box.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
}

/* ---------- 10 check a text ---------- */
function renderCheck() {
  const box = $("#provera");
  if (box.dataset.ready) return;
  box.dataset.ready = "1";
  box.innerHTML = `<h2>Proveri tekst</h2><p class="muted">Nalepi nacrt mejla, ponude ili izveštaja. Svaka rečenica se poredi sa izvorima koje tvoja uloga vidi; ono što izvori ne potvrđuju označeno je crveno. Tekst se ne čuva.</p>
    <form id="chk"><textarea id="chk-t" rows="7" maxlength="6000" placeholder="Nalepi tekst…" aria-label="Tekst za proveru"></textarea><div class="row"><span class="muted" id="chk-msg"></span><button type="submit">Proveri</button></div></form><div id="chk-out"></div>`;
  $("#chk").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("#chk button"), out = $("#chk-out");
    btn.disabled = true; $("#chk-msg").textContent = "Poredim sa izvorima…"; out.innerHTML = "";
    try {
      const r = await post("/api/proveri-tekst", { tekst: $("#chk-t").value, uloga: role });
      const LAB = { ok: "potvrđeno u izvoru", nepotvrdjeno: "nijedan izvor ovo ne potvrđuje", uctivost: "" };
      out.innerHTML = `<div class="chk-text">${r.recenice.map((s) => `<span class="s ${s.ocena}" title="${LAB[s.ocena]}${s.izvor ? ": " + esc(s.izvor) : ""}">${esc(s.tekst)}</span>`).join(" ")}</div>
        <span class="badge ${r.nepotvrdjeno ? "warn" : "ok"}">${r.nepotvrdjeno ? `${r.nepotvrdjeno} ${plural(r.nepotvrdjeno, ["rečenica nije potvrđena", "rečenice nisu potvrđene", "rečenica nije potvrđeno"])} izvorom, proveri pre slanja` : "Sve tvrdnje su potvrđene u izvorima"}</span>`;
    } catch (err) { out.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
    finally { btn.disabled = false; $("#chk-msg").textContent = ""; }
  };
}

/* ---------- 30 demo guide / presentation mode ---------- */
const STEPS = [
  { t: "Teren pita o terminu", d: "Pitanje sa terena dobija odgovor sa citatima iz zapisnika i mejla.", run: async () => { setRole("teren"); setTab("pitaj"); await ask("Kada je betoniranje ploče 4. sprata?"); } },
  { t: "Teren pita o ugovornoj kazni", d: "Ugovori nisu u izvorima uloge teren, pa nema šta da procuri: odgovor je „nema podatka“.", run: async () => { setRole("teren"); setTab("pitaj"); await ask("Kolika je ugovorna kazna za krov škole?"); } },
  { t: "Uprava postavlja isto pitanje", d: "Ista aplikacija, druga uloga: odgovor dolazi sa citatom iz ugovora.", run: async () => { setRole("uprava"); setTab("pitaj"); await ask("Kolika je ugovorna kazna za krov škole?"); } },
  { t: "Brifing za danas", d: "Rokovi koji kasne, kalendar i mejlovi bez odgovora na jednom mestu.", run: () => { setRole("uprava"); setTab("brifing"); } },
  { t: "Mapa projekta", d: "Zadaci, ljudi i izvori jednog projekta.", run: async () => { setRole("uprava"); projView = "kartice"; setTab("projekti"); await renderProjects(); await showProject("P-101"); } },
  { t: "Mreža ljudi i projekata", d: "Ko je na čemu, i koji dokument čiji je.", run: async () => { setRole("uprava"); projView = "graf"; setTab("projekti"); await renderProjects(); } },
];
let demoStep = -1;
function toggleDemo(on = !document.body.classList.contains("present")) {
  document.body.classList.toggle("present", on);
  const bar = $("#demo-bar");
  bar.hidden = !on;
  if (!on) { demoStep = -1; return; }
  demoStep = -1; nextDemo(1);
}
async function nextDemo(dir) {
  demoStep = Math.max(0, Math.min(STEPS.length - 1, demoStep + dir));
  const s = STEPS[demoStep], bar = $("#demo-bar");
  bar.innerHTML = `<div><strong>${demoStep + 1}/${STEPS.length} · ${esc(s.t)}</strong><span>${esc(s.d)}</span></div>
    <div class="row"><button type="button" class="ghost small" id="d-prev" ${demoStep === 0 ? "disabled" : ""}>Nazad</button><button type="button" class="small" id="d-next" ${demoStep === STEPS.length - 1 ? "disabled" : ""}>Sledeće</button><button type="button" class="ghost small" id="d-end">Kraj</button></div>`;
  $("#d-prev").onclick = () => nextDemo(-1); $("#d-next").onclick = () => nextDemo(1); $("#d-end").onclick = () => toggleDemo(false);
  $("#d-next").disabled = $("#d-prev").disabled = true;
  try { await s.run(); } finally { $("#d-next").disabled = demoStep === STEPS.length - 1; $("#d-prev").disabled = demoStep === 0; }
}

/* ---------- 26 touch gestures ---------- */
function initGestures() {
  const main = $("main");
  let sx = 0, sy = 0, ok = false, pull = false;
  main.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    sx = t.clientX; sy = t.clientY;
    ok = e.touches.length === 1 && !e.target.closest("input, textarea, select, .table-wrap, .graph, .swipe, pre, .heat");
    pull = window.scrollY <= 0 && (!$("#brifing").hidden || !$("#izvestaj").hidden);
  }, { passive: true });
  main.addEventListener("touchend", (e) => {
    if (swipeLock || !ok) return;
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (pull && dy > 110 && Math.abs(dx) < 50) { toast("Osvežavam…"); !$("#brifing").hidden ? loadBrief() : loadReport(); return; }
    if (Math.abs(dx) > 80 && Math.abs(dy) < 45) {
      const tabs = TABS(), cur = document.querySelector('.tabs [aria-selected="true"]').dataset.tab, i = tabs.indexOf(cur);
      const next = tabs[i + (dx < 0 ? 1 : -1)];
      if (next) setTab(next, false);
    }
  }, { passive: true });
}

/* ---------- public hooks ---------- */
window.Extras = {
  openSource, openPanel, closePanel, toast, post, plural, renderProjects, showProject, newConvo, cycleTheme,
  onQuestion, afterAnswer, afterRefused, afterBrief, afterMeeting, afterSources, afterReport,
  onHistory: updateConvo, refreshWatch,
  onRole() { renderSaved(); updateConvo(); refreshWatch(); closePanel(); if (!$("#projekti").hidden) renderProjects(); if (!$("#uvod").hidden) renderOnboarding(); if (!$("#provera").hidden) $("#chk-out").innerHTML = ""; },
  onTab(t) { if (t === "projekti") renderProjects(); else if (t === "uvod") renderOnboarding(); else if (t === "provera") renderCheck(); },
};
$("#btn-palette").innerHTML = IC.search; $("#btn-palette").onclick = openPalette;
$("#btn-watch").innerHTML = IC.bell; $("#btn-watch").onclick = showWatches;
$("#btn-theme").innerHTML = IC.theme; $("#btn-theme").onclick = cycleTheme;
$("#btn-demo").innerHTML = IC.play; $("#btn-demo").onclick = () => toggleDemo();
applyTheme(); setInterval(applyTheme, 600000);
initVoice(); initPhoto(); initGestures();
})();
