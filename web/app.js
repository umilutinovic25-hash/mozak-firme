const $ = (s, el = document) => el.querySelector(s);
const dmy = (t) => t.replace(/(\d{4})-(\d{2})-(\d{2})/g, "$3.$2.$1.");
const escd = (s) => dmy(esc(s)); // escaped text with ISO dates shown as dd.mm.yyyy.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// authored line icons (one stroke weight), not emoji
const ICON = {
  up: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7v7H2.5V7zM5 7l3-5c1 0 1.7.8 1.5 1.8L9 6h3.6c.9 0 1.6.9 1.3 1.8l-1.6 5.3c-.2.6-.7.9-1.3.9H5"/></svg>`,
  down: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 9V2H2.5v7zM5 9l3 5c1 0 1.7-.8 1.5-1.8L9 10h3.6c.9 0 1.6-.9 1.3-1.8L12.3 2.9c-.2-.6-.7-.9-1.3-.9H5"/></svg>`,
};
const TIP = { dokument: "Dokument", mejl: "Mejl", kalendar: "Kalendar", crm: "CRM", sastanak: "Sastanak" };
const PRIMERI = {
  teren: ["Ko odobrava nabavku od 200.000 dinara?", "Kada je betoniranje ploče 4. sprata?", "Do kada prijavljujem povredu?", "Koja je neto plata poslovođe?"],
  kancelarija: ["Šta je Ana iz Tri Lista pitala za ponudu?", "Do kada važe stare cene armature?", "Koliko traje garancija na krov?"],
  uprava: ["Kolika je ugovorna kazna za krov škole?", "Šta smo odlučili na sastanku uprave?", "Koja je neto plata poslovođe?"],
};
const PRIMER_SASTANKA = `Prisutni: Dragan Mitić, Stefan Ilić, Jelena Pavlović
Dragan: Stefane, gde smo sa krovom škole u Surčinu?
Stefan: Stari crep je skinut sa cele severne strane, sutra krećemo sa letvama. Ali fali nam oko 300 komada crepa, Krovni Centar je poslao manje nego što smo poručili.
Jelena: Javiću im danas i tražiću da dopune do petka 6. novembra.
Dragan: Dobro. Ekipa sa Zemuna dolazi u ponedeljak na tri dana, to smo dogovorili sa Nikolom. Stefane, ti im pripremi skelu na južnoj strani.
Stefan: Može. I treba nam još jedan kontejner za šut, ovaj je pun.
Dragan: Jelena, poruči kontejner, to ide do 50 hiljada pa ne treba moje odobrenje.`;

let role = localGet("uloga") || "teren";
let totalSources = 0; // from /api/info at start; refreshed only when a source is added
let history = [];
let busy = false;

function localGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

// With MOZAK_TOKENI the server binds the role to a token. The token lives in sessionStorage only
// (gone when the tab closes); in demo mode there is no token and the role switcher is shown.
function token() { try { return sessionStorage.getItem("token"); } catch { return null; } }
function authed(opts = {}) {
  const t = token();
  return t ? { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${t}` } } : opts;
}

async function api(path, opts) {
  const r = await fetch(path, authed(opts));
  if (r.status === 401) { askToken(); throw new Error("Potreban je token"); }
  if (!r.ok) {
    let msg = `Greška ${r.status}`;
    try { const j = await r.json(); msg = typeof j.detail === "string" ? j.detail : msg; } catch {}
    throw new Error(msg);
  }
  return r.json();
}

/* ---------- roles & tabs ---------- */
function askToken() {
  if ($("#token-form")) return;
  document.body.insertAdjacentHTML("afterbegin", `<form id="token-form" class="token-form"><label>Pristupni token <input type="password" autocomplete="off" required minlength="16"></label><button type="submit">Prijavi se</button></form>`);
  $("#token-form").onsubmit = (e) => { e.preventDefault(); try { sessionStorage.setItem("token", $("#token-form input").value.trim()); } catch {} location.reload(); };
}

async function init() {
  const info = await api("/api/info");
  totalSources = info.izvori;
  window.TODAY = info.danas;
  if (info.uloga_tokena) role = info.uloga_tokena;
  window.KORISNIK = info.korisnik || null;  // personal token: the name comes from the sign-in, not a text field
  $("#firma").textContent = info.firma;
  const mark = $(".brand .mark");
  if (mark) mark.textContent = info.firma.replace(/\b(d\.?o\.?o\.?|a\.?d\.?)$/i, "").trim().split(/\s+/).slice(0, 2).map((w) => w[0] || "").join("").toUpperCase() || info.firma.trim().charAt(0).toUpperCase();
  // Serbian plural: 1 / 2-4 / 5+ (11-14 take the last form)
  const KIND = { dokument: ["dokument", "dokumenta", "dokumenata"], mejl: ["mejl", "mejla", "mejlova"], kalendar: ["događaj", "događaja", "događaja"], crm: ["projekat", "projekta", "projekata"], sastanak: ["zapisnik", "zapisnika", "zapisnika"] };
  const form = (n) => (n % 10 === 1 && n % 100 !== 11 ? 0 : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 1 : 2);
  window.describeKnown = (list) => {
    const by = {};
    list.forEach((x) => (by[x.tip] = (by[x.tip] || 0) + 1));
    const parts = Object.entries(by).map(([k, n]) => `${n} ${esc((KIND[k] || [k, k, k])[form(n)])}`).join(", ");
    $("#known").innerHTML = `Tvoja uloga vidi <strong>${list.length}</strong> ${["izvor", "izvora", "izvora"][form(list.length)]}: ${parts}.`;
  };
  $("#empty").insertAdjacentHTML("afterbegin", `<p class="known" id="known"></p>`);
  const d = new Date(info.danas + "T12:00:00");
  $("#danas").textContent = "Danas: " + d.toLocaleDateString("sr-Latn-RS", { weekday: "long", day: "numeric", month: "long" });
  const box = $("#roles");
  for (const [key, label] of Object.entries(info.uloge)) {
    const b = document.createElement("button");
    b.type = "button"; b.role = "radio"; b.dataset.role = key; b.textContent = label;
    b.onclick = () => setRole(key);
    box.append(b);
  }
  if (info.uloga_tokena) box.querySelectorAll("button").forEach((b) => { b.disabled = b.dataset.role !== info.uloga_tokena; });
  const tabButtons = () => [...document.querySelectorAll(".tabs button")].filter((b) => !b.hidden);
  document.querySelectorAll(".tabs button").forEach((b) => {
    b.id ||= "t-" + b.dataset.tab;
    b.setAttribute("aria-controls", b.dataset.tab);
    document.getElementById(b.dataset.tab)?.setAttribute("aria-labelledby", b.id);
    b.onclick = () => setTab(b.dataset.tab);
  });
  document.querySelectorAll(".tabs button").forEach((b) => (b.tabIndex = b.getAttribute("aria-selected") === "true" ? 0 : -1));
  arrowNav($(".tabs"), tabButtons, (b) => { setTab(b.dataset.tab, false); b.focus(); });
  arrowNav(box, () => [...box.querySelectorAll("button:not(:disabled)")], (b) => { setRole(b.dataset.role); b.focus(); });
  setRole(role);
}

// WAI-ARIA arrow-key pattern for tabs and the role radio group: one tab stop, arrows/Home/End move.
function arrowNav(container, items, activate) {
  container.addEventListener("keydown", (e) => {
    const list = items(), i = list.indexOf(document.activeElement);
    if (i < 0 || !["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : (i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
    activate(list[next]);
  });
}

function setRole(r) {
  role = r; localSet("uloga", r); history = [];
  document.querySelectorAll("#roles button").forEach((b) => { b.setAttribute("aria-checked", String(b.dataset.role === r)); b.tabIndex = b.dataset.role === r ? 0 : -1; });
  $("#chat").querySelectorAll(".msg-q,.msg-a").forEach((n) => n.remove());
  $("#empty").hidden = false;
  $("#primeri").innerHTML = PRIMERI[r].map((p) => `<button type="button">${esc(p)}</button>`).join("");
  $("#primeri").querySelectorAll("button").forEach((b) => (b.onclick = () => ask(b.textContent)));
  loadSources();
  $("#tab-praznine").hidden = $("#tab-izvestaj").hidden = r !== "uprava";
  $("#upload").hidden = r === "teren";
  if (r !== "uprava" && (!$("#praznine").hidden || !$("#izvestaj").hidden)) setTab("pitaj");
  if (!$("#brifing").hidden) loadBrief();
  if (!$("#praznine").hidden) loadGaps();
  if (!$("#izvestaj").hidden) loadReport();
  window.Extras?.onRole(r);
  window.Agent?.reset?.();  // razgovor u ćošku ne sme da nosi odgovore prethodne uloge
}

function setTab(t, focusInput = true) {
  document.querySelectorAll(".tabs button").forEach((b) => { b.setAttribute("aria-selected", String(b.dataset.tab === t)); b.tabIndex = b.dataset.tab === t ? 0 : -1; });
  $('.tabs [aria-selected="true"]')?.scrollIntoView({ inline: "center", block: "nearest" });
  document.querySelectorAll(".panel").forEach((p) => (p.hidden = p.id !== t));
  const tb = $(`.tabs [data-tab="${t}"]`), title = $("#page-title");
  if (tb && title) title.textContent = tb.firstChild.textContent.trim();
  if (t === "brifing") loadBrief();
  if (t === "praznine") loadGaps();
  if (t === "izvestaj") loadReport();
  if (t === "pitaj" && focusInput) $("#q").focus();
  window.Extras?.onTab(t);
}

/* ---------- ask ---------- */
$("#ask").onsubmit = (e) => { e.preventDefault(); const q = $("#q").value.trim(); if (q) ask(q); };

let askCtl = null; // AbortController of the answer being written (Zaustavi / Esc)
async function ask(q, opts = {}) {
  if (busy) return;
  busy = true; askCtl = new AbortController(); $("#ask button[type=submit]").disabled = true; $("#q").value = ""; $("#empty").hidden = true;
  const chat = $("#chat");
  chat.insertAdjacentHTML("beforeend", `<div class="msg-q">${esc(q)}</div>`);
  window.Extras?.onQuestion(chat.lastElementChild, q);
  const a = document.createElement("div");
  a.className = "msg-a"; a.innerHTML = `<div class="text"><div class="skel" aria-label="Model piše odgovor"><i></i><i></i><i></i></div></div>`;
  chat.append(a); a.scrollIntoView({ block: "end", behavior: "smooth" });
  window.Ux?.start(a, q);
  let text = "";
  try {
    const scope = window.Ux?.scope?.() || {};  // a retry button's style wins over a pending /kratko
    const r = await fetch("/api/pitaj", authed({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pitanje: q, uloga: role, istorija: history, izvor: window.More?.askOnly()?.id || null, ...scope, stil: opts.stil || scope.stil || null }), signal: askCtl.signal }));
    if (!r.ok) throw new Error(`Greška ${r.status}`);
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = /^event: (.*)$/m.exec(block)?.[1], data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "null");
        if (ev === "token") { if (!text) window.Ux?.firstToken(a); text += data; $(".text", a).innerHTML = liveHtml(text); }
        else if (ev === "done") { renderAnswer(a, text, data, q); window.Ux?.done(a, text, data, q); }
        else if (ev === "error") throw new Error(data);
      }
    }
  } catch (err) {
    if (err.name === "AbortError") { window.Ux?.stopped(a, text); return; }
    $(".text", a).innerHTML = `<span class="error">Model trenutno ne odgovara (${esc(err.message)}). Proveri da li radi Ollama.</span>`;
  } finally {
    busy = false; askCtl = null; $("#ask button[type=submit]").disabled = false; $("#q").focus();
    window.Ux?.idle(a);
  }
}
window.App = { ask, api, authed, setTab, primeri: () => PRIMERI[role] || [], stop: () => askCtl?.abort(), isBusy: () => busy, role: () => role, total: () => totalSources };

// while the answer streams, [n] already shows as a citation chip (not clickable until the answer is checked)
function liveHtml(text) {
  return esc(text).replace(CITE_RX, (_, ns) => citeNums(ns).map((n) => `<span class="cite live">${n}</span>`).join(""));
}

// Dokumenti su markdown: naslovi, liste i tabele se prikazuju kao takvi, sve ostalo je escape-ovan tekst.
// Istaknuti deo [a, z) stiže kao par oznaka \u0001…\u0002 i deli se po ćelijama/redovima da HTML ostane ispravan.
// [3] i [3, 4]: svaki broj postaje svoja oznaka citata
const CITE_RX = /\[(\d+(?:\s*[,;]\s*\d+)*)\]/g;  // isto kao DocuMind verify._CITE
const citeNums = (ns) => ns.split(/[,;]/).map((n) => n.trim());
const MK_OPEN = "\u0001", MK_CLOSE = "\u0002";
function md(raw, span, markId) {
  let src = String(raw ?? "").replace(/[\u0001-\u0004]/g, "");
  if (span) src = src.slice(0, span[0]) + MK_OPEN + src.slice(span[0], span[1]) + MK_CLOSE + src.slice(span[1]);
  const st = { open: false, first: true };
  const inl = (t) => {
    let out = st.open ? `<mark class="hl">` : "";
    // **podebljano** pre deljenja po oznakama, pa oznaka istaknutog može da padne i unutar njega
    const bolded = esc(t).replace(/\*\*([^*]+?)\*\*/g, "\u0003$1\u0004");
    for (const part of bolded.split(/([\u0001\u0002])/)) {
      if (part === MK_OPEN) { out += `<mark class="hl"${st.first && markId ? ` id="${markId}"` : ""}>`; st.open = true; st.first = false; }
      else if (part === MK_CLOSE) { if (st.open) out += "</mark>"; st.open = false; }
      else out += part.replace(/\u0003/g, "<strong>").replace(/\u0004/g, "</strong>");
    }
    return st.open ? out + "</mark>" : out;
  };
  const cells = (l) => {  // ivične „|“ se skidaju i kad oznaka istaknutog stoji pre/posle njih
    const m = /^([\u0001\u0002]*)\s*\|?([\s\S]*?)\|?\s*([\u0001\u0002]*)$/.exec(l.trim());
    return (m[1] + m[2] + m[3]).split("|").map((c) => c.replace(/^([\u0001\u0002]*)\s+/, "$1").replace(/\s+([\u0001\u0002]*)$/, "$1"));
  };
  const isSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l.replace(/[\u0001\u0002]/g, ""));
  const lines = src.split("\n"), html = [];
  for (let i = 0; i < lines.length; ) {
    const l = lines[i], bare = l.replace(/[\u0001\u0002]/g, "");
    if (/^\s*\|/.test(bare)) {
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i].replace(/[\u0001\u0002]/g, ""))) rows.push(lines[i++]);
      const head = rows.length > 1 && isSep(rows[1]);
      const body = rows.filter((r, k) => !(head && k === 1) && !isSep(r));
      const pre = rows.filter(isSep).map((r) => inl(r.replace(/[^\u0001\u0002]/g, ""))).join("");  // oznaka koja je pala na red sa crticama
      html.push(`<div class="md-table"><table>${body.map((r, k) => `<tr>${cells(r).map((c) => (head && k === 0 ? `<th>${inl(c.trim())}</th>` : `<td>${inl(c.trim())}</td>`)).join("")}</tr>`).join("")}</table>${pre}</div>`);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(bare);
    if (h) { html.push(`<p class="md-h md-h${h[1].length}">${inl(l.replace(/^(\s*[\u0001\u0002]*)\s*#{1,4}\s+/, "$1"))}</p>`); i++; continue; }
    if (/^\s*([-*]|\d+[.)])\s+/.test(bare)) {
      const items = [];
      while (i < lines.length && /^\s*([-*]|\d+[.)])\s+/.test(lines[i].replace(/[\u0001\u0002]/g, ""))) items.push(lines[i++].replace(/^(\s*[\u0001\u0002]*)\s*([-*]|\d+[.)])\s+/, "$1"));
      html.push(`<ul class="md-list">${items.map((t) => `<li>${inl(t)}</li>`).join("")}</ul>`);
      continue;
    }
    if (!bare.trim()) { if (/[\u0001\u0002]/.test(l)) html.push(inl(l.trim())); i++; continue; }
    const para = [];
    while (i < lines.length) {
      const b = lines[i].replace(/[\u0001\u0002]/g, "");
      if (!b.trim() || /^\s*(\||#{1,4}\s|[-*]\s|\d+[.)]\s)/.test(b)) break;
      para.push(lines[i++]);
    }
    html.push(`<p class="md-p">${para.map(inl).join("<br>")}</p>`);
  }
  return html.join("");
}
// the source sentence that supports the claim (server-computed span), rendered as markdown
function highlight(text, span) { return md(text, span); }

function feedback(el, qid) {
  if (!qid) return;
  const box = document.createElement("div");
  box.className = "rate";
  box.innerHTML = `<span>Da li je odgovor koristan?</span>
    <button type="button" data-v="1" aria-label="Koristan">${ICON.up}</button>
    <button type="button" data-v="-1" aria-label="Nije koristan">${ICON.down}</button>`;
  box.querySelectorAll("button").forEach((b) => (b.onclick = async () => {
    const v = +b.dataset.v;
    let komentar = null;
    if (v === -1) {
      const REASONS = ["Netačno", "Zastarelo", "Nedostaje izvor", "Nejasno"];
      box.innerHTML = `<span class="reasons">${REASONS.map((r) => `<button type="button" class="reason" aria-pressed="false">${r}</button>`).join("")}</span><input aria-label="Šta nije u redu" placeholder="Dodaj opis (nije obavezno)" maxlength="400"><button type="button" class="send">Pošalji</button>`;
      const picked = new Set();
      box.querySelectorAll(".reason").forEach((b) => (b.onclick = () => { picked.has(b.textContent) ? picked.delete(b.textContent) : picked.add(b.textContent); b.setAttribute("aria-pressed", String(picked.has(b.textContent))); }));
      await new Promise((ok) => { $(".send", box).onclick = ok; $("input", box).onkeydown = (e) => e.key === "Enter" && ok(); $("input", box).focus(); });
      komentar = [[...picked].join(", "), $("input", box).value.trim()].filter(Boolean).join(": ").slice(0, 500) || null;
    }
    try {
      await api(`/api/ocena/${qid}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ocena: v, komentar }) });
      box.innerHTML = `<span>${v === 1 ? "Hvala!" : "Hvala, uprava će to videti u prazninama u znanju."}</span>`;
    } catch (err) { box.innerHTML = `<span class="error">${esc(err.message)}</span>`; }
  }));
  el.append(box);
}

function renderAnswer(el, text, done, q) {
  if (!done.answered) {
    el.classList.add("refused");
    $(".text", el).textContent = text + " Tvoja uloga možda nema pristup tom podatku, ili ga firma nigde nije zapisala. Pitanje je zabeleženo da bi uprava videla šta fali.";
    window.Extras?.afterRefused(el, q);
    return;
  }
  history = [...history, { q, a: text }].slice(-3);
  window.Extras?.onHistory();
  const v = done.verification || {};
  const weak = new Set(v.invalid_citations || []);
  (v.checks || []).forEach((c) => { if (!c.supported) c.cites.forEach((n) => weak.add(n)); });
  const html = esc(text).replace(CITE_RX, (_, ns) => citeNums(ns).map((n) => `<button type="button" class="cite${weak.has(+n) ? " weak" : ""}" data-n="${n}" aria-label="Izvor ${n}">${n}</button>`).join(""));
  $(".text", el).innerHTML = html;
  const ok = v.checked > 0 && !v.unsupported && !(v.invalid_citations || []).length;
  el.insertAdjacentHTML("beforeend", `<span class="badge ${ok ? "ok" : "warn"}">${ok ? "Citati provereni u izvorima" : "Neki citat nije potvrđen, proveri izvor"}</span>`);
  (done.noviji_izvori || []).forEach((n) => el.insertAdjacentHTML("beforeend",
    `<p class="fresh">Postoji noviji izvor: <button type="button" class="cite" data-n="${n.n}">${n.n}</button> ${esc(n.doc)}. Proveri da li menja odgovor.</p>`));
  if ((done.zastareli_izvori || []).length) {
    const s0 = done.sources.find((s) => s.n === done.zastareli_izvori[0]);
    el.insertAdjacentHTML("beforeend", `<p class="fresh">Izvor „${esc(s0.doc)}“ je trebalo proveriti do ${escd(s0.proveriti_do)}${s0.vlasnik ? ` (vlasnik: ${esc(s0.vlasnik)})` : ""}. Podatak je možda zastareo.</p>`);
  }
  const srcs = document.createElement("div");
  srcs.className = "srcs";
  srcs.innerHTML = groupSources(done.sources).map((g) => {
    const s = g[0], stale = g.some((x) => x.zastarelo);
    return `
    <details class="src" data-ns="${g.map((x) => x.n).join(" ")}">
      <summary><span class="n">${g.map((x) => `[${x.n}]`).join(" ")}</span><span class="t">${esc(TIP[s.tip] || s.tip || "")}</span><span class="nm">${esc(s.doc)}</span>${s.datum ? `<span class="d">${escd(s.datum)}</span>` : ""}${stale ? `<span class="t stale">zastarelo</span>` : ""}</summary>
      ${g.map((x) => `<div class="pass md" data-n="${x.n}">${g.length > 1 ? `<span class="pn">[${x.n}]</span>` : ""}${highlight(x.text, x.istaknuto)}</div>`).join("")}
    </details>`;
  }).join("");
  if ((done.ko_zna || []).length) {
    el.insertAdjacentHTML("beforeend", `<p class="who">Ko zna više: ${done.ko_zna.map((p) => `<strong>${esc(p.ime)}</strong> <span>(${esc(p.zasto)})</span>`).join(", ")}</p>`);
  }
  el.append(srcs);
  feedback(el, done.pitanje_id);
  window.Extras?.afterAnswer(el, text, done, q);
  el.querySelectorAll(".cite").forEach((b) => (b.onclick = () => {
    const d = srcs.querySelector(`.src[data-ns~="${b.dataset.n}"]`);
    if (!d) return;
    d.open = true; d.classList.remove("flash"); void d.offsetWidth; d.classList.add("flash");
    (d.querySelector("mark.hl") || d).scrollIntoView({ block: "center", behavior: "smooth" });
  }));
}

// several passages of one document are one source row: [1] [2] [4] Procedura nabavke
function groupSources(sources) {
  const by = new Map();
  sources.forEach((s) => by.set(s.doc_id, [...(by.get(s.doc_id) || []), s]));
  return [...by.values()];
}

/* ---------- briefing ---------- */
async function loadBrief() {
  const box = $("#brifing-body");
  box.innerHTML = `<p class="muted">Sastavljam brifing…</p>`;
  try {
    const b = await api(`/api/brifing?uloga=${role}`);
    const mailTask = Object.fromEntries(b.veze.map((v) => [v.mejl, v.zadatak]));
    const day = (d) => (d === b.datum ? "Danas" : "Sutra");
    box.innerHTML = `
      <h2>Prvo ovo</h2>
      <div class="focus"><ol>${b.prioriteti.map((p) => `<li>${escd(p)}</li>`).join("")}</ol>
        <div class="by">${b.prioriteti_izvor === "model" ? "Model je preformulisao stavke iz podataka ispod." : "Redosled po pravilima: prvo ono što kasni, pa današnji rokovi, pa mejlovi bez odgovora."}</div></div>
      <h2>Rokovi i zadaci</h2>
      <div class="list">${b.zadaci.map((t) => `
        <div class="item"><span class="tag ${t.stanje}">${t.stanje}</span><span>${escd(t.opis)}</span>
          <span class="meta">${esc(t.projekat)} · ${esc(t.odgovoran)} · rok ${escd(t.rok)}</span></div>`).join("") || `<p class="muted">Nema otvorenih rokova.</p>`}</div>
      <h2>Kalendar</h2>
      <div class="list">${b.dogadjaji.map((e) => `
        <div class="item"><span class="when">${day(e.datum)} ${esc(e.od)}</span><span>${esc(e.naslov)}</span>
          <span class="meta">${esc(e.mesto)} · ${esc(e.ucesnici.join(", "))}</span></div>`).join("") || `<p class="muted">Nema događaja.</p>`}</div>
      ${b.zastareli_dokumenti.length ? `<h2>Dokumenti kojima je istekao rok provere</h2>
      <div class="list">${b.zastareli_dokumenti.map((d) => `<div class="item"><span class="tag kasni">provera</span><span>${esc(d.naziv)}</span>
        <span class="meta">rok provere ${escd(d.proveriti_do)} · vlasnik ${esc(d.vlasnik || "nije određen")}</span></div>`).join("")}</div>` : ""}
      <h2>Mejlovi koji čekaju odgovor</h2>
      <div class="list">${b.mejlovi.map((m) => `
        <div class="item"><span class="when">${esc(m.datum.slice(5, 10).split("-").reverse().join(".") + ".")}</span><span><strong>${esc(m.naslov)}</strong> · ${esc(m.od.split("<")[0])}</span>
          <span class="meta">${esc(m.telo)}</span>
          ${mailTask[m.id] ? `<span class="link">Povezano sa zadatkom: ${esc(mailTask[m.id])}</span>` : ""}
          <button type="button" class="ghost small draft-btn" data-mail="${esc(m.id)}">Napiši nacrt odgovora</button></div>`).join("") || `<p class="muted">Sve je odgovoreno.</p>`}</div>`;
    box.querySelectorAll(".draft-btn").forEach((b) => (b.onclick = () => draftReply(b)));
    window.Extras?.afterBrief(box, b);
  } catch (err) {
    box.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

async function draftReply(btn) {
  const item = btn.closest(".item");
  item.querySelector(".draft")?.remove();
  btn.disabled = true; btn.textContent = "Model piše nacrt…";
  const box = document.createElement("div");
  box.className = "draft";
  try {
    const d = await api("/api/nacrt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mejl_id: btn.dataset.mail, uloga: role }) });
    const v = d.provera || {};
    const LABEL = { ok: "potvrđeno u izvoru", nepotvrdjeno: "izvor ovo ne potvrđuje", bez_izvora: "tvrdnja bez izvora", dopuniti: "dopuni pre slanja", uctivost: "" };
    const html = d.recenice.map((r) => {
      const t = esc(r.tekst)
        .replace(/\[(\d+)\]/g, (_, n) => `<span class="cite" title="${esc(d.izvori[n - 1]?.doc || "nepostojeći izvor")}">${n}</span>`)
        .replace(/\[DOPUNITI:?[^\]]*\]/g, (m) => `<mark>${m}</mark>`);
      return `<span class="s ${r.ocena}" title="${LABEL[r.ocena] || ""}">${t}</span>`;
    }).join(" ");
    const risky = d.recenice.filter((r) => r.ocena === "nepotvrdjeno" || r.ocena === "bez_izvora").length;
    box.innerHTML = `
      <div class="draft-head"><strong>Nacrt za: ${esc(d.primalac)}${d.spoljni ? " (spoljni primalac)" : ""}</strong><span class="muted">Ne šalje se automatski. Pregledaj, dopuni i kopiraj.</span></div>
      ${d.spoljni ? `<p class="muted small-note">Model je za ovaj nacrt video samo ono što sme da ode klijentu: javne dokumente i osnovne podatke projekta, bez internih zadataka, sastanaka i mejlova.</p>` : ""}
      <div class="draft-text">${html}</div>
      <span class="badge ${risky ? "warn" : "ok"}">${risky ? `${risky} ${risky === 1 ? "rečenica nije potvrđena" : "rečenice nisu potvrđene"} izvorom (crveno), proveri pre slanja` : "Sve tvrdnje potvrđene u izvorima"}</span>
      ${d.dopuniti.length ? `<p class="fresh">Pre slanja dopuni: ${d.dopuniti.map(esc).join(", ")}</p>` : ""}
      <details class="src"><summary>Izvori (${d.izvori.length})</summary>${d.izvori.map((s) => `<p><b>[${s.n}] ${esc(s.doc)}</b><br>${esc(s.text)}</p>`).join("")}</details>
      <div class="row"><button type="button" class="ghost small copy">Kopiraj bez citata</button></div>`;
    $(".copy", box).onclick = async () => {
      try { await navigator.clipboard.writeText(d.za_slanje); $(".copy", box).textContent = "Kopirano"; }
      catch { $(".copy", box).textContent = "Kopiranje nije dozvoljeno u ovom pregledaču"; }
    };
  } catch (err) {
    box.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  } finally {
    btn.disabled = false; btn.textContent = "Napiši nacrt odgovora";
  }
  item.append(box);
}

/* ---------- meetings ---------- */
$("#primer-sastanka").onclick = () => { $("#tr").value = PRIMER_SASTANKA; };
$("#meet").onsubmit = async (e) => {
  e.preventDefault();
  const btn = $("#meet-btn"), out = $("#meet-out");
  const pristup = [...document.querySelectorAll('input[name="pristup"]:checked')].map((i) => i.value);
  btn.disabled = true; btn.textContent = "Model piše zapisnik…"; out.innerHTML = "";
  try {
    const n = await api("/api/sastanak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ transkript: $("#tr").value, pristup }) });
    out.innerHTML = `<article class="note">
      <h3>${esc(n.naslov)}</h3><div class="muted">${esc(n.datum)}${n.projekat ? " · projekat " + esc(n.projekat) : ""}</div>
      <h4>Rezime</h4><p>${esc(n.rezime)}</p>
      ${n.odluke.length ? `<h4>Odluke</h4><ul>${n.odluke.map((o) => `<li>${esc(o)}</li>`).join("")}</ul>` : ""}
      ${n.zadaci.length ? `<h4>Zadaci</h4><ul class="tasks">${n.zadaci.map((z, i) => `<li><span><strong>${esc(z.ko)}</strong>: ${esc(z.sta)}${z.rok ? ` (rok ${esc(z.rok)})` : ""}</span>${n.projekat ? `<button type="button" class="ghost small to-crm" data-i="${i}">Dodaj u CRM ${esc(n.projekat)}</button>` : ""}</li>`).join("")}</ul>` : ""}
      <div class="saved">Zavedeno u sastanci/${esc(n.fajl)} i odmah dostupno za pitanja (vide: ${esc(n.pristup.join(", "))}).</div>
    </article>`;
    window.Extras?.afterMeeting(out, n);
    out.querySelectorAll(".to-crm").forEach((btn) => (btn.onclick = async () => {
      const z = n.zadaci[+btn.dataset.i];
      btn.disabled = true;
      try {
        await api("/api/crm/zadatak", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projekat: n.projekat, opis: z.sta, odgovoran: z.ko, rok: z.rok, uloga: role }) });
        btn.textContent = "Dodato u CRM";
      } catch (err) { btn.textContent = err.message; btn.disabled = false; }
    }));
    loadSources(true);
  } catch (err) {
    out.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  } finally {
    btn.disabled = false; btn.textContent = "Napravi zapisnik i zavedi";
  }
};

/* ---------- knowledge gaps ---------- */
async function loadGaps() {
  const box = $("#praznine-body");
  try {
    const r = await api("/api/praznine?uloga=uprava");
    const pct = r.ukupno ? Math.round((100 * r.odgovoreno) / r.ukupno) : 0;
    box.innerHTML = `
      <div class="stats">
        <div><strong>${r.ukupno}</strong><span>pitanja</span></div>
        <div><strong>${pct}%</strong><span>odgovoreno iz izvora</span></div>
        <div><strong>${r.pozitivno}</strong><span>korisnih</span></div>
        <div><strong>${r.negativno}</strong><span>nekorisnih</span></div>
        <div><strong>~${r.procena_sati} h</strong><span>ušteđeno (procena: ${r.minuta_po_pitanju} min po odgovorenom pitanju)</span></div>
      </div>
      <h2>Pitanja na koja firma nema zapisan odgovor</h2>
      <div class="list">${r.praznine.map((g, i) => `
        <div class="item gap"><span class="tag ${g.broj > 1 ? "kasni" : "sutra"}">${g.broj}×</span><span>${esc(g.pitanje)}</span>
          <span class="meta">Pitali: ${esc(g.uloge.join(", "))} · poslednji put ${escd(g.poslednje.slice(0, 10))}${g.varijante.length > 1 ? " · i kao: " + g.varijante.filter((v) => v !== g.pitanje).map(esc).join(" / ") : ""}</span>
          <button type="button" class="ghost small" data-i="${i}">Napiši odgovor</button></div>`).join("") || `<p class="muted">Nema otvorenih praznina.</p>`}</div>
      <h2>Odgovori ocenjeni kao nekorisni</h2>
      <div class="list">${r.losi_odgovori.map((b) => `
        <div class="item"><span class="when">${esc(b.vreme.slice(5, 10).split("-").reverse().join(".") + ".")}</span><span>${esc(b.pitanje)}</span>
          <span class="meta">${esc(b.uloga)}${b.komentar ? " · „" + esc(b.komentar) + "“" : ""} · izvori: ${esc(b.izvori.join(", ") || "nema")}</span></div>`).join("") || `<p class="muted">Nema loše ocenjenih odgovora.</p>`}</div>
      <p class="muted small-print"><a href="/api/praznine/eval?uloga=uprava" download="kandidati-za-eval.json">Preuzmi kao slučajeve za evaluaciju</a></p>`;
    box.querySelectorAll("button[data-i]").forEach((b) => (b.onclick = () => gapForm(b.closest(".item"), r.praznine[+b.dataset.i])));
  } catch (err) {
    box.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

function gapForm(item, g) {
  if (item.querySelector("form")) return;
  const f = document.createElement("form");
  f.className = "gap-form";
  f.innerHTML = `
    <label>Naslov <input name="naslov" required minlength="3" maxlength="120" value="${esc(g.pitanje.replace(/\?$/, ""))}"></label>
    <label>Odgovor <textarea name="tekst" rows="4" required minlength="10"></textarea></label>
    <fieldset><legend>Ko sme da vidi</legend>
      <label><input type="checkbox" name="p" value="uprava" checked disabled> Uprava</label>
      <label><input type="checkbox" name="p" value="kancelarija" checked> Kancelarija</label>
      <label><input type="checkbox" name="p" value="teren" checked> Teren</label></fieldset>
    <div class="row"><button type="submit">Sačuvaj kao dokument</button></div>`;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const pristup = ["uprava", ...[...f.querySelectorAll('input[name="p"]:checked:not(:disabled)')].map((i) => i.value)];
    try {
      await api("/api/praznine/odgovor?uloga=uprava", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: g.ids, naslov: f.naslov.value, tekst: f.tekst.value, pristup }) });
      loadGaps(); loadSources(true);
    } catch (err) { f.insertAdjacentHTML("beforeend", `<p class="error">${esc(err.message)}</p>`); }
  };
  item.append(f);
  f.tekst.focus();
  window.Extras?.afterGapForm?.(f, g);
}

/* ---------- upload ---------- */
$("#upload").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target, msg = $("#upload-msg"), btn = $("button[type=submit]", f);
  const fd = new FormData();
  fd.append("fajl", f.fajl.files[0]);
  ["naslov", "vlasnik", "proveriti_do"].forEach((k) => fd.append(k, f[k].value));
  fd.append("pristup", ["uprava", ...[...f.querySelectorAll('input[name="p"]:checked:not(:disabled)')].map((i) => i.value)].join(","));
  fd.append("spolja", f.spolja.checked ? "true" : "false");
  fd.append("uloga", role);
  btn.disabled = true; msg.textContent = "Čitam fajl…";
  try {
    const r = await fetch("/api/dokument", authed({ method: "POST", body: fd }));
    const j = await r.json();
    if (!r.ok) throw new Error(typeof j.detail === "string" ? j.detail : `Greška ${r.status}`);
    msg.textContent = `${j.nova_verzija ? "Nova verzija (stara je u arhivi): " : "Dodato: "}${j.strana} ${j.strana % 10 >= 2 && j.strana % 10 <= 4 && (j.strana % 100 < 12 || j.strana % 100 > 14) ? "strane" : "strana"}${j.ocr_strana ? `, ${j.ocr_strana} preko OCR-a` : ""}.`;
    f.reset(); loadSources(true);
  } catch (err) { msg.textContent = err.message; }
  finally { btn.disabled = false; }
};

/* ---------- source admin (management) ---------- */
const ROLE_LABEL = { uprava: "Uprava", kancelarija: "Kancelarija", teren: "Teren" };
// the type is already the group heading; "CRM P-104: …" keeps only the project name (the code sits on the right)
const plainName = (n) => n.replace(/^CRM P-\d+:\s*/, "").replace(/^(Kalendar|Mejl|Sastanak):\s*/, "");

function sourceRow(s) {
  const editable = role === "uprava" && (s.tip === "dokument" || s.tip === "sastanak");
  const stale = s.proveriti_do && s.proveriti_do < (window.TODAY || "");
  if (!editable) return `<li data-id="${esc(s.doc_id)}" data-tip="${esc(s.tip)}" data-due="${esc(s.proveriti_do || "")}"><span class="nm">${escd(plainName(s.naziv))}</span><span>${esc(s.projekat || "")}</span></li>`;
  const box = (r, label) => `<label><input type="checkbox" name="p" value="${r}" ${s.pristup.includes(r) ? "checked" : ""} ${r === "uprava" ? "disabled" : ""}> ${label}</label>`;
  const sees = s.pristup.map((r) => ROLE_LABEL[r] || r).join(", ") + (s.spolja ? " · sme klijentu" : "");
  return `<li class="editable" data-id="${esc(s.doc_id)}" data-tip="${esc(s.tip)}" data-due="${esc(s.proveriti_do || "")}"><div class="src-line"><span class="nm">${escd(plainName(s.naziv))}</span>
      <span class="${stale ? "stale-note" : ""}">${s.vlasnik ? esc(s.vlasnik) + " · " : ""}${s.proveriti_do ? "provera do " + escd(s.proveriti_do) : "bez roka provere"}</span>
      ${s.proveriti_do ? `<button type="button" class="ghost small reviewed">Provereno</button>` : ""}</div>
    <details class="acc"><summary><span>Vide: ${esc(sees)}</span><span class="edit">Izmeni pristup</span></summary>
    <form class="src-edit" data-id="${esc(s.doc_id)}">${box("uprava", "Uprava")}${box("kancelarija", "Kancelarija")}${box("teren", "Teren")}
      <label><input type="checkbox" name="spolja" ${s.spolja ? "checked" : ""}> Sme klijentu</label>
      <button type="submit" class="ghost small">Sačuvaj pristup</button></form></details></li>`;
}

async function saveSource(e, f, reviewed = false) {
  if (e) e.preventDefault();
  const body = reviewed ? { provereno: true } : {
    pristup: ["uprava", ...[...f.querySelectorAll('input[name="p"]:checked:not(:disabled)')].map((i) => i.value)],
    spolja: f.spolja.checked,
  };
  try {
    await api(`/api/izvor/${encodeURIComponent(f.dataset.id)}?uloga=uprava`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    loadSources();
  } catch (err) { f.insertAdjacentHTML("beforeend", `<span class="error">${esc(err.message)}</span>`); }
}

/* ---------- weekly report ---------- */
async function loadReport() {
  const box = $("#izvestaj-body");
  try {
    const r = await api("/api/izvestaj?uloga=uprava");
    const roles = Object.entries(r.po_ulozi).map(([k, v]) => `${esc(k)} ${v}`).join(", ");
    box.innerHTML = `
      <div class="report-head"><h2>Nedelja ${escd(r.od)} – ${escd(r.do)}</h2><button type="button" class="ghost small" id="report-md">Preuzmi kao Markdown</button></div>
      <div class="stats">
        <div><strong>${r.pitanja}</strong><span>pitanja${roles ? ` (${roles})` : ""}</span></div>
        <div><strong>${r.odgovoreno}</strong><span>odgovoreno iz izvora</span></div>
        <div><strong>${r.korisno}</strong><span>korisnih</span></div>
        <div><strong>${r.nekorisno}</strong><span>nekorisnih</span></div>
        <div><strong>~${r.procena_sati} h</strong><span>ušteđeno (procena: ${r.minuta_po_pitanju} min po odgovoru)</span></div>
      </div>
      <h2>Kasni</h2>
      <div class="list">${r.kasni.map((t) => `<div class="item"><span class="tag kasni">kasni</span><span>${esc(t.opis)}</span><span class="meta">${esc(t.projekat)} · ${esc(t.odgovoran)} · rok ${escd(t.rok)}</span></div>`).join("") || `<p class="muted">Ništa ne kasni.</p>`}</div>
      <h2>Šta ljudi pitaju, a nigde nije zapisano</h2>
      <div class="list">${r.otvorene_praznine.map((g) => `<div class="item"><span class="tag ${g.broj > 1 ? "kasni" : "sutra"}">${g.broj}×</span><span>${esc(g.pitanje)}</span><span class="meta">${esc(g.uloge.join(", "))}</span></div>`).join("") || `<p class="muted">Nema otvorenih praznina.</p>`}</div>
      <h2>Dokumenti za proveru</h2>
      <div class="list">${r.zastareli_dokumenti.map((d) => `<div class="item"><span class="tag kasni">provera</span><span>${esc(d.naziv)}</span><span class="meta">rok ${escd(d.proveriti_do)} · ${esc(d.vlasnik || "bez vlasnika")}</span></div>`).join("") || `<p class="muted">Svi dokumenti su provereni.</p>`}</div>
      <h2>Zdravlje sistema</h2>
      <div class="stats" id="health-box"></div>
      <h2>Dnevnik pristupa</h2>
      <div id="audit-box"></div>`;
    loadHealth();
    loadAudit();
    window.Extras?.afterReport(box);
    $("#report-md").onclick = async () => {
      const res = await fetch("/api/izvestaj?uloga=uprava&format=md", authed());
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: `izvestaj-${r.do}.md` });
      a.click(); URL.revokeObjectURL(url);
    };
  } catch (err) {
    box.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

/* ---------- system health (since server start) ---------- */
async function loadHealth() {
  const box = $("#health-box");
  try {
    const z = await api("/api/zdravlje?uloga=uprava");
    const pct = (z.udeo_odbijenih * 100).toFixed(1).replace(".", ",");
    box.innerHTML = `
      <div><strong>${z.zahteva}</strong><span>zahteva od pokretanja</span></div>
      <div><strong class="${z.greske_servera ? "bad" : ""}">${z.greske_servera}</strong><span>grešaka servera</span></div>
      <div><strong>${pct}%</strong><span>odbijenih (token, uloga, limit)</span></div>
      <div><strong>${z.prosek_ms} ms</strong><span>prosečno trajanje, najduže ${z.najduze_ms} ms</span></div>
      <div><strong class="${z.indeks.bez_isecaka.length + z.indeks.siroce.length ? "bad" : ""}">${z.indeks.bez_isecaka.length + z.indeks.siroce.length}</strong><span>razlika indeksa i izvora (${z.indeks.izvora} izvora)${z.indeks.bez_isecaka.length + z.indeks.siroce.length ? ": osveži izvore" : ""}</span></div>`;
  } catch (err) {
    box.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

/* ---------- access log (filters + CSV) ---------- */
const AUDIT_FILTERS = { ishod: "", akcija: "", od: "", do: "" };
async function loadAudit() {
  const box = $("#audit-box");
  if (!box) return;
  const qs = new URLSearchParams({ uloga: "uprava", limit: "200" });
  Object.entries(AUDIT_FILTERS).forEach(([k, v]) => v && qs.set(k, v));
  try {
    const rows = await api("/api/pristup?" + qs);
    // test traffic (X-Mozak-Eval) is kept in the log file; here successful READ-ONLY eval calls collapse into one counted
    // line. Refused ones and anything that changes state stay visible: the header is client-controlled.
    const READ_ONLY = new Set(["pitanje", "brifing", "nacrt", "izvori", "praznine", "praznine_eval", "izvestaj", "info", "dnevnik_pristupa"]);
    const isEval = (x) => x.akcija.startsWith("eval_") && x.ishod === "ok" && READ_ONLY.has(x.akcija.slice(5));
    const shown = rows.filter((x) => !isEval(x)).slice(0, 20), hiddenEval = rows.filter(isEval).length;
    const actions = ["pitanje", "brifing", "nacrt", "sastanak", "dokument", "izmena_izvora", "ocena", "izvestaj", "dnevnik_pristupa"];
    const opt = (v, label, cur) => `<option value="${v}" ${cur === v ? "selected" : ""}>${label}</option>`;
    box.innerHTML = `
      <div class="audit-filters">
        <label>Ishod <select id="af-ishod">${opt("", "svi", AUDIT_FILTERS.ishod)}${opt("ok", "dozvoljeno", AUDIT_FILTERS.ishod)}${opt("odbijeno", "odbijeno", AUDIT_FILTERS.ishod)}</select></label>
        <label>Akcija <select id="af-akcija">${opt("", "sve", AUDIT_FILTERS.akcija)}${actions.map((a) => opt(a, a, AUDIT_FILTERS.akcija)).join("")}</select></label>
        <label>Od <input type="date" id="af-od" value="${esc(AUDIT_FILTERS.od)}"></label>
        <label>Do <input type="date" id="af-do" value="${esc(AUDIT_FILTERS.do)}"></label>
        <button type="button" class="ghost small" id="audit-csv">Preuzmi CSV</button>
      </div>
      <div class="table-wrap"><table class="audit"><thead><tr><th>Vreme</th><th>Uloga</th><th>Akcija</th><th>Ishod</th></tr></thead><tbody>
      ${shown.map((x) => `<tr class="${x.ishod}"><td>${esc(x.vreme.slice(8, 10) + "." + x.vreme.slice(5, 7) + ". " + x.vreme.slice(11, 16))}</td><td>${esc(x.uloga || "—")}${x.korisnik ? ` <span class="muted">${esc(x.korisnik)}</span>` : ""}</td><td>${esc(x.akcija)}</td><td>${esc(x.ishod === "ok" ? "dozvoljeno" : "odbijeno: " + x.razlog)}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">Nema zapisa za ove filtere.</td></tr>`}
      </tbody></table></div>
      ${hiddenEval ? `<p class="muted small-print">Sakriveno ${hiddenEval} uspešnih testnih (eval) poziva za čitanje. Odbijeni pozivi i svaka izmena se uvek prikazuju.</p>` : ""}`;
    const bind = (id, key) => { $(id).onchange = (e) => { AUDIT_FILTERS[key] = e.target.value; loadAudit(); }; };
    bind("#af-ishod", "ishod"); bind("#af-akcija", "akcija"); bind("#af-od", "od"); bind("#af-do", "do");
    $("#audit-csv").onclick = async () => {
      qs.set("format", "csv"); qs.set("limit", "5000");
      const res = await fetch("/api/pristup?" + qs, authed());
      if (!res.ok) return;
      const url = URL.createObjectURL(await res.blob());
      Object.assign(document.createElement("a"), { href: url, download: "dnevnik-pristupa.csv" }).click();
      URL.revokeObjectURL(url);
    };
  } catch (err) {
    box.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

/* ---------- sources ---------- */
async function loadSources(refreshTotal = false) {
  if (refreshTotal) totalSources = (await api("/api/info")).izvori;
  const mine = await api(`/api/izvori?uloga=${role}`);
  const info = { izvori: totalSources };
  if (window.describeKnown) window.describeKnown(mine);
  $("#izvori-broj").textContent = `${mine.length}/${info.izvori}`;
  $("#izvori-info").textContent = `Ova uloga vidi ${mine.length} od ${info.izvori} izvora. Ostali se ne pretražuju i ne mogu da se pojave u odgovoru.`;
  const groups = {};
  mine.forEach((s) => (groups[s.tip] ||= []).push(s));
  $("#izvori-list").innerHTML = Object.entries(groups).map(([tip, list]) => `
    <div><h3>${esc(TIP[tip] || tip)} (${list.length})</h3><ul>${list.map((s) => sourceRow(s)).join("")}</ul></div>`).join("");
  $("#izvori-list").querySelectorAll("form.src-edit").forEach((f) => (f.onsubmit = (e) => saveSource(e, f)));
  window.Extras?.afterSources(mine);
  $("#izvori-list").querySelectorAll("button.reviewed").forEach((b) => (b.onclick = () => saveSource(null, b.closest("li").querySelector("form"), true)));
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

init().catch((e) => { document.body.insertAdjacentHTML("afterbegin", `<p class="error boot-error">Server ne radi: ${esc(e.message)}</p>`); });
